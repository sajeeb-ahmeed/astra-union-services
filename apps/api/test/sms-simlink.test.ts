import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { app } from "../src/app.js";
import { pool, adminConnectionString } from "../src/db.js";
import { logOtpProvider, otpProviderName, setOtpProvider, simlinkOtpProvider } from "../src/otp.js";
import { sendSmsViaSimlink, simlinkConfigured } from "../src/sms-simlink.js";

/**
 * SIM Link OTP provider (OTP_PROVIDER=simlink): the transport is exercised
 * against a local MOCK of SIM Link's api.php "send" action — no real SMS is
 * ever sent by this suite, and the API key is a per-run random value that
 * must never appear in any error message. The integration test drives the
 * real signup flow (OTP request → code captured by the mock → verify →
 * account created) and the honest-failure flow (gateway rejects → the
 * citizen gets 503 OTP_DELIVERY_FAILED, never a false "code sent").
 */
const db = new pg.Pool({ connectionString: adminConnectionString });
const password = randomBytes(12).toString("base64url");
const testKey = randomBytes(16).toString("base64url");
const run = randomUUID().slice(0, 8);

type Behaviour = "ok" | "reject401" | "rate429" | "okFalse200" | "malformed" | "hang";
let behaviour: Behaviour = "ok";
const received: { headers: Record<string, unknown>; body: any }[] = [];
let mock: Server;
let mockUrl: string;
let server: ReturnType<typeof app.listen>, base: string, tenantId: string;

const savedEnv: Record<string, string | undefined> = {};
function setEnv(name: string, value: string | undefined) {
  if (!(name in savedEnv)) savedEnv[name] = process.env[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

async function request(method: string, pathName: string, data?: unknown) {
  const response = await fetch(`${base}/api/v1${pathName}`, {
    method,
    headers: data === undefined ? {} : { "Content-Type": "application/json" },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  return { status: response.status, body: await response.json() };
}
const tail = String(Date.now()).slice(-8);
let counter = 0;
const freshMobile = () => `016${String(Number(tail) + ++counter).padStart(8, "0").slice(-8)}`;
function citizen(extra: Record<string, unknown>) {
  const n = ++counter;
  return {
    email: `simlink-${run}-${n}@simlink.synthetic.test`,
    password,
    displayName: "Synthetic SIM Link Citizen",
    tenantId,
    nameBn: "পরীক্ষা নাগরিক",
    nameEn: "Synthetic SIM Link Citizen",
    dateOfBirth: "2000-01-01",
    addressBn: "পরীক্ষা ঠিকানা",
    addressEn: "Synthetic address",
    ...extra,
  };
}
const lastMockMessage = () => received[received.length - 1]?.body?.message as string;
const codeFrom = (message: string) => message.match(/\b(\d{6})\b/)![1];

before(async () => {
  mock = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c as Buffer));
    req.on("end", () => {
      let body: any = null;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        body = null;
      }
      received.push({ headers: req.headers, body });
      const json = (status: number, payload: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      };
      switch (behaviour) {
        case "ok":
          json(200, { ok: true, campaign_id: 1, message_id: received.length, status: "queued" });
          break;
        case "reject401":
          json(401, { ok: false, error: "Invalid or revoked API key" });
          break;
        case "rate429":
          json(429, { ok: false, error: "Rate limit: max 100 API sends per tenant per hour" });
          break;
        case "okFalse200":
          json(200, { ok: false, error: "This customer opted out (STOP) and cannot be messaged" });
          break;
        case "malformed":
          res.writeHead(200, { "Content-Type": "text/html" });
          res.end("<html>not json</html>");
          break;
        case "hang":
          // Never answer: the client's timeout must fire.
          break;
      }
    });
  });
  await new Promise<void>((resolve) => mock.listen(0, "127.0.0.1", resolve));
  mockUrl = `http://127.0.0.1:${(mock.address() as any).port}/api.php`;
  setEnv("SIMLINK_API_URL", mockUrl);
  setEnv("SIMLINK_API_KEY", testKey);
  setEnv("SIMLINK_TIMEOUT_MS", undefined);

  setOtpProvider(simlinkOtpProvider);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
  tenantId = (
    await db.query(
      "WITH created AS (INSERT INTO tenants(slug,name_bn,name_en) VALUES($1,'পরীক্ষা অফিস','Synthetic SIM Link office') RETURNING id) INSERT INTO tenant_wallets(tenant_id) SELECT id FROM created RETURNING tenant_id AS id",
      [`simlink-${run}`],
    )
  ).rows[0].id;
});
after(async () => {
  setOtpProvider(logOtpProvider);
  for (const [name, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await new Promise<void>((resolve) => mock.close(() => resolve()));
  await pool.end();
  await db.end();
});

test("SIM Link transport: an ok:true answer is accepted and the request shape matches api.php", async () => {
  behaviour = "ok";
  const beforeCount = received.length;
  await sendSmsViaSimlink("01700000001", "test message");
  assert.equal(received.length, beforeCount + 1);
  const sent = received[received.length - 1];
  assert.equal(sent.headers["x-api-key"], testKey);
  assert.deepEqual(sent.body, { action: "send", phone: "01700000001", message: "test message", consent: 1 });
});

test("SIM Link transport: rejection, rate-limit, ok:false and malformed bodies all throw — never fake success", async () => {
  const cases: { b: Behaviour; code: string }[] = [
    { b: "reject401", code: "SIMLINK_REJECTED" },
    { b: "rate429", code: "SIMLINK_REJECTED" },
    { b: "okFalse200", code: "SIMLINK_REJECTED" },
    { b: "malformed", code: "SIMLINK_REJECTED" },
  ];
  for (const { b, code } of cases) {
    behaviour = b;
    await assert.rejects(
      () => sendSmsViaSimlink("01700000002", "test message"),
      (error: any) => {
        assert.equal(error.code, code, `${b} should throw ${code}`);
        assert.ok(!String(error.message).includes(testKey), "the API key must never appear in an error");
        assert.ok(!String(error.message).includes("test message"), "the message body must never appear in an error");
        return true;
      },
    );
  }
  behaviour = "ok";
});

test("SIM Link transport: a hanging gateway times out and an unreachable one fails — both throw", async () => {
  behaviour = "hang";
  setEnv("SIMLINK_TIMEOUT_MS", "250");
  const started = Date.now();
  await assert.rejects(
    () => sendSmsViaSimlink("01700000003", "test message"),
    (error: any) => error.code === "SIMLINK_UNAVAILABLE",
  );
  assert.ok(Date.now() - started < 5_000, "the configured timeout must fire promptly");
  setEnv("SIMLINK_TIMEOUT_MS", undefined);
  behaviour = "ok";

  // Connection refused: bind a throwaway server, take its port, close it.
  const dead = createServer();
  await new Promise<void>((resolve) => dead.listen(0, "127.0.0.1", resolve));
  const deadPort = (dead.address() as any).port;
  await new Promise<void>((resolve) => dead.close(() => resolve()));
  setEnv("SIMLINK_API_URL", `http://127.0.0.1:${deadPort}/api.php`);
  await assert.rejects(
    () => sendSmsViaSimlink("01700000004", "test message"),
    (error: any) => error.code === "SIMLINK_UNAVAILABLE",
  );
  setEnv("SIMLINK_API_URL", mockUrl);
});

test("SIM Link transport: unconfigured env reports unavailable and refuses to send", async () => {
  setEnv("SIMLINK_API_KEY", undefined);
  assert.equal(simlinkConfigured(), false);
  await assert.rejects(
    () => sendSmsViaSimlink("01700000005", "test message"),
    (error: any) => error.code === "SIMLINK_NOT_CONFIGURED",
  );
  setEnv("SIMLINK_API_KEY", testKey);
  assert.equal(simlinkConfigured(), true);
});

test("SIM Link OTP E2E (mock): signup code goes through the gateway, verifies, and creates the account", async () => {
  behaviour = "ok";
  assert.equal(otpProviderName(), "simlink");
  assert.equal((await request("GET", "/auth/otp/status")).body.available, true);
  const mobile = freshMobile();
  const sentCode = await request("POST", "/auth/otp/signup", { mobile });
  assert.equal(sentCode.status, 202, JSON.stringify(sentCode.body));
  const message = lastMockMessage();
  assert.ok(message.includes("DigitalUnion"), "the OTP text went to the gateway");
  const code = codeFrom(message);
  assert.ok(!JSON.stringify(sentCode.body).includes(code), "the code is never in the API response");
  const verified = await request("POST", "/auth/otp/verify", { challengeToken: sentCode.body.challengeToken, code });
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  const created = await request("POST", "/auth/signup", citizen({ mobile, otpToken: sentCode.body.challengeToken }));
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const signIn = await request("POST", "/auth/login", { identifierType: "mobile", identifier: mobile, password });
  assert.equal(signIn.status, 200, "the verified mobile is a sign-in identifier");

  // Evidence for the build report (code redacted; this is a mock-sent test code).
  const evidenceDir = path.resolve(process.cwd(), "../../simlink-otp");
  fs.mkdirSync(evidenceDir, { recursive: true });
  fs.writeFileSync(
    path.join(evidenceDir, "e2e-evidence.json"),
    JSON.stringify(
      {
        at: new Date().toISOString(),
        mock: "local SIM Link api.php mock (no real SMS)",
        steps: [
          { step: "GET /auth/otp/status", status: 200, available: true, provider: "simlink" },
          { step: "POST /auth/otp/signup", status: sentCode.status, challengeTokenIssued: true },
          { step: "mock received gateway send", phone: mobile, messageIncludesCode: true, code: "******" },
          { step: "POST /auth/otp/verify", status: verified.status },
          { step: "POST /auth/signup (account created)", status: created.status },
          { step: "POST /auth/login by mobile", status: signIn.status },
        ],
      },
      null,
      2,
    ),
  );
});

test("SIM Link OTP E2E (mock): a gateway rejection answers 503 OTP_DELIVERY_FAILED — never a false 'code sent'", async () => {
  behaviour = "reject401";
  try {
    const r = await request("POST", "/auth/otp/signup", { mobile: freshMobile() });
    assert.equal(r.status, 503, JSON.stringify(r.body));
    assert.equal(r.body.error.code, "OTP_DELIVERY_FAILED");
    assert.ok(!("challengeToken" in r.body), "no challenge is handed out for an undelivered code");
  } finally {
    behaviour = "ok";
  }
});
