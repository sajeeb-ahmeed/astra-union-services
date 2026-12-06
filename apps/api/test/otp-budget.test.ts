/**
 * QA Fix 5 (C-4, 6 Dec 2026): a failed OTP delivery must not consume the
 * hourly send budget (the challenge row was inserted before the send),
 * and an exhausted attempt budget must not be reported as "expired".
 */
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { app } from "../src/app.js";
import { pool, adminConnectionString } from "../src/db.js";
import { closePdfBrowser } from "../src/pdf.js";
import { ApiError } from "../src/models.js";
import { identifierDigest } from "../src/identifiers.js";
import { logOtpProvider, setOtpProvider } from "../src/otp.js";

const admin = new pg.Pool({ connectionString: adminConnectionString });
let server: ReturnType<typeof app.listen>, base: string;
const suffix = String(Math.floor(10000000 + Math.random() * 89999999));
const mobile = `017${suffix}`;
const sent: { mobile: string; code: string }[] = [];

async function req(method: string, path: string, data?: unknown) {
  const response = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: data === undefined ? {} : { "Content-Type": "application/json" },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const type = response.headers.get("content-type") ?? "";
  return { status: response.status, body: type.includes("json") ? await response.json() : null };
}
async function challengeCount() {
  return Number(
    (
      await admin.query("SELECT count(*)::int AS n FROM otp_challenges WHERE identifier_digest=$1", [
        identifierDigest("mobile", mobile),
      ])
    ).rows[0].n,
  );
}

before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
after(async () => {
  setOtpProvider(logOtpProvider);
  await closePdfBrowser();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await admin.end();
  await pool.end();
});

test("Fix 5: failed delivery does not consume the send budget", async () => {
  setOtpProvider({
    async send() {
      throw new ApiError(503, "OTP_DELIVERY_FAILED", "We could not send the verification code.");
    },
  });
  const failed = await req("POST", "/auth/otp/signup", { mobile });
  assert.equal(failed.status, 503, JSON.stringify(failed.body));
  assert.equal(await challengeCount(), 0, "no challenge row may remain after a failed delivery");

  setOtpProvider({
    async send({ mobile: m, code }) {
      sent.push({ mobile: m, code });
    },
  });
  const ok = await req("POST", "/auth/otp/signup", { mobile });
  assert.equal(ok.status, 202, JSON.stringify(ok.body));
  assert.equal(await challengeCount(), 1, "only the successful send consumes budget");
});

test("Fix 5: exhausted attempts are reported as exhausted, not expired", async () => {
  setOtpProvider({
    async send({ mobile: m, code }) {
      sent.push({ mobile: m, code });
    },
  });
  const mobile2 = `018${suffix}`;
  const sentCode = await req("POST", "/auth/otp/signup", { mobile: mobile2 });
  assert.equal(sentCode.status, 202, JSON.stringify(sentCode.body));
  const token = sentCode.body.challengeToken as string;
  const realCode = [...sent].reverse().find((s) => s.mobile === mobile2)!.code;
  const wrong = realCode === "000000" ? "111111" : "000000";
  for (let i = 0; i < 5; i++) {
    const r = await req("POST", "/auth/otp/verify", { challengeToken: token, code: wrong });
    assert.equal(r.status, 422, JSON.stringify(r.body));
    assert.equal(r.body?.error?.code ?? r.body?.code, "OTP_INVALID");
  }
  const exhausted = await req("POST", "/auth/otp/verify", { challengeToken: token, code: realCode });
  assert.equal(exhausted.status, 422, JSON.stringify(exhausted.body));
  assert.equal(
    exhausted.body?.error?.code ?? exhausted.body?.code,
    "OTP_ATTEMPTS_EXHAUSTED",
    "attempts-exhausted must not be reported as expired",
  );
});
