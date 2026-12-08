// AUDIT-A01/A02 (Md live 2026-12-08): certificate download said
// "login required". Two defects: (A01) a cookie-less browser navigation to
// an authenticated download URL got raw 401 JSON instead of the sign-in
// page; (A02) the applications list never sent the certificate summary the
// Download Center reads, so issued rows showed no Bangla/English PDF
// buttons and a false "Revoked" label.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import pg from "pg";
import { demoPayloads } from "@astra/shared-schemas";
import { app } from "../src/app.js";
import { pool, adminConnectionString } from "../src/db.js";
import { closePdfBrowser } from "../src/pdf.js";

process.env.NODE_ENV = "test";
let server: ReturnType<typeof app.listen>, base: string, citizenId: string;
type Session = { cookie: string; csrf: string };
const s: Record<string, Session> = {};
const admin = new pg.Pool({ connectionString: adminConnectionString });
async function req(method: string, path: string, data?: unknown, who?: string) {
  const session = who ? s[who] : undefined;
  const response = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: {
      ...(data === undefined ? {} : { "Content-Type": "application/json" }),
      ...(session
        ? { Cookie: session.cookie, "X-CSRF-Token": session.csrf }
        : {}),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  return { status: response.status, body: await response.json() };
}
async function login(name: string) {
  const r = await fetch(`${base}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: `${name}@alpha.local.test`,
      password: "Demo-Phase1!",
    }),
  });
  const json = await r.json();
  assert.equal(r.status, 200, JSON.stringify(json));
  s[name] = {
    cookie: r.headers.get("set-cookie")!.split(";")[0],
    csrf: json.csrfToken,
  };
}

before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
  for (const name of ["staff", "approver", "citizen"]) await login(name);
  citizenId = (await req("GET", "/citizens", undefined, "citizen")).body
    .items[0].id;
  // Synthetic signature fixture so issuance gates can pass (W-002 pattern
  // from approval-chain.test.ts; removed again in after()).
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  const approverId = (
    await admin.query(
      "SELECT id FROM platform_users WHERE email='approver@alpha.local.test'",
    )
  ).rows[0].id;
  const tenantId = (
    await admin.query(
      "SELECT tenant_id FROM staff_memberships WHERE user_id=$1",
      [approverId],
    )
  ).rows[0].tenant_id;
  await admin.query(
    "INSERT INTO office_certificate_assets(tenant_id,kind,version,mime_type,byte_length,content_sha256,bytes,uploaded_by) VALUES($1,'SIGNATURE',1,'image/png',$2,$3,$4,$5) ON CONFLICT DO NOTHING",
    [
      tenantId,
      png.length,
      createHash("sha256").update(png).digest("hex"),
      png,
      approverId,
    ],
  );
});
after(async () => {
  await closePdfBrowser();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await pool.end();
  await admin.query(
    "DELETE FROM office_certificate_assets WHERE kind='SIGNATURE' AND tenant_id IN (SELECT tenant_id FROM staff_memberships WHERE user_id=(SELECT id FROM platform_users WHERE email='approver@alpha.local.test'))",
  );
  await admin.end();
});

test("AUDIT-A01: cookie-less browser navigation to a certificate PDF redirects to /login, fetch keeps the JSON 401 contract", async () => {
  const url = `${base}/api/v1/certificates/00000000-0000-0000-0000-000000000000/pdf`;
  const nav = await fetch(url, {
    headers: { Accept: "text/html,application/xhtml+xml" },
    redirect: "manual",
  });
  assert.equal(nav.status, 302);
  assert.equal(nav.headers.get("location"), "/login");
  const api = await fetch(url, { headers: { Accept: "application/json" } });
  assert.equal(api.status, 401);
  assert.equal((await api.json()).error.code, "LOGIN_REQUIRED");
});

test("AUDIT-A02: issued applications list carries the certificate summary the Download Center reads", async () => {
  const created = await req(
    "POST",
    "/applications",
    { citizenId, serviceNo: 45, payload: demoPayloads[45] },
    "staff",
  );
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.id as string;
  assert.equal(
    (await req("POST", `/applications/${id}/transition`, { action: "submit" }, "staff"))
      .status,
    200,
  );
  const approved = await req(
    "POST",
    `/applications/${id}/transition`,
    { action: "approve" },
    "approver",
  );
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  assert.ok(approved.body.certificate?.id, "issued certificate");

  const list = await req(
    "GET",
    "/applications?state=ISSUED&pageSize=100",
    undefined,
    "citizen",
  );
  assert.equal(list.status, 200);
  const row = list.body.items.find((i: any) => i.id === id);
  assert.ok(row, "issued row in citizen list");
  assert.equal(row.certificate?.id, approved.body.certificate.id);
  assert.equal(row.certificate?.number, approved.body.certificate.number);
  assert.equal(row.certificate?.status, "ISSUED");
  assert.equal(
    row.certificate?.pdfUrl,
    `/api/v1/certificates/${approved.body.certificate.id}/pdf`,
  );
  // The summary must never leak PDF bytes or the verification token.
  // AUDIT-SA03/SA04: the row names the citizen and the service itself.
  assert.ok(row.citizenNameBn || row.citizenNameEn, "citizen name on row");
  assert.ok(row.serviceNameBn, "service name (bn) on row");
  assert.ok(row.serviceNameEn, "service name (en) on row");
  assert.equal(row.certificate?.pdf, undefined);
  assert.equal(row.certificate?.verificationToken, undefined);
});

test("API-C2: public /services strips capture metadata", async () => {
  const r = await req("GET", "/services");
  assert.equal(r.status, 200);
  assert.equal(r.body.items.length, 47);
  for (const item of r.body.items) {
    for (const key of [
      "forms",
      "evidence_file",
      "evidence_limit",
      "initial_form_family",
      "limit",
      "initial_form_path_pattern",
      "initial_form_path_family",
      "field_group_codes",
      "service_specific_visible_field_names",
      "form_count",
    ]) {
      assert.equal(item[key], undefined, `${key} leaked for service ${item.service_no}`);
    }
    assert.ok(item.name_bn && item.name_en, "public names kept");
  }
});
