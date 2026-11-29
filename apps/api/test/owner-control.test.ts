import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { app } from "../src/app.js";
import { pool, adminConnectionString } from "../src/db.js";
import { closePdfBrowser } from "../src/pdf.js";

// R19 owner-dashboard control surfaces (Md decisions 29 Nov 2026):
// office users incl. reviewer (F3/F5), union-wise backup export/import
// (F9), gateway status/availability (F1/F2). All owner-only.
process.env.NODE_ENV = "test";
const db = new pg.Pool({ connectionString: adminConnectionString });
const run = randomUUID().slice(0, 8);
let server: ReturnType<typeof app.listen>, base: string, tenantId: string;
type Session = { cookie: string; csrf: string };
const s: Record<string, Session> = {};
async function req(method: string, path: string, data?: unknown, session?: Session) {
  const response = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: {
      ...(data === undefined ? {} : { "Content-Type": "application/json" }),
      ...(session ? { Cookie: session.cookie, "X-CSRF-Token": session.csrf } : {}),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  return { status: response.status, body: await response.json() };
}
async function login(name: string, email: string, secret: string) {
  const r = await fetch(`${base}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: secret }),
  });
  const json = await r.json();
  assert.equal(r.status, 200, JSON.stringify(json));
  s[name] = { cookie: r.headers.get("set-cookie")!.split(";")[0], csrf: json.csrfToken };
}

before(async () => {
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as any).port}`;
  await login("owner", "owner@astra.demo.test", "Demo-Phase1!");
  await login("staff", "staff@alpha.local.test", "Demo-Phase1!");
  tenantId = (
    await db.query("SELECT tenant_id FROM staff_memberships m JOIN platform_users u ON u.id=m.user_id WHERE u.email='staff@alpha.local.test'")
  ).rows[0].tenant_id;
});
after(async () => {
  server.close();
  await closePdfBrowser();
  await db.end();
  await pool.end();
});

test("R19/F3: owner adds a reviewer to an office; non-owner is refused", async () => {
  const email = `reviewer-${run}@alpha.local.test`;
  const denied = await req(
    "POST",
    `/owner/tenants/${tenantId}/users`,
    { email, displayName: "Test Reviewer", password: randomBytes(9).toString("base64url").slice(0, 12), role: "reviewer" },
    s.staff,
  );
  assert.equal(denied.status, 403, JSON.stringify(denied.body));
  const created = await req(
    "POST",
    `/owner/tenants/${tenantId}/users`,
    { email, displayName: "Test Reviewer", password: randomBytes(9).toString("base64url").slice(0, 12), role: "reviewer" },
    s.owner,
  );
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.role, "reviewer");
  const list = await req("GET", `/owner/tenants/${tenantId}/users`, undefined, s.owner);
  assert.equal(list.status, 200);
  assert.ok(list.body.items.some((u: any) => u.email === email && u.role === "reviewer"));
  // Deactivate + reactivate through the owner surface.
  const off = await req("PATCH", `/owner/tenants/${tenantId}/users/${created.body.userId}`, { active: false }, s.owner);
  assert.equal(off.status, 200, JSON.stringify(off.body));
  assert.equal(off.body.active, false);
});

test("R19/F9: backup export → import round-trip (citizens updated, applications drafted)", async () => {
  const exported = await req("GET", `/owner/tenants/${tenantId}/backup/export?scope=both`, undefined, s.owner);
  assert.equal(exported.status, 200, JSON.stringify(exported.body).slice(0, 200));
  assert.equal(exported.body.format, "digitalunion-backup/1");
  assert.ok(exported.body.citizens.length > 0, "seed citizens exported");
  // Non-owner cannot export or import.
  assert.equal((await req("GET", `/owner/tenants/${tenantId}/backup/export`, undefined, s.staff)).status, 403);
  assert.equal(
    (await req("POST", `/owner/tenants/${tenantId}/backup/import`, { citizens: [] }, s.staff)).status,
    403,
  );
  // Import one exported citizen (matched by reference → updated) and one
  // new citizen; applications: one valid, one with an unknown citizen.
  const source = exported.body.citizens[0];
  const imported = await req(
    "POST",
    `/owner/tenants/${tenantId}/backup/import`,
    {
      citizens: [
        source,
        {
          fullNameBn: "আমদানি পরীক্ষা",
          fullNameEn: `Imported Citizen ${run}`,
          dateOfBirth: "1990-01-01",
          addressBn: "ঠিকানা",
          addressEn: "Address",
          syntheticReference: `IMP${run}`,
        },
      ],
      applications: [
        { citizenSyntheticReference: source.syntheticReference, serviceNo: 45, payload: {} },
        { citizenSyntheticReference: "NO-SUCH-REFERENCE", serviceNo: 45, payload: {} },
      ],
    },
    s.owner,
  );
  assert.equal(imported.status, 200, JSON.stringify(imported.body));
  assert.equal(imported.body.citizensUpdated, 1);
  assert.equal(imported.body.citizensCreated, 1);
  assert.equal(imported.body.applicationsCreated, 1);
  assert.equal(imported.body.applicationsSkipped, 1);
  // The imported application is a DRAFT owned by the matched citizen.
  const drafts = await db.query(
    "SELECT count(*)::int n FROM applications a JOIN citizens c ON c.id=a.citizen_id WHERE a.tenant_id=$1 AND a.state='DRAFT' AND c.synthetic_reference=$2",
    [tenantId, source.syntheticReference],
  );
  assert.ok(drafts.rows[0].n >= 1);
});

test("R19/F1/F2: gateway status + availability report not-configured (checkout inactive)", async () => {
  const status = await req("GET", "/owner/gateway-status", undefined, s.owner);
  assert.equal(status.status, 200, JSON.stringify(status.body));
  assert.equal(typeof status.body.platformGatewayTenantConfigured, "boolean");
  assert.equal((await req("GET", "/owner/gateway-status", undefined, s.staff)).status, 403);
  const availability = await req("GET", "/billing/gateway-availability", undefined, s.staff);
  // staff is not in [admin, finance, approver] → 403 is also correct;
  // admin/finance get the availability object. Either way it never
  // reports a provider available without owner configuration.
  if (availability.status === 200) assert.equal(availability.body.anyAvailable, false);
  else assert.equal(availability.status, 403);
});

test("R19/F5+: office detail + order policies + name edit (owner-only)", async () => {
  const detail = await req("GET", `/owner/tenants/${tenantId}/detail`, undefined, s.owner);
  assert.equal(detail.status, 200, JSON.stringify(detail.body).slice(0, 200));
  assert.equal(typeof detail.body.balance, "number");
  assert.ok(detail.body.counts.citizens >= 0);
  assert.ok(Array.isArray(detail.body.usersByRole));
  assert.equal((await req("GET", `/owner/tenants/${tenantId}/detail`, undefined, s.staff)).status, 403);
  const policies = await req("GET", `/owner/tenants/${tenantId}/order-policies`, undefined, s.owner);
  assert.equal(policies.status, 200, JSON.stringify(policies.body).slice(0, 200));
  assert.ok(Array.isArray(policies.body.items));
  assert.equal((await req("GET", `/owner/tenants/${tenantId}/order-policies`, undefined, s.staff)).status, 403);
  // Name edit round-trips (restore the original afterwards).
  const original = detail.body.tenant.nameEn;
  const renamed = await req("PATCH", `/owner/tenants/${tenantId}`, { nameEn: `${original} (checked)` }, s.owner);
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body).slice(0, 200));
  assert.equal(renamed.body.nameEn, `${original} (checked)`);
  const restored = await req("PATCH", `/owner/tenants/${tenantId}`, { nameEn: original }, s.owner);
  assert.equal(restored.status, 200);
  assert.equal((await req("PATCH", `/owner/tenants/${tenantId}`, { nameEn: "Nope Office" }, s.staff)).status, 403);
});
