import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { app } from "../src/app.js";
import { pool, adminConnectionString } from "../src/db.js";
import { hashPassword } from "../src/security.js";
import { logOtpProvider, setOtpProvider } from "../src/otp.js";

const db = new pg.Pool({ connectionString: adminConnectionString });
const secret = randomBytes(12).toString("base64url");
const run = randomUUID().slice(0, 8);
let server: ReturnType<typeof app.listen>;
let base: string;
const codes: { mobile: string; code: string }[] = [];

// 1x1 valid PNG pixel
const PNG_1X1 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";

async function req(method: string, path: string, body?: unknown, session?: { cookie: string; csrf: string }) {
  const res = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(session ? { Cookie: session.cookie, "X-CSRF-Token": session.csrf } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json(), headers: res.headers };
}

async function otpTokenFor(mobile: string) {
  const sent = await req("POST", "/auth/otp/signup", { mobile });
  assert.equal(sent.status, 202, JSON.stringify(sent.body));
  const found = [...codes].reverse().find((c) => c.mobile === mobile);
  assert.ok(found, "OTP code should be delivered to provider");
  const ver = await req("POST", "/auth/otp/verify", {
    challengeToken: sent.body.challengeToken,
    code: found.code,
  });
  assert.equal(ver.status, 200, JSON.stringify(ver.body));
  return sent.body.challengeToken as string;
}

before(async () => {
  setOtpProvider({ async send({ mobile, code }) { codes.push({ mobile, code }); } });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});

after(async () => {
  setOtpProvider(logOtpProvider);
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await pool.end();
  await db.end();
});

test("Part A1/A3: GET /public/employeer/account-types returns exact 21 Prottoyon account types & 64 districts", async () => {
  const res = await req("GET", "/public/employeer/account-types");
  assert.equal(res.status, 200);
  assert.equal(res.body.items.length, 21);
  assert.equal(res.body.items[0].label, "মেয়র (Mayor)");
  assert.equal(res.body.items[9].label, "স্মার্ট সেন্টার উদ্যোক্তা (UDC)");
  assert.equal(res.body.items[20].label, "তথ্য অনুমোদন ও স্বাক্ষরকারী ইউজার (Data Approve & Signatory User)");

  const districts = await req("GET", "/public/geo/districts");
  assert.equal(districts.status, 200);
  assert.equal(districts.body.items.length, 64);
});

test("Part A1: /public/employeer/register creates pending admin request with cascading metadata & OTP", async () => {
  const geo = (
    await db.query(
      "SELECT d.code division_code, di.code district_code, u.code upazila_code, n.code union_code FROM geo_unions n JOIN geo_upazilas u ON u.code=n.parent_code JOIN geo_districts di ON di.code=u.parent_code JOIN geo_divisions d ON d.code=di.parent_code LIMIT 1",
    )
  ).rows[0];
  assert.ok(geo?.union_code);

  const localBodies = await req(
    "GET",
    `/public/employeer/local-bodies?addressType=UNION&districtCode=${geo.district_code}`,
  );
  assert.equal(localBodies.status, 200);
  assert.ok(localBodies.body.items.some((u: any) => u.code === geo.union_code));

  // Uncovered union returns empty office list (matches Prottoyon Capture #2)
  const emptyOffices = await req(
    "GET",
    `/public/employeer/offices?addressType=UNION&districtCode=${geo.district_code}&localBodyCode=${geo.union_code}`,
  );
  assert.equal(emptyOffices.status, 200);
  assert.ok(Array.isArray(emptyOffices.body.items));

  const alpha = (await db.query("SELECT id FROM tenants WHERE slug='alpha'")).rows[0];
  assert.ok(alpha?.id);

  const mobile = `017${String(Math.floor(10000000 + Math.random() * 89999999))}`;
  const otpToken = await otpTokenFor(mobile);
  const reg = await req("POST", "/public/employeer/register", {
    nameBn: "মোঃ রফিকুল ইসলাম",
    nameEn: "Md. Rafiqul Islam",
    nid: "1234567890",
    mobile,
    accountType: "data_approve_signatory_user",
    addressType: "UNION",
    divisionCode: geo.division_code,
    districtCode: geo.district_code,
    localBodyCode: geo.union_code,
    tenantId: alpha.id,
    otpToken,
    password: secret,
  });
  assert.equal(reg.status, 202, JSON.stringify(reg.body));
  assert.equal(reg.body.status, "PENDING");
});

test("Part A2/A4: /public/union/register creates union + logo/watermark + single Chairman account + 47 services + payout", async () => {
  const geo = (
    await db.query(
      "SELECT di.code district_code, u.code upazila_code, n.code union_code FROM geo_unions n JOIN geo_upazilas u ON u.code=n.parent_code JOIN geo_districts di ON di.code=u.parent_code LIMIT 1",
    )
  ).rows[0];
  assert.ok(geo);

  const mobile = `018${String(Math.floor(10000000 + Math.random() * 89999999))}`;
  const otpToken = await otpTokenFor(mobile);
  const services = Array.from({ length: 47 }, (_, i) => ({
    serviceNo: i + 1,
    enabled: true,
    feeBn: i === 41 ? 500 : 0,
    feeEn: i === 41 ? 500 : 0,
    charterDays: 3,
  }));

  const created = await req("POST", "/public/union/register", {
    districtCode: geo.district_code,
    upazilaCode: geo.upazila_code,
    unionCode: geo.union_code,
    logo: { mimeType: "image/png", base64: PNG_1X1 },
    watermark: { mimeType: "image/png", base64: PNG_1X1 },
    chairman: {
      accountType: "up_chairman",
      nameBn: "টেস্ট চেয়ারম্যান",
      nameEn: `Test Chairman ${run}`,
      mobile,
      nid: "19901234567890123",
      password: secret,
      otpToken,
    },
    services,
    bankInfo: {
      payoutMethod: "bank",
      recipientName: "Union Fund",
      email: `fund-${run}@union.test`,
      mobile,
      accountName: "Union Parishad Fund",
      bankName: "Sonali Bank PLC",
      branchName: "Savar Branch",
      bankAccountNo: "12345678901",
      routingNo: "200264151",
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.verificationStatus, "PENDING");
  assert.match(created.body.referenceId, /^OL\d+/);

  // A4 MODEL LOCK: exactly 1 staff membership (Chairman / approver), authorized for all 47 services
  const memberships = (
    await db.query("SELECT role, account_type FROM staff_memberships WHERE tenant_id=$1", [created.body.id])
  ).rows;
  assert.deepEqual(memberships, [{ role: "approver", account_type: "up_chairman" }]);

  const authCount = (
    await db.query("SELECT count(*)::int c FROM approval_authorizations WHERE tenant_id=$1 AND active=true", [
      created.body.id,
    ])
  ).rows[0].c;
  assert.equal(authCount, 47);

  // Chairman logs in immediately using verified mobile
  const login = await req("POST", "/auth/login", { identifierType: "mobile", identifier: mobile, password: secret });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  assert.equal(login.body.user.role, "approver");
  assert.equal(login.body.tenant.id, created.body.id);

  // SPARK E2E BUG-1 verification:
  // 1) Initial order policies exist automatically for money services [1, 41, 42]
  const rawSetCookie = login.headers.getSetCookie?.() ?? [login.headers.get("set-cookie") ?? ""];
  const chairmanSession = {
    cookie: rawSetCookie.map((c) => c.split(";")[0]).filter(Boolean).join("; "),
    csrf: login.body.csrfToken as string,
  };
  for (const no of [1, 41, 42]) {
    const opt = await req("GET", `/services/${no}/order-options`, undefined, chairmanSession);
    assert.equal(opt.status, 200, JSON.stringify(opt.body));
    assert.equal(opt.body.configured, true, `service ${no} must have initial order policy`);
    assert.equal(opt.body.policy.version, 1);
  }

  // 2) Master Plan Model Lock: Chairman (approver) NEVER sees or configures fee policies
  const access = await req("GET", "/admin/order-policy-access", undefined, chairmanSession);
  assert.equal(access.status, 200);
  assert.equal(access.body.allowed, false);
  const deniedChair = await req(
    "POST",
    "/admin/services/2/order-policies",
    {
      expectedVersion: 0,
      statutoryFeeMinor: 0,
      processingFeeMinor: 0,
      emergencySurchargeMinor: 0,
      deliveryFeesMinor: { office_collection: 0, digital_copy: 0 },
      deliveryModes: ["digital_copy", "office_collection"],
      urgencies: ["normal"],
      charterDays: 3,
      reason: "Chairman must not set fees",
    },
    chairmanSession,
  );
  assert.equal(deniedChair.status, 403);

  // 3) Owner signs in, verifies notifications (BUG-3 200, not 403), checks operations fee warning (BUG-2),
  //    and publishes service fee policies for the wizard-created union via POST /owner/tenants/:id/services/:no/order-policies (BUG-1)
  const ownerLogin = await req("POST", "/auth/login", { email: "owner@astra.demo.test", password: "Demo-Phase1!" });
  assert.equal(ownerLogin.status, 200, JSON.stringify(ownerLogin.body));
  const ownerCookies = ownerLogin.headers.getSetCookie?.() ?? [ownerLogin.headers.get("set-cookie") ?? ""];
  const ownerSession = {
    cookie: ownerCookies.map((c) => c.split(";")[0]).filter(Boolean).join("; "),
    csrf: ownerLogin.body.csrfToken as string,
  };
  const ownerNotifs = await req("GET", "/notifications", undefined, ownerSession);
  assert.equal(ownerNotifs.status, 200, JSON.stringify(ownerNotifs.body));
  assert.equal(ownerNotifs.body.channel, "IN_APP");

  const ownerOps = await req("GET", "/owner/operations", undefined, ownerSession);
  assert.equal(ownerOps.status, 200);
  if (ownerOps.body.certificateFeesConfigured === false) {
    assert.ok(ownerOps.body.alerts.some((a: any) => a.code === "CERTIFICATE_FEES_UNSET"));
  }

  for (const [serviceNo, expectedVersion] of [[2, 0], [41, 1], [42, 1], [47, 0]] as const) {
    const pub = await req(
      "POST",
      `/owner/tenants/${created.body.id}/services/${serviceNo}/order-policies`,
      {
        expectedVersion,
        statutoryFeeMinor: 0,
        processingFeeMinor: 0,
        emergencySurchargeMinor: 0,
        deliveryFeesMinor: { office_collection: 0, digital_copy: 0 },
        deliveryModes: ["digital_copy", "office_collection"],
        urgencies: ["normal"],
        charterDays: 3,
        reason: `Owner policy publish for service ${serviceNo}`,
      },
      ownerSession,
    );
    assert.equal(pub.status, 201, `service ${serviceNo}: ${JSON.stringify(pub.body)}`);
    assert.equal(pub.body.policy.version, expectedVersion + 1);
  }
  const ownerOpt41 = await req(
    "GET",
    `/owner/tenants/${created.body.id}/services/41/order-options`,
    undefined,
    ownerSession,
  );
  assert.equal(ownerOpt41.status, 200);
  assert.equal(ownerOpt41.body.policy.version, 2);
});
