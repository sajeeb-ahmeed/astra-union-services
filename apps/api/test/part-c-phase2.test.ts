import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { demoPayloads } from "@astra/shared-schemas";
import { app } from "../src/app.js";
import { pool, adminConnectionString } from "../src/db.js";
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
let approverSession: Session;
let staffSession: Session;
let citizenSession: Session;
let staffUserId: string;
let citizenId: string;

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

  const ownerEmail = `owner-p2-${run}@synthetic.test`;
  const approverEmail = `chair-p2-${run}@synthetic.test`;
  const staffEmail = `udc-p2-${run}@synthetic.test`;
  const citizenEmail = `cit-p2-${run}@synthetic.test`;

  const hash = hashPassword(password);
  tenantId = (
    await db.query(
      `INSERT INTO tenants(slug, name_bn, name_en, division_code, district_code, upazila_code, union_code, billing_mode, status, verification_status)
       VALUES($1,'ফেজ২ টেস্ট ইউনিয়ন','Phase2 Test Union',$2,$3,$4,$5,'PER_CERTIFICATE','ACTIVE','VERIFIED') RETURNING id`,
      [`p2-${run}`, GEO.divisionCode, GEO.districtCode, GEO.upazilaCode, GEO.unionCode],
    )
  ).rows[0].id;
  await db.query("INSERT INTO tenant_wallets(tenant_id, balance) VALUES($1, 200) ON CONFLICT (tenant_id) DO UPDATE SET balance=200", [tenantId]);

  const ownerId = (
    await db.query(
      "INSERT INTO platform_users(email, display_name, password_hash, platform_role) VALUES($1,'Owner P2',$2,'owner') RETURNING id",
      [ownerEmail, hash],
    )
  ).rows[0].id;
  assert.ok(ownerId);

  const approverId = (
    await db.query(
      "INSERT INTO platform_users(email, display_name, password_hash) VALUES($1,'Chair P2',$2) RETURNING id",
      [approverEmail, hash],
    )
  ).rows[0].id;
  await db.query(
    "INSERT INTO staff_memberships(tenant_id, user_id, role, active) VALUES($1,$2,'approver',true)",
    [tenantId, approverId],
  );

  staffUserId = (
    await db.query(
      "INSERT INTO platform_users(email, display_name, password_hash) VALUES($1,'UDC Staff P2',$2) RETURNING id",
      [staffEmail, hash],
    )
  ).rows[0].id;
  await db.query(
    "INSERT INTO staff_memberships(tenant_id, user_id, role, active) VALUES($1,$2,'staff',true)",
    [tenantId, staffUserId],
  );

  const citUserId = (
    await db.query(
      "INSERT INTO platform_users(email, display_name, password_hash) VALUES($1,'Citizen P2',$2) RETURNING id",
      [citizenEmail, hash],
    )
  ).rows[0].id;
  await db.query(
    "INSERT INTO staff_memberships(tenant_id, user_id, role, active) VALUES($1,$2,'citizen',true)",
    [tenantId, citUserId],
  );
  citizenId = (
    await db.query(
      `INSERT INTO citizens(tenant_id, user_id, full_name_bn, full_name_en, date_of_birth, address_bn, address_en,
                            division_code, district_code, upazila_code, union_code, ward_code, synthetic_reference)
       VALUES($1,$2,'নাগরিক দুই','Citizen Two','1992-01-01','বেলাবো','Belabo',$3,$4,$5,$6,$7,$8) RETURNING id`,
      [
        tenantId,
        citUserId,
        GEO.divisionCode,
        GEO.districtCode,
        GEO.upazilaCode,
        GEO.unionCode,
        GEO.wardCode,
        `CIT-P2-${run}`,
      ],
    )
  ).rows[0].id;

  ownerSession = await signIn(ownerEmail);
  approverSession = await signIn(approverEmail);
  staffSession = await signIn(staffEmail);
  citizenSession = await signIn(citizenEmail);
  assert.equal(ownerSession.status, 200);
});

after(async () => {
  await db.query("DELETE FROM blocked_ips").catch(() => undefined);
  await db
    .query("UPDATE service_global_controls SET enabled=true, default_charter_days=7")
    .catch(() => undefined);
  await db
    .query(
      `INSERT INTO platform_runtime_settings(key,value_json) VALUES('maintenance','{"enabled":false,"messageBn":"x","messageEn":"x"}'::jsonb)
       ON CONFLICT (key) DO UPDATE SET value_json=EXCLUDED.value_json`,
    )
    .catch(() => undefined);
  await db
    .query("UPDATE platform_notification_controls SET enabled=true")
    .catch(() => undefined);
  await closePdfBrowser();
  await new Promise<void>((r) => server.close(() => r()));
  await pool.end();
  await db.end();
});

test("PART-C PHASE-2 ROLE GUARD: non-owners are refused 403 on Owner Control Panel routes", async () => {
  for (const s of [approverSession, staffSession, citizenSession]) {
    const r1 = await req("GET", "/owner/live-counters", undefined, s);
    assert.equal(r1.status, 403);
    const r2 = await req("GET", "/owner/users", undefined, s);
    assert.equal(r2.status, 403);
    const r3 = await req("GET", "/owner/money-report", undefined, s);
    assert.equal(r3.status, 403);
    const r4 = await req("GET", "/owner/backup/full", undefined, s);
    assert.equal(r4.status, 403);
    const r5 = await req(
      "PUT",
      "/owner/services/12/control",
      { enabled: false, reason: "Unauthorized" },
      s,
    );
    assert.equal(r5.status, 403);
  }
});

test("PART-C PHASE-2 SERVICES & CHARTER: global/union service toggle & charter days enforce on /applications", async () => {
  try {
    const offGlobal = await req(
      "PUT",
      "/owner/services/12/control",
      { enabled: false, charterDays: 14, reason: "Maintenance of citizenship template" },
      ownerSession,
    );
    assert.equal(offGlobal.status, 200);

    const blocked = await req(
      "POST",
      "/applications",
      { citizenId, serviceNo: 12, payload: demoPayloads[12] },
      staffSession,
    );
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.error.code, "SERVICE_DISABLED");

    const onGlobal = await req(
      "PUT",
      "/owner/services/12/control",
      { enabled: true, charterDays: 10, reason: "Re-enable service 12" },
      ownerSession,
    );
    assert.equal(onGlobal.status, 200);

    const offUnion = await req(
      "PUT",
      "/owner/services/12/control",
      { tenantId, enabled: false, charterDays: 5, reason: "Disable only for this test union" },
      ownerSession,
    );
    assert.equal(offUnion.status, 200);

    const blockedUnion = await req(
      "POST",
      "/applications",
      { citizenId, serviceNo: 12, payload: demoPayloads[12] },
      staffSession,
    );
    assert.equal(blockedUnion.status, 409);
    assert.equal(blockedUnion.body.error.code, "SERVICE_DISABLED");

    const controlsList = await req(
      "GET",
      `/owner/services/controls?tenantId=${tenantId}`,
      undefined,
      ownerSession,
    );
    assert.equal(controlsList.status, 200);
    const svc12 = controlsList.body.items.find((x: any) => x.serviceNo === 12);
    assert.equal(svc12.globalEnabled, true);
    assert.equal(svc12.unionEnabled, false);
    assert.equal(svc12.effectiveCharterDays, 5);
  } finally {
    await req(
      "PUT",
      "/owner/services/12/control",
      { tenantId, enabled: true, charterDays: 7, reason: "Cleanup test union toggle" },
      ownerSession,
    );
    await req(
      "PUT",
      "/owner/services/12/control",
      { enabled: true, charterDays: 7, reason: "Cleanup global toggle" },
      ownerSession,
    );
  }
});

test("PART-C PHASE-2 USER & PROSHASHONIK CONTROL: create, hold/resume, password reset, permissions", async () => {
  const newEmail = `created-${run}@synthetic.test`;
  const pwd1 = `StrongPwd1!${run}`;
  const pwd2 = `BetterPwd2@${run}`;

  const created = await req(
    "POST",
    "/owner/users",
    {
      email: newEmail,
      displayName: "Created Proshashonik",
      password: pwd1,
      platformRole: "standard",
      tenantId,
      officeRole: "staff",
      reason: "New UDC staff onboarding",
    },
    ownerSession,
  );
  assert.equal(created.status, 201);
  const newUserId = created.body.id;

  // Hold user -> active login denied
  const held = await req(
    "PATCH",
    `/owner/users/${newUserId}/control`,
    { action: "hold", reason: "Hold Proshashonik ID during audit" },
    ownerSession,
  );
  assert.equal(held.status, 200);
  assert.equal(held.body.active, false);

  const loginWhileHeld = await signIn(newEmail, pwd1);
  assert.equal(loginWhileHeld.status, 401);

  // Resume + reset password
  const resumed = await req(
    "PATCH",
    `/owner/users/${newUserId}/control`,
    { action: "resume", reason: "Audit completed cleanly" },
    ownerSession,
  );
  assert.equal(resumed.status, 200);
  assert.equal(resumed.body.active, true);

  const reset = await req(
    "POST",
    `/owner/users/${newUserId}/reset-password`,
    { newPassword: pwd2, reason: "Owner reset password request" },
    ownerSession,
  );
  assert.equal(reset.status, 200);
  const loginNewPwd = await signIn(newEmail, pwd2);
  assert.equal(loginNewPwd.status, 200);

  // Permissions update for approver
  const permSet = await req(
    "PUT",
    `/owner/tenants/${tenantId}/staff/${staffUserId}/permissions`,
    {
      role: "approver",
      active: true,
      authorizedServices: [12, 17],
      authorityNote: "Authorized for svc 12 and 17",
      reason: "Owner granted service permissions",
    },
    ownerSession,
  );
  assert.equal(permSet.status, 200);
  const permRead = await req(
    "GET",
    `/owner/tenants/${tenantId}/staff/${staffUserId}/permissions`,
    undefined,
    ownerSession,
  );
  assert.equal(permRead.status, 200);
  assert.equal(permRead.body.role, "approver");
  assert.equal(permRead.body.authorizations.filter((a: any) => a.active).length, 2);
});

test("PART-C PHASE-2 MONEY, EXPORTS, NOTIFICATIONS, MAINTENANCE, BACKUP/RESTORE, IP BLOCK, COUNTERS & SEARCH", async () => {
  // 1) Commission & Money Report & Exports (Excel CSV + PDF)
  const comm = await req(
    "PUT",
    "/owner/commission",
    { defaultBps: 750, applyToAllServices: false, reason: "Set platform commission to 7.5%" },
    ownerSession,
  );
  assert.equal(comm.status, 200);

  const money = await req("GET", "/owner/money-report", undefined, ownerSession);
  assert.equal(money.status, 200);
  assert.equal(money.body.defaultCommissionBps, 750);

  const csvRes = await req("GET", "/owner/reports/export?type=money&format=csv", undefined, ownerSession);
  assert.equal(csvRes.status, 200);
  assert.ok(csvRes.headers.get("content-type")?.includes("text/csv"));
  assert.ok((csvRes.body as Buffer).toString("utf8").includes("Union Slug"));

  const pdfRes = await req("GET", "/owner/reports/export?type=users&format=pdf", undefined, ownerSession);
  assert.equal(pdfRes.status, 200);
  assert.ok(pdfRes.headers.get("content-type")?.includes("application/pdf"));
  assert.equal((pdfRes.body as Buffer).subarray(0, 5).toString("ascii"), "%PDF-");

  // 2) Notification control + templates
  try {
    const tplPut = await req(
      "PUT",
      "/owner/notifications/templates/otp_code",
      {
        channel: "sms",
        subjectBn: "যাচাই কোড",
        subjectEn: "Verify Code",
        bodyBn: "আপনার ওটিপি: {{code}}",
        bodyEn: "Your OTP is: {{code}}",
        reason: "Customize OTP template",
      },
      ownerSession,
    );
    assert.equal(tplPut.status, 200);

    const nOff = await req(
      "PUT",
      "/owner/notifications/settings",
      { smsEnabled: false, emailEnabled: false, reason: "Pause notifications during check" },
      ownerSession,
    );
    assert.equal(nOff.status, 200);
  } finally {
    await req(
      "PUT",
      "/owner/notifications/settings",
      { smsEnabled: true, emailEnabled: true, reason: "Re-enable notifications" },
      ownerSession,
    );
  }

  // 3) Maintenance mode blocks citizen write with 503 while Owner can turn it off
  try {
    const maintOn = await req(
      "PUT",
      "/owner/system-settings",
      {
        maintenance: {
          enabled: true,
          messageBn: "রক্ষণাবেক্ষণ চলছে",
          messageEn: "Maintenance active",
        },
        banner: {
          enabled: true,
          textBn: "সতর্কতা নোটিশ",
          textEn: "Portal notice banner",
          variant: "warning",
        },
        reason: "Enable scheduled maintenance",
      },
      ownerSession,
    );
    assert.equal(maintOn.status, 200);

    const pubStatus = await req("GET", "/public/system-status");
    assert.equal(pubStatus.status, 200);
    assert.equal(pubStatus.body.maintenance.enabled, true);
    assert.equal(pubStatus.body.banner.enabled, true);

    const blockedWrite = await req(
      "POST",
      "/applications",
      { citizenId, serviceNo: 12, payload: demoPayloads[12] },
      citizenSession,
    );
    assert.equal(blockedWrite.status, 503);
    assert.equal(blockedWrite.body.error.code, "MAINTENANCE_MODE");
  } finally {
    await req(
      "PUT",
      "/owner/system-settings",
      {
        maintenance: {
          enabled: false,
          messageBn: "স্বাভাবিক",
          messageEn: "Normal operation",
        },
        banner: { enabled: false, textBn: "", textEn: "", variant: "info" },
        reason: "Disable maintenance mode",
      },
      ownerSession,
    );
  }

  // 4) Full platform backup export + tampered rejection + valid restore
  const exp = await req("GET", "/owner/backup/full", undefined, ownerSession);
  assert.equal(exp.status, 200);
  assert.equal(exp.body.format, "digitalunion-full-backup/1");

  const tampered = await req(
    "POST",
    "/owner/backup/full/restore",
    {
      format: exp.body.format,
      sha256: "0".repeat(64),
      data: exp.body.data,
      reason: "Tampered hash check",
    },
    ownerSession,
  );
  assert.equal(tampered.status, 422);
  assert.equal(tampered.body.error.code, "BACKUP_CHECKSUM_MISMATCH");

  const restored = await req(
    "POST",
    "/owner/backup/full/restore",
    {
      format: exp.body.format,
      sha256: exp.body.sha256,
      data: exp.body.data,
      reason: "Valid full restore",
    },
    ownerSession,
  );
  assert.equal(restored.status, 200);
  assert.equal(restored.body.restored, true);

  // 5) Security limits + live counters + global search + IP blocklist enforcement
  const secLimits = await req(
    "PUT",
    "/owner/security/settings",
    { maxLoginAttempts: 8, lockMinutes: 10, maxSessionsPerUser: 0, reason: "Tighten security limits" },
    ownerSession,
  );
  assert.equal(secLimits.status, 200);

  const counters = await req("GET", "/owner/live-counters", undefined, ownerSession);
  assert.equal(counters.status, 200);
  assert.ok(counters.body.totalUnions >= 1);

  const search = await req("GET", `/owner/global-search?q=p2-${run}`, undefined, ownerSession);
  assert.equal(search.status, 200);
  assert.ok(search.body.tenants.some((t: any) => t.id === tenantId));

  try {
    const blk = await req(
      "POST",
      "/owner/security/blocked-ips",
      { ip: "127.0.0.1", reason: "Test IP block enforcement" },
      ownerSession,
    );
    assert.equal(blk.status, 201);

    const hitBlocked = await req("GET", "/services");
    assert.equal(hitBlocked.status, 403);
    assert.equal(hitBlocked.body.error.code, "IP_BLOCKED");

    const healthAllowed = await req("GET", "/health");
    assert.equal(healthAllowed.status, 200);
  } finally {
    await db.query("DELETE FROM blocked_ips WHERE ip='127.0.0.1'");
  }
});
