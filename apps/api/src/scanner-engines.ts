import net from "node:net";
import fs from "node:fs";
import { spawn } from "node:child_process";
import { definitionsAcceptable, publishedDailyVersion } from "./clamav-freshness.js";

/**
 * Server-side attachment scan engines (scanner-server work, 5 Dec 2026).
 *
 * Until now the only verdict path was the operator-PC worker
 * (scripts/scanner/*) claiming jobs over the internal scanner API. When
 * that PC is off, every document application stays blocked at submit.
 * These engines let the API server itself scan, through the exact same
 * claim/finish functions the HTTP worker uses (attachments.ts), so the
 * quarantine, lease, freshness and audit rules are unchanged.
 *
 * Engine order in `auto` mode:
 *   1. ClamAV already on the host — clamd over a Unix socket or loopback
 *      TCP, else the `clamscan` binary. Full freshness rule applies.
 *   2. A cloud AV API behind an env-configured key (fail-closed).
 *   3. Strict in-app fallback — content validation only, NOT an
 *      antivirus scan. Only ever used when the owner explicitly opts in
 *      (ATTACHMENT_SCANNER_MODE=strict-fallback, or auto +
 *      ATTACHMENT_SCANNER_ALLOW_STRICT_FALLBACK=true). Its identity is
 *      recorded on every scan event, so it is never a silent pass.
 *
 * Every engine fails closed: unavailable, stale, timed out or confused
 * engines produce no claim or an ERROR verdict, and the file stays
 * quarantined — exactly the behaviour when the PC worker is off.
 */

export type EngineIdentity = {
  engineVersion: string;
  signatureVersion: string;
  signatureUpdatedAt: string;
};
export type ScanVerdict = {
  verdict: "CLEAN" | "REJECTED" | "ERROR";
  reasonCode:
    | "OK"
    | "UNSAFE_FILE"
    | "SCAN_LIMIT"
    | "SCAN_FAILED"
    | "UNSUPPORTED_FILE"
    | "SCANNER_UNAVAILABLE";
};
export interface ScanEngine {
  /** Stable worker id recorded on claims/heartbeats (scannerIdentity regex). */
  readonly workerId: string;
  /** Short human label for logs and platform health. */
  readonly label: string;
  /** Current engine identity; throws when the engine is unusable/stale. */
  identity(): Promise<EngineIdentity>;
  /** Identity + known clean/EICAR probes; throws when the self-test fails. */
  verify(): Promise<EngineIdentity>;
  /** Scan one file's exact bytes. Never throws: failures are ERROR verdicts. */
  scan(bytes: Buffer, mimeType: string): Promise<ScanVerdict>;
}

const maxBytes = 2_097_152;

/** Harmless standard antivirus test string, generated only in memory. */
export function antivirusTestBytes() {
  return Buffer.from(
    ["X5O!P%@AP[4", "\\PZX54(P^)7CC)7}$", "EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"].join(""),
    "ascii",
  );
}
const cleanProbe = Buffer.from("Astra harmless scanner readiness fixture.");

/* ------------------------------------------------------------------ */
/* ClamAV daemon (clamd) over Unix socket or loopback TCP              */
/* ------------------------------------------------------------------ */

export type ClamdEndpoint =
  | { kind: "socket"; path: string }
  | { kind: "tcp"; host: "127.0.0.1"; port: number };

/** Socket paths cPanel/CloudLinux hosts commonly expose clamd on. */
export const CLAMD_SOCKET_CANDIDATES = [
  "/var/run/clamd.scan/clamd.sock",
  "/run/clamd.scan/clamd.sock",
  "/var/run/clamd/clamd.sock",
  "/run/clamd/clamd.sock",
  "/var/run/clamav/clamd.ctl",
  "/run/clamav/clamd.ctl",
  "/var/run/clamav/clamd.sock",
  "/tmp/clamd.socket",
  "/var/lib/clamav/clamd.sock",
];

function clamdCommand(
  endpoint: ClamdEndpoint,
  command: "PING" | "VERSIONCOMMANDS" | "INSTREAM",
  bytes?: Buffer,
  timeoutMs = 30_000,
): Promise<string> {
  if (
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 50 ||
    timeoutMs > 100_000
  )
    return Promise.reject(new Error("SCANNER_CONFIGURATION_INVALID"));
  if (
    (command === "INSTREAM") !== Buffer.isBuffer(bytes) ||
    (bytes && (bytes.length === 0 || bytes.length > maxBytes))
  )
    return Promise.reject(new Error("SCAN_SIZE_INVALID"));
  return new Promise((resolve, reject) => {
    const socket =
      endpoint.kind === "socket"
        ? net.createConnection({ path: endpoint.path })
        : net.createConnection({ host: endpoint.host, port: endpoint.port });
    const chunks: Buffer[] = [];
    let length = 0,
      settled = false;
    const finish = (error?: string, value?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (error) reject(new Error(error));
      else resolve(value!);
    };
    const timer = setTimeout(() => finish("SCANNER_TIMEOUT"), timeoutMs);
    socket.once("error", () => finish("SCANNER_UNAVAILABLE"));
    socket.on("data", (chunk) => {
      length += chunk.length;
      if (length > 8192) return finish("SCANNER_REPLY_INVALID");
      chunks.push(chunk);
    });
    socket.once("end", () => {
      const reply = Buffer.concat(chunks);
      // Wait for the daemon to close, not merely the first OK record.
      // Trailing records, truncation and mixed OK/ERROR replies must
      // never release a file (same rule as scripts/scanner/clamd.ts).
      if (
        !reply.length ||
        reply.at(-1) !== 0 ||
        reply.subarray(0, -1).includes(0) ||
        /[^\x20-\x7e]/.test(reply.subarray(0, -1).toString("latin1"))
      )
        return finish("SCANNER_REPLY_INVALID");
      finish(undefined, reply.subarray(0, -1).toString("ascii"));
    });
    socket.once("close", () => {
      if (!settled) finish("SCANNER_REPLY_INVALID");
    });
    socket.once("connect", () => {
      socket.write(Buffer.from(`z${command}\0`, "ascii"));
      if (bytes) {
        for (let offset = 0; offset < bytes.length; offset += 64 * 1024) {
          const part = bytes.subarray(offset, offset + 64 * 1024),
            size = Buffer.alloc(4);
          size.writeUInt32BE(part.length);
          socket.write(size);
          socket.write(part);
        }
        socket.write(Buffer.alloc(4));
      }
    });
  });
}

/**
 * Parse a clamd VERSIONCOMMANDS reply into an identity, applying the
 * shared owner-approved freshness rule (clamav-freshness.ts): up to
 * 48 h always; older only while the loaded daily is the newest ClamAV
 * publishes; never past 14 days.
 */
export function parseClamdVersion(
  reply: string,
  now = Date.now(),
  publishedDaily: number | null = null,
): EngineIdentity {
  const match =
    /^ClamAV (\d+\.\d+\.\d+(?:[-.][A-Za-z0-9]+)?)\/(\d+)\/([^|]+)\| COMMANDS: (.+)$/.exec(
      reply,
    );
  if (
    !match ||
    !match[4].split(/\s+/).includes("INSTREAM") ||
    !match[4].split(/\s+/).includes("PING")
  )
    throw Error("SCANNER_VERSION_INVALID");
  const timestamp = Date.parse(match[3].trim());
  if (
    Number(match[2]) < 1 ||
    !definitionsAcceptable(timestamp, Number(match[2]), publishedDaily, now)
  )
    throw Error("SCANNER_DEFINITIONS_STALE");
  return {
    engineVersion: `ClamAV ${match[1]}`,
    signatureVersion: match[2],
    signatureUpdatedAt: new Date(timestamp).toISOString(),
  };
}

export function parseClamdVerdict(reply: string): ScanVerdict {
  if (reply === "stream: OK") return { verdict: "CLEAN", reasonCode: "OK" };
  if (/^stream: [A-Za-z0-9_.():+ /-]{1,500} FOUND$/.test(reply))
    return {
      verdict: "REJECTED",
      reasonCode: /Heuristics\.Limits\./.test(reply)
        ? "SCAN_LIMIT"
        : "UNSAFE_FILE",
    };
  return {
    verdict: "ERROR",
    reasonCode: /size limit exceeded/i.test(reply)
      ? "SCAN_LIMIT"
      : "SCAN_FAILED",
  };
}

export class ClamdEngine implements ScanEngine {
  readonly workerId = "server-clamav";
  readonly label: string;
  constructor(
    private readonly endpoint: ClamdEndpoint,
    private readonly timeoutMs = 30_000,
  ) {
    this.label =
      endpoint.kind === "socket"
        ? `clamd socket ${endpoint.path}`
        : `clamd tcp 127.0.0.1:${endpoint.port}`;
  }
  async identity(): Promise<EngineIdentity> {
    if (
      (await clamdCommand(this.endpoint, "PING", undefined, this.timeoutMs)) !==
      "PONG"
    )
      throw Error("SCANNER_PING_INVALID");
    const reply = await clamdCommand(
      this.endpoint,
      "VERSIONCOMMANDS",
      undefined,
      this.timeoutMs,
    );
    try {
      return parseClamdVersion(reply);
    } catch (error) {
      if ((error as Error).message !== "SCANNER_DEFINITIONS_STALE")
        throw error;
      return parseClamdVersion(reply, Date.now(), await publishedDailyVersion());
    }
  }
  async verify(): Promise<EngineIdentity> {
    const identity = await this.identity();
    const clean = await this.scan(cleanProbe, "text/plain");
    const test = await this.scan(antivirusTestBytes(), "text/plain");
    if (clean.verdict !== "CLEAN" || test.verdict !== "REJECTED")
      throw Error("SCANNER_SELF_TEST_FAILED");
    return identity;
  }
  async scan(bytes: Buffer, mimeType: string): Promise<ScanVerdict> {
    void mimeType; // clamd inspects content itself; mime not needed
    try {
      return parseClamdVerdict(
        await clamdCommand(this.endpoint, "INSTREAM", bytes, this.timeoutMs),
      );
    } catch {
      return { verdict: "ERROR", reasonCode: "SCANNER_UNAVAILABLE" };
    }
  }
}

/* ------------------------------------------------------------------ */
/* clamscan binary (no daemon; loads the database per invocation)      */
/* ------------------------------------------------------------------ */

export function parseClamscanVersion(
  output: string,
  now = Date.now(),
  publishedDaily: number | null = null,
): EngineIdentity {
  // `clamscan --version` prints e.g. "ClamAV 1.4.2/27500/Tue Dec  2 10:00:00 2026"
  const match =
    /^ClamAV (\d+\.\d+\.\d+(?:[-.][A-Za-z0-9]+)?)\/(\d+)\/(.+?)\s*$/m.exec(output);
  if (!match) throw Error("SCANNER_VERSION_INVALID");
  const timestamp = Date.parse(match[3].trim());
  if (
    Number(match[2]) < 1 ||
    !definitionsAcceptable(timestamp, Number(match[2]), publishedDaily, now)
  )
    throw Error("SCANNER_DEFINITIONS_STALE");
  return {
    engineVersion: `ClamAV ${match[1]}`,
    signatureVersion: match[2],
    signatureUpdatedAt: new Date(timestamp).toISOString(),
  };
}

export function parseClamscanVerdict(
  exitCode: number | null,
  stdout: string,
): ScanVerdict {
  // clamscan exit codes: 0 = clean, 1 = virus found, 2 = error.
  if (exitCode === 0 && /(^|\n)stdin: OK\s*$/.test(stdout.trim()))
    return { verdict: "CLEAN", reasonCode: "OK" };
  if (exitCode === 1 && /stdin: .+ FOUND/.test(stdout))
    return {
      verdict: "REJECTED",
      reasonCode: /Heuristics\.Limits\./.test(stdout)
        ? "SCAN_LIMIT"
        : "UNSAFE_FILE",
    };
  if (/size limit exceeded/i.test(stdout))
    return { verdict: "ERROR", reasonCode: "SCAN_LIMIT" };
  return { verdict: "ERROR", reasonCode: "SCAN_FAILED" };
}

export class ClamscanEngine implements ScanEngine {
  readonly workerId = "server-clamav";
  readonly label: string;
  constructor(
    private readonly binary: string,
    private readonly timeoutMs = 90_000,
  ) {
    this.label = `clamscan binary ${binary}`;
  }
  private run(
    args: string[],
    input?: Buffer,
  ): Promise<{ code: number | null; stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      // No shell: the binary path and fixed flags only; bytes go to stdin,
      // never to a file path, so uploads cannot influence the command line.
      const child = spawn(this.binary, args, {
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });
      const out: Buffer[] = [],
        err: Buffer[] = [];
      let outLen = 0,
        settled = false;
      const done = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn();
      };
      const timer = setTimeout(
        () =>
          done(() => {
            child.kill("SIGKILL");
            reject(new Error("SCANNER_TIMEOUT"));
          }),
        this.timeoutMs,
      );
      child.once("error", () =>
        done(() => reject(new Error("SCANNER_UNAVAILABLE"))),
      );
      child.stdout.on("data", (c: Buffer) => {
        outLen += c.length;
        if (outLen > 65_536) {
          child.kill("SIGKILL");
          done(() => reject(new Error("SCANNER_REPLY_INVALID")));
          return;
        }
        out.push(c);
      });
      child.stderr.on("data", (c: Buffer) => {
        if (Buffer.concat(err).length < 65_536) err.push(c);
      });
      child.once("close", (code) =>
        done(() =>
          resolve({
            code,
            stdout: Buffer.concat(out).toString("utf8"),
            stderr: Buffer.concat(err).toString("utf8"),
          }),
        ),
      );
      if (input) child.stdin.end(input);
      else child.stdin.end();
    });
  }
  async identity(): Promise<EngineIdentity> {
    const { code, stdout } = await this.run(["--version"]);
    if (code !== 0) throw Error("SCANNER_UNAVAILABLE");
    try {
      return parseClamscanVersion(stdout);
    } catch (error) {
      if ((error as Error).message !== "SCANNER_DEFINITIONS_STALE")
        throw error;
      return parseClamscanVersion(
        stdout,
        Date.now(),
        await publishedDailyVersion(),
      );
    }
  }
  async verify(): Promise<EngineIdentity> {
    const identity = await this.identity();
    const clean = await this.scan(cleanProbe, "text/plain");
    const test = await this.scan(antivirusTestBytes(), "text/plain");
    if (clean.verdict !== "CLEAN" || test.verdict !== "REJECTED")
      throw Error("SCANNER_SELF_TEST_FAILED");
    return identity;
  }
  async scan(bytes: Buffer, mimeType: string): Promise<ScanVerdict> {
    void mimeType; // clamscan inspects content itself; mime not needed
    if (bytes.length === 0 || bytes.length > maxBytes)
      return { verdict: "ERROR", reasonCode: "SCAN_LIMIT" };
    try {
      const { code, stdout } = await this.run(
        ["--no-summary", "--stdout", "-"],
        bytes,
      );
      return parseClamscanVerdict(code, stdout);
    } catch {
      return { verdict: "ERROR", reasonCode: "SCANNER_UNAVAILABLE" };
    }
  }
}

/** Probe for a usable ClamAV on this host: env override, sockets, TCP, binary. */
export async function detectClamavEngine(
  env: NodeJS.ProcessEnv = process.env,
): Promise<ScanEngine | null> {
  const candidates: ClamdEndpoint[] = [];
  if (env.CLAMD_SOCKET) candidates.push({ kind: "socket", path: env.CLAMD_SOCKET });
  for (const path of CLAMD_SOCKET_CANDIDATES)
    if (fs.existsSync(path)) candidates.push({ kind: "socket", path });
  const port = Number(env.CLAMD_PORT ?? 3310);
  if (Number.isInteger(port) && port >= 1 && port <= 65535)
    candidates.push({ kind: "tcp", host: "127.0.0.1", port });
  for (const endpoint of candidates) {
    const engine = new ClamdEngine(endpoint, 5_000);
    try {
      await engine.identity();
      return new ClamdEngine(endpoint);
    } catch {
      // Not this endpoint; try the next. A stale/broken daemon must not
      // mask a working binary, and vice versa.
    }
  }
  const binary = env.CLAMSCAN_BIN ?? "clamscan";
  const engine = new ClamscanEngine(binary);
  try {
    await engine.identity();
    return engine;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Cloud AV API (env-configured; fail-closed)                          */
/* ------------------------------------------------------------------ */

export function validateScannerApiUrl(value: string): string {
  const url = new URL(value);
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (url.username || url.password || url.hash)
    throw Error("SCANNER_API_URL_INVALID");
  if (url.protocol !== "https:" && !(loopback && url.protocol === "http:"))
    throw Error("SCANNER_API_URL_INVALID");
  return url.toString();
}

export function parseApiVerdict(body: unknown): ScanVerdict {
  if (body && typeof body === "object") {
    const b = body as Record<string, unknown>;
    if (b.verdict === "CLEAN" && b.reasonCode === "OK")
      return { verdict: "CLEAN", reasonCode: "OK" };
    if (b.verdict === "REJECTED")
      return {
        verdict: "REJECTED",
        reasonCode:
          b.reasonCode === "SCAN_LIMIT" || b.reasonCode === "UNSUPPORTED_FILE"
            ? b.reasonCode
            : "UNSAFE_FILE",
      };
    if (b.verdict === "ERROR")
      return { verdict: "ERROR", reasonCode: "SCAN_FAILED" };
    if (b.clean === true) return { verdict: "CLEAN", reasonCode: "OK" };
    if (b.clean === false)
      return { verdict: "REJECTED", reasonCode: "UNSAFE_FILE" };
    if (b.status === "clean") return { verdict: "CLEAN", reasonCode: "OK" };
    if (b.status === "infected" || b.status === "malicious")
      return { verdict: "REJECTED", reasonCode: "UNSAFE_FILE" };
  }
  return { verdict: "ERROR", reasonCode: "SCAN_FAILED" };
}

/**
 * Generic HTTPS AV API engine. Contract: POST the raw file bytes with
 * Content-Type set to the file's MIME type and `Authorization: Bearer
 * <SCANNER_API_KEY>`; the service answers JSON in one of the shapes
 * parseApiVerdict accepts, optionally with an
 * `x-scanner-signature-version` response header recorded as the
 * signature version. Any transport/parse failure is an ERROR verdict.
 *
 * PRIVACY: in this mode citizens' private documents are sent to the
 * configured third-party service. Only point it at a service whose
 * data-retention terms the owner has accepted. Never use a service
 * that shares submitted samples publicly.
 */
export class ApiEngine implements ScanEngine {
  readonly workerId = "server-api";
  readonly label: string;
  private readonly url: string;
  constructor(
    url: string,
    private readonly apiKey: string,
    private readonly timeoutMs = 30_000,
  ) {
    this.url = validateScannerApiUrl(url);
    this.label = `cloud AV API ${new URL(this.url).host}`;
  }
  async identity(): Promise<EngineIdentity> {
    // A live API has no local signature database to age; the identity
    // records the service as the engine with a current timestamp. The
    // scan-event audit trail keeps this distinguishable from ClamAV.
    return {
      engineVersion: "cloud-av-api 1",
      signatureVersion: "api-1",
      signatureUpdatedAt: new Date().toISOString(),
    };
  }
  async verify(): Promise<EngineIdentity> {
    const identity = await this.identity();
    const clean = await this.scan(cleanProbe, "text/plain");
    const test = await this.scan(antivirusTestBytes(), "text/plain");
    if (clean.verdict !== "CLEAN" || test.verdict !== "REJECTED")
      throw Error("SCANNER_SELF_TEST_FAILED");
    return identity;
  }
  async scan(bytes: Buffer, mimeType: string): Promise<ScanVerdict> {
    if (bytes.length === 0 || bytes.length > maxBytes)
      return { verdict: "ERROR", reasonCode: "SCAN_LIMIT" };
    try {
      const response = await fetch(this.url, {
        method: "POST",
        redirect: "error",
        credentials: "omit",
        signal: AbortSignal.timeout(this.timeoutMs),
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": mimeType,
          Accept: "application/json",
        },
        body: new Uint8Array(bytes),
      });
      if (response.status !== 200) throw Error("SCANNER_API_STATUS");
      const text = await response.text();
      if (text.length > 65_536) throw Error("SCANNER_API_OVERSIZED");
      return parseApiVerdict(JSON.parse(text));
    } catch {
      return { verdict: "ERROR", reasonCode: "SCANNER_UNAVAILABLE" };
    }
  }
}

/* ------------------------------------------------------------------ */
/* Strict in-app fallback (content validation — NOT an AV scan)        */
/* ------------------------------------------------------------------ */

export const STRICT_RULES_VERSION = "strict-rules-1";

/**
 * Pure content validation mirroring the upload-time rules in
 * attachments.ts decodeUpload (magic bytes + end markers + size), plus
 * PDF active-content rejection. Compressed PDF streams can hide the
 * rejected tokens, so this is a heuristic gate, not malware detection:
 * it only ever runs when the owner explicitly enables it, and every
 * verdict is recorded with the strict-fallback engine identity.
 */
export function strictValidate(bytes: Buffer, mimeType: string): ScanVerdict {
  if (bytes.length < 8 || bytes.length > maxBytes)
    return { verdict: "REJECTED", reasonCode: "UNSUPPORTED_FILE" };
  if (bytes.includes(antivirusTestBytes()))
    return { verdict: "REJECTED", reasonCode: "UNSAFE_FILE" };
  if (mimeType === "application/pdf") {
    const valid =
      bytes.subarray(0, 5).toString() === "%PDF-" &&
      bytes.subarray(-1024).includes(Buffer.from("%%EOF"));
    if (!valid) return { verdict: "REJECTED", reasonCode: "UNSUPPORTED_FILE" };
    const text = bytes.toString("latin1");
    const activeContent =
      /\/(JavaScript|JS|EmbeddedFile|Launch|OpenAction|RichMedia|XFA)\b/.test(text) ||
      /\/AA\s*<</.test(text);
    if (activeContent)
      return { verdict: "REJECTED", reasonCode: "UNSAFE_FILE" };
    return { verdict: "CLEAN", reasonCode: "OK" };
  }
  if (mimeType === "image/png") {
    const valid =
      bytes.length >= 45 &&
      bytes
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
      bytes.subarray(12, 16).toString() === "IHDR" &&
      bytes.subarray(-8, -4).toString() === "IEND";
    return valid
      ? { verdict: "CLEAN", reasonCode: "OK" }
      : { verdict: "REJECTED", reasonCode: "UNSUPPORTED_FILE" };
  }
  if (mimeType === "image/jpeg" || mimeType === "image/jpg") {
    const valid =
      bytes[0] === 255 &&
      bytes[1] === 216 &&
      bytes[2] === 255 &&
      bytes
        .subarray(Math.max(3, bytes.length - 64))
        .includes(Buffer.from([0xff, 0xd9]));
    return valid
      ? { verdict: "CLEAN", reasonCode: "OK" }
      : { verdict: "REJECTED", reasonCode: "UNSUPPORTED_FILE" };
  }
  return { verdict: "REJECTED", reasonCode: "UNSUPPORTED_FILE" };
}

export class StrictFallbackEngine implements ScanEngine {
  readonly workerId = "server-strict";
  readonly label = "strict-fallback (content validation, not an AV scan)";
  async identity(): Promise<EngineIdentity> {
    // The "signatures" are the validation rules compiled into this
    // build; the timestamp is claim time so the shared freshness rule
    // (48 h) is satisfied by construction and the rules version is
    // what an auditor checks in the scan-event trail.
    return {
      engineVersion: "strict-fallback 1",
      signatureVersion: STRICT_RULES_VERSION,
      signatureUpdatedAt: new Date().toISOString(),
    };
  }
  async verify(): Promise<EngineIdentity> {
    const identity = await this.identity();
    const pdf = Buffer.from("%PDF-1.7\nstrict fallback readiness fixture\n%%EOF\n");
    if ((await this.scan(pdf, "application/pdf")).verdict !== "CLEAN")
      throw Error("SCANNER_SELF_TEST_FAILED");
    if (
      (await this.scan(antivirusTestBytes(), "application/pdf")).verdict !==
      "REJECTED"
    )
      throw Error("SCANNER_SELF_TEST_FAILED");
    return identity;
  }
  async scan(bytes: Buffer, mimeType: string): Promise<ScanVerdict> {
    return strictValidate(bytes, mimeType);
  }
}

/* ------------------------------------------------------------------ */
/* Mode resolution                                                     */
/* ------------------------------------------------------------------ */

export type ScannerMode = "off" | "auto" | "clamav" | "api" | "strict-fallback";

export function scannerMode(env: NodeJS.ProcessEnv = process.env): ScannerMode {
  const raw = (env.ATTACHMENT_SCANNER_MODE ?? "off").trim().toLowerCase();
  return (["off", "auto", "clamav", "api", "strict-fallback"].includes(raw)
    ? raw
    : "off") as ScannerMode;
}

/**
 * Resolve the configured server-side engine, or null when no server
 * scanner should run (mode off, or the configured engine is absent —
 * uploads then stay quarantined, fail-closed). `auto` tries ClamAV,
 * then the cloud API, then strict-fallback only with the explicit
 * ATTACHMENT_SCANNER_ALLOW_STRICT_FALLBACK=true opt-in.
 */
export async function resolveScannerEngine(
  env: NodeJS.ProcessEnv = process.env,
): Promise<ScanEngine | null> {
  const mode = scannerMode(env);
  if (mode === "off") return null;
  if (mode === "strict-fallback") return new StrictFallbackEngine();
  if (mode === "clamav") return detectClamavEngine(env);
  if (mode === "api") {
    if (!env.SCANNER_API_URL || !env.SCANNER_API_KEY) return null;
    try {
      return new ApiEngine(env.SCANNER_API_URL, env.SCANNER_API_KEY);
    } catch {
      return null;
    }
  }
  // auto
  const clamav = await detectClamavEngine(env);
  if (clamav) return clamav;
  if (env.SCANNER_API_URL && env.SCANNER_API_KEY) {
    try {
      return new ApiEngine(env.SCANNER_API_URL, env.SCANNER_API_KEY);
    } catch {
      // fall through to strict opt-in / fail-closed
    }
  }
  if (env.ATTACHMENT_SCANNER_ALLOW_STRICT_FALLBACK === "true")
    return new StrictFallbackEngine();
  return null;
}
