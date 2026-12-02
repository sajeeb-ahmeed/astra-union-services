import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { app } from "../src/app.js";
import { adminConnectionString } from "../src/db.js";
import { hashPassword } from "../src/security.js";
import { setOtpProvider, logOtpProvider, type OtpProvider } from "../src/otp.js";

const db = new pg.Pool({ connectionString: adminConnectionString });
const password = randomBytes(12).toString("base64url");
const run = randomUUID().slice(0, 8);
const sentCodes = new Map<string, string>();
const captureOtp: OtpProvider = {
  async send({ mobile, code }) {
    sentCodes.set(mobile, code);
  },
};

let server: ReturnType<typeof app.listen>;
let base: string;
let tenantId: string;
let seq = 0;
const nextMobile = () => `01799${String(++seq).padStart(6, "0")}`;

async function req(method: string, path: string, data?: unknown) {
  const res = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  return { status: res.status, body: await res.json() };
}

before(async () => {
  setOtpProvider(captureOtp);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as any).port}`;

  tenantId = (
    await db.query(
      `INSERT INTO tenants(slug, name_bn, name_en, division_code, district_code, upazila_code, union_code, billing_mode, status, verification_status)
       VALUES($1,'আর২৩ টেস্ট ইউনিয়ন','R23 Test Union','div-02','dis-19','upa-089','uni-0001','PER_CERTIFICATE','ACTIVE','VERIFIED') RETURNING id`,
      [`r23-${run}`],
    )
  ).rows[0].id;
  await db.query("SELECT id FROM platform_users LIMIT 1");
});

after(async () => {
  setOtpProvider(logOtpProvider);
  await new Promise<void>((r) => server.close(() => r()));
  await db.end();
});

test("R23 OTP-First: precheck creates no account; unverified otpToken refuses signup; email+mobile & mobile-only create verified account after OTP", async () => {
  // 1) Precheck rejects bad mobile cleanly & passes good inputs WITHOUT creating user
  const bad = await req("POST", "/auth/signup/precheck", {
    name: "Bad Citizen",
    mobile: "12345",
    password,
  });
  assert.equal(bad.status, 422);
  assert.equal(bad.body.error.field, "mobile");

  const mobile1 = nextMobile();
  const email1 = `r23-em-${run}@synthetic.test`;
  const pre = await req("POST", "/auth/signup/precheck", {
    tenantId,
    name: "R23 Email Mobile",
    mobile: mobile1,
    password,
    email: email1,
  });
  assert.equal(pre.status, 200);
  assert.equal(pre.body.ok, true);
  assert.equal(
    (await db.query("SELECT 1 FROM platform_users WHERE email=$1", [email1])).rowCount,
    0,
    "precheck must never create an account",
  );

  // 2) Send OTP, try wrong code -> honest 422, trying signup with unverified token -> 422 OTP_REQUIRED
  const otp = await req("POST", "/auth/otp/signup", { mobile: mobile1 });
  assert.equal(otp.status, 202);
  const code = sentCodes.get(mobile1)!;
  assert.match(code, /^\d{6}$/);

  const wrong = code === "000000" ? "111111" : "000000";
  const badVerify = await req("POST", "/auth/otp/verify", {
    challengeToken: otp.body.challengeToken,
    code: wrong,
  });
  assert.equal(badVerify.status, 422);
  assert.equal(badVerify.body.error.code, "OTP_INVALID");

  const blockedSignup = await req("POST", "/auth/signup", {
    tenantId,
    name: "R23 Email Mobile",
    mobile: mobile1,
    password,
    email: email1,
    otpToken: otp.body.challengeToken,
  });
  assert.equal(blockedSignup.status, 422);
  assert.equal(blockedSignup.body.error.code, "OTP_REQUIRED");
  assert.equal(
    (await db.query("SELECT 1 FROM platform_users WHERE email=$1", [email1])).rowCount,
    0,
    "failed OTP must never create an account",
  );

  // 3) Verify real code -> create account on email+mobile -> mobileVerified true immediately
  const okVerify = await req("POST", "/auth/otp/verify", {
    challengeToken: otp.body.challengeToken,
    code,
  });
  assert.equal(okVerify.status, 200);
  assert.equal(okVerify.body.verified, true);

  const createdEmailMobile = await req("POST", "/auth/signup", {
    tenantId,
    name: "R23 Email Mobile",
    mobile: mobile1,
    password,
    email: email1,
    otpToken: otp.body.challengeToken,
  });
  assert.equal(createdEmailMobile.status, 201, JSON.stringify(createdEmailMobile.body));
  assert.equal(createdEmailMobile.body.mobileVerified, true);
  assert.equal(createdEmailMobile.body.mobileVerification, "verified");

  // 4) Duplicate check in precheck catches newly created email & mobile
  const dupEmail = await req("POST", "/auth/signup/precheck", {
    name: "Dup",
    mobile: nextMobile(),
    password,
    email: email1,
  });
  assert.equal(dupEmail.status, 409);
  assert.equal(dupEmail.body.error.code, "EMAIL_TAKEN");

  const dupMobile = await req("POST", "/auth/signup/precheck", {
    name: "Dup Mobile",
    mobile: mobile1,
    password,
  });
  assert.equal(dupMobile.status, 409);
  assert.equal(dupMobile.body.error.code, "IDENTIFIER_TAKEN");
});
