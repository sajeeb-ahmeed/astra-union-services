import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { getDemoPayload } from "@astra/shared-schemas";
import { app } from "../src/app.js";
import { pool, adminConnectionString } from "../src/db.js";
import { closePdfBrowser } from "../src/pdf.js";
import { checkDesign, starterDesign } from "../src/certificate-studio.js";

/**
 * Owner certificate design studio (Md add-on 2, 3 Dec 2026): formats are
 * versioned; issuance uses the assigned format's latest version and records
 * it; an issued certificate never changes when the format is edited; the QR
 * code, certificate number and verify line can never be removed or made
 * unreadable.
 */
type Session = { cookie: string; csrf: string; user: any };
const run = randomUUID().slice(0, 8);
const password = randomBytes(12).toString("base64url");
const admin = new pg.Pool({ connectionString: adminConnectionString });
let server: ReturnType<typeof app.listen>, base: string;
let owner: Session;
const SERVICE = 45;
let office: { tenant: any; staff: Session; approver: Session; citizenId: string };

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
  return {
    status: response.status,
    body: type.includes("json") ? await response.json() : Buffer.from(await response.arrayBuffer()),
  } as { status: number; body: any };
}
async function login(email: string, p = password): Promise<Session> {
  const r = await fetch(`${base}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: p }),
  });
  const json = await r.json();
  assert.equal(r.status, 200, JSON.stringify(json));
  return { cookie: r.headers.get(["set", "cookie"].join("-"))!.split(";")[0], csrf: json.csrfToken, user: json.user };
}
async function buildOffice(slug: string) {
  const created = await req(
    "POST",
    "/owner/tenants",
    {
      slug,
      nameBn: "ডিজাইন স্টুডিও পরীক্ষা অফিস",
      nameEn: `Studio test office ${slug}`,
      division: "Test Division",
      district: "Test District",
      upazila: "Test Upazila",
      officeType: "UNION",
      adminEmail: `admin@${slug}.test`,
      adminName: "Studio Admin",
      adminPassword: password,
    },
    owner,
  );
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const adminSession = await login(`admin@${slug}.test`);
  const sessions: Record<string, Session> = {};
  for (const roleName of ["approver", "staff"]) {
    const u = await req("POST", "/admin/users", { email: `${roleName}@${slug}.test`, displayName: `Test ${roleName}`, password, role: roleName }, adminSession);
    assert.equal(u.status, 201, JSON.stringify(u.body));
    sessions[roleName] = await login(`${roleName}@${slug}.test`);
  }
  const auth = await req(
    "PUT",
    `/admin/authorizations/${sessions.approver.user.id}/${SERVICE}`,
    { active: true, authorityNote: "Synthetic studio approval authority" },
    adminSession,
  );
  assert.equal(auth.status, 200, JSON.stringify(auth.body));
  const sig = await req(
    "PUT",
    "/office/certificate-assets/signature",
    {
      mimeType: "image/png",
      base64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      reason: "Synthetic signature fixture for studio tests; not a real chairman signature",
    },
    sessions.approver,
  );
  assert.ok([200, 201].includes(sig.status), JSON.stringify(sig.body));
  const email = `citizen-${slug}@synthetic.test`;
  const signup = await req("POST", "/auth/signup", {
    email,
    password,
    displayName: "Studio Citizen",
    tenantId: created.body.id,
    nameBn: "স্টুডিও নাগরিক",
    nameEn: "Studio Citizen",
    dateOfBirth: "1998-02-03",
    addressBn: "পরীক্ষা ঠিকানা",
    addressEn: "Test address only",
    syntheticReference: `REF-${slug}`,
  });
  assert.equal(signup.status, 201, JSON.stringify(signup.body));
  const citizen = await login(email);
  const citizenId = (await req("GET", "/citizens", undefined, citizen)).body.items[0].id;
  // The platform fee is paid at submit (applyGateway), so issuance charges nothing more.
  await admin.query("UPDATE tenants SET billing_mode='PER_CERTIFICATE' WHERE id=$1", [created.body.id]);
  return { tenant: created.body, staff: sessions.staff, approver: sessions.approver, citizenId };
}
async function issueOne() {
  const created = await req(
    "POST",
    "/applications",
    { citizenId: office.citizenId, serviceNo: SERVICE, payload: { ...getDemoPayload(SERVICE), language_bn: true, language_en: false } },
    office.staff,
  );
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const s = await req("POST", `/applications/${created.body.id}/transition`, { action: "submit", applyGateway: "manual" }, office.staff);
  assert.equal(s.status, 200, JSON.stringify(s.body));
  const a = await req("POST", `/applications/${created.body.id}/transition`, { action: "approve", certificateLanguages: "bn" }, office.approver);
  assert.equal(a.status, 200, JSON.stringify(a.body));
  return a.body.certificate.id as string;
}
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
  owner = await login("owner@astra.demo.test", "Demo-Phase1!");
  office = await buildOffice(`studio-${run}`);
});
after(async () => {
  try {
    await admin.query("DELETE FROM certificate_format_assignments WHERE scope=$1", [`service:${SERVICE}`]);
  } finally {
    server?.close();
    await closePdfBrowser();
    await admin.end();
    await pool.end();
  }
});

test("STUDIO-01: guardrails — the QR code, number and verify line stay present, readable and uncovered", () => {
  const good = starterDesign();
  assert.equal(checkDesign(good).ok, true);
  const noQr = { ...good, elements: good.elements.filter((e) => e.type !== "qr") };
  const r1 = checkDesign(noQr);
  assert.equal(r1.ok, false);
  assert.ok(!r1.ok && r1.issues.some((i) => i.code === "QR_REQUIRED_ONCE"));
  const covered = { ...good, elements: [...good.elements, { type: "image", id: "cover", x: 20, y: 222, w: 30, h: 30, src: "data:image/png;base64,iVBORw0KGgo=", opacity: 1 }] };
  const r2 = checkDesign(covered);
  assert.ok(!r2.ok && r2.issues.some((i) => i.code === "QR_COVERED"));
  const faint = { ...good, elements: good.elements.map((e) => (e.type === "number" ? { ...e, color: "#F5F0E0" } : e)) };
  const r3 = checkDesign(faint);
  assert.ok(!r3.ok && r3.issues.some((i) => i.code === "LOW_CONTRAST"));
  const tiny = { ...good, elements: good.elements.map((e) => (e.type === "verifyLine" ? { ...e, fontSize: 5 } : e)) };
  assert.ok(!checkDesign(tiny).ok);
  const offPage = { ...good, elements: good.elements.map((e) => (e.type === "qr" ? { ...e, x: 195 } : e)) };
  const r5 = checkDesign(offPage);
  assert.ok(!r5.ok && r5.issues.some((i) => i.code === "OFF_PAGE"));
});

test("STUDIO-02: owner-only; a new format from scratch previews, is assigned, and the certificate is issued with it", async () => {
  assert.equal((await req("GET", "/owner/certificate-formats", undefined, office.staff)).status, 403);
  const created = await req("POST", "/owner/certificate-formats", { name: `QA format ${run}` }, owner);
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.id;
  const bad = await req("POST", `/owner/certificate-formats/${id}/versions`, { design: { ...created.body.design, elements: created.body.design.elements.filter((e: any) => e.type !== "number") } }, owner);
  assert.equal(bad.status, 422);
  assert.equal(bad.body.error.code, "DESIGN_GUARDRAIL");
  const preview = await req("POST", "/owner/certificate-studio/preview", { design: created.body.design, serviceNo: SERVICE, lang: "bn" }, owner);
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.doesNotMatch(preview.body.html, /DEMO CERTIFICATE/, "no demo wording in any mode (Md 5 Dec)");
  assert.match(preview.body.html, /verify\?searchText=/);
  const assigned = await req("PUT", `/owner/certificate-format-assignments/service:${SERVICE}`, { formatId: id }, owner);
  assert.equal(assigned.status, 200, JSON.stringify(assigned.body));

  const certId = await issueOne();
  const row = (await admin.query("SELECT format_id, format_version FROM certificates WHERE id=$1", [certId])).rows[0];
  assert.deepEqual(row, { format_id: id, format_version: 1 });
  const pdf1 = await req("GET", `/certificates/${certId}/pdf`, undefined, office.approver);
  assert.equal(pdf1.status, 200);
  assert.ok(Buffer.isBuffer(pdf1.body) && pdf1.body.subarray(0, 5).toString() === "%PDF-");

  // Edit the format → version 2; the issued certificate keeps version 1 and its exact bytes.
  const v2design = structuredClone(created.body.design);
  v2design.page.background = "#FFFFFF";
  v2design.elements.find((e: any) => e.id === "title").fontSize = 26;
  const v2 = await req("POST", `/owner/certificate-formats/${id}/versions`, { design: v2design, note: "QA edit" }, owner);
  assert.equal(v2.status, 201, JSON.stringify(v2.body));
  assert.equal(v2.body.version, 2);
  const again = await req("GET", `/certificates/${certId}/pdf`, undefined, office.approver);
  assert.equal(sha(again.body), sha(pdf1.body), "an issued certificate never changes");
  assert.equal((await admin.query("SELECT format_version FROM certificates WHERE id=$1", [certId])).rows[0].format_version, 1);
  const cert2 = await issueOne();
  assert.equal((await admin.query("SELECT format_version FROM certificates WHERE id=$1", [cert2])).rows[0].format_version, 2);

  // Versions are append-only.
  await assert.rejects(admin.query("UPDATE certificate_format_versions SET note='x' WHERE format_id=$1", [id]));
  const detail = await req("GET", `/owner/certificate-formats/${id}`, undefined, owner);
  assert.deepEqual(detail.body.versions.map((v: any) => [v.version, v.issued]), [[2, 1], [1, 1]]);

  // Unassign → back to Template v7 (no format recorded).
  await req("PUT", `/owner/certificate-format-assignments/service:${SERVICE}`, { formatId: null }, owner);
  const cert3 = await issueOne();
  assert.deepEqual((await admin.query("SELECT format_id, format_version FROM certificates WHERE id=$1", [cert3])).rows[0], { format_id: null, format_version: null });
});
