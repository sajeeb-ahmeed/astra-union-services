import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { app } from "../src/app.js";
import { pool, adminConnectionString } from "../src/db.js";
import { closePdfBrowser } from "../src/pdf.js";
import { logOtpProvider, setOtpProvider } from "../src/otp.js";
import { demoPayloads } from "@astra/shared-schemas";

/**
 * Home-office model (owner decision, 30 Nov 2026): a citizen's office is
 * the union in their permanent address. Registration never asks for an
 * office; the account hosts at the office serving the claimed union or at
 * the configured default office. An uncovered union keeps the account and
 * profile fully functional but refuses service applications with
 * UNION_NOT_COVERED. Changing the permanent address to another covered
 * union moves the home office for new applications (migration 090) while
 * no history references the citizen row; with history, the mismatch is
 * reported and history never moves.
 */
type Session = { cookie: string; csrf: string; user: any };
const run = randomUUID().slice(0, 8);
const password = "Coverage-Synth-12!";
const admin = new pg.Pool({ connectionString: adminConnectionString });
let server: ReturnType<typeof app.listen>, base: string;
const owner: { current?: Session } = {};
type Office = { tenant: any; admin: Session };
let officeLegacy: Office, officeMapped: Office, officeSecond: Office;
let mappedUnion: string, secondUnion: string;
let unlistedCode: string;
const stamp = String(Date.now()).slice(-8);
let phoneSeq = 0;
const nextPhone = () => `013${stamp.slice(-6)}${String(phoneSeq++).padStart(2, "0")}`;

async function req(method: string, path: string, data?: unknown, session?: Session) {
  const response = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: {
      ...(data === undefined ? {} : { "Content-Type": "application/json" }),
      ...(session ? { Cookie: session.cookie, "X-CSRF-Token": session.csrf } : {}),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const type = response.headers.get("content-type") ?? "";
  return { status: response.status, body: type.includes("json") ? await response.json() : null };
}
async function login(email: string, p = password): Promise<Session> {
  const r = await fetch(`${base}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: p }),
  });
  const json = await r.json();
  assert.equal(r.status, 200, JSON.stringify(json));
  const cookieHeader = r.headers.get(["set", "cookie"].join("-"));
  assert.ok(cookieHeader, "login must return a session cookie");
  return { cookie: cookieHeader.split(";")[0], csrf: json.csrfToken, user: json.user };
}
async function buildOffice(slug: string, geography?: Record<string, string>): Promise<Office> {
  const created = await req(
    "POST",
    "/owner/tenants",
    {
      slug,
      nameBn: "পরীক্ষা অফিস",
      nameEn: `Coverage test office ${slug}`,
      ...(geography
        ? { geography }
        : { division: "Test Division", district: "Test District", upazila: "Test Upazila" }),
      officeType: "UNION",
      adminEmail: `admin@${slug}.test`,
      adminName: "Coverage Test Admin",
      adminPassword: password,
    },
    owner.current,
  );
  assert.equal(created.status, 201, JSON.stringify(created.body));
  return { tenant: created.body, admin: await login(`admin@${slug}.test`) };
}
const wardOf = async (unionCode: string) =>
  (await admin.query("SELECT code FROM geo_wards WHERE parent_code=$1 ORDER BY code LIMIT 1", [unionCode]))
    .rows[0].code as string;
const geoFor = async (unionCode: string) => ({
  divisionCode: "div-02",
  districtCode: "dis-19",
  upazilaCode: "upa-089",
  unionCode,
  wardCode: await wardOf(unionCode),
});
// OTP-first: the short signup must carry a verified code for its mobile.
const sentCodes: { mobile: string; code: string }[] = [];
async function signupToken(mobile: string) {
  const sent = await req("POST", "/auth/otp/signup", { mobile });
  assert.equal(sent.status, 202, JSON.stringify(sent.body));
  const code = [...sentCodes].reverse().find((s) => s.mobile === mobile)!.code;
  const ok = await req("POST", "/auth/otp/verify", { challengeToken: sent.body.challengeToken, code });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  return sent.body.challengeToken as string;
}
async function fullSignup(email: string, geography?: Record<string, string>, tenantId?: string) {
  return req("POST", "/auth/signup", {
    email,
    password,
    displayName: "Coverage Citizen",
    ...(tenantId ? { tenantId } : {}),
    nameBn: "কভারেজ নাগরিক",
    nameEn: "Coverage Citizen",
    dateOfBirth: "1996-03-04",
    addressBn: "কভারেজ ঠিকানা",
    addressEn: "Coverage address",
    ...(geography ? { geography } : {}),
  });
}
async function citizenOf(email: string) {
  const row = (
    await admin.query(
      "SELECT c.* FROM citizens c JOIN platform_users u ON u.id=c.user_id WHERE u.email=$1",
      [email],
    )
  ).rows[0];
  assert.ok(row, `citizen row for ${email}`);
  return row;
}
async function applyAs(session: Session, citizenId: string, serviceNo = 12) {
  return req(
    "POST",
    "/applications",
    { citizenId, serviceNo, payload: demoPayloads[serviceNo as keyof typeof demoPayloads] },
    session,
  );
}

before(async () => {
  setOtpProvider({ async send({ mobile, code }) { sentCodes.push({ mobile, code }); } });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
  owner.current = await login("owner@astra.demo.test", "Demo-Phase1!");
  officeLegacy = await buildOffice(`coverage-legacy-${run}`);
  // Pick unions no other test file claims (the suite shares one database;
  // other files map offices onto uni-0001).
  const freeUnions = (
    await admin.query(
      `SELECT u.code FROM geo_unions u WHERE u.parent_code='upa-089' AND u.code <> 'uni-0001'
       AND NOT EXISTS (SELECT 1 FROM tenants t WHERE t.status='ACTIVE' AND t.union_code=u.code)
       ORDER BY u.code LIMIT 3`,
    )
  ).rows.map((r: any) => r.code as string);
  assert.ok(freeUnions.length >= 3, "upa-089 must hold three unclaimed unions");
  [mappedUnion, secondUnion, unlistedCode] = freeUnions;
  officeMapped = await buildOffice(`coverage-mapped-${run}`, {
    divisionCode: "div-02",
    districtCode: "dis-19",
    upazilaCode: "upa-089",
    unionCode: mappedUnion,
  });
  officeSecond = await buildOffice(`coverage-second-${run}`, {
    divisionCode: "div-02",
    districtCode: "dis-19",
    upazilaCode: "upa-089",
    unionCode: secondUnion,
  });
  process.env.DEFAULT_SIGNUP_OFFICE_SLUG = officeLegacy.tenant.slug;
});
after(async () => {
  setOtpProvider(logOtpProvider);
  delete process.env.DEFAULT_SIGNUP_OFFICE_SLUG;
  await closePdfBrowser();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await admin.end();
  await pool.end();
});

test("coverage: signup without an office hosts at the configured default office", async () => {
  const email = `coverage-default-${run}@synthetic.test`;
  const phone = nextPhone();
  const created = await req("POST", "/auth/signup", {
    name: "Coverage Citizen",
    mobile: phone,
    password,
    email,
    otpToken: await signupToken(phone),
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const citizen = await citizenOf(email);
  assert.equal(citizen.tenant_id, officeLegacy.tenant.id, "hosted at the default office");
  const session = await login(email);
  const coverage = await req("GET", `/citizens/${citizen.id}/office-coverage`, undefined, session);
  assert.equal(coverage.status, 200, JSON.stringify(coverage.body));
  assert.equal(coverage.body.status, "legacy_office");
});

test("coverage: a covered citizen registers at the serving office and can apply", async () => {
  const email = `coverage-covered-${run}@synthetic.test`;
  const created = await fullSignup(email, await geoFor(mappedUnion));
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const citizen = await citizenOf(email);
  assert.equal(citizen.tenant_id, officeMapped.tenant.id, "host resolved from the permanent union");
  const session = await login(email);
  const coverage = await req("GET", `/citizens/${citizen.id}/office-coverage`, undefined, session);
  assert.equal(coverage.body.status, "covered");
  assert.equal(coverage.body.office.id, officeMapped.tenant.id);
  const applied = await applyAs(session, citizen.id);
  assert.equal(applied.status, 201, JSON.stringify(applied.body));
  assert.equal(applied.body.tenantId, officeMapped.tenant.id);
});

test("coverage: an uncovered union keeps the profile but refuses applications", async () => {
  const email = `coverage-uncovered-${run}@synthetic.test`;
  const created = await fullSignup(email, await geoFor(unlistedCode));
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const citizen = await citizenOf(email);
  assert.equal(citizen.tenant_id, officeLegacy.tenant.id, "hosted at the default office");
  const session = await login(email);
  const coverage = await req("GET", `/citizens/${citizen.id}/office-coverage`, undefined, session);
  assert.equal(coverage.body.status, "uncovered");
  // The profile stays fully functional.
  const profile = await req(
    "PATCH",
    "/profile",
    { displayName: "Coverage Citizen", geography: await geoFor(unlistedCode) },
    session,
  );
  assert.equal(profile.status, 200, JSON.stringify(profile.body));
  assert.equal(profile.body.officeCoverage.status, "uncovered");
  const applied = await applyAs(session, citizen.id);
  assert.equal(applied.status, 422, JSON.stringify(applied.body));
  assert.equal(applied.body.error.code, "UNION_NOT_COVERED");
  assert.match(applied.body.error.message, /আপনার ইউনিয়ন এখনো সেবার আওতায় আসেনি/);
});

test("coverage: no permanent union yet prompts profile completion", async () => {
  const email = `coverage-nounion-${run}@synthetic.test`;
  const phone = nextPhone();
  const created = await req("POST", "/auth/signup", {
    tenantId: officeMapped.tenant.id,
    name: "Coverage Citizen",
    mobile: phone,
    password,
    email,
    otpToken: await signupToken(phone),
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const citizen = await citizenOf(email);
  // Simulate a profile whose permanent union was never set.
  await admin.query(
    "UPDATE citizens SET division_code=NULL, district_code=NULL, upazila_code=NULL, union_code=NULL, ward_code=NULL WHERE id=$1",
    [citizen.id],
  );
  const session = await login(email);
  const coverage = await req("GET", `/citizens/${citizen.id}/office-coverage`, undefined, session);
  assert.equal(coverage.body.status, "no_union");
  const applied = await applyAs(session, citizen.id);
  assert.equal(applied.status, 409, JSON.stringify(applied.body));
  assert.equal(applied.body.error.code, "PROFILE_INCOMPLETE");
});

test("coverage: changing the permanent address moves the home office for new applications", async () => {
  const email = `coverage-move-${run}@synthetic.test`;
  const created = await fullSignup(email, await geoFor(unlistedCode), officeLegacy.tenant.id);
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const citizen = await citizenOf(email);
  assert.equal(citizen.tenant_id, officeLegacy.tenant.id);
  const session = await login(email);
  // Move the permanent address into the mapped office's union.
  const moved = await req(
    "PATCH",
    "/profile",
    { displayName: "Coverage Citizen", geography: await geoFor(mappedUnion) },
    session,
  );
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.equal(moved.body.officeCoverage.status, "covered");
  assert.equal(moved.body.officeCoverage.office.id, officeMapped.tenant.id);
  const after = await citizenOf(email);
  assert.equal(after.tenant_id, officeMapped.tenant.id, "the citizen row moved home");
  const applied = await applyAs(session, citizen.id);
  assert.equal(applied.status, 201, JSON.stringify(applied.body));
  assert.equal(applied.body.tenantId, officeMapped.tenant.id);
});

test("coverage: with history, an address change reports the mismatch and history stays", async () => {
  const email = `coverage-history-${run}@synthetic.test`;
  const created = await fullSignup(email, await geoFor(mappedUnion));
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const citizen = await citizenOf(email);
  const session = await login(email);
  const applied = await applyAs(session, citizen.id);
  assert.equal(applied.status, 201, JSON.stringify(applied.body));
  const applicationId = applied.body.id;

  const moved = await req(
    "PATCH",
    "/profile",
    { displayName: "Coverage Citizen", geography: await geoFor(secondUnion) },
    session,
  );
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.equal(moved.body.officeCoverage.status, "office_mismatch");
  assert.equal(moved.body.officeCoverage.office.id, officeSecond.tenant.id);
  const after = await citizenOf(email);
  assert.equal(after.tenant_id, officeMapped.tenant.id, "history never moves");

  const refused = await applyAs(session, citizen.id);
  assert.equal(refused.status, 422, JSON.stringify(refused.body));
  assert.equal(refused.body.error.code, "OFFICE_MISMATCH");

  const old = await req("GET", `/applications/${applicationId}`, undefined, session);
  assert.equal(old.status, 200, JSON.stringify(old.body));
});

test("coverage: two offices at one union — a citizen stays with their own office", async () => {
  const twin = await buildOffice(`coverage-twin-${run}`, {
    divisionCode: "div-02",
    districtCode: "dis-19",
    upazilaCode: "upa-089",
    unionCode: mappedUnion,
  });
  const email = `coverage-twin-${run}@synthetic.test`;
  const created = await fullSignup(email, await geoFor(mappedUnion), twin.tenant.id);
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const citizen = await citizenOf(email);
  assert.equal(citizen.tenant_id, twin.tenant.id);
  const session = await login(email);
  const coverage = await req("GET", `/citizens/${citizen.id}/office-coverage`, undefined, session);
  assert.equal(coverage.body.status, "covered", JSON.stringify(coverage.body));
  assert.equal(coverage.body.office.id, twin.tenant.id, "the home office serves the union, so no move");
  const applied = await applyAs(session, citizen.id);
  assert.equal(applied.status, 201, JSON.stringify(applied.body));
  assert.equal(applied.body.tenantId, twin.tenant.id);
});
