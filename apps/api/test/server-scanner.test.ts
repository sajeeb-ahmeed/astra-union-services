import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import http from "node:http";
import { spawnSync } from "node:child_process";
import pg from "pg";

/**
 * Server-side attachment scanner (scanner-server work, 5 Dec 2026).
 *
 * Unit leg: every engine (clamd TCP + Unix socket, clamscan binary,
 * cloud API, strict-fallback) against local fakes — no real malware,
 * only the standard EICAR test string generated in memory.
 *
 * Integration leg: a dedicated database (same isolation pattern as
 * attachments.test.ts) proves the full server-side path end to end —
 * quarantined upload → in-process scan → CLEAN → the submit gate
 * (validateAttachmentReferences with requireClean) passes — and that
 * an unavailable engine leaves the file quarantined with no claim
 * consumed (fail-closed).
 */

const runtime = fs.existsSync(".runtime/postgres.json")
  ? JSON.parse(fs.readFileSync(".runtime/postgres.json", "utf8"))
  : {};
const sourceAdmin = process.env.DATABASE_ADMIN_URL ?? runtime.adminUrl;
const sourceApp = process.env.DATABASE_URL ?? runtime.appUrl;
const sourceUrl = new URL(sourceAdmin);
assert.ok(
  ["127.0.0.1", "localhost", "[::1]"].includes(sourceUrl.hostname),
  "Server-scanner tests require a loopback test database",
);
const databaseName = `astra_scanner_test_${randomBytes(8).toString("hex")}`;
const manager = new pg.Pool({ connectionString: sourceAdmin });
await manager.query(`CREATE DATABASE ${databaseName}`);
sourceUrl.pathname = `/${databaseName}`;
const appUrl = new URL(sourceApp);
appUrl.pathname = `/${databaseName}`;
process.env.DATABASE_ADMIN_URL = sourceUrl.toString();
process.env.DATABASE_URL = appUrl.toString();
try {
  for (const script of ["scripts/migrate.ts", "scripts/seed.ts"]) {
    const result = spawnSync(process.execPath, ["--import", "tsx", script], {
      env: process.env,
      encoding: "utf8",
    });
    assert.equal(
      result.status,
      0,
      `Isolated scanner fixture setup failed: ${result.stderr}`,
    );
  }
} catch (error) {
  await manager.query(`DROP DATABASE ${databaseName}`);
  await manager.end();
  throw error;
}
const { pool, adminConnectionString, transaction } = await import("../src/db.js");
const { validateAttachmentReferences } = await import("../src/attachments.js");
const engines = await import("../src/scanner-engines.js");
const serverScanner = await import("../src/server-scanner.js");
const {
  ClamdEngine,
  ClamscanEngine,
  ApiEngine,
  StrictFallbackEngine,
  antivirusTestBytes,
  strictValidate,
  parseApiVerdict,
  validateScannerApiUrl,
  resolveScannerEngine,
  scannerMode,
} = engines;
const { scanNextAttachment, startServerScanner, stopServerScanner, serverScannerStatus } =
  serverScanner;

const db = new pg.Pool({ connectionString: adminConnectionString });
const run = randomBytes(6).toString("hex");
const tenantId = `00000000-0000-4000-8000-${run}`;
let citizenId: string;
let uploaderId: string;

const cleanPdf = Buffer.from(
  "%PDF-1.7\nSynthetic scanner-server fixture; not a real document\n%%EOF\n",
);
const eicarPdf = Buffer.concat([cleanPdf, antivirusTestBytes()]);
const jsPdf = Buffer.from(
  "%PDF-1.7\n1 0 obj<</OpenAction<</S/JavaScript/JS(app.alert(1))>>>>endobj\n%%EOF\n",
);
const cleanPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const cleanJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 0xff, 0xd9]);

/* ---------------- fake clamd daemon (TCP or Unix socket) ---------------- */

type DaemonReply = (command: string, bytes: Buffer) => string | null;
// Real clamd reports one fixed database timestamp until a reload; the
// fake must do the same or identity comparisons see a "change" per call.
const daemonSignatureTime = new Date();
function versionReply(date = daemonSignatureTime, signature = "27000") {
  return `ClamAV 1.4.6/${signature}/${date.toISOString()}| COMMANDS: PING VERSIONCOMMANDS INSTREAM`;
}
function healthyReply(cmd: string, bytes: Buffer): string {
  if (cmd === "zPING") return "PONG";
  if (cmd === "zVERSIONCOMMANDS") return versionReply();
  return bytes.includes(antivirusTestBytes())
    ? "stream: Win.Test.EICAR_HDB-1 FOUND"
    : "stream: OK";
}
async function daemon(reply: DaemonReply, socketPath?: string) {
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    let buffer = Buffer.alloc(0),
      cmd = "",
      done = false;
    const parts: Buffer[] = [];
    socket.on("data", (data) => {
      if (done) return;
      buffer = Buffer.concat([buffer, data]);
      if (!cmd) {
        const i = buffer.indexOf(0);
        if (i < 0) return;
        cmd = buffer.subarray(0, i).toString();
        buffer = buffer.subarray(i + 1);
      }
      if (cmd === "zINSTREAM") {
        while (buffer.length >= 4) {
          const length = buffer.readUInt32BE(0);
          if (buffer.length < length + 4) return;
          parts.push(buffer.subarray(4, length + 4));
          buffer = buffer.subarray(length + 4);
          if (length === 0) {
            done = true;
            break;
          }
        }
        if (!done) return;
      } else done = true;
      const response = reply(cmd, Buffer.concat(parts));
      if (response !== null) socket.end(Buffer.from(response + "\0"));
    });
  });
  await new Promise<void>((r) =>
    socketPath ? server.listen(socketPath, r) : server.listen(0, "127.0.0.1", r),
  );
  return {
    port: socketPath ? 0 : (server.address() as net.AddressInfo).port,
    close: async () => {
      for (const s of sockets) s.destroy();
      await new Promise<void>((r) => server.close(() => r()));
      if (socketPath) fs.rmSync(socketPath, { force: true });
    },
  };
}

/* ---------------- fake clamscan binary ---------------- */

function fakeClamscan(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fake-clamscan-"));
  const file = path.join(dir, "clamscan");
  const script = `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args.includes("--version")) {
  console.log("ClamAV 1.4.2/27000/" + new Date().toUTCString().replace(" GMT", ""));
  process.exit(0);
}
const chunks = [];
process.stdin.on("data", (c) => chunks.push(c));
process.stdin.on("end", () => {
  const input = Buffer.concat(chunks).toString("latin1");
  if (input.includes("FORCE-ERROR")) { console.error("simulated failure"); process.exit(2); }
  if (input.includes("EICAR-STANDARD-ANTIVIRUS-TEST-FILE")) {
    console.log("stdin: Win.Test.EICAR_HDB-1 FOUND");
    process.exit(1);
  }
  console.log("stdin: OK");
  process.exit(0);
});
`;
  fs.writeFileSync(file, script, { mode: 0o755 });
  return file;
}

/* ---------------- fake cloud AV API ---------------- */

async function apiStub() {
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks);
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/garbage") return res.end("not json");
    if (req.url === "/fail") {
      res.statusCode = 500;
      return res.end("{}");
    }
    if (body.includes(antivirusTestBytes()))
      return res.end(JSON.stringify({ verdict: "REJECTED", reasonCode: "UNSAFE_FILE" }));
    return res.end(JSON.stringify({ verdict: "CLEAN", reasonCode: "OK" }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as net.AddressInfo).port;
  return {
    origin: `http://127.0.0.1:${port}`,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}

/* ---------------- unit tests: clamd engine ---------------- */

test("SS-01 clamd engine (TCP): identity, self-test, clean and EICAR verdicts", async () => {
  const d = await daemon(healthyReply);
  try {
    const engine = new ClamdEngine({ kind: "tcp", host: "127.0.0.1", port: d.port });
    const identity = await engine.verify();
    assert.equal(identity.engineVersion, "ClamAV 1.4.6");
    assert.equal(identity.signatureVersion, "27000");
    assert.deepEqual(await engine.scan(cleanPdf, "application/pdf"), {
      verdict: "CLEAN",
      reasonCode: "OK",
    });
    assert.deepEqual(await engine.scan(eicarPdf, "application/pdf"), {
      verdict: "REJECTED",
      reasonCode: "UNSAFE_FILE",
    });
  } finally {
    await d.close();
  }
});

test("SS-02 clamd engine (Unix socket): same protocol over a socket path", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fake-clamd-"));
  const socketPath = path.join(dir, "clamd.sock");
  const d = await daemon(healthyReply, socketPath);
  try {
    const engine = new ClamdEngine({ kind: "socket", path: socketPath });
    await engine.verify();
    assert.equal((await engine.scan(cleanPdf, "application/pdf")).verdict, "CLEAN");
  } finally {
    await d.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("SS-03 clamd engine fails closed: stale definitions and dead daemon", async () => {
  const stale = await daemon((cmd, bytes) =>
    cmd === "zVERSIONCOMMANDS"
      ? versionReply(new Date(Date.now() - 49 * 3600_000))
      : healthyReply(cmd, bytes),
  );
  try {
    const engine = new ClamdEngine({ kind: "tcp", host: "127.0.0.1", port: stale.port });
    await assert.rejects(engine.identity(), /SCANNER_DEFINITIONS_STALE/);
  } finally {
    await stale.close();
  }
  const dead = new ClamdEngine({ kind: "tcp", host: "127.0.0.1", port: 1 }, 500);
  await assert.rejects(dead.identity());
  assert.deepEqual(await dead.scan(cleanPdf, "application/pdf"), {
    verdict: "ERROR",
    reasonCode: "SCANNER_UNAVAILABLE",
  });
});

/* ---------------- unit tests: clamscan binary ---------------- */

test("SS-04 clamscan engine: version identity, exit-code verdicts", async () => {
  const engine = new ClamscanEngine(fakeClamscan());
  const identity = await engine.verify();
  assert.equal(identity.engineVersion, "ClamAV 1.4.2");
  assert.equal(identity.signatureVersion, "27000");
  assert.equal((await engine.scan(cleanPdf, "application/pdf")).verdict, "CLEAN");
  assert.deepEqual(await engine.scan(eicarPdf, "application/pdf"), {
    verdict: "REJECTED",
    reasonCode: "UNSAFE_FILE",
  });
  assert.deepEqual(await engine.scan(Buffer.from("FORCE-ERROR"), "application/pdf"), {
    verdict: "ERROR",
    reasonCode: "SCAN_FAILED",
  });
  const missing = new ClamscanEngine("/nonexistent/clamscan", 2_000);
  await assert.rejects(missing.identity());
  assert.equal(
    (await missing.scan(cleanPdf, "application/pdf")).reasonCode,
    "SCANNER_UNAVAILABLE",
  );
});

/* ---------------- unit tests: cloud API engine ---------------- */

test("SS-05 api engine: verdicts, fail-closed parsing, URL rules", async () => {
  const stub = await apiStub();
  try {
    const engine = new ApiEngine(`${stub.origin}/scan`, "test-key");
    await engine.verify();
    assert.equal((await engine.scan(cleanPdf, "application/pdf")).verdict, "CLEAN");
    assert.equal((await engine.scan(eicarPdf, "application/pdf")).verdict, "REJECTED");
    const garbage = new ApiEngine(`${stub.origin}/garbage`, "test-key");
    assert.equal(
      (await garbage.scan(cleanPdf, "application/pdf")).reasonCode,
      "SCANNER_UNAVAILABLE",
    );
    const failing = new ApiEngine(`${stub.origin}/fail`, "test-key");
    assert.equal(
      (await failing.scan(cleanPdf, "application/pdf")).reasonCode,
      "SCANNER_UNAVAILABLE",
    );
  } finally {
    await stub.close();
  }
  assert.throws(() => validateScannerApiUrl("http://av.example.com/scan"));
  assert.throws(() => validateScannerApiUrl("https://user:pass@av.example.com/scan"));
  assert.equal(
    validateScannerApiUrl("https://av.example.com/scan"),
    "https://av.example.com/scan",
  );
  assert.deepEqual(parseApiVerdict({ clean: true }), { verdict: "CLEAN", reasonCode: "OK" });
  assert.deepEqual(parseApiVerdict({ status: "infected" }), {
    verdict: "REJECTED",
    reasonCode: "UNSAFE_FILE",
  });
  assert.equal(parseApiVerdict({ whatever: 1 }).verdict, "ERROR");
  assert.equal(parseApiVerdict(null).verdict, "ERROR");
});

/* ---------------- unit tests: strict fallback ---------------- */

test("SS-06 strict fallback: structural validation, active-content rejection, labelled identity", async () => {
  assert.deepEqual(strictValidate(cleanPdf, "application/pdf"), {
    verdict: "CLEAN",
    reasonCode: "OK",
  });
  assert.deepEqual(strictValidate(cleanPng, "image/png"), {
    verdict: "CLEAN",
    reasonCode: "OK",
  });
  assert.deepEqual(strictValidate(cleanJpeg, "image/jpeg"), {
    verdict: "CLEAN",
    reasonCode: "OK",
  });
  assert.deepEqual(strictValidate(jsPdf, "application/pdf"), {
    verdict: "REJECTED",
    reasonCode: "UNSAFE_FILE",
  });
  assert.deepEqual(strictValidate(eicarPdf, "application/pdf"), {
    verdict: "REJECTED",
    reasonCode: "UNSAFE_FILE",
  });
  assert.deepEqual(strictValidate(Buffer.from("not a pdf at all"), "application/pdf"), {
    verdict: "REJECTED",
    reasonCode: "UNSUPPORTED_FILE",
  });
  assert.deepEqual(strictValidate(cleanPdf, "text/html"), {
    verdict: "REJECTED",
    reasonCode: "UNSUPPORTED_FILE",
  });
  const engine = new StrictFallbackEngine();
  const identity = await engine.verify();
  // Identity must satisfy the attachments.ts scannerIdentity schema so
  // claim/finish accept it and the audit trail stays explicit.
  const version = /^[A-Za-z0-9][A-Za-z0-9 ._+:/()-]*$/;
  assert.match(identity.engineVersion, version);
  assert.match(identity.signatureVersion, version);
  assert.equal(identity.signatureVersion, "strict-rules-1");
  assert.match(engine.workerId, /^[A-Za-z0-9][A-Za-z0-9_.-]*$/);
});

/* ---------------- unit tests: mode resolution ---------------- */

test("SS-07 mode resolution: off/auto/clamav/api/strict-fallback", async () => {
  assert.equal(scannerMode({}), "off");
  assert.equal(scannerMode({ ATTACHMENT_SCANNER_MODE: "bogus" }), "off");
  assert.equal(await resolveScannerEngine({}), null);
  assert.equal(
    await resolveScannerEngine({ ATTACHMENT_SCANNER_MODE: "auto", CLAMD_PORT: "1", CLAMSCAN_BIN: "/nonexistent/clamscan" }),
    null,
  );
  const strict = await resolveScannerEngine({
    ATTACHMENT_SCANNER_MODE: "auto",
    CLAMD_PORT: "1",
    CLAMSCAN_BIN: "/nonexistent/clamscan",
    ATTACHMENT_SCANNER_ALLOW_STRICT_FALLBACK: "true",
  });
  assert.ok(strict instanceof StrictFallbackEngine);
  assert.ok(
    (await resolveScannerEngine({ ATTACHMENT_SCANNER_MODE: "strict-fallback" })) instanceof
      StrictFallbackEngine,
  );
  assert.equal(await resolveScannerEngine({ ATTACHMENT_SCANNER_MODE: "api" }), null);
  assert.ok(
    (await resolveScannerEngine({
      ATTACHMENT_SCANNER_MODE: "api",
      SCANNER_API_URL: "https://av.example.com/scan",
      SCANNER_API_KEY: "k",
    })) instanceof ApiEngine,
  );
  const d = await daemon(healthyReply);
  try {
    const clamav = await resolveScannerEngine({
      ATTACHMENT_SCANNER_MODE: "clamav",
      CLAMD_PORT: String(d.port),
    });
    assert.ok(clamav instanceof ClamdEngine);
  } finally {
    await d.close();
  }
});

/* ---------------- integration: submit-unblock end to end ---------------- */

async function insertAttachment(bytes: Buffer, mimeType = "application/pdf") {
  const row = (
    await db.query(
      "INSERT INTO attachments(tenant_id,citizen_id,uploaded_by,mime_type,byte_length,bytes) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,scan_state,scan_attempts",
      [tenantId, citizenId, uploaderId, mimeType, bytes.length, bytes],
    )
  ).rows[0];
  assert.equal(row.scan_state, "QUARANTINED");
  return row.id as string;
}
async function attachmentRow(id: string) {
  return (
    await db.query(
      "SELECT scan_state,scan_attempts,scan_engine_version,scan_signature_version,scan_worker_id,scan_reason FROM attachments WHERE id=$1",
      [id],
    )
  ).rows[0];
}
async function assertSubmitGate(id: string, bytes: Buffer, shouldPass: boolean) {
  const handle = {
    guardian_consent_letter: {
      attachmentId: id,
      mimeType: "application/pdf",
      byteLength: bytes.length,
    },
  };
  const runGate = () =>
    transaction(tenantId, async (client) =>
      validateAttachmentReferences(client, handle, citizenId, true),
    );
  if (shouldPass) await runGate();
  else
    await assert.rejects(runGate(), (error: any) => {
      assert.equal(error.code, "ATTACHMENT_NOT_READY");
      return true;
    });
}

before(async () => {
  await db.query(
    "INSERT INTO tenants(id,slug,name_bn,name_en) VALUES($1,$2,'পরীক্ষা অফিস','Synthetic scanner office')",
    [tenantId, `scanner-${run}`],
  );
  await db.query("INSERT INTO tenant_wallets(tenant_id) VALUES($1)", [tenantId]);
  uploaderId = (
    await db.query(
      "INSERT INTO platform_users(email,display_name,password_hash) VALUES($1,'Synthetic scanner user','x') RETURNING id",
      [`scanner-${run}@scanner.synthetic.test`],
    )
  ).rows[0].id;
  citizenId = (
    await db.query(
      "INSERT INTO citizens(tenant_id,user_id,full_name_bn,full_name_en,date_of_birth,address_bn,address_en,synthetic_reference) VALUES($1,$2,'পরীক্ষা নাগরিক','Synthetic citizen','1995-01-01','পরীক্ষা গ্রাম','Synthetic village',$3) RETURNING id",
      [tenantId, uploaderId, `${run}-scanner`],
    )
  ).rows[0].id;
});
after(async () => {
  stopServerScanner();
  await db.end();
  await pool.end();
  await manager.query(`DROP DATABASE ${databaseName}`);
  await manager.end();
});

test("SS-08 strict-fallback mode: upload → scan → CLEAN → submit gate passes", async () => {
  const id = await insertAttachment(cleanPdf);
  await assertSubmitGate(id, cleanPdf, false);
  const result = await scanNextAttachment(new StrictFallbackEngine());
  assert.deepEqual(result, { state: "CLEAN", attachmentId: id });
  const row = await attachmentRow(id);
  assert.equal(row.scan_state, "CLEAN");
  assert.equal(row.scan_engine_version, "strict-fallback 1");
  assert.equal(row.scan_signature_version, "strict-rules-1");
  assert.equal(row.scan_worker_id, "server-strict");
  await assertSubmitGate(id, cleanPdf, true);
  // The scan-event audit trail names the engine explicitly.
  const events = (
    await db.query(
      "SELECT event,engine_version,signature_version,worker_id FROM attachment_scan_events WHERE attachment_id=$1 ORDER BY created_at,id",
      [id],
    )
  ).rows;
  assert.deepEqual(
    events.map((e: any) => e.event),
    ["CLAIMED", "CLEAN"],
  );
  assert.ok(events.every((e: any) => e.engine_version === "strict-fallback 1"));
});

test("SS-09 clamav mode (fake daemon): clean passes, EICAR rejected, submit gate follows", async () => {
  const d = await daemon(healthyReply);
  try {
    const engine = new ClamdEngine({ kind: "tcp", host: "127.0.0.1", port: d.port });
    const cleanId = await insertAttachment(cleanPdf);
    assert.deepEqual(await scanNextAttachment(engine), {
      state: "CLEAN",
      attachmentId: cleanId,
    });
    await assertSubmitGate(cleanId, cleanPdf, true);
    const badId = await insertAttachment(eicarPdf);
    assert.deepEqual(await scanNextAttachment(engine), {
      state: "REJECTED",
      attachmentId: badId,
    });
    const row = await attachmentRow(badId);
    assert.equal(row.scan_state, "REJECTED");
    assert.equal(row.scan_reason, "UNSAFE_FILE");
    assert.equal(row.scan_engine_version, "ClamAV 1.4.6");
    await assertSubmitGate(badId, eicarPdf, false);
  } finally {
    await d.close();
  }
});

test("SS-10 unavailable engine: no claim consumed, file stays quarantined, submit blocked", async () => {
  const id = await insertAttachment(cleanPdf);
  const dead = new ClamdEngine({ kind: "tcp", host: "127.0.0.1", port: 1 }, 500);
  await assert.rejects(scanNextAttachment(dead));
  const row = await attachmentRow(id);
  assert.equal(row.scan_state, "QUARANTINED");
  assert.equal(row.scan_attempts, 0);
  await assertSubmitGate(id, cleanPdf, false);
  // The same file is still scannable by a working engine afterwards.
  assert.equal(
    (await scanNextAttachment(new StrictFallbackEngine())).state,
    "CLEAN",
  );
  await assertSubmitGate(id, cleanPdf, true);
});

test("SS-11 startServerScanner: off by default; strict mode starts and reports status", async () => {
  const off = await startServerScanner({});
  assert.equal(off.mode, "off");
  assert.equal(off.active, false);
  const on = await startServerScanner({
    ATTACHMENT_SCANNER_MODE: "strict-fallback",
    ATTACHMENT_SCANNER_POLL_MS: "60000",
  });
  assert.equal(on.mode, "strict-fallback");
  assert.equal(on.active, true);
  assert.match(on.engine ?? "", /strict-fallback/);
  assert.equal(serverScannerStatus().active, true);
  stopServerScanner();
  assert.equal(serverScannerStatus().active, false);
});
