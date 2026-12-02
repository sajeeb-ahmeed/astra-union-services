import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { demoPayloads } from "@astra/shared-schemas";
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
  return { status: res.status, body };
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

  const ownerEmail = `owner-p4-${run}@synthetic.test`;
  const staffEmail = `udc-p4-${run}@synthetic.test`;
  const citizenEmail = `cit-p4-${run}@synthetic.test`;
  const hash = hashPassword(password);

  tenantId = (
    await db.query(
      `INSERT INTO tenants(slug, name_bn, name_en, division_code, district_code, upazila_code, union_code, billing_mode, status, verification_status)
       VALUES($1,'ফেজ৪ টেস্ট ইউনিয়ন','Phase4 Test Union',$2,$3,$4,$5,'PER_CERTIFICATE','ACTIVE','VERIFIED') RETURNING id`,
      [`p4-${run}`, GEO.divisionCode, GEO.districtCode, GEO.upazilaCode, GEO.unionCode],
    )
  ).rows[0].id;
  await db.query(
    "INSERT INTO tenant_service_configuration(tenant_id, service_no, enabled) VALUES($1, 12, true)",
    [tenantId],
  );

  await db.query(
    "INSERT INTO platform_users(email, display_name, password_hash, platform_role) VALUES($1,'Owner P4',$2,'owner')",
    [ownerEmail, hash],
  );
  const staffId = (
    await db.query(
      "INSERT INTO platform_users(email, display_name, password_hash) VALUES($1,'Staff P4',$2) RETURNING id",
      [staffEmail, hash],
    )
  ).rows[0].id;
  await db.query(
    "INSERT INTO staff_memberships(tenant_id, user_id, role, active) VALUES($1,$2,'staff',true)",
    [tenantId, staffId],
  );
  const citUserId = (
    await db.query(
      "INSERT INTO platform_users(email, display_name, password_hash) VALUES($1,'Citizen P4',$2) RETURNING id",
      [citizenEmail, hash],
    )
  ).rows[0].id;
  await db.query(
    "INSERT INTO staff_memberships(tenant_id, user_id, role, active) VALUES($1,$2,'citizen',true)",
    [tenantId, citUserId],
  );
  citizenId = (
    await db.query(
      `INSERT INTO citizens(tenant_id, user_id, full_name_bn, full_name_en, date_of_birth, address_bn, address_en, synthetic_reference, division_code, district_code, upazila_code, union_code, ward_code)
       VALUES($1,$2,'রহিম উদ্দিন','Rahim Uddin','1992-05-14','সাভার','Savar',$3,$4,$5,$6,$7,$8) RETURNING id`,
      [tenantId, citUserId, `CT-${run}`, GEO.divisionCode, GEO.districtCode, GEO.upazilaCode, GEO.unionCode, GEO.wardCode],
    )
  ).rows[0].id;

  ownerSession = await signIn(ownerEmail);
  staffSession = await signIn(staffEmail);
  citizenSession = await signIn(citizenEmail);
});

after(async () => {
  try {
    await db.query("DELETE FROM helpdesk_tickets WHERE subject LIKE $1", [`%${run}%`]);
  } catch {
    // ignore
  }
  await closePdfBrowser();
  await new Promise<void>((r) => server.close(() => r()));
  await db.end();
});

test("Part C Phase 4: Guide videos, Helpdesk tickets workflow & Analytics SVG/Commission APIs", async () => {
  // #9: Guide videos public API
  const videos = await req("GET", "/public/guide-videos");
  assert.equal(videos.status, 200);
  assert.ok(videos.body.videos.length >= 4);

  // #8: Helpdesk ticket lifecycle
  const created = await req(
    "POST",
    "/tickets",
    {
      subject: `Test certificate help ${run}`,
      category: "certificate",
      priority: "high",
      message: "Need help checking my certificate delivery timeline.",
    },
    citizenSession,
  );
  assert.equal(created.status, 201);
  assert.match(created.body.ticket.ticketNo, /^HLP-[0-9A-F]{6}$/);
  const ticketId = created.body.ticket.id;

  const citizenList = await req("GET", "/tickets", undefined, citizenSession);
  assert.equal(citizenList.status, 200);
  assert.ok(citizenList.body.tickets.some((t: any) => t.id === ticketId));

  // Staff from another user account should not see citizen's ticket in /tickets
  const staffList = await req("GET", "/tickets", undefined, staffSession);
  assert.equal(staffList.status, 200);
  assert.equal(staffList.body.tickets.some((t: any) => t.id === ticketId), false);

  // Non-owner cannot list /owner/tickets or analytics
  const deniedOwnerT = await req("GET", "/owner/tickets", undefined, staffSession);
  assert.equal(deniedOwnerT.status, 403);
  const deniedAnalytics = await req("GET", "/owner/analytics/charts", undefined, citizenSession);
  assert.equal(deniedAnalytics.status, 403);

  // Owner lists & resolves ticket
  const ownerList = await req("GET", "/owner/tickets", undefined, ownerSession);
  assert.equal(ownerList.status, 200);
  assert.ok(ownerList.body.tickets.some((t: any) => t.id === ticketId));

  const resolved = await req(
    "PATCH",
    `/owner/tickets/${ticketId}`,
    { status: "RESOLVED", adminReply: "Checked and approved on priority." },
    ownerSession,
  );
  assert.equal(resolved.status, 200);
  assert.equal(resolved.body.ticket.status, "RESOLVED");
  assert.equal(resolved.body.ticket.adminReply, "Checked and approved on priority.");

  // #2, #3, #4, #5, #6: Analytics SVG chart + commission + readiness
  const analytics = await req("GET", "/owner/analytics/charts", undefined, ownerSession);
  assert.equal(analytics.status, 200);
  assert.equal(analytics.body.daily.length, 7);
  assert.equal(typeof analytics.body.commission.totalCommissionMinor, "number");
  assert.deepEqual(analytics.body.platformReadiness.directGateways, ["bkash", "nagad", "card"]);
  assert.equal(analytics.body.platformReadiness.pwaEnabled, true);
  assert.equal(analytics.body.platformReadiness.qrVerifyEnhanced, true);

  // #5: Direct payment intent for application
  const appCreate = await req(
    "POST",
    "/applications",
    {
      citizenId,
      serviceNo: 12,
      payload: demoPayloads[12],
    },
    staffSession,
  );
  assert.equal(appCreate.status, 201, JSON.stringify(appCreate.body));
  const appId = appCreate.body.application?.id ?? appCreate.body.id;
  const intent = await req(
    "POST",
    `/applications/${appId}/direct-payment-intent`,
    { gateway: "bkash", languages: "bn" },
    staffSession,
  );
  assert.equal(intent.status, 200);
  assert.match(intent.body.intentRef, /^BKASH-/);
  assert.equal(typeof intent.body.totalMinor, "number");
  assert.equal(typeof intent.body.commissionMinor, "number");
});
