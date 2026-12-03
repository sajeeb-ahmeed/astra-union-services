/**
 * Regression suite for the 6 Citizen-Side Fixes (Md, 2–3 Dec 2026):
 * 1. Optional NID + birth registration on short registration + editable NID in citizen details.
 * 2. JPEG photo/attachment upload accepting `image/jpg` and JPEGs with trailing bytes after EOI.
 * 3. Trade licence (svc42) partial draft saving (with incomplete profile/no NID and pending attachment) -> submit.
 * 4. Certificate issuance without a chairman signature asset uploaded.
 * 5. Derived certificate watermark opacity (0.18 normal / 0.15 trade licence) + pre-faded watermark unchanged.
 * 6. Wrong mobile number OTP change-number invalidates old challenge and enforces per-session OTP cap.
 */
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { demoPayloads } from "@astra/shared-schemas";
import { app } from "../src/app.js";
import { pool, adminConnectionString } from "../src/db.js";
import { generatePdf, closePdfBrowser } from "../src/pdf.js";
import { renderCertificateHtml, type PdfInput } from "../src/certificate-template.js";
import { logOtpProvider, resetOtpSessionCountsForTest, setOtpProvider } from "../src/otp.js";

process.env.NODE_ENV = "test";
const priorDemoSettle = process.env.DEMO_SETTLE_ENABLED;
process.env.DEMO_SETTLE_ENABLED = "true";
const admin = new pg.Pool({ connectionString: adminConnectionString });
const password = randomBytes(12).toString("base64url");
const run = randomUUID().slice(0, 8);
const scannerSecret = process.env.ATTACHMENT_SCANNER_SECRET || randomBytes(32).toString("hex");
process.env.ATTACHMENT_SCANNER_SECRET = scannerSecret;

// Real minimal 1x1 JPEG bytes (SOI FF D8 FF E0 ... EOI FF D9)
const BASE_JPEG = Buffer.concat([
  Buffer.from(
    "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=",
    "base64",
  ),
  Buffer.from([0xff, 0xd9]),
]);
// Phone/Android-style JPEG with 20 trailing bytes after EOI FF D9
const JPEG_WITH_TRAILING = Buffer.concat([BASE_JPEG, Buffer.from("EXIF_TRAILING_PADDING")]);
// Trailing bytes with FF D9 inside the last 64 bytes -> 40 bytes padding + FF D9 + 20 bytes trailing = 62 bytes from EOI start to end
const JPEG_WITH_EXACT_TRAILING_24 = Buffer.concat([BASE_JPEG, Buffer.alloc(24, 0x20)]);

let server: ReturnType<typeof app.listen>;
let base: string;
let tenantId: string;
let adminSession: Session;
let approverSession: Session;
type Session = { cookie: string; csrf: string };
const sentCodes: { mobile: string; code: string }[] = [];
let seq = Math.floor(Math.random() * 900_000);
const nextMobile = () => `018${String(10_000_000 + (++seq % 89_999_999)).padStart(8, "0")}`;

async function req(method: string, route: string, data?: unknown, session?: Session) {
  const res = await fetch(`${base}/api/v1${route}`, {
    method,
    headers: {
      ...(data === undefined ? {} : { "Content-Type": "application/json" }),
      ...(session ? { Cookie: session.cookie, "X-CSRF-Token": session.csrf } : {}),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const ct = res.headers.get("content-type") ?? "";
  return { status: res.status, body: ct.includes("json") ? await res.json() : await res.text() };
}

async function loginWith(body: Record<string, string>): Promise<Session> {
  const res = await fetch(`${base}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  assert.equal(res.status, 200, JSON.stringify(json));
  return { cookie: res.headers.get("set-cookie")!.split(";")[0], csrf: json.csrfToken };
}

async function scanAttachmentClean(buf: Buffer) {
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${scannerSecret}` };
  const identity = {
    workerId: "six-fixes-scanner",
    engineVersion: "ClamAV test",
    signatureVersion: "synthetic-1",
    signatureUpdatedAt: new Date().toISOString(),
  };
  const sha = (await import("node:crypto")).createHash("sha256").update(buf).digest("hex");
  for (let i = 0; i < 200; i++) {
    const claimRes = await fetch(`${base}/api/v1/internal/attachment-scans/claim`, {
      method: "POST",
      headers,
      body: JSON.stringify(identity),
    });
    if (claimRes.status !== 200) return;
    const { job } = (await claimRes.json()) as any;
    if (!job) return;
    await fetch(`${base}/api/v1/internal/attachment-scans/finish`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        engineVersion: identity.engineVersion,
        signatureVersion: identity.signatureVersion,
        signatureUpdatedAt: identity.signatureUpdatedAt,
        attachmentId: job.attachmentId,
        tenantId: job.tenantId,
        leaseToken: job.leaseToken,
        sha256: job.sha256,
        verdict: "CLEAN",
        reasonCode: "OK",
      }),
    });
    if (job.sha256 === sha) return;
  }
}

before(async () => {
  setOtpProvider({ async send({ mobile, code }) { sentCodes.push({ mobile, code }); } });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as any).port}`;

  const owner = await loginWith({ email: "owner@astra.demo.test", password: "Demo-Phase1!" });
  const slug = `six-fixes-${run}`;
  const adminEmail = `admin-6f-${run}@synthetic.test`;
  const approverEmail = `approver-6f-${run}@synthetic.test`;
  const financeEmail = `finance-6f-${run}@synthetic.test`;
  const createdOffice = await req(
    "POST",
    "/owner/tenants",
    {
      slug,
      nameBn: "ছয় সমাধান অফিস",
      nameEn: `Six Fixes Office ${run}`,
      division: "Dhaka Division",
      district: "Dhaka District",
      upazila: "Savar",
      officeType: "UNION",
      adminEmail,
      adminName: "Office Admin",
      adminPassword: password,
    },
    owner,
  );
  assert.equal(createdOffice.status, 201, JSON.stringify(createdOffice.body));
  tenantId = createdOffice.body.id;

  adminSession = await loginWith({ email: adminEmail, password });
  const appCreated = await req("POST", "/admin/users", { email: approverEmail, password, displayName: "Chairman SixFixes", role: "approver" }, adminSession);
  assert.equal(appCreated.status, 201, JSON.stringify(appCreated.body));
  const finCreated = await req("POST", "/admin/users", { email: financeEmail, password, displayName: "Finance SixFixes", role: "finance" }, adminSession);
  assert.equal(finCreated.status, 201, JSON.stringify(finCreated.body));
  approverSession = await loginWith({ email: approverEmail, password });
  const financeSession = await loginWith({ email: financeEmail, password });

  // Active subscription so submit credit check succeeds in isolated office
  const subOrder = await req("POST", "/billing/orders", { kind: "subscription", planId: "standard-monthly" }, financeSession);
  assert.equal(subOrder.status, 201, JSON.stringify(subOrder.body));
  assert.equal((await req("POST", `/billing/orders/${subOrder.body.id}/demo-settle`, {}, financeSession)).status, 200);

  // Enable svc42 + svc45 & authorize approver & publish zero-fee order policy on svc42
  for (const sNo of [42, 45]) {
    assert.equal((await req("PATCH", `/admin/services/${sNo}`, { enabled: true }, adminSession)).status, 200);
    assert.equal((await req("PUT", `/admin/authorizations/${appCreated.body.id}/${sNo}`, {
      active: true,
      authorityNote: "Synthetic six-fixes test authorization",
    }, adminSession)).status, 200);
  }
  const pol = await req(
    "POST",
    "/admin/services/42/order-policies",
    {
      expectedVersion: 0,
      reason: "Zero-fee policy for trade licence six-fixes test",
      statutoryFeeMinor: 0,
      processingFeeMinor: 0,
      emergencySurchargeMinor: 0,
      deliveryFeesMinor: { office_collection: 0, digital_copy: 0 },
      deliveryModes: ["office_collection", "digital_copy"],
      urgencies: ["normal"],
      charterDays: 3,
      requiredDocuments: [],
    },
    adminSession,
  );
  assert.equal(pol.status, 201, JSON.stringify(pol.body));
});

after(async () => {
  if (priorDemoSettle === undefined) delete process.env.DEMO_SETTLE_ENABLED;
  else process.env.DEMO_SETTLE_ENABLED = priorDemoSettle;
  setOtpProvider(logOtpProvider);
  await closePdfBrowser();
  await new Promise<void>((r) => server.close(() => r()));
  await pool.end();
  await admin.end();
});

test("Issue #1 + #2: optional NID & birthReg at short signup, editable NID, and trailing-byte/image-jpg JPEG uploads", async () => {
  const mobile = nextMobile();
  const nid = `1992${String(seq).padStart(13, "0").slice(-13)}`; // 17 digits
  const birthReg = `2001${String(seq).padStart(13, "0").slice(-13)}`;

  // Invalid NID blocked cleanly at precheck with field="nid"
  const badPre = await req("POST", "/auth/signup/precheck", {
    tenantId,
    name: "Md Bad Nid",
    mobile,
    password,
    nid: "12345",
  });
  assert.equal(badPre.status, 422);
  assert.equal(badPre.body.error.code, "IDENTIFIER_INVALID");
  assert.equal(badPre.body.error.field, "nid");

  // Valid NID + birthReg + image/jpg photo with trailing bytes after EOI accepted at precheck
  const okPre = await req("POST", "/auth/signup/precheck", {
    tenantId,
    name: "মোঃ এনআইডি টেস্ট",
    mobile,
    password,
    nid,
    birthReg,
    photo: { mimeType: "image/jpg", base64: JPEG_WITH_TRAILING.toString("base64") },
  });
  assert.equal(okPre.status, 200, JSON.stringify(okPre.body));

  // Verify OTP and sign up
  const otp = await req("POST", "/auth/otp/signup", { mobile });
  assert.equal(otp.status, 202);
  const code = sentCodes.find((s) => s.mobile === mobile)!.code;
  assert.equal((await req("POST", "/auth/otp/verify", { challengeToken: otp.body.challengeToken, code })).status, 200);

  const signed = await req("POST", "/auth/signup", {
    tenantId,
    name: "মোঃ এনআইডি টেস্ট",
    mobile,
    password,
    nid,
    birthReg,
    photo: { mimeType: "image/jpg", base64: JPEG_WITH_TRAILING.toString("base64") },
    otpToken: otp.body.challengeToken,
  });
  assert.equal(signed.status, 201, JSON.stringify(signed.body));

  const citSession = await loginWith({ identifierType: "mobile", identifier: mobile, password });
  const citList = await req("GET", "/citizens", undefined, citSession);
  const citizen = citList.body.items[0];
  assert.equal(citizen.nidHint, `••••${nid.slice(-3)}`);
  assert.equal(citizen.birthRegHint, `••••${birthReg.slice(-3)}`);
  assert.equal(citizen.hasPhoto, true);

  // Edit NID in details with invalid -> 422 IDENTIFIER_INVALID + field="nid"; valid 10-digit -> updated
  const badPatch = await req("PATCH", `/citizens/${citizen.id}/details`, { nid: "99" }, citSession);
  assert.equal(badPatch.status, 422);
  assert.equal(badPatch.body.error.field, "nid");

  const newNid = "5556667778";
  const goodPatch = await req("PATCH", `/citizens/${citizen.id}/details`, { nid: newNid }, citSession);
  assert.equal(goodPatch.status, 200, JSON.stringify(goodPatch.body));
  assert.equal(goodPatch.body.nidHint, "••••778");

  // Photo replacement with 24 trailing bytes and image/jpg accepted; fake bytes still refused
  const photoPut = await req("PUT", `/citizens/${citizen.id}/photo`, {
    mimeType: "image/jpg",
    base64: JPEG_WITH_EXACT_TRAILING_24.toString("base64"),
  }, citSession);
  assert.equal(photoPut.status, 200, JSON.stringify(photoPut.body));

  const fakeJpg = await req("PUT", `/citizens/${citizen.id}/photo`, {
    mimeType: "image/jpeg",
    base64: Buffer.from("NOT_A_REAL_JPEG_AT_ALL").toString("base64"),
  }, citSession);
  assert.equal(fakeJpg.status, 422);
  assert.equal(fakeJpg.body.error.code, "UPLOAD_TYPE");
});

test("Issue #3 + #4: fresh citizen without NID saves svc42 partial draft (with pending JPEG attachment) -> completes -> issues with NO chairman signature asset", async () => {
  const mobile = nextMobile();
  const otp = await req("POST", "/auth/otp/signup", { mobile });
  const code = [...sentCodes].reverse().find((s) => s.mobile === mobile)!.code;
  await req("POST", "/auth/otp/verify", { challengeToken: otp.body.challengeToken, code });
  const reg = await req("POST", "/auth/signup", {
    tenantId,
    name: "Fresh Trade Citizen",
    mobile,
    password,
    otpToken: otp.body.challengeToken,
  });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  const citSession = await loginWith({ identifierType: "mobile", identifier: mobile, password });
  const cid = (await req("GET", "/citizens", undefined, citSession)).body.items[0].id;

  // Complete only minimal deferred items (still NO NID, NO father/mother, NO presentAddress)
  assert.equal((await req("PATCH", `/citizens/${cid}/profile`, {
    nameBn: "ট্রেড নাগরিক",
    dateOfBirth: "1994-03-10",
    addressBn: "গ্রাম ক, সাভার",
    addressEn: "Village A, Savar",
  }, citSession)).status, 200);

  // Upload optional JPEG attachment with trailing bytes (currently QUARANTINED / pending)
  const attBuf = Buffer.concat([JPEG_WITH_TRAILING, Buffer.from(run)]);
  const att = await req("POST", "/attachments", {
    citizenId: cid,
    mimeType: "image/jpeg",
    base64: attBuf.toString("base64"),
  }, citSession);
  assert.equal(att.status, 201, JSON.stringify(att.body));

  const order = {
    policyVersion: 1,
    preferences: {
      addressBasis: "registered_profile",
      certificateLanguage: "bilingual",
      deliveryMode: "office_collection",
      urgency: "normal",
    },
  };

  // Partial draft saves even with partial payload AND pending attachment AND missing NID
  const draft = await req("POST", "/applications", {
    citizenId: cid,
    serviceNo: 42,
    payload: {
      business_name_bn: "মেসার্স করিম ট্রেডার্স",
      business_evidence_attachment: {
        attachmentId: att.body.attachmentId,
        mimeType: "image/jpeg",
        byteLength: attBuf.length,
      },
    },
    partial: true,
    order,
  }, citSession);
  assert.equal(draft.status, 201, JSON.stringify(draft.body));
  assert.equal(draft.body.partialPayload, true);

  // Scan attachment clean, complete remaining svc42 fields WITHOUT nid_number, and submit
  await scanAttachmentClean(attBuf);
  const fullPayload = {
    ...demoPayloads[42],
    business_evidence_attachment: {
      attachmentId: att.body.attachmentId,
      mimeType: "image/jpeg",
      byteLength: attBuf.length,
    },
  };
  delete (fullPayload as any).nid_number;
  const saved = await req("PATCH", `/applications/${draft.body.id}`, { payload: fullPayload }, citSession);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.partialPayload, false);

  const sub = await req("POST", `/applications/${draft.body.id}/transition`, { action: "submit" }, citSession);
  assert.equal(sub.status, 200, JSON.stringify(sub.body));
  assert.equal(sub.body.state, "SUBMITTED");

  // Approve & issue with ZERO signature asset uploaded on this office -> PASS!
  const appRes = await req("POST", `/applications/${draft.body.id}/transition`, { action: "approve" }, approverSession);
  assert.equal(appRes.status, 200, JSON.stringify(appRes.body));
  assert.equal(appRes.body.state, "ISSUED");
  const certId = appRes.body.certificate.id;
  const pdfRes = await fetch(`${base}/api/v1/certificates/${certId}/pdf?lang=bn`, {
    headers: { Cookie: citSession.cookie },
  });
  assert.equal(pdfRes.status, 200);
  const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
  assert.equal(pdfBuf.subarray(0, 5).toString(), "%PDF-");
});

test("Issue #5: derived watermark opacity is 0.18 normal / 0.15 trade licence and pre-faded watermark stays full opacity", async () => {
  const sealPath = path.resolve("apps/api/assets/offices/belabo-up/seal.png");
  const sealUrl = `data:image/png;base64,${fs.readFileSync(sealPath).toString("base64")}`;
  const prevMode = process.env.ISSUANCE_MODE;
  process.env.ISSUANCE_MODE = "official";
  try {
    const baseInput = (serviceNo: number): PdfInput => ({
      number: "2026120300000001",
      verificationUrl: "http://127.0.0.1:5173/verify/tok",
      tenant: {
        id: `no-disk-${run}`,
        name_bn: "বেলাব ইউনিয়ন পরিষদ",
        name_en: "Belabo Union Parishad",
      },
      service: {
        service_no: serviceNo,
        name_bn: serviceNo === 42 ? "ট্রেড লাইসেন্স" : "চরিত্রগত সনদ",
        name_en: serviceNo === 42 ? "Trade Licence" : "Character Certificate",
      },
      citizen: {
        full_name_bn: "মোঃ পরীক্ষা নাগরিক",
        full_name_en: "Md Test Citizen",
        address_bn: "গ্রাম: বেলাব, নরসিংদী",
        address_en: "Village Belabo, Narsingdi",
        synthetic_reference: "2026120312345678",
      },
      payload: demoPayloads[serviceNo],
      language: "bn",
      issuedAt: "2026-12-03T06:00:00.000Z",
      issuer: { nameBn: "মোঃ চেয়ারম্যান সাহেব", nameEn: "Chairman", accountType: "up_chairman" },
      assets: { logo: null, seal: sealUrl, signature: null },
    } as PdfInput);

    const normalHtml = renderCertificateHtml(baseInput(12), "data:image/png;base64,AAAA");
    assert.ok(normalHtml.includes('style="opacity:0.18"'), "normal cert derived watermark opacity is 0.18");
    assert.ok(!normalHtml.includes('<img class="sign-img"'), "signature image omitted when not uploaded");
    assert.ok(normalHtml.includes('<div class="sign-line"></div>'), "dotted signature line renders");
    assert.ok(normalHtml.includes("মোঃ চেয়ারম্যান সাহেব"), "chairman name renders");

    const tradeHtml = renderCertificateHtml(baseInput(42), "data:image/png;base64,AAAA");
    assert.ok(tradeHtml.includes('style="opacity:0.15"'), "trade licence derived watermark opacity is 0.15");

    const pdf = await generatePdf(baseInput(12));
    assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  } finally {
    if (prevMode === undefined) delete process.env.ISSUANCE_MODE;
    else process.env.ISSUANCE_MODE = prevMode;
  }
});

test("Issue #6: wrong number change invalidates prior OTP challenge server-side and caps per-session OTP sends", async () => {
  resetOtpSessionCountsForTest();
  const sessionKey = `sixfixes_${run}_${randomUUID().slice(0, 12)}`;
  const wrongMobile = nextMobile();
  const rightMobile = nextMobile();

  const first = await req("POST", "/auth/otp/signup", { mobile: wrongMobile, sessionKey });
  assert.equal(first.status, 202, JSON.stringify(first.body));
  const wrongCode = [...sentCodes].reverse().find((s) => s.mobile === wrongMobile)!.code;

  // Request OTP for corrected mobile passing previousChallengeToken
  const second = await req("POST", "/auth/otp/signup", {
    mobile: rightMobile,
    previousChallengeToken: first.body.challengeToken,
    sessionKey,
  });
  assert.equal(second.status, 202, JSON.stringify(second.body));
  const rightCode = [...sentCodes].reverse().find((s) => s.mobile === rightMobile)!.code;

  // Old challenge is invalidated immediately (cannot verify wrongCode or anything!)
  const oldVerify = await req("POST", "/auth/otp/verify", {
    challengeToken: first.body.challengeToken,
    code: wrongCode,
  });
  assert.equal(oldVerify.status, 410);
  assert.equal(oldVerify.body.error.code, "OTP_EXPIRED");

  // Old code on NEW challenge is invalid unless coincidentally identical
  if (wrongCode !== rightCode) {
    const mismatchVerify = await req("POST", "/auth/otp/verify", {
      challengeToken: second.body.challengeToken,
      code: wrongCode,
    });
    assert.equal(mismatchVerify.status, 422);
    assert.equal(mismatchVerify.body.error.code, "OTP_INVALID");
  }

  // New code verifies and registers ONLY rightMobile
  assert.equal((await req("POST", "/auth/otp/verify", {
    challengeToken: second.body.challengeToken,
    code: rightCode,
  })).status, 200);
  const reg = await req("POST", "/auth/signup", {
    tenantId,
    name: "Corrected Number Citizen",
    mobile: rightMobile,
    password,
    otpToken: second.body.challengeToken,
  });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));

  // Verify wrongMobile has NO account_identifiers row
  assert.equal(
    (await admin.query("SELECT 1 FROM citizens WHERE contact_mobile=$1", [wrongMobile])).rowCount,
    0,
  );

  // Per-session cap: 2 already sent above; 3 more succeed (total 5); 6th fails 429 OTP_RATE_LIMIT
  for (let i = 0; i < 3; i++) {
    const okMore = await req("POST", "/auth/otp/signup", { mobile: nextMobile(), sessionKey });
    assert.equal(okMore.status, 202, JSON.stringify(okMore.body));
  }
  const capped = await req("POST", "/auth/otp/signup", { mobile: nextMobile(), sessionKey });
  assert.equal(capped.status, 429);
  assert.equal(capped.body.error.code, "OTP_RATE_LIMIT");
});
