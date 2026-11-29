import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

/**
 * REFMATCH (28 Nov 2026): service 22's guardian consent letter is a
 * required upload (the reference's own), so a test that files service 22
 * needs a real private upload that the scanner has passed. This helper
 * uploads a synthetic PDF and drives the internal scanner API to a CLEAN
 * verdict — the same contract the scanner worker uses (attachments.test.ts).
 * It is a test stand-in for the worker, never a bypass of the scan gate.
 */
const bytes = Buffer.from("%PDF-1.7\nSynthetic consent letter fixture; not a real document\n%%EOF\n");

export function ensureScannerSecret(): string {
  if (!/^[a-f0-9]{64}$/i.test(process.env.ATTACHMENT_SCANNER_SECRET ?? ""))
    process.env.ATTACHMENT_SCANNER_SECRET = randomBytes(32).toString("hex");
  return process.env.ATTACHMENT_SCANNER_SECRET!;
}

export async function cleanAttachment(
  base: string,
  session: { cookie: string; csrf: string },
  citizenId: string,
): Promise<{ attachmentId: string; mimeType: string; byteLength: number }> {
  const secret = ensureScannerSecret();
  const call = async (method: string, path: string, body: unknown, headers: Record<string, string>) => {
    const r = await fetch(`${base}/api/v1${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };
  const uploaded = await call(
    "POST",
    "/attachments",
    { citizenId, mimeType: "application/pdf", base64: bytes.toString("base64") },
    { Cookie: session.cookie, "X-CSRF-Token": session.csrf },
  );
  assert.equal(uploaded.status, 201, JSON.stringify(uploaded.body));
  const identity = {
    workerId: "synthetic-test-worker",
    engineVersion: "ClamAV test",
    signatureVersion: "synthetic-1",
    signatureUpdatedAt: new Date().toISOString(),
  };
  const worker = { Authorization: `Bearer ${secret}` };
  // Scan the queue until our upload is clean (other quarantined test files
  // in the same database are passed clean along the way).
  for (let i = 0; i < 50; i++) {
    const claimed = await call("POST", "/internal/attachment-scans/claim", identity, worker);
    assert.equal(claimed.status, 200, JSON.stringify(claimed.body));
    const job = claimed.body?.job;
    if (!job) break;
    const { workerId: _w, ...versions } = identity;
    const done = await call(
      "POST",
      "/internal/attachment-scans/finish",
      {
        ...versions,
        attachmentId: job.attachmentId,
        tenantId: job.tenantId,
        leaseToken: job.leaseToken,
        sha256: job.sha256,
        verdict: "CLEAN",
        reasonCode: "OK",
      },
      worker,
    );
    assert.equal(done.status, 200, JSON.stringify(done.body));
    if (job.attachmentId === uploaded.body.attachmentId) break;
  }
  return {
    attachmentId: uploaded.body.attachmentId,
    mimeType: uploaded.body.mimeType,
    byteLength: uploaded.body.byteLength,
  };
}
