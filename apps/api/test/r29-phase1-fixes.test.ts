/**
 * Regression suite for DigitalUnion r29 Phase 1 (P0 bugs, safety, & PT-L/COMB hardening):
 * - B1: Home-office move re-encrypts nid_cipher/birth_reg_cipher + legacy broken row degrades to clear 422/null.
 * - B2: Profile updates target canonical newest citizen row + deterministic ORDER BY created_at DESC.
 * - B3/B5/B6: Provider/domain errors map to 4xx/503 ApiError, never raw 500; AI encryption key fails fast at startup.
 * - B7/B8: application-copy.pdf renders sections[].fields[] by id; challan.pdf shows PAID only from PAID records.
 * - B9: point_wallets locks FOR UPDATE & maps P0001/POINTS_INSUFFICIENT to 4xx WALLET_INSUFFICIENT.
 * - B10/B11: SSLCommerz order callback Origin exempted; maintenanceMiddleware exempts gateway callbacks & scanner internal APIs.
 * - B12: Billing + invoice PDF routes permit approver (UP Chairman).
 * - B13: /public/union/register persists chairman.nidPhoto and chairman.photo.
 * - B14: status-notifications reach staff-created citizens with user_id IS NULL.
 * - A5: AI office search covers all active verified offices beyond the newest 30.
 * - PT-L03/L05/L08 & COMB-W012: Hashed csrf_token at rest, email verify fragment #token=, per-user upload quota, UTC owner_statistics.
 */
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import pg from "pg";
import { getDemoPayload } from "@astra/shared-schemas";
import { app } from "../src/app.js";
import { adminConnectionString, pool } from "../src/db.js";
import { closePdfBrowser } from "../src/pdf.js";
import { httpOtpProvider, logOtpProvider, setOtpProvider } from "../src/otp.js";
import { logMailProvider, setMailProvider, type MailMessage } from "../src/mailer.js";
import { logSmsProvider, setSmsProvider, type SmsMessage } from "../src/sms.js";
import { enforceRuntimeConfig } from "../src/http-hardening.js";
import { emailVerificationLink } from "../src/email-verification.js";
import { revealPayloadIdentity } from "../src/citizen-data.js";
import { findMatchingOfficesCard } from "../src/ai-context.js";

process.env.NODE_ENV = "test";
const priorDemoSettle = process.env.DEMO_SETTLE_ENABLED;
process.env.DEMO_SETTLE_ENABLED = "true";

const admin = new pg.Pool({ connectionString: adminConnectionString });
const run = randomUUID().slice(0, 8);
const password = randomBytes(12).toString("base64url");
const BASE_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

type Session = { cookie: string; csrf: string; user: any };
let server: ReturnType<typeof app.listen>;
let base = "";
let ownerSession: Session;
let seq = Math.floor(Math.random() * 800_000);
const nextMobile = () => `017${String(10_000_000 + (++seq % 89_999_999)).padStart(8, "0")}`;
const sentOtp: { mobile: string; code: string }[] = [];
const sentMails: MailMessage[] = [];
const sentSms: SmsMessage[] = [];

async function req(method: string, route: string, data?: unknown, session?: Session, extraHeaders?: Record<string, string>) {
  const res = await fetch(`${base}/api/v1${route}`, {
    method,
    headers: {
      ...(data === undefined ? {} : { "Content-Type": "application/json" }),
      ...(session ? { Cookie: session.cookie, "X-CSRF-Token": session.csrf } : {}),
      ...(extraHeaders ?? {}),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const ct = res.headers.get("content-type") ?? "";
  const body = ct.includes("json")
    ? await res.json()
    : ct.includes("pdf")
      ? Buffer.from(await res.arrayBuffer())
      : await res.text();
  return { status: res.status, body, headers: res.headers };
}

async function login(body: Record<string, string>): Promise<Session> {
  const res = await fetch(`${base}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  assert.equal(res.status, 200, JSON.stringify(json));
  return {
    cookie: res.headers.get("set-cookie")!.split(";")[0],
    csrf: json.csrfToken,
    user: json.user,
  };
}

function extractPdfText(pdfBytes: Buffer): string {
  const tmpFile = path.join(os.tmpdir(), `r29-pdf-${randomUUID()}.pdf`);
  fs.writeFileSync(tmpFile, pdfBytes);
  try {
    const poppler = spawnSync("pdftotext", [tmpFile, "-"], {
      encoding: "utf8",
      windowsHide: true,
    });
    if (poppler.status === 0 && poppler.stdout) return poppler.stdout;
    const out = spawnSync(
      process.env.ASTRA_QA_PYTHON || "python",
      [
        "-c",
        "import sys; from pypdf import PdfReader; print('\\n'.join(p.extract_text() or '' for p in PdfReader(sys.argv[1]).pages))",
        tmpFile,
      ],
      { encoding: "utf8", windowsHide: true },
    );
    assert.equal(out.status, 0, poppler.stderr || out.stderr || "PDF text extraction failed");
    return out.stdout;
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
}

before(async () => {
  setOtpProvider({ async send({ mobile, code }) { sentOtp.push({ mobile, code }); } });
  setMailProvider({ async send(m) { sentMails.push(m); } });
  setSmsProvider({ async send(m) { sentSms.push(m); } });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
  ownerSession = await login({ email: "owner@astra.demo.test", password: "Demo-Phase1!" });
});

after(async () => {
  if (priorDemoSettle === undefined) delete process.env.DEMO_SETTLE_ENABLED;
  else process.env.DEMO_SETTLE_ENABLED = priorDemoSettle;
  setOtpProvider(logOtpProvider);
  setMailProvider(logMailProvider);
  setSmsProvider(logSmsProvider);
  await closePdfBrowser();
  await new Promise<void>((r) => server.close(() => r()));
  await pool.end();
  await admin.end();
});

test("B1: home-office move re-encrypts NID & birthReg and corrupt row degrades to 422/null", async () => {
  const unions = (
    await admin.query(
      `SELECT d.code AS div, di.code AS dist, u.code AS upz, n.code AS uni,
              (SELECT w.code FROM geo_wards w WHERE w.parent_code=n.code ORDER BY w.code LIMIT 1) AS ward
       FROM geo_divisions d
       JOIN geo_districts di ON di.parent_code=d.code
       JOIN geo_upazilas u ON u.parent_code=di.code
       JOIN geo_unions n ON n.parent_code=u.code
       WHERE NOT EXISTS (SELECT 1 FROM tenants t WHERE t.union_code=n.code)
         AND EXISTS (SELECT 1 FROM geo_wards w WHERE w.parent_code=n.code)
       ORDER BY n.code LIMIT 2`,
    )
  ).rows;
  assert.equal(unions.length, 2, "Need 2 uncovered geo unions");

  const t1 = await req(
    "POST",
    "/owner/tenants",
    {
      slug: `b1-a-${run}`,
      nameBn: "অফিস এ",
      nameEn: "Office A",
      division: "Dhaka",
      district: "Dhaka",
      upazila: "UpzA",
      officeType: "UNION",
      geography: { divisionCode: unions[0].div, districtCode: unions[0].dist, upazilaCode: unions[0].upz, unionCode: unions[0].uni },
      adminEmail: `admin-b1a-${run}@synthetic.test`,
      adminName: "Admin A",
      adminPassword: password,
    },
    ownerSession,
  );
  const t2 = await req(
    "POST",
    "/owner/tenants",
    {
      slug: `b1-b-${run}`,
      nameBn: "অফিস বি",
      nameEn: "Office B",
      division: "Dhaka",
      district: "Dhaka",
      upazila: "UpzB",
      officeType: "UNION",
      geography: { divisionCode: unions[1].div, districtCode: unions[1].dist, upazilaCode: unions[1].upz, unionCode: unions[1].uni },
      adminEmail: `admin-b1b-${run}@synthetic.test`,
      adminName: "Admin B",
      adminPassword: password,
    },
    ownerSession,
  );
  assert.equal(t1.status, 201);
  assert.equal(t2.status, 201);

  const nidVal = `91${String(Math.floor(10000000 + Math.random() * 89999999))}`;
  const birthVal = `1995${String(Math.floor(1000000000000 + Math.random() * 8999999999999))}`;
  const citEmail = `cit-b1-${run}@synthetic.test`;
  const signup = await req("POST", "/auth/signup", {
    email: citEmail,
    password,
    displayName: "Move Citizen",
    tenantId: t1.body.id,
    nameBn: "অফিস বদল নাগরিক",
    nameEn: "Move Citizen",
    dateOfBirth: "1995-05-05",
    addressBn: "গ্রাম ক",
    addressEn: "Village A",
    geography: { divisionCode: unions[0].div, districtCode: unions[0].dist, upazilaCode: unions[0].upz, unionCode: unions[0].uni, wardCode: unions[0].ward },
  });
  assert.equal(signup.status, 201, JSON.stringify(signup.body));
  const citSession = await login({ email: citEmail, password });
  const citList = await req("GET", "/citizens", undefined, citSession);
  const cid = citList.body.items[0].id;
  const setIdent = await req("PATCH", `/citizens/${cid}/details`, { nid: nidVal, birthReg: birthVal }, citSession);
  assert.equal(setIdent.status, 200, JSON.stringify(setIdent.body));

  // Move permanent union to t2's union -> triggers move_citizen_home + re-encrypt
  const patchRes = await req(
    "PATCH",
    "/profile",
    {
      displayName: "Move Citizen",
      geography: { divisionCode: unions[1].div, districtCode: unions[1].dist, upazilaCode: unions[1].upz, unionCode: unions[1].uni, wardCode: unions[1].ward },
    },
    citSession,
  );
  assert.equal(patchRes.status, 200, JSON.stringify(patchRes.body));
  assert.equal(patchRes.body.officeCoverage.office.id, t2.body.id);

  // Re-login after tenant move updates membership/session tenant
  const movedSession = await login({ email: citEmail, password });
  const identRes = await req("GET", `/citizens/${cid}/identity`, undefined, movedSession);
  assert.equal(identRes.status, 200, JSON.stringify(identRes.body));
  assert.equal(identRes.body.nid, nidVal);
  assert.equal(identRes.body.birthReg, birthVal);

  const staffB = await login({ email: `admin-b1b-${run}@synthetic.test`, password });
  const verRes = await req("GET", `/citizens/verify?kind=nid&value=${encodeURIComponent(nidVal)}`, undefined, staffB);
  assert.equal(verRes.status, 200, JSON.stringify(verRes.body));
  assert.ok(verRes.body.items[0].nidMasked?.endsWith(nidVal.slice(-3)));

  // Legacy broken ciphertext degrades to clear 422 on /identity and empty/null on revealPayloadIdentity / verify
  await admin.query("UPDATE citizens SET nid_cipher = 'v1.deadbeef.deadbeef.deadbeef' WHERE id = $1", [cid]);
  const badIdent = await req("GET", `/citizens/${cid}/identity`, undefined, movedSession);
  assert.equal(badIdent.status, 422);
  assert.equal(badIdent.body.error.code, "CITIZEN_DATA_UNREADABLE");
  const verBroken = await req("GET", `/citizens/verify?kind=birth_reg&value=${encodeURIComponent(birthVal)}`, undefined, staffB);
  assert.equal(verBroken.status, 200);
  assert.equal(verBroken.body.items[0].nidMasked, null);

  const revealed = revealPayloadIdentity({ nid_number: "enc:v1.deadbeef.deadbeef.deadbeef", note: "ok" }, t2.body.id);
  assert.deepEqual(revealed, { nid_number: "", note: "ok" });
});

test("B12/B7/B8/B9/B14: approver billing, application-copy fields, challan PAID truthfulness, wallet lock & user_id=NULL notify", async () => {
  const slug = `b12-b14-${run}`;
  const tRes = await req(
    "POST",
    "/owner/tenants",
    {
      slug,
      nameBn: "চেয়ারম্যান অফিস",
      nameEn: "Chairman Office",
      division: "Dhaka",
      district: "Dhaka",
      upazila: "Savar",
      officeType: "UNION",
      adminEmail: `admin-${slug}@synthetic.test`,
      adminName: "Admin",
      adminPassword: password,
    },
    ownerSession,
  );
  assert.equal(tRes.status, 201);
  const tid = tRes.body.id;
  const adminSess = await login({ email: `admin-${slug}@synthetic.test`, password });
  const appUser = await req(
    "POST",
    "/admin/users",
    { email: `approver-${slug}@synthetic.test`, password, displayName: "UP Chairman", role: "approver" },
    adminSess,
  );
  assert.equal(appUser.status, 201);
  const approverSess = await login({ email: `approver-${slug}@synthetic.test`, password });

  // B12: approver can inspect billing, create order, demo-settle, and download invoice PDF
  const bill = await req("GET", "/billing", undefined, approverSess);
  assert.equal(bill.status, 200, JSON.stringify(bill.body));
  const ord = await req("POST", "/billing/orders", { kind: "subscription", planId: "standard-monthly" }, approverSess);
  assert.equal(ord.status, 201, JSON.stringify(ord.body));
  const settled = await req("POST", `/billing/orders/${ord.body.id}/demo-settle`, {}, approverSess);
  assert.equal(settled.status, 200, JSON.stringify(settled.body));
  const billAfter = await req("GET", "/billing", undefined, approverSess);
  const invId = billAfter.body.invoices?.[0]?.id;
  assert.ok(invId, "Invoice created for settled order");
  const invPdf = await req("GET", `/invoices/${invId}/pdf`, undefined, approverSess);
  assert.equal(invPdf.status, 200);
  assert.equal((invPdf.body as Buffer).subarray(0, 4).toString(), "%PDF");

  // Authorize approver for svc45 (Character/Citizenship) and fund point wallet 100 BDT (10000 minor)
  assert.equal((await req("PATCH", "/admin/services/45", { enabled: true }, adminSess)).status, 200);
  assert.equal((await req("PUT", `/admin/authorizations/${appUser.body.id}/45`, { active: true, authorityNote: "Chairman authority granted for service" }, adminSess)).status, 200);

  // Create office-created citizen WITHOUT user_id (user_id IS NULL) + contactMobile + contactEmail (B14)
  const citMobile = nextMobile();
  const citCreated = await req(
    "POST",
    "/citizens",
    {
      nameBn: "সরাসরি নাগরিক",
      nameEn: "Walkin Citizen",
      dateOfBirth: "1992-01-15",
      addressBn: "গ্রাম ক",
      addressEn: "Village A",
      syntheticReference: `REF-WALKIN-${run}`,
    },
    adminSess,
  );
  assert.equal(citCreated.status, 201);
  const cid = citCreated.body.id;
  await admin.query("UPDATE citizens SET contact_mobile=$2, contact_email=$3 WHERE id=$1", [cid, citMobile, `walkin-${run}@synthetic.test`]);

  // B7 + B8: create & submit svc45 with manual gateway -> RECORDED (not PAID), form fields populated
  const payload = getDemoPayload(45);
  const appRes = await req("POST", "/applications", { citizenId: cid, serviceNo: 45, payload: { ...payload, language_bn: true, language_en: false } }, adminSess);
  assert.equal(appRes.status, 201);
  const aid = appRes.body.id;

  const subRes = await req("POST", `/applications/${aid}/transition`, { action: "submit", applyGateway: "manual" }, adminSess);
  assert.equal(subRes.status, 200, JSON.stringify(subRes.body));

  // Approve -> triggers B14 status notification to user_id=NULL citizen
  const approveRes = await req("POST", `/applications/${aid}/transition`, { action: "approve" }, approverSess);
  assert.equal(approveRes.status, 200, JSON.stringify(approveRes.body));
  assert.ok(sentSms.some((m) => m.mobile === citMobile), "B14: SMS must be dispatched for user_id IS NULL citizen");
  assert.ok(sentMails.some((m) => m.to === `walkin-${run}@synthetic.test`), "B14: email must be dispatched via contact_email when user_id IS NULL");

  // Verify B7 application-copy.pdf contains actual form payload values (not 'No additional fields')
  const copyPdf = await req("GET", `/applications/${aid}/application-copy.pdf`, undefined, adminSess);
  assert.equal(copyPdf.status, 200);
  const copyText = extractPdfText(copyPdf.body as Buffer);
  assert.ok(!copyText.includes("No additional fields"), `B7 failed: ${copyText}`);

  // Verify B8 challan.pdf reports PENDING (not PAID) when no PAID payment row exists despite ISSUED state
  const challanPending = await req("GET", `/applications/${aid}/challan.pdf`, undefined, adminSess);
  assert.equal(challanPending.status, 200);
  const chPendingText = extractPdfText(challanPending.body as Buffer);
  assert.match(chPendingText, /PENDING|অপরিশোধিত/);
  assert.ok(!/\/ PAID\b/.test(chPendingText), `B8 failed: should not print PAID without PAID record: ${chPendingText}`);

  // B9: point_wallets insufficient balance returns 409 WALLET_INSUFFICIENT (never 500) even cleanly
  const topupW = await admin.query(
    "INSERT INTO point_ledger(tenant_id,delta_minor,kind,idempotency_key,actor_id,reason,balance_after) VALUES($1,350000,'RECHARGE',$2,$3,'Test fund',0)",
    [tid, `fund:${run}`, approverSess.user.id],
  );
  assert.equal(topupW.rowCount, 1);
  const w1 = req("POST", "/wallet/points/withdrawals", { amountBdt: 3100, payoutMethod: "bank", accountTitle: "Chairman", accountNumber: "123456", bankName: "Sonali" }, approverSess);
  const w2 = req("POST", "/wallet/points/withdrawals", { amountBdt: 3100, payoutMethod: "bank", accountTitle: "Chairman", accountNumber: "123456", bankName: "Sonali" }, approverSess);
  const [r1, r2] = await Promise.all([w1, w2]);
  const statuses = [r1.status, r2.status].sort();
  assert.deepEqual(statuses, [201, 409], `Concurrent withdrawal should allow 1 and reject 1 cleanly: ${JSON.stringify([r1.body, r2.body])}`);
});

test("B10/B11/B13/B2/B3/B5/B6/A5 + PT-L03/L05/L08 + COMB-W012", async () => {
  // B13: union registration stores chairman.nidPhoto and chairman.photo
  const uni = (
    await admin.query(
      `SELECT d.code AS div, di.code AS dist, u.code AS upz, n.code AS uni,
              (SELECT w.code FROM geo_wards w WHERE w.parent_code=n.code ORDER BY w.code LIMIT 1) AS ward
       FROM geo_divisions d
       JOIN geo_districts di ON di.parent_code=d.code
       JOIN geo_upazilas u ON u.parent_code=di.code
       JOIN geo_unions n ON n.parent_code=u.code
       WHERE EXISTS (SELECT 1 FROM geo_wards w WHERE w.parent_code=n.code)
       ORDER BY n.code DESC LIMIT 1`,
    )
  ).rows[0];
  const regMob = nextMobile();
  const otpInit = await req("POST", "/auth/otp/signup", { mobile: regMob });
  assert.equal(otpInit.status, 202);
  const regCode = [...sentOtp].reverse().find((o) => o.mobile === regMob)!.code;
  assert.equal((await req("POST", "/auth/otp/verify", { challengeToken: otpInit.body.challengeToken, code: regCode })).status, 200);
  const unionReg = await req("POST", "/public/union/register", {
    districtCode: uni.dist,
    upazilaCode: uni.upz,
    unionCode: uni.uni,
    chairman: {
      accountType: "up_chairman",
      nameBn: "চেয়ারম্যান পরীক্ষা",
      nameEn: "Chairman Upload",
      mobile: regMob,
      email: `chair-b13-${run}@synthetic.test`,
      nid: "1990123456",
      password,
      otpToken: otpInit.body.challengeToken,
      nidPhoto: { mimeType: "image/png", base64: BASE_PNG.toString("base64") },
      photo: { mimeType: "image/png", base64: BASE_PNG.toString("base64") },
    },
    services: [{ serviceNo: 45, enabled: true, feeBn: 0, feeEn: 0, charterDays: 3 }],
  });
  assert.equal(unionReg.status, 201, JSON.stringify(unionReg.body));
  const savedUploads = (
    await admin.query(
      "SELECT kind, content_sha256 FROM union_chairman_uploads WHERE tenant_id=$1 ORDER BY kind",
      [unionReg.body.id],
    )
  ).rows;
  const expectedPngSha = createHash("sha256").update(BASE_PNG).digest("hex");
  assert.deepEqual(
    savedUploads.map((r: any) => ({ kind: r.kind, sha: r.content_sha256 })),
    [
      { kind: "chairman_photo", sha: expectedPngSha },
      { kind: "nid_photo", sha: expectedPngSha },
    ],
  );

  // PT-L03: sessions.csrf_token hashed at rest + auth/me restores usable token
  const chairSess = await login({ email: `chair-b13-${run}@synthetic.test`, password });
  const storedSess = (
    await admin.query("SELECT csrf_token FROM sessions WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1", [chairSess.user.id])
  ).rows[0];
  assert.ok(storedSess.csrf_token.startsWith("sha256:"), "csrf_token must be stored hashed at rest");
  assert.notEqual(storedSess.csrf_token, chairSess.csrf);
  const meRestore = await req("GET", "/auth/me", undefined, { cookie: chairSess.cookie, csrf: "", user: chairSess.user });
  assert.equal(meRestore.status, 200);
  assert.equal(meRestore.body.csrfToken, chairSess.csrf);

  // B10: SSLCommerz order callback Origin exempted
  const orderCb = await req(
    "POST",
    `/payments/sslcommerz/callback/order/${"a".repeat(64)}`,
    { status: "VALID", tran_id: "fake" },
    undefined,
    { Origin: "https://sandbox.sslcommerz.com" },
  );
  assert.equal(orderCb.status, 404, `B10 failed (must pass Origin check to route lookup): ${JSON.stringify(orderCb.body)}`);

  // B11: maintenanceMiddleware allows payment callbacks & internal attachment-scans
  try {
    const maintOn = await req(
      "PUT",
      "/owner/system-settings",
      { maintenance: { enabled: true, messageBn: "রক্ষণাবেক্ষণ চলছে", messageEn: "Maintenance mode active" }, reason: "Testing maintenance callback bypass" },
      ownerSession,
    );
    assert.equal(maintOn.status, 200, JSON.stringify(maintOn.body));
    const blockedApp = await req("POST", "/billing/orders", { kind: "subscription", planId: "standard-monthly" }, chairSess);
    assert.equal(blockedApp.status, 503);
    assert.equal(blockedApp.body.error.code, "MAINTENANCE_MODE");

    const allowedCb = await req("POST", `/payments/sslcommerz/callback/order/${"b".repeat(64)}`, { status: "VALID" });
    assert.notEqual(allowedCb.status, 503);
    const allowedScan = await req("POST", "/internal/attachment-scans/claim", { workerId: "w" });
    assert.notEqual(allowedScan.status, 503);
  } finally {
    await req(
      "PUT",
      "/owner/system-settings",
      { maintenance: { enabled: false, messageBn: "সচল", messageEn: "Active" }, reason: "End testing maintenance callback bypass" },
      ownerSession,
    );
  }

  // Activate union office so citizen signup works, then verify B2 canonical profile targeting & queries
  await admin.query("UPDATE tenants SET status='ACTIVE', verification_status='VERIFIED' WHERE id=$1", [unionReg.body.id]);
  const b2Email = `cit-b2-${run}@synthetic.test`;
  const b2Reg = await req("POST", "/auth/signup", {
    email: b2Email,
    password,
    displayName: "B2 Citizen",
    tenantId: unionReg.body.id,
    nameBn: "প্রথম সারি",
    nameEn: "Row One",
    dateOfBirth: "1990-01-01",
    addressBn: "ঠিকানা ১",
    addressEn: "Addr 1",
    syntheticReference: `REF-B2-${run}`,
    geography: { divisionCode: uni.div, districtCode: uni.dist, upazilaCode: uni.upz, unionCode: uni.uni, wardCode: uni.ward },
  });
  assert.equal(b2Reg.status, 201, JSON.stringify(b2Reg.body));
  const b2Sess = await login({ email: b2Email, password });
  const c1Id = (await req("GET", "/citizens", undefined, b2Sess)).body.items[0].id;
  const b2Patch = await req("PATCH", "/profile", { displayName: "B2 Updated", nameBn: "নতুন সারি", permanentAddressBn: "নতুন ঠিকানা", permanentAddressEn: "New Addr" }, b2Sess);
  assert.equal(b2Patch.status, 200);
  const rowsAfter = (await admin.query("SELECT id, full_name_bn FROM citizens WHERE id=$1", [c1Id])).rows;
  assert.equal(rowsAfter[0].full_name_bn, "নতুন সারি");
  for (const relPath of ["apps/api/src/portal-tools.ts", "apps/api/src/ai-support.ts", "apps/api/src/ai-context.ts"]) {
    const src = fs.readFileSync(path.resolve(relPath), "utf8");
    assert.ok(src.includes("ORDER BY created_at DESC LIMIT 1"), `B2: ${relPath} must use canonical newest-row ordering`);
  }

  // PT-L08: per-user upload quota enforced cleanly
  const prevMaxCount = process.env.ATTACHMENT_USER_MAX_COUNT;
  process.env.ATTACHMENT_USER_MAX_COUNT = "1";
  try {
    const up1 = await req("POST", "/attachments", { citizenId: c1Id, mimeType: "image/png", base64: BASE_PNG.toString("base64") }, b2Sess);
    assert.equal(up1.status, 201);
    const up2 = await req("POST", "/attachments", { citizenId: c1Id, mimeType: "image/png", base64: BASE_PNG.toString("base64") }, b2Sess);
    assert.equal(up2.status, 429);
    assert.equal(up2.body.error.code, "UPLOAD_QUOTA_EXCEEDED");
  } finally {
    if (prevMaxCount === undefined) delete process.env.ATTACHMENT_USER_MAX_COUNT;
    else process.env.ATTACHMENT_USER_MAX_COUNT = prevMaxCount;
  }

  // B3: httpOtpProvider delivery failure -> 503 OTP_DELIVERY_FAILED (never 500)
  const prevHttpUrl = process.env.SMS_HTTP_URL;
  const prevHttpKey = process.env.SMS_HTTP_API_KEY;
  process.env.SMS_HTTP_URL = "http://127.0.0.1:1/unreachable";
  process.env.SMS_HTTP_API_KEY = "test-key";
  setOtpProvider(httpOtpProvider);
  try {
    const failOtp = await req("POST", "/auth/otp/signup", { mobile: nextMobile() });
    assert.equal(failOtp.status, 503);
    assert.equal(failOtp.body.error.code, "OTP_DELIVERY_FAILED");
  } finally {
    setOtpProvider(logOtpProvider);
    if (prevHttpUrl === undefined) delete process.env.SMS_HTTP_URL;
    else process.env.SMS_HTTP_URL = prevHttpUrl;
    if (prevHttpKey === undefined) delete process.env.SMS_HTTP_API_KEY;
    else process.env.SMS_HTTP_API_KEY = prevHttpKey;
  }

  // B5: /ai/autofill-suggest provider 401 -> 503 AI_AUTH_FAILED (never 500)
  const mock401 = http.createServer((_req, res) => {
    res.writeHead(401, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: { message: "bad key" } }));
  });
  await new Promise<void>((r) => mock401.listen(0, "127.0.0.1", r));
  const mockPort = (mock401.address() as any).port;
  const prevAi = { p: process.env.AI_PROVIDER, u: process.env.AI_BASE_URL, k: process.env.AI_API_KEY };
  process.env.AI_PROVIDER = "openai_compatible";
  process.env.AI_BASE_URL = `http://127.0.0.1:${mockPort}/v1`;
  process.env.AI_API_KEY = "invalid-key";
  try {
    const autoRes = await req("POST", "/ai/autofill-suggest", { serviceNo: 45 }, b2Sess);
    assert.equal(autoRes.status, 503);
    assert.equal(autoRes.body.error.code, "AI_AUTH_FAILED");
  } finally {
    await new Promise<void>((r) => mock401.close(() => r()));
    if (prevAi.p === undefined) delete process.env.AI_PROVIDER; else process.env.AI_PROVIDER = prevAi.p;
    if (prevAi.u === undefined) delete process.env.AI_BASE_URL; else process.env.AI_BASE_URL = prevAi.u;
    if (prevAi.k === undefined) delete process.env.AI_API_KEY; else process.env.AI_API_KEY = prevAi.k;
  }

  // B6: enforceRuntimeConfig fails fast in production without AI_HISTORY_ENCRYPTION_KEY/CITIZEN_DATA_KEY
  assert.throws(
    () =>
      enforceRuntimeConfig({
        NODE_ENV: "production",
        PUBLIC_ORIGIN: "https://example.com",
        DATABASE_URL: "postgres://u:p@127.0.0.1:5432/db",
        DEMO_WEBHOOK_SECRET: "a".repeat(32),
        IDENTIFIER_SECRET: "b".repeat(32),
        CITIZEN_DATA_KEY: "",
        MFA_ENCRYPTION_KEY: "c".repeat(64),
        MERCHANT_SECRET_KEY: "d".repeat(64),
        AI_HISTORY_ENCRYPTION_KEY: "",
      }),
    /CITIZEN_DATA_KEY|AI_HISTORY_ENCRYPTION_KEY/,
  );

  // PT-L05: email verification link uses URL fragment #token=
  const eLink = emailVerificationLink("a".repeat(64));
  assert.ok(eLink.includes(`/verify-email#token=${"a".repeat(64)}`));
  assert.ok(!eLink.includes("?token="));

  // A5: findMatchingOfficesCard searches beyond 30 newest offices.
  // Flake fix (CI #469): the query tokens include "a5" and the matcher
  // ILIKEs slug %a5% with LIMIT 4 ordered by name — when the random
  // run id itself contained "a5" (~2.7%/run), all 32 "Newer Filler"
  // slugs matched and filled LIMIT 4 before "Oldest…". Filler slugs
  // therefore use a run id that can never contain "a5" (a→b, 5→6);
  // the old office keeps the original run. Production matching is
  // intentional and untouched.
  const fillerRun = run.replace(/a/g, "b").replace(/5/g, "6");
  const oldSlug = `a5-old-${run}`;
  const insertedOld = await admin.query(
    `INSERT INTO tenants(slug, name_bn, name_en, division, district, upazila, office_type, status, verification_status, demo, created_at)
     VALUES($1, 'সর্বপুরাতন অফিস', 'Oldest Unique Office A5', 'Dhaka', 'Dhaka', 'A5Upazila', 'UNION', 'ACTIVE', 'VERIFIED', false, now() - interval '10 years')
     RETURNING id`,
    [oldSlug],
  );
  assert.equal(insertedOld.rowCount, 1);
  for (let i = 0; i < 32; i++) {
    await admin.query(
      `INSERT INTO tenants(slug, name_bn, name_en, division, district, upazila, office_type, status, verification_status, demo, created_at)
       VALUES($1, $2, $3, 'Dhaka', 'Dhaka', 'Other', 'UNION', 'ACTIVE', 'VERIFIED', false, now() + make_interval(mins => $4))`,
      [`filler-new-${fillerRun}-${i}`, `নতুন ${i}`, `Newer Filler ${i}`, i],
    );
  }
  const officeCard = await findMatchingOfficesCard("Oldest Unique Office A5");
  assert.ok(officeCard.offices.some((o) => o.slug === oldSlug), "A5: oldest active verified office beyond top 30 must be found");

  // COMB-W012: owner_statistics evaluates UTC dates identically even under Asia/Dhaka session TZ
  const c = await admin.connect();
  try {
    await c.query("SET TIME ZONE 'Asia/Dhaka'");
    const dhakaRes = (await c.query("SELECT owner_statistics('2026-12-06', '2026-12-06', NULL) AS s")).rows[0].s;
    await c.query("SET TIME ZONE 'UTC'");
    const utcRes = (await c.query("SELECT owner_statistics('2026-12-06', '2026-12-06', NULL) AS s")).rows[0].s;
    assert.deepEqual(dhakaRes.totals, utcRes.totals);
  } finally {
    c.release();
  }
});
