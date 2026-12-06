/**
 * QA Fix 6 (C-5, 6 Dec 2026): application payloads (JSONB) must not hold
 * raw NIDs at rest. Stored form is cipher ("enc:" + AES-256-GCM); reads
 * reveal in memory so citizen views, staff masking (S-010) and issuance
 * behave exactly as before.
 * Flow modelled on certificate-hash.test.ts (synthetic office, svc 2
 * whose demo payload carries nid_number).
 */
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { getDemoPayload } from "@astra/shared-schemas";
import { app } from "../src/app.js";
import { pool, adminConnectionString } from "../src/db.js";
import { closePdfBrowser } from "../src/pdf.js";
import pg from "pg";

process.env.DEMO_SETTLE_ENABLED = "true";
const run = randomUUID().slice(0, 8);
const password = randomBytes(12).toString("base64url");
const admin = new pg.Pool({ connectionString: adminConnectionString });
const NID = "1987654321"; // distinctive 10-digit synthetic NID

type Session = { cookie: string; csrf: string; user: any };
const sessions: Record<string, Session> = {};
let server: ReturnType<typeof app.listen>, base: string;

async function api(method: string, path: string, data?: unknown, session?: Session) {
  const response = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: {
      ...(data === undefined ? {} : { "Content-Type": "application/json" }),
      ...(session ? { Cookie: session.cookie, "X-CSRF-Token": session.csrf } : {}),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const text = await response.text();
  return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) : {} };
}
async function login(key: string, email: string, secret = password) {
  const response = await api("POST", "/auth/login", { email, password: secret });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  sessions[key] = {
    cookie: response.headers.getSetCookie().map((c) => c.split(";")[0]).join("; "),
    csrf: response.body.csrfToken,
    user: response.body.user,
  };
}

let approver: Session, staff: Session, citizen: Session, citizenId: string;
before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
  const slug = `paynid-${run}`;
  await login("owner", "owner@astra.demo.test", "Demo-Phase1!");
  const created = await api(
    "POST",
    "/owner/tenants",
    {
      slug,
      nameBn: "পরীক্ষা অফিস",
      nameEn: "Synthetic payload-NID office",
      division: "Test Division",
      district: "Test District",
      upazila: "Test Upazila",
      officeType: "UNION",
      adminEmail: `admin@${slug}.test`,
      adminName: "Synthetic payload-NID admin",
      adminPassword: password,
    },
    sessions.owner,
  );
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const office = created.body;
  await login("admin", `admin@${slug}.test`);
  for (const role of ["approver", "staff", "finance"]) {
    const response = await api(
      "POST",
      "/admin/users",
      { email: `${role}@${slug}.test`, displayName: `Synthetic payload-NID ${role}`, password, role },
      sessions.admin,
    );
    assert.equal(response.status, 201, JSON.stringify(response.body));
    await login(role, response.body.email);
  }
  approver = sessions.approver!;
  staff = sessions.staff!;
  const authorization = await api(
    "PUT",
    `/admin/authorizations/${approver.user.id}/2`,
    { active: true, authorityNote: "Synthetic payload-NID regression only" },
    sessions.admin,
  );
  assert.equal(authorization.status, 200, JSON.stringify(authorization.body));
  const email = `citizen-${run}@paynid.synthetic.test`;
  const signup = await api("POST", "/auth/signup", {
    email,
    password,
    displayName: "Synthetic payload-NID citizen",
    tenantId: office.id,
    nameBn: "পরীক্ষা নাগরিক",
    nameEn: "Synthetic payload-NID citizen",
    dateOfBirth: "1998-02-03",
    addressBn: "পরীক্ষা ঠিকানা",
    addressEn: "Synthetic payload-NID address",
    syntheticReference: `REF-PAYNID-${run}`,
  });
  assert.equal(signup.status, 201, JSON.stringify(signup.body));
  await login("citizen", email);
  citizen = sessions.citizen!;
  citizenId = (await api("GET", "/citizens", undefined, citizen)).body.items[0].id;
  const order = await api("POST", "/billing/orders", { kind: "subscription", planId: "standard-monthly" }, sessions.finance);
  assert.equal(order.status, 201, JSON.stringify(order.body));
  assert.equal((await api("POST", `/billing/orders/${order.body.id}/demo-settle`, {}, sessions.finance)).status, 200);
});
after(async () => {
  await closePdfBrowser();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await admin.end();
  await pool.end();
});

test("Fix 6: payload NID is cipher at rest; citizen/staff/issuance reads unchanged", async () => {
  delete process.env.ISSUANCE_MODE;
  const payload = { ...getDemoPayload(2), nid_number: NID };
  const created = await api("POST", "/applications", { citizenId, serviceNo: 2, payload }, citizen);
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.id as string;

  // At rest: no plaintext NID anywhere in the stored payload; cipher form.
  const stored = (
    await admin.query(
      "SELECT payload::text AS text, payload->>'nid_number' AS nid FROM application_payload_versions WHERE application_id=$1 ORDER BY version DESC LIMIT 1",
      [id],
    )
  ).rows[0];
  assert.ok(!stored.text.includes(NID), "stored payload must not contain the plaintext NID");
  assert.ok(String(stored.nid).startsWith("enc:"), "stored nid_number is cipher form");

  // Citizen read reveals the original value.
  const citizenView = await api("GET", `/applications/${id}`, undefined, citizen);
  assert.equal(citizenView.status, 200, JSON.stringify(citizenView.body));
  assert.equal(citizenView.body.payload.nid_number, NID, "citizen sees their own NID");

  // Staff read is masked (S-010), exactly as before.
  const staffView = await api("GET", `/applications/${id}`, undefined, staff);
  assert.equal(staffView.status, 200, JSON.stringify(staffView.body));
  assert.equal(staffView.body.payload.nid_number, "••••321", "staff sees the masked hint only");

  // Staff PATCH round-trip with the masked value restores the original
  // (S-010 restore path reads the stored payload through reveal).
  const patched = await api(
    "PATCH",
    `/applications/${id}`,
    { payload: { ...staffView.body.payload } },
    staff,
  );
  assert.equal(patched.status, 200, JSON.stringify(patched.body));
  const afterPatch = await api("GET", `/applications/${id}`, undefined, citizen);
  assert.equal(afterPatch.body.payload.nid_number, NID, "masked round-trip keeps the real NID");
  const storedAfterPatch = (
    await admin.query(
      "SELECT payload::text AS text FROM application_payload_versions WHERE application_id=$1 ORDER BY version DESC LIMIT 1",
      [id],
    )
  ).rows[0];
  assert.ok(!storedAfterPatch.text.includes(NID), "patched version is cipher at rest too");

  // Issuance still works end-to-end (certificate rendering reveals payload).
  assert.equal((await api("POST", `/applications/${id}/transition`, { action: "submit" }, citizen)).status, 200);
  const issued = await api("POST", `/applications/${id}/transition`, { action: "approve" }, approver);
  assert.equal(issued.status, 200, JSON.stringify(issued.body));
  assert.equal(issued.body.state, "ISSUED");
});
