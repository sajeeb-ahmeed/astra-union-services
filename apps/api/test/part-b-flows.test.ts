import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { demoPayloads } from "@astra/shared-schemas";
import { app } from "../src/app.js";
import { closePdfBrowser } from "../src/pdf.js";
import { pool, adminConnectionString } from "../src/db.js";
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
const ADDR = {
  permanentAddressBn: "বেলাব, নরসিংদী",
  permanentAddressEn: "Belabo, Narsingdi",
};

type Session = { cookie: string; csrf: string; body: any; status: number };
let server: ReturnType<typeof app.listen>;
let base: string;
let tenantId: string;
let ownerSession: Session;
let chairmanSession: Session;
let citizenSession: Session;
let chairmanCitizenId: string;
let createdCitizenId: string;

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
  return { status: res.status, headers: res.headers, body };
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
         VALUES($1,'পর্ব বি টেস্ট ইউনিয়ন','Part B Test Union','div-02','dis-19','upa-089','uni-0001','VERIFIED')
         RETURNING id
       ),
       w AS (INSERT INTO tenant_wallets(tenant_id,balance) SELECT id, 50 FROM t)
       INSERT INTO point_wallets(tenant_id,balance_minor) SELECT id, 0 FROM t RETURNING tenant_id AS id`,
      [`partb-${run}`],
    )
  ).rows[0].id;

  await db.query(
    "INSERT INTO tenant_service_configuration(tenant_id,service_no,enabled) VALUES($1,1,true),($1,42,true)",
    [tenantId],
  );

  const ownerEmail = `owner-${run}@partb.test`;
  await db.query(
    "INSERT INTO platform_users(email,display_name,password_hash,platform_role) VALUES($1,'Owner',$2,'owner')",
    [ownerEmail, hashPassword(password)],
  );
  ownerSession = await signIn(ownerEmail);

  const chairEmail = `chair-${run}@partb.test`;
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
    "INSERT INTO approval_authorizations(tenant_id,user_id,service_no,authority_note) VALUES($1,$2,1,'Part B test'),($1,$2,42,'Part B test')",
    [tenantId, chairId],
  );
  await db.query(
    `INSERT INTO service_order_policies(tenant_id,service_no,version,statutory_fee_minor,processing_fee_minor,emergency_surcharge_minor,office_collection_fee_minor,digital_copy_fee_minor,delivery_modes,urgencies,reason,created_by)
     VALUES($1,42,1,50000,1575,0,0,0,ARRAY['office_collection','digital_copy'],ARRAY['normal','urgent'],'Part B policy',$2)`,
    [tenantId, chairId],
  );
  chairmanSession = await signIn(chairEmail);

  const citEmail = `cit-${run}@partb.test`;
  const citUserId = (
    await db.query(
      "INSERT INTO platform_users(email,display_name,name_bn,password_hash) VALUES($1,'Citizen Self','নাগরিক নিজে',$2) RETURNING id",
      [citEmail, hashPassword(password)],
    )
  ).rows[0].id;
  await db.query(
    "INSERT INTO staff_memberships(user_id,tenant_id,role) VALUES($1,$2,'citizen')",
    [citUserId, tenantId],
  );
  await db.query(
    `INSERT INTO citizens(tenant_id,user_id,full_name_bn,full_name_en,date_of_birth,address_bn,address_en,synthetic_reference,contact_mobile,division_code,district_code,upazila_code,union_code,ward_code)
     VALUES($1,$2,'স্ব-আবেদনকারী নাগরিক','Self Citizen','1992-05-10',$3,$4,$5,$6,'div-02','dis-19','upa-089','uni-0001','uni-0001-w01')`,
    [tenantId, citUserId, ADDR.permanentAddressBn, ADDR.permanentAddressEn, `REF-SELF-${run}`, `01711${run.replace(/[^0-9]/g, "0").slice(0, 6).padEnd(6, "1")}`],
  );
  citizenSession = await signIn(citEmail);
});

after(async () => {
  await closePdfBrowser();
  await new Promise<void>((r) => server.close(() => r()));
  await pool.end();
  await db.end();
});

test("Part B #2-#4 & #1: Chairman creates citizen, verifies by reference, wallet block -> topup -> withdrawal >3000 refund -> wallet submit", async () => {
  // Fee preview works without leaking admin routes to citizen/chairman
  const preview = await req("GET", "/services/1/fee-preview", undefined, chairmanSession);
  assert.equal(preview.status, 200);
  assert.equal(preview.body.serviceNo, 1);

  // Chairman creates a new citizen (#4)
  const mobile = `018${String(Date.now()).slice(-8)}`;
  const createdCit = await req(
    "POST",
    "/citizens",
    {
      nameBn: "মোঃ করিম মিয়া",
      nameEn: "Md Karim Mia",
      dateOfBirth: "1988-03-14",
      addressBn: ADDR.permanentAddressBn,
      addressEn: ADDR.permanentAddressEn,
      geography: GEO,
      details: { mobile, gender: "male", fatherNameBn: "আব্দুল জলিল", fatherNameEn: "Abdul Jalil", motherNameBn: "রহিমা বেগম", motherNameEn: "Rahima Begum" },
    },
    chairmanSession,
  );
  assert.equal(createdCit.status, 201, JSON.stringify(createdCit.body));
  chairmanCitizenId = createdCit.body.id;

  // Chairman verifies citizen by mobile (#3)
  const verified = await req("GET", `/citizens/verify?kind=mobile&value=${encodeURIComponent(mobile)}`, undefined, chairmanSession);
  assert.equal(verified.status, 200);
  assert.equal(verified.body.verified, true);
  assert.equal(verified.body.items[0].id, chairmanCitizenId);

  // Chairman starts Trade License (#42) draft for that citizen
  const svc42Payload = {
    ...demoPayloads[42],
    language_bn: true,
    language_en: false,
  };
  const draft = await req(
    "POST",
    "/applications",
    {
      citizenId: chairmanCitizenId,
      serviceNo: 42,
      payload: svc42Payload,
      order: {
        policyVersion: 1,
        preferences: {
          addressBasis: "registered_profile",
          certificateLanguage: "bn",
          deliveryMode: "office_collection",
          urgency: "normal",
        },
      },
    },
    chairmanSession,
  );
  assert.equal(draft.status, 201, JSON.stringify(draft.body));
  const appId = draft.body.id || draft.body.application?.id;
  assert.ok(appId, JSON.stringify(draft.body));

  // Wallet balance is 0 -> submit using wallet MUST fail with 402 WALLET_INSUFFICIENT (#2)
  const blockedSubmit = await req(
    "POST",
    `/applications/${appId}/transition`,
    { action: "submit", applyGateway: "wallet", certificateLanguages: "bn" },
    chairmanSession,
  );
  assert.equal(blockedSubmit.status, 402, JSON.stringify(blockedSubmit.body));
  assert.equal(blockedSubmit.body.error.code, "WALLET_INSUFFICIENT");

  // Chairman submits wallet topup request (5000 BDT) -> Owner approves
  const topup = await req("POST", "/wallet/points/topups", { amountBdt: 5000, gateway: "sonali" }, chairmanSession);
  assert.equal(topup.status, 201, JSON.stringify(topup.body));
  const ownerTopupList = await req("GET", "/owner/wallet-topups?status=PENDING", undefined, ownerSession);
  assert.ok(ownerTopupList.body.items.some((x: any) => x.id === topup.body.id));
  const topupOk = await req("POST", `/owner/wallet-topups/${topup.body.id}/decide`, { decision: "approve" }, ownerSession);
  assert.equal(topupOk.status, 200);
  assert.equal(topupOk.body.status, "APPROVED");

  // Withdrawal <= 3000 rejected; > 3000 held -> Owner reject refunds back (#2)
  const tooSmallW = await req(
    "POST",
    "/wallet/points/withdrawals",
    { amountBdt: 3000, accountTitle: "UP Account", accountNumber: "1234567", bankName: "Sonali Bank" },
    chairmanSession,
  );
  assert.equal(tooSmallW.status, 422);

  const validW = await req(
    "POST",
    "/wallet/points/withdrawals",
    { amountBdt: 3500, accountTitle: "UP Account", accountNumber: "1234567", bankName: "Sonali Bank" },
    chairmanSession,
  );
  assert.equal(validW.status, 201, JSON.stringify(validW.body));
  const rejW = await req(
    "POST",
    `/owner/wallet-withdrawals/${validW.body.id}/decide`,
    { decision: "reject", reason: "Bank verification pending" },
    ownerSession,
  );
  assert.equal(rejW.status, 200);
  const wAfter = await req("GET", "/wallet/points", undefined, chairmanSession);
  assert.equal(Number(wAfter.body.balanceMinor), 500000);

  // Now Chairman submit using wallet succeeds cleanly and debits wallet!
  const submitOk = await req(
    "POST",
    `/applications/${appId}/transition`,
    { action: "submit", applyGateway: "wallet", certificateLanguages: "bn" },
    chairmanSession,
  );
  assert.equal(submitOk.status, 200, JSON.stringify(submitOk.body));
  assert.equal(submitOk.body.state, "SUBMITTED");

  const wDebited = await req("GET", "/wallet/points", undefined, chairmanSession);
  assert.ok(Number(wDebited.body.balanceMinor) < 500000, "Wallet must be debited after wallet payment submit");
  createdCitizenId = appId;
});

test("Part B #5-#13 & #15: UNDER_REVIEW, Draft/Copy/Challan PDFs, Print requests for Approver, Trade License list, Reports, Notifications, Revocation", async () => {
  const appId = createdCitizenId;

  // Draft preview, Application copy, and Challan PDFs render valid %PDF- documents (#7, #8)
  for (const suffix of ["draft-certificate.pdf", "application-copy.pdf", "challan.pdf"]) {
    const pdfRes = await req("GET", `/applications/${appId}/${suffix}`, undefined, chairmanSession);
    assert.equal(pdfRes.status, 200, `${suffix} failed`);
    assert.ok(Buffer.isBuffer(pdfRes.body) && pdfRes.body.subarray(0, 5).toString() === "%PDF-", `${suffix} missing %PDF-`);
  }

  // Chairman marks UNDER_REVIEW (#6)
  const ur = await req("POST", `/applications/${appId}/transition`, { action: "under_review" }, chairmanSession);
  assert.equal(ur.status, 200, JSON.stringify(ur.body));
  assert.equal(ur.body.state, "UNDER_REVIEW");

  // Chairman uploads Digital Signature & Seal (#16)
  const tinyPng = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
  for (const kind of ["signature", "seal", "logo"]) {
    const up = await req("PUT", `/office/certificate-assets/${kind}`, { mimeType: "image/png", base64: tinyPng }, chairmanSession);
    assert.ok([200, 201].includes(up.status), `upload ${kind}: ${JSON.stringify(up.body)}`);
  }

  // Approve & issue certificate from UNDER_REVIEW
  const approved = await req("POST", `/applications/${appId}/transition`, { action: "approve" }, chairmanSession);
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  const detail = await req("GET", `/applications/${appId}`, undefined, chairmanSession);
  assert.equal(detail.body.application.state, "ISSUED");
  const certId = detail.body.certificate.id;

  // Trade license registry shows #42 issued license (#9, #10)
  const tl = await req("GET", "/trade-licenses?q=Karim", undefined, chairmanSession);
  assert.equal(tl.status, 200);
  assert.ok(tl.body.items.some((x: any) => x.applicationId === appId && x.canRenew === true));

  // CV / Biodata print works for approver (#11)
  const pr = await req(
    "POST",
    "/print-requests",
    { kind: "biodata", citizenId: chairmanCitizenId, language: "bn" },
    chairmanSession,
  );
  assert.equal(pr.status, 201, JSON.stringify(pr.body));
  const prPdf = await req("GET", `/print-requests/${pr.body.id}/pdf`, undefined, chairmanSession);
  assert.equal(prPdf.status, 200);
  assert.ok(Buffer.isBuffer(prPdf.body) && prPdf.body.subarray(0, 5).toString() === "%PDF-");

  // Reports include byService & issuedCertificates for approver (#13)
  const rep = await req("GET", "/reports", undefined, chairmanSession);
  assert.equal(rep.status, 200, JSON.stringify(rep.body));
  assert.ok(Array.isArray(rep.body.byService) && rep.body.byService.some((s: any) => s.serviceNo === 42));
  assert.ok(Array.isArray(rep.body.issuedCertificates) && rep.body.issuedCertificates.some((c: any) => c.id === certId));

  // Revocation (batil) request -> Chairman approves -> certificate REVOKED (#12)
  const revReq = await req(
    "POST",
    `/certificates/${certId}/revocation-requests`,
    { reason: "Business closed permanently by proprietor" },
    chairmanSession,
  );
  assert.equal(revReq.status, 201, JSON.stringify(revReq.body));
  const revDecide = await req(
    "POST",
    `/revocation-requests/${revReq.body.id}/decide`,
    { decision: "approve", reason: "Verified closure" },
    chairmanSession,
  );
  assert.equal(revDecide.status, 200);
  assert.equal(revDecide.body.status, "APPROVED");

  const afterRev = await req("GET", `/applications/${appId}`, undefined, chairmanSession);
  assert.equal(afterRev.body.certificate.status, "REVOKED");

  // Notifications mark all read (#15)
  const readAll = await req("POST", "/notifications/read-all", {}, chairmanSession);
  assert.equal(readAll.status, 200);
  assert.equal(readAll.body.ok, true);
});

test("Part B #14: Chairman approves pending office employee account request in same tenant", async () => {
  const empEmail = `emp-${run}@partb.test`;
  const reg = await req(
    "POST",
    "/auth/office-registration",
    {
      tenantId,
      accountType: "up_secretary",
      email: empEmail,
      password,
      displayName: "New Secretary",
    },
  );
  assert.equal(reg.status, 202, JSON.stringify(reg.body));

  const queue = await req("GET", "/office/account-requests?status=PENDING", undefined, chairmanSession);
  assert.equal(queue.status, 200);
  assert.ok(queue.body.items.some((x: any) => x.id === reg.body.id));

  const dec = await req("POST", `/office/account-requests/${reg.body.id}/decision`, { decision: "approve" }, chairmanSession);
  assert.equal(dec.status, 200, JSON.stringify(dec.body));
  assert.equal(dec.body.status, "APPROVED");

  const empLogin = await signIn(empEmail);
  assert.equal(empLogin.status, 200, "Approved employee should sign in cleanly");
});
