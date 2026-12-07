import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { getDemoPayload } from "@astra/shared-schemas";
import { app } from "../src/app.js";
import { adminConnectionString, pool } from "../src/db.js";
import { closePdfBrowser } from "../src/pdf.js";

/**
 * DigitalUnion r29 Phase 2 — API regression suite:
 * - OD-1 + OD-2: Owner Certificate Studio assignment + archive guard (409 FORMAT_IN_USE until unassigned)
 * - OD-6: /owner/platform-health reports real app version, in-product backup availability & maintenance status
 * - B5: Citizen fee endpoints never expose the office wallet balance (walletBalanceMinor === null)
 * - B7: Citizen /profile updates sync canonical /citizens fields used by prefill
 */
type Session = { cookie: string; csrf: string; user: any };

const run = randomUUID().slice(0, 8);
const password = randomBytes(12).toString("base64url");
const admin = new pg.Pool({ connectionString: adminConnectionString });
let server: ReturnType<typeof app.listen>;
let base = "";
let owner: Session;
let office: {
  tenant: any;
  admin: Session;
  staff: Session;
  approver: Session;
  citizen: Session;
  citizenId: string;
};
let previousGlobalAssignment: string | null = null;
const createdFormatIds: string[] = [];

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
  return {
    cookie: r.headers.get("set-cookie")!.split(";")[0],
    csrf: json.csrfToken,
    user: json.user,
  };
}

async function buildOffice(slug: string) {
  const created = await req(
    "POST",
    "/owner/tenants",
    {
      slug,
      nameBn: "ফেজ-২ পরীক্ষা অফিস",
      nameEn: `Phase 2 test office ${slug}`,
      division: "Test Division",
      district: "Test District",
      upazila: "Test Upazila",
      officeType: "UNION",
      adminEmail: `admin@${slug}.test`,
      adminName: "Phase 2 Admin",
      adminPassword: password,
    },
    owner,
  );
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const adminSession = await login(`admin@${slug}.test`);
  const sessions: Record<string, Session> = {};
  for (const roleName of ["approver", "staff"]) {
    const u = await req(
      "POST",
      "/admin/users",
      {
        email: `${roleName}@${slug}.test`,
        displayName: `Phase 2 ${roleName}`,
        password,
        role: roleName,
      },
      adminSession,
    );
    assert.equal(u.status, 201, JSON.stringify(u.body));
    sessions[roleName] = await login(`${roleName}@${slug}.test`);
  }
  const auth = await req(
    "PUT",
    `/admin/authorizations/${sessions.approver.user.id}/45`,
    { active: true, authorityNote: "Synthetic Phase 2 approval authority" },
    adminSession,
  );
  assert.equal(auth.status, 200, JSON.stringify(auth.body));
  const email = `citizen-${slug}@synthetic.test`;
  const signup = await req("POST", "/auth/signup", {
    email,
    password,
    displayName: "Phase 2 Citizen",
    tenantId: created.body.id,
    nameBn: "ফেজ-২ নাগরিক",
    nameEn: "Phase 2 Citizen",
    dateOfBirth: "1997-04-11",
    addressBn: "মূল ঠিকানা, গ্রাম: ক",
    addressEn: "Original address",
    syntheticReference: `REF-${slug}`,
  });
  assert.equal(signup.status, 201, JSON.stringify(signup.body));
  const citizen = await login(email);
  const citizenId = (await req("GET", "/citizens", undefined, citizen)).body.items[0].id as string;
  await admin.query("UPDATE tenants SET billing_mode='PER_CERTIFICATE' WHERE id=$1", [created.body.id]);
  return {
    tenant: created.body,
    admin: adminSession,
    staff: sessions.staff,
    approver: sessions.approver,
    citizen,
    citizenId,
  };
}

before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
  owner = await login("owner@astra.demo.test", "Demo-Phase1!");
  const formatsBefore = await req("GET", "/owner/certificate-formats", undefined, owner);
  assert.equal(formatsBefore.status, 200, JSON.stringify(formatsBefore.body));
  previousGlobalAssignment = formatsBefore.body.assignments?.global ?? null;
  office = await buildOffice(`r29p2-${run}`);
});

after(async () => {
  try {
    await req(
      "PUT",
      "/owner/certificate-format-assignments/global",
      { formatId: previousGlobalAssignment },
      owner,
    );
    for (const id of createdFormatIds) {
      await admin.query("DELETE FROM certificate_format_assignments WHERE format_id=$1", [id]);
    }
  } finally {
    server?.close();
    await closePdfBrowser();
    await admin.end();
    await pool.end();
  }
});

test("OD-1 + OD-2: Owner Certificate Studio assigns global format and rejects archive while assigned (409 FORMAT_IN_USE)", async () => {
  const created = await req(
    "POST",
    "/owner/certificate-formats",
    { name: `Phase2 Studio ${run}` },
    owner,
  );
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const formatId = created.body.id as string;
  createdFormatIds.push(formatId);

  const assignRes = await req(
    "PUT",
    "/owner/certificate-format-assignments/global",
    { formatId },
    owner,
  );
  assert.equal(assignRes.status, 200, JSON.stringify(assignRes.body));
  assert.equal(assignRes.body.formatId, formatId);

  const blockedArchive = await req(
    "PATCH",
    `/owner/certificate-formats/${formatId}`,
    { archived: true },
    owner,
  );
  assert.equal(blockedArchive.status, 409, JSON.stringify(blockedArchive.body));
  assert.equal(blockedArchive.body.error?.code, "FORMAT_IN_USE");

  const unassignRes = await req(
    "PUT",
    "/owner/certificate-format-assignments/global",
    { formatId: previousGlobalAssignment },
    owner,
  );
  assert.equal(unassignRes.status, 200, JSON.stringify(unassignRes.body));

  const archivedOk = await req(
    "PATCH",
    `/owner/certificate-formats/${formatId}`,
    { archived: true },
    owner,
  );
  assert.equal(archivedOk.status, 200, JSON.stringify(archivedOk.body));

  const listAfter = await req("GET", "/owner/certificate-formats", undefined, owner);
  assert.equal(listAfter.status, 200, JSON.stringify(listAfter.body));
  assert.equal(
    (listAfter.body.items as any[]).some((item) => item.id === formatId),
    false,
    "archived format must disappear from active certificate formats",
  );
});

test("OD-6: /owner/platform-health exposes real app version, in-product backup availability and maintenance state", async () => {
  const health = await req("GET", "/owner/platform-health", undefined, owner);
  assert.equal(health.status, 200, JSON.stringify(health.body));
  assert.equal(typeof health.body.app?.version, "string");
  assert.notEqual(health.body.app?.version, "unknown");
  assert.ok(health.body.app.version.length > 0);
  assert.equal(health.body.backup?.configured, false);
  assert.equal(health.body.backup?.inProductAvailable, true);
  assert.equal(health.body.maintenance?.enabled, false);
});

test("B5: citizen role receives walletBalanceMinor=null on /services/:no/fee-preview and 403 on office /certificate-fee", async () => {
  const citPreview = await req("GET", "/services/45/fee-preview", undefined, office.citizen);
  assert.equal(citPreview.status, 200, JSON.stringify(citPreview.body));
  assert.equal(citPreview.body.walletBalanceMinor, null);

  const staffPreview = await req("GET", "/services/45/fee-preview", undefined, office.staff);
  assert.equal(staffPreview.status, 200, JSON.stringify(staffPreview.body));
  assert.equal(typeof staffPreview.body.walletBalanceMinor, "number");

  const appRes = await req(
    "POST",
    "/applications",
    {
      citizenId: office.citizenId,
      serviceNo: 45,
      payload: { ...getDemoPayload(45), language_bn: true, language_en: false },
    },
    office.citizen,
  );
  assert.equal(appRes.status, 201, JSON.stringify(appRes.body));
  const appId = appRes.body.id as string;

  const citCertFee = await req(
    "GET",
    `/applications/${appId}/certificate-fee`,
    undefined,
    office.citizen,
  );
  assert.equal(citCertFee.status, 403, JSON.stringify(citCertFee.body));

  const approverCertFee = await req(
    "GET",
    `/applications/${appId}/certificate-fee`,
    undefined,
    office.approver,
  );
  assert.equal(approverCertFee.status, 200, JSON.stringify(approverCertFee.body));
  assert.equal(typeof approverCertFee.body.walletBalanceMinor, "number");
});

test("B7: citizen PATCH /profile updates sync canonical /citizens fields for form prefill", async () => {
  const updatedNameBn = "আপডেটেড নাগরিক নাম";
  const updatedNameEn = "Updated Citizen Name";
  const updatedDob = "1996-05-14";
  const updatedAddressBn = "নতুন স্থায়ী ঠিকানা, গ্রাম: খ";

  const patchRes = await req(
    "PATCH",
    "/profile",
    {
      displayName: updatedNameEn,
      nameBn: updatedNameBn,
      citizenNameEn: updatedNameEn,
      dateOfBirth: updatedDob,
      permanentAddressBn: updatedAddressBn,
    },
    office.citizen,
  );
  assert.equal(patchRes.status, 200, JSON.stringify(patchRes.body));
  assert.equal(patchRes.body.citizenNameBn, updatedNameBn);
  assert.equal(patchRes.body.citizenNameEn, updatedNameEn);
  assert.equal(String(patchRes.body.dateOfBirth).slice(0, 10), updatedDob);
  assert.equal(patchRes.body.permanentAddressBn, updatedAddressBn);

  const citizensRes = await req("GET", "/citizens", undefined, office.citizen);
  assert.equal(citizensRes.status, 200, JSON.stringify(citizensRes.body));
  const self = citizensRes.body.items[0];
  assert.equal(self.nameBn, updatedNameBn);
  assert.equal(self.nameEn, updatedNameEn);
  assert.equal(String(self.dateOfBirth).slice(0, 10), updatedDob);
  assert.equal(self.addressBn, updatedAddressBn);
});
