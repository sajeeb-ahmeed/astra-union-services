import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { app } from "../src/app.js";
import { adminConnectionString } from "../src/db.js";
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
let staffSession: Session;
let citizenSession: Session;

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
  const body = ct.includes("application/json")
    ? await res.json()
    : Buffer.from(await res.arrayBuffer());
  return { status: res.status, body, headers: res.headers };
}

async function signIn(email: string, pwd = password): Promise<Session> {
  const res = await fetch(`${base}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: pwd }),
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

  const ownerEmail = `owner-p3-${run}@synthetic.test`;
  const staffEmail = `udc-p3-${run}@synthetic.test`;
  const citizenEmail = `cit-p3-${run}@synthetic.test`;
  const hash = hashPassword(password);

  tenantId = (
    await db.query(
      `INSERT INTO tenants(slug, name_bn, name_en, division_code, district_code, upazila_code, union_code, billing_mode, status, verification_status)
       VALUES($1,'ফেজ৩ টেস্ট ইউনিয়ন','Phase3 Test Union',$2,$3,$4,$5,'PER_CERTIFICATE','ACTIVE','VERIFIED') RETURNING id`,
      [`p3-${run}`, GEO.divisionCode, GEO.districtCode, GEO.upazilaCode, GEO.unionCode],
    )
  ).rows[0].id;

  await db.query(
    "INSERT INTO platform_users(email, display_name, password_hash, platform_role) VALUES($1,'Owner P3',$2,'owner')",
    [ownerEmail, hash],
  );
  const staffId = (
    await db.query(
      "INSERT INTO platform_users(email, display_name, password_hash) VALUES($1,'Staff P3',$2) RETURNING id",
      [staffEmail, hash],
    )
  ).rows[0].id;
  await db.query(
    "INSERT INTO staff_memberships(tenant_id, user_id, role, active) VALUES($1,$2,'staff',true)",
    [tenantId, staffId],
  );
  const citUserId = (
    await db.query(
      "INSERT INTO platform_users(email, display_name, password_hash) VALUES($1,'Citizen P3',$2) RETURNING id",
      [citizenEmail, hash],
    )
  ).rows[0].id;
  await db.query(
    "INSERT INTO staff_memberships(tenant_id, user_id, role, active) VALUES($1,$2,'citizen',true)",
    [tenantId, citUserId],
  );

  ownerSession = await signIn(ownerEmail);
  staffSession = await signIn(staffEmail);
  citizenSession = await signIn(citizenEmail);
});

after(async () => {
  try {
    await db.query(
      `UPDATE certificate_templates SET header_bn='', header_en='', address_bn='', address_en='',
       title_bn='', title_en='', body_bn='', body_en='', footer_bn='', footer_en='',
       selected_fields='[]'::jsonb, bilingual_enabled=true, enabled=true
       WHERE service_no IN (3, 4)`,
    );
  } catch {
    // ignore
  }
  await closePdfBrowser();
  await new Promise<void>((r) => server.close(() => r()));
  await db.end();
});

test("Part C Phase 3: Certificate Builder is Owner-only and covers all 47 services", async () => {
  const deniedStaff = await req("GET", "/owner/certificate-templates", undefined, staffSession);
  assert.equal(deniedStaff.status, 403);
  const deniedCit = await req("GET", "/owner/certificate-templates", undefined, citizenSession);
  assert.equal(deniedCit.status, 403);

  const ok = await req("GET", "/owner/certificate-templates", undefined, ownerSession);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.templates.length, 47);
  assert.equal(ok.body.lockedChrome.paperBackground, "#FFFFFF"); // R36: white paper (sample-certificate match)
  assert.equal(ok.body.lockedChrome.qrCorner, "top-left");
  assert.equal(ok.body.lockedChrome.photoCorner, "top-right");
  assert.equal(ok.body.lockedChrome.sonodDigits, 14);
  assert.equal(ok.body.lockedChrome.verifyFooterCorner, "bottom-left");
});

test("Part C Phase 3: Edit, preview (HTML + PDF + XSS escaping), copy, toggle, history, reset", async () => {
  const saveRes = await req(
    "PUT",
    "/owner/certificate-templates/3",
    {
      headerBn: "কাস্টম সাভার ইউনিয়ন পরিষদ",
      headerEn: "Custom Savar Union Parishad",
      titleBn: "বিশেষ নাগরিক সনদ (কাস্টম)",
      titleEn: "Special Citizenship Certificate (Custom)",
      bodyBn: "প্রত্যয়ন করা যাচ্ছে যে {applicantName}, পিতা: {fatherName}, ঠিকানা: {address}। স্ক্রিপ্ট <script>alert(1)</script> নিরাপদ।",
      bodyEn: "Certified that {applicantName}, father {fatherName}, address {address}.",
      footerBn: "এই সনদটি ডিজিটালভাবে যাচাইযোগ্য।",
      footerEn: "Digitally verifiable certificate note.",
      selectedFields: ["nid", "applicantName"],
      bilingualEnabled: true,
      enabled: true,
    },
    ownerSession,
  );
  assert.equal(saveRes.status, 200);
  assert.equal(saveRes.body.template.serviceNo, 3);
  assert.equal(saveRes.body.template.hasCustomContent, true);

  // Preview HTML BN — verifies interpolated tokens, XSS escaping, AND all locked chromes
  const previewBn = await req(
    "POST",
    "/owner/certificate-templates/3/preview",
    { lang: "bn", format: "html" },
    ownerSession,
  );
  assert.equal(previewBn.status, 200);
  const html = String(previewBn.body.html);
  assert.match(html, /#FFFFFF/); // R36 white paper
  assert.match(html, /head-side/);
  assert.match(html, /head-side-r/);
  assert.match(html, /কাস্টম সাভার ইউনিয়ন পরিষদ/);
  assert.match(html, /বিশেষ নাগরিক সনদ \(কাস্টম\)/);
  assert.match(html, /মোঃ করিম উদ্দিন/);
  assert.match(html, /মোঃ রহিম উদ্দিন/);
  assert.match(html, /এই সনদটি ডিজিটালভাবে যাচাইযোগ্য/);
  assert.match(html, /যাচাইকরণ:/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.equal(html.includes("<script>alert(1)</script>"), false);

  // Preview PDF EN
  const previewPdf = await req(
    "POST",
    "/owner/certificate-templates/3/preview",
    { lang: "en", format: "pdf" },
    ownerSession,
  );
  assert.equal(previewPdf.status, 200);
  assert.ok(Buffer.isBuffer(previewPdf.body));
  assert.equal(previewPdf.body.subarray(0, 5).toString("utf8"), "%PDF-");

  // Copy 3 -> 4
  const copyRes = await req(
    "POST",
    "/owner/certificate-templates/4/copy",
    { sourceServiceNo: 3 },
    ownerSession,
  );
  assert.equal(copyRes.status, 200);
  assert.equal(copyRes.body.template.serviceNo, 4);
  assert.equal(copyRes.body.template.titleBn, "বিশেষ নাগরিক সনদ (কাস্টম)");

  // Toggle disabled
  const toggleRes = await req(
    "PUT",
    "/owner/certificate-templates/4",
    { enabled: false },
    ownerSession,
  );
  assert.equal(toggleRes.status, 200);
  assert.equal(toggleRes.body.template.enabled, false);

  // History check
  const histRes = await req(
    "GET",
    "/owner/certificate-templates/4/history",
    undefined,
    ownerSession,
  );
  assert.equal(histRes.status, 200);
  assert.ok(histRes.body.history.length >= 2);

  // Reset 3 & 4 cleanly
  const r3 = await req("POST", "/owner/certificate-templates/3/reset", undefined, ownerSession);
  const r4 = await req("POST", "/owner/certificate-templates/4/reset", undefined, ownerSession);
  assert.equal(r3.status, 200);
  assert.equal(r4.status, 200);
  assert.equal(r3.body.template.hasCustomContent, false);
});
