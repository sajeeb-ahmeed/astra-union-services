import { createHash } from "node:crypto";
import { claimAttachmentScan, finishAttachmentScan } from "./attachments.js";
import {
  resolveScannerEngine,
  scannerMode,
  StrictFallbackEngine,
  type EngineIdentity,
  type ScanEngine,
  type ScannerMode,
} from "./scanner-engines.js";

/**
 * In-process server-side attachment scanner (scanner-server work,
 * 5 Dec 2026).
 *
 * Runs inside the API server and drives the exact same claim/finish
 * functions the operator-PC worker uses over HTTP (attachments.ts) —
 * same leases, freshness rule, heartbeats and audit events — so the PC
 * worker becomes an optional extra instead of a single point of
 * failure. Both can run at once: claims are serialized by the existing
 * advisory lock and per-file leases.
 *
 * Disabled unless ATTACHMENT_SCANNER_MODE is set (see
 * scanner-engines.ts). When the configured engine is unavailable the
 * loop idles and uploads stay quarantined — fail-closed, never a
 * silent pass.
 */

export type ServerScannerStatus = {
  mode: ScannerMode;
  engine: string | null;
  active: boolean;
  lastError: string | null;
  lastScanAt: string | null;
  scansCompleted: number;
};

const status: ServerScannerStatus = {
  mode: "off",
  engine: null,
  active: false,
  lastError: null,
  lastScanAt: null,
  scansCompleted: 0,
};
let timer: NodeJS.Timeout | null = null;
let running = false;
let verifiedIdentityKey: string | null = null;
let pollsSinceVerify = 0;
/** Re-run the engine self-test (clean + EICAR probes) at least this often. */
const REVERIFY_EVERY_POLLS = 40;

/**
 * One claim → scan → finish cycle against the given engine. Mirrors
 * the PC worker's AttachmentWorker.once(): the engine identity is
 * verified before claiming, the claimed bytes are hash-checked, and
 * an identity change mid-scan downgrades the verdict to ERROR so a
 * reloaded signature set is never attested for bytes it did not scan.
 * Throws when the engine identity cannot be verified (no claim is
 * consumed in that case; the file stays quarantined).
 */
/**
 * Engine-change detection compares version fields only: the strict and
 * API engines stamp their identity at call time (their "signatures"
 * are code/a live service, not a dated database), so a timestamp
 * difference is not an engine change. For ClamAV the signature
 * version is the daily database number — exactly what must not change
 * mid-scan. The claim/finish binding still uses the full claim-time
 * identity, timestamp included.
 */
function engineVersionKey(identity: EngineIdentity): string {
  return `${identity.engineVersion}|${identity.signatureVersion}`;
}

export async function scanNextAttachment(
  engine: ScanEngine,
): Promise<{ state: "IDLE" | "CLEAN" | "REJECTED" | "ERROR"; attachmentId?: string }> {
  const identity = await engine.identity();
  const identityKey = engineVersionKey(identity);
  if (verifiedIdentityKey !== identityKey || pollsSinceVerify >= REVERIFY_EVERY_POLLS) {
    const tested = await engine.verify();
    if (engineVersionKey(tested) !== identityKey)
      throw Error("SCANNER_CHANGED_DURING_CHECK");
    verifiedIdentityKey = identityKey;
    pollsSinceVerify = 0;
  } else {
    pollsSinceVerify++;
  }
  const job = await claimAttachmentScan({ workerId: engine.workerId, ...identity });
  if (!job) return { state: "IDLE" };
  const bytes = Buffer.from(job.base64, "base64");
  try {
    if (
      bytes.toString("base64") !== job.base64 ||
      bytes.length !== job.byteLength ||
      createHash("sha256").update(bytes).digest("hex") !== job.sha256 ||
      Date.parse(job.leaseExpiresAt) <= Date.now() + 5000
    )
      throw Error("SCAN_JOB_INVALID");
    let verdict = await engine.scan(bytes, job.mimeType);
    let after: EngineIdentity;
    try {
      after = await engine.identity();
    } catch {
      throw Error("SCANNER_UNAVAILABLE_AFTER_SCAN");
    }
    if (engineVersionKey(after) !== identityKey)
      verdict = { verdict: "ERROR", reasonCode: "SCAN_FAILED" };
    await finishAttachmentScan({
      attachmentId: job.attachmentId,
      tenantId: job.tenantId,
      leaseToken: job.leaseToken,
      sha256: job.sha256,
      ...verdict,
      ...identity,
    });
    status.lastScanAt = new Date().toISOString();
    status.scansCompleted++;
    return { state: verdict.verdict, attachmentId: job.attachmentId };
  } finally {
    bytes.fill(0);
  }
}

function pollMs(env: NodeJS.ProcessEnv): number {
  const raw = Number(env.ATTACHMENT_SCANNER_POLL_MS ?? 15_000);
  return Number.isInteger(raw) ? Math.min(300_000, Math.max(1_000, raw)) : 15_000;
}

async function tick(engine: ScanEngine) {
  if (running) return;
  running = true;
  try {
    // Drain a small burst per tick so a backlog clears promptly while
    // one slow scan can never starve the HTTP server for long.
    for (let i = 0; i < 5; i++) {
      const result = await scanNextAttachment(engine);
      if (result.state === "IDLE") break;
    }
    status.lastError = null;
  } catch (error) {
    status.lastError = (error as Error).message;
    verifiedIdentityKey = null;
  } finally {
    running = false;
  }
}

/**
 * Resolve the configured engine and start polling. No-op (returns the
 * off status) when ATTACHMENT_SCANNER_MODE is unset/off. When a mode
 * is configured but no engine resolves, logs loudly and stays idle —
 * uploads remain quarantined until an engine appears or the PC worker
 * runs. Safe to call once at boot; repeated calls are ignored.
 */
export async function startServerScanner(
  env: NodeJS.ProcessEnv = process.env,
): Promise<ServerScannerStatus> {
  if (timer) return { ...status };
  status.mode = scannerMode(env);
  if (status.mode === "off") return { ...status };
  const engine = await resolveScannerEngine(env);
  if (!engine) {
    status.lastError = "SCANNER_ENGINE_UNAVAILABLE";
    console.warn(
      `[scanner] WARNING: ATTACHMENT_SCANNER_MODE=${status.mode} is set but no server-side scan engine is available on this host. ` +
        "Uploaded documents stay quarantined (submit blocked) until ClamAV/a configured API appears or the PC worker runs. See docs/ATTACHMENT_SCANNER_RUNTIME.md.",
    );
    return { ...status };
  }
  status.engine = engine.label;
  status.active = true;
  if (engine instanceof StrictFallbackEngine) {
    console.warn(
      "[scanner] WARNING: strict-fallback scanning is active. This is in-app content validation (file type, structure, PDF active-content rejection) — NOT an antivirus scan. " +
        "Verdicts are recorded with the strict-fallback engine identity. Install ClamAV on the host or configure SCANNER_API_URL/SCANNER_API_KEY for real malware scanning.",
    );
  } else {
    console.log(`[scanner] Server-side attachment scanner active: ${engine.label} (mode=${status.mode}).`);
  }
  const interval = pollMs(env);
  timer = setInterval(() => void tick(engine), interval);
  timer.unref();
  void tick(engine);
  return { ...status };
}

export function stopServerScanner() {
  if (timer) clearInterval(timer);
  timer = null;
  status.active = false;
}

export function serverScannerStatus(): ServerScannerStatus {
  return { ...status };
}
