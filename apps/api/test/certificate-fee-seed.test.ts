/**
 * QA Fix 4 (L-2, 6 Dec 2026): issuance must not be blocked because the
 * global certificate-fee settings were never saved. `initialize` seeds
 * both fee keys as 0 (configured + free) when absent; the owner raising
 * fees later overwrites normally. Md approved the command as written
 * (auto-seed behaviour).
 */
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { getDemoPayload } from "@astra/shared-schemas";
import { app } from "../src/app.js";
import { pool, adminConnectionString } from "../src/db.js";
import { closePdfBrowser } from "../src/pdf.js";

const run = randomUUID().slice(0, 8);
const password = randomBytes(12).toString("base64url");
const admin = new pg.Pool({ connectionString: adminConnectionString });
const SERVICE = 45;

type Session = { cookie: string; csrf: string; user: any };
let server: ReturnType<typeof app.listen>, base: string;
let owner: Session, approver: Session, staff: Session, citizenId: string;
let feesBefore: { feeBnMinor: number; feeEnMinor: number; configured: boolean } | null = null;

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
  return { cookie: r.headers.get("set-cookie")!.split(";")[0], csrf: json.csrfToken, user: json.user };
}

before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
  owner = await login("owner@astra.demo.test", "Demo-Phase1!");
  feesBefore = (await req("GET", "/owner/certificate-fees", undefined, owner)).body;
  const slug = `feeseed-${run}`;
  const created = await req(
    "POST",
    "/owner/tenants",
    {
      slug,
      nameBn: "ফি সিড পরীক্ষা অফিস",
      nameEn: `Fee seed test office ${slug}`,
      division: "Test Division",
      district: "Test District",
      upazila: "Test Upazila",
      officeType: "UNION",
      adminEmail: `admin@${slug}.test`,
      adminName: "Fee Seed Admin",
      adminPassword: password,
    },
    owner,
  );
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const tenant = created.body;
  const adminSession = await login(`admin@${slug}.test`);
  const sessions: Record<string, Session> = {};
  for (const roleName of ["approver", "staff"]) {
    const u = await req(
      "POST",
      "/admin/users",
      { email: `${roleName}@${slug}.test`, displayName: `Test ${roleName}`, password, role: roleName },
      adminSession,
    );
    assert.equal(u.status, 201, JSON.stringify(u.body));
    sessions[roleName] = await login(`${roleName}@${slug}.test`);
  }
  approver = sessions.approver;
  staff = sessions.staff;
  const auth = await req(
    "PUT",
    `/admin/authorizations/${approver.user.id}/${SERVICE}`,
    { active: true, authorityNote: "Synthetic fee-seed approval authority" },
    adminSession,
  );
  assert.equal(auth.status, 200, JSON.stringify(auth.body));
  const email = `citizen-${slug}@synthetic.test`;
  const signup = await req("POST", "/auth/signup", {
    email,
    password,
    displayName: "Fee Seed Citizen",
    tenantId: tenant.id,
    nameBn: "পরীক্ষা নাগরিক",
    nameEn: "Test Citizen",
    dateOfBirth: "1998-02-03",
    addressBn: "পরীক্ষা ঠিকানা",
    addressEn: "Test address only",
    syntheticReference: `REF-${slug}`,
  });
  assert.equal(signup.status, 201, JSON.stringify(signup.body));
  const citizen = await login(email);
  citizenId = (await req("GET", "/citizens", undefined, citizen)).body.items[0].id;
});
after(async () => {
  try {
    if (feesBefore?.configured) {
      await req(
        "PUT",
        "/owner/certificate-fees",
        { feeBnMinor: feesBefore.feeBnMinor, feeEnMinor: feesBefore.feeEnMinor, reason: "Restore prices found by fee-seed test" },
        owner,
      );
    } else {
      await admin.query(
        "DELETE FROM platform_settings WHERE key IN ('certificate_fee_bn_minor','certificate_fee_en_minor')",
      );
    }
  } finally {
    await closePdfBrowser();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await admin.end();
    await pool.end();
  }
});

test("Fix 4: initialize seeds configured-free fees; issuance then succeeds with no owner fee action", async () => {
  // Start from the bug state: global fee settings never saved.
  await admin.query(
    "DELETE FROM platform_settings WHERE key IN ('certificate_fee_bn_minor','certificate_fee_en_minor')",
  );
  const beforeFees = (await req("GET", "/owner/certificate-fees", undefined, owner)).body;
  assert.equal(beforeFees.configured, false);

  // Per-certificate offices charge at issuance, not at submit — the mode
  // where an unconfigured global fee blocks issuance (QA L-2).
  const tenantId = (await admin.query("SELECT tenant_id FROM citizens WHERE id=$1", [citizenId])).rows[0].tenant_id;
  const mode = await req(
    "PUT",
    `/owner/tenants/${tenantId}/billing-mode`,
    { billingMode: "PER_CERTIFICATE", reason: "Synthetic switch to per-certificate billing (fee-seed test)" },
    owner,
  );
  assert.equal(mode.status, 200, JSON.stringify(mode.body));

  const created = await req(
    "POST",
    "/applications",
    {
      citizenId,
      serviceNo: SERVICE,
      payload: { ...getDemoPayload(SERVICE), language_bn: true, language_en: false },
    },
    staff,
  );
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.id as string;
  assert.equal((await req("POST", `/applications/${id}/transition`, { action: "submit" }, staff)).status, 200);

  // Bug repro: approval/issuance is refused while fees are unconfigured.
  const blocked = await req("POST", `/applications/${id}/transition`, { action: "approve" }, approver);
  assert.equal(blocked.status, 422, JSON.stringify(blocked.body));
  assert.equal(blocked.body?.error?.code ?? blocked.body?.code, "CERTIFICATE_FEE_NOT_CONFIGURED");

  // The deploy-time initialize seeds both keys as 0 (configured + free).
  // initialize requires OWNER_EMAIL/OWNER_PASSWORD; the seeded owner already
  // exists, so ON CONFLICT DO NOTHING preserves its password.
  execFileSync(process.execPath, ["--import", "tsx", "scripts/initialize.ts"], {
    cwd: process.cwd(),
    env: { ...process.env, OWNER_EMAIL: "owner@astra.demo.test", OWNER_PASSWORD: "Initialize-Seed-Test-2026!" },
    stdio: "pipe",
    timeout: 180_000,
  });
  const seeded = (await req("GET", "/owner/certificate-fees", undefined, owner)).body;
  assert.equal(seeded.configured, true, "initialize must seed both fee keys");
  assert.equal(seeded.feeBnMinor, 0);
  assert.equal(seeded.feeEnMinor, 0);

  // Same application now issues with no owner fee action (approval was
  // recorded by the blocked attempt; issuance completes it).
  const issued = await req("POST", `/applications/${id}/issue`, {}, approver);
  assert.equal(issued.status, 201, JSON.stringify(issued.body));
  assert.ok(issued.body.id, "certificate issued after seeding");
  const finalState = (await admin.query("SELECT state FROM applications WHERE id=$1", [id])).rows[0];
  assert.equal(finalState.state, "ISSUED");

  // Owner raising fees later overwrites the seed normally (15 BDT each).
  const raised = await req(
    "PUT",
    "/owner/certificate-fees",
    { feeBnMinor: 1500, feeEnMinor: 1500, reason: "Owner sets 15 BDT per certificate after seed" },
    owner,
  );
  assert.equal(raised.status, 200, JSON.stringify(raised.body));
  assert.equal(raised.body.feeBnMinor, 1500);
  assert.equal(raised.body.feeEnMinor, 1500);
  assert.equal(raised.body.configured, true);
});
