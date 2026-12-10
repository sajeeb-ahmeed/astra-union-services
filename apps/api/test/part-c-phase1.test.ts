import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { demoPayloads } from "@astra/shared-schemas";
import { app } from "../src/app.js";
import { pool, adminConnectionString } from "../src/db.js";
import { closePdfBrowser } from "../src/pdf.js";
import { hashPassword } from "../src/security.js";

const db = new pg.Pool({ connectionString: adminConnectionString });
const password = randomBytes(12).toString("base64url");
const run = randomUUID().slice(0, 8);
const GEO = {
  divisionCode: "div-02",
  districtCode: "dis-19",
  upazilaCode: "upa-089",
  unionCode: "uni-0001",
  wardCode: "uni-0001-w01",
};

type Session = { cookie: string; csrf: string; body: any; status: number };
let server: ReturnType<typeof app.listen>;
let base: string;
let tenantId: string;
let ownerSession: Session;
let chairmanSession: Session;
let adminSession: Session;
let citizenSession: Session;
let citizenId: string;

async function req(method: string, path: string, data?: unknown, session?: Session) {
  const res = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: {
      ...(data === undefined ? {} : { "Content-Type": "application/json" }),
      ...(session ? { Cookie: session.cookie, "X-CSRF-Token": session.csrf } : {}),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const ct = res.headers.get("content-type") ?? "";
  const body = ct.includes("application/json") ? await res.json() : Buffer.from(await res.arrayBuffer());
  return { status: res.status, body };
}

async function signIn(email: string): Promise<Session> {
  const res = await fetch(`${base}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const body = await res.json();
  return {
    status: res.status,
    body,
    cookie: res.headers.get("set-cookie")?.split(";")[0] ?? "",
    csrf: body.csrfToken,
  };
}

before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as any).port}`;

  tenantId = (
    await db.query(
      `WITH t AS (
         INSERT INTO tenants(slug,name_bn,name_en,division_code,district_code,upazila_code,union_code,verification_status)
         VALUES($1,'পার্ট সি ফেজ ১ ইউনিয়ন','Part C Phase 1 Union','div-02','dis-19','upa-089','uni-0001','VERIFIED')
         RETURNING id
       ),
       w AS (INSERT INTO tenant_wallets(tenant_id,balance) SELECT id, 50 FROM t)
       INSERT INTO point_wallets(tenant_id,balance_minor) SELECT id, 0 FROM t RETURNING tenant_id AS id`,
      [`pc1-${run}`],
    )
  ).rows[0].id;

  await db.query(
    "INSERT INTO tenant_service_configuration(tenant_id,service_no,enabled) VALUES($1,12,true)",
    [tenantId],
  );

  const ownerEmail = `owner-${run}@pc1.test`;
  await db.query(
    "INSERT INTO platform_users(email,display_name,password_hash,platform_role) VALUES($1,'Owner',$2,'owner')",
    [ownerEmail, hashPassword(password)],
  );
  ownerSession = await signIn(ownerEmail);

  const adminEmail = `admin-${run}@pc1.test`;
  const adminId = (
    await db.query("INSERT INTO platform_users(email,display_name,password_hash) VALUES($1,'Admin',$2) RETURNING id", [
      adminEmail,
      hashPassword(password),
    ])
  ).rows[0].id;
  await db.query("INSERT INTO staff_memberships(user_id,tenant_id,role) VALUES($1,$2,'admin')", [adminId, tenantId]);
  adminSession = await signIn(adminEmail);

  const chairEmail = `chair-${run}@pc1.test`;
  const chairId = (
    await db.query(
      "INSERT INTO platform_users(email,display_name,name_bn,password_hash) VALUES($1,'Chairman','চেয়ারম্যান',$2) RETURNING id",
      [chairEmail, hashPassword(password)],
    )
  ).rows[0].id;
  await db.query(
    "INSERT INTO staff_memberships(user_id,tenant_id,role,account_type) VALUES($1,$2,'approver','up_chairman')",
    [chairId, tenantId],
  );
  await db.query(
    "INSERT INTO approval_authorizations(tenant_id,user_id,service_no,authority_note) VALUES($1,$2,12,'Phase 1')",
    [tenantId, chairId],
  );
  chairmanSession = await signIn(chairEmail);

  const citEmail = `cit-${run}@pc1.test`;
  const citUserId = (
    await db.query("INSERT INTO platform_users(email,display_name,password_hash) VALUES($1,'Citizen',$2) RETURNING id", [
      citEmail,
      hashPassword(password),
    ])
  ).rows[0].id;
  await db.query("INSERT INTO staff_memberships(user_id,tenant_id,role) VALUES($1,$2,'citizen')", [citUserId, tenantId]);
  citizenId = (
    await db.query(
      `INSERT INTO citizens(tenant_id,user_id,full_name_bn,full_name_en,date_of_birth,address_bn,address_en,synthetic_reference,division_code,district_code,upazila_code,union_code,ward_code)
       VALUES($1,$2,'মোঃ সোহেল','Md Sohel','1991-06-12','বেলাব','Belabo',$3,'div-02','dis-19','upa-089','uni-0001','uni-0001-w01')
       RETURNING id`,
      [tenantId, citUserId, `REF-PC1-${run}`],
    )
  ).rows[0].id;
  citizenSession = await signIn(citEmail);

  const tinyPng = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
  await req("PUT", "/office/certificate-assets/signature", { mimeType: "image/png", base64: tinyPng }, chairmanSession);
});

after(async () => {
  await closePdfBrowser();
  await new Promise<void>((r) => server.close(() => r()));
  await pool.end();
  await db.end();
});

test("Part C Phase 1: Owner-only 47-service fee matrix blocks Chairman/Admin/Citizen and applies BN/EN+facilitation+extra+commission", async () => {
  for (const s of [chairmanSession, adminSession, citizenSession]) {
    assert.equal((await req("GET", "/owner/service-fees", undefined, s)).status, 403);
    assert.equal(
      (
        await req(
          "PUT",
          "/owner/service-fees/12",
          { feeBnMinor: 1000, feeEnMinor: 2000, facilitationMinor: 1500, extraMinor: 0, commissionBps: 0, reason: "Unauthorized" },
          s,
        )
      ).status,
      403,
    );
  }

  const all = await req("GET", "/owner/service-fees", undefined, ownerSession);
  assert.equal(all.status, 200);
  assert.equal(all.body.items.length, 47);

  const saved = await req(
    "PUT",
    "/owner/service-fees/12",
    {
      feeBnMinor: 4000,
      feeEnMinor: 8000,
      facilitationMinor: 1500,
      extraMinor: 1000,
      commissionBps: 500,
      reason: "Phase 1 Citizenship tariff",
    },
    ownerSession,
  );
  assert.equal(saved.status, 200);
  assert.equal(saved.body.feeBnMinor, 4000);
  assert.equal(saved.body.facilitationMinor, 1500);

  const hist = await req("GET", "/owner/service-fees/12/history", undefined, ownerSession);
  assert.equal(hist.status, 200);
  assert.ok(hist.body.items.some((h: any) => h.reason === "Phase 1 Citizenship tariff"));

  // R30: the owner per-service schedule no longer feeds the citizen fee
  // preview (superseded — the chairman's value is the service-fee source).
  // The matrix above is kept for owner history only.
  const feeSet = await req(
    "PUT",
    "/owner/certificate-fees",
    { feeBnMinor: 1500, feeEnMinor: 1500, reason: "Phase 1 system fee baseline" },
    ownerSession,
  );
  assert.equal(feeSet.status, 200, JSON.stringify(feeSet.body));
  const prevUnpublished = await req("GET", "/services/12/fee-preview", undefined, citizenSession);
  assert.equal(prevUnpublished.status, 200);
  assert.equal(prevUnpublished.body.breakdowns.bn.published, false, "no chairman fee, no policy bridge — not published");
  assert.equal(prevUnpublished.body.breakdowns.bn.totalMinor, null);
  assert.equal(prevUnpublished.body.breakdowns.bn.systemFeeMinor, 1500, "the system leg is still quotable on its own");
  // The chairman sets his union's fee from his profile; the preview then
  // shows chairman fee + owner system fee = total.
  const chairmanSet = await req(
    "PUT",
    "/chairman/services/12/fee",
    { feeMinor: 4000, charterDays: 5, reason: "Phase 1 chairman fee" },
    chairmanSession,
  );
  assert.equal(chairmanSet.status, 200, JSON.stringify(chairmanSet.body));
  assert.equal(chairmanSet.body.stored.feeMinor, 4000);
  assert.equal(chairmanSet.body.effective.source, "chairman");
  const prev = await req("GET", "/services/12/fee-preview", undefined, citizenSession);
  assert.equal(prev.status, 200);
  assert.equal(prev.body.breakdowns.bn.published, true);
  assert.equal(prev.body.breakdowns.bn.serviceFeeMinor, 4000);
  assert.equal(prev.body.breakdowns.bn.serviceFeeSource, "chairman");
  assert.equal(prev.body.breakdowns.bn.charterDays, 5);
  assert.equal(prev.body.breakdowns.bn.totalMinor, 5500, "chairman ৳40 + system ৳15");
  // R36 two-fee model: no legacy commission leg on any fee surface.
  assert.equal(prev.body.breakdowns.bn.commissionMinor, undefined, "no schedule commission anymore");
  assert.equal(prev.body.breakdowns.en.totalMinor, 5500);
  assert.equal(prev.body.breakdowns.bilingual.totalMinor, 7000, "chairman ৳40 + system ৳15 + ৳15");
});

test("Part C Phase 1: Citizen manual pay -> SUBMITTED (never auto-issued) -> Chairman approve -> ISSUED + wallet debit", async () => {
  const payload12 = { ...(demoPayloads[12] ?? {}), language_bn: true, language_en: false };
  const draft1 = await req("POST", "/applications", { citizenId, serviceNo: 12, payload: payload12 }, citizenSession);
  assert.equal(draft1.status, 201, JSON.stringify(draft1.body));
  const app1Id = draft1.body.id;

  const sub1 = await req(
    "POST",
    `/applications/${app1Id}/transition`,
    { action: "submit", applyGateway: "manual", certificateLanguages: "bn" },
    citizenSession,
  );
  assert.equal(sub1.status, 200, JSON.stringify(sub1.body));
  // Payment at apply moves ONLY to SUBMITTED — payment alone never issues!
  assert.equal(sub1.body.state, "SUBMITTED");

  const paymentsList = await req("GET", "/office/apply-payments", undefined, chairmanSession);
  assert.equal(paymentsList.status, 200);
  const payRow = paymentsList.body.items.find((p: any) => p.applicationId === app1Id);
  assert.ok(payRow, "Apply payment row missing");
  // R30: the submit still charges only the owner system leg (৳15, Bangla)
  // plus the policy-based order snapshot — there is no order policy for
  // svc 12 in this office, so the snapshot is ৳0. The chairman's ৳40 fee
  // is NOT yet charged at submit; wiring it into the apply flow is the
  // named follow-up (the signed-in apply flow is out of this PR).
  assert.equal(Number(payRow.totalMinor), 1500);
  assert.equal(Number(payRow.commissionMinor), 0, "no schedule commission anymore");
  assert.equal(payRow.paymentMode, "OFFLINE_MANUAL");

  // Chairman approves -> ISSUED
  const ap1 = await req("POST", `/applications/${app1Id}/transition`, { action: "approve" }, chairmanSession);
  assert.equal(ap1.status, 200);
  assert.equal((await req("GET", `/applications/${app1Id}`, undefined, citizenSession)).body.application.state, "ISSUED");

  // Challan PDF includes recorded breakdown
  const chPdf = await req("GET", `/applications/${app1Id}/challan.pdf`, undefined, citizenSession);
  assert.equal(chPdf.status, 200);
  assert.ok(Buffer.isBuffer(chPdf.body) && chPdf.body.subarray(0, 5).toString() === "%PDF-");

  // Proshashonik ID apply with empty wallet -> 402 WALLET_INSUFFICIENT; after top-up -> debits 6500
  const draft2 = await req("POST", "/applications", { citizenId, serviceNo: 12, payload: payload12 }, chairmanSession);
  const app2Id = draft2.body.id;
  const blocked = await req(
    "POST",
    `/applications/${app2Id}/transition`,
    { action: "submit", applyGateway: "wallet", certificateLanguages: "bn" },
    chairmanSession,
  );
  assert.equal(blocked.status, 402);
  assert.equal(blocked.body.error.code, "WALLET_INSUFFICIENT");

  const topup = await req("POST", "/wallet/points/topups", { amountBdt: 100, gateway: "bkash" }, chairmanSession);
  await req("POST", `/owner/wallet-topups/${topup.body.id}/decide`, { decision: "approve" }, ownerSession);

  const sub2 = await req(
    "POST",
    `/applications/${app2Id}/transition`,
    { action: "submit", applyGateway: "wallet", certificateLanguages: "bn" },
    chairmanSession,
  );
  assert.equal(sub2.status, 200);
  assert.equal(sub2.body.state, "SUBMITTED");

  const w = await req("GET", "/wallet/points", undefined, chairmanSession);
  // R30: the wallet is debited the system leg only (৳15) — same reason as
  // the manual-pay row above: no order policy for svc 12, and the
  // chairman fee is not yet charged at submit.
  assert.equal(Number(w.body.balanceMinor), 10000 - 1500);
});
