/**
 * R30 live-QA fee model (Md, 8 Dec 2026): the total is the chairman's
 * service fee + the owner's system fee; when the chairman has published
 * nothing, every surface says NOT_PUBLISHED instead of inventing a fee.
 * Summaries count only VERIFIED non-demo offices; the wrong office_hours
 * fact is gone; no 7-day fallback survives anywhere.
 */
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { app } from "../src/app.js";
import { pool, adminConnectionString } from "../src/db.js";
import { hashPassword } from "../src/security.js";
import {
  resolveChairmanServiceFee,
  resolveSoleVerifiedOffice,
  resolveTotalFee,
} from "../src/fee-resolver.js";

const password = randomBytes(12).toString("base64url");
const run = randomUUID().slice(0, 8);
const db = new pg.Pool({ connectionString: adminConnectionString });
let server: ReturnType<typeof app.listen>;
let base: string;
let mock: http.Server;
let hits = 0;
const savedEnv: Record<string, string | undefined> = {};
type Session = { cookie: string; csrf: string; user?: any };
let owner: Session;
let tenantId: string;
let tenantSlug: string;
let approver: Session;
let adminSession: Session;
let citizen: Session;
let otherApprover: Session;
let otherTenantId: string;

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
    body: type.includes("json") ? await response.json() : null,
  } as { status: number; body: any };
}

async function login(email: string, p: string = password): Promise<Session> {
  const r = await fetch(`${base}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: p }),
  });
  const json = await r.json();
  assert.equal(r.status, 200, JSON.stringify(json));
  return { cookie: r.headers.get("set-cookie")!.split(";")[0], csrf: json.csrfToken, user: json.user };
}

async function publishPolicy(
  tenant: string,
  serviceNo: number,
  statutory: number,
  processing: number,
  days: number,
  createdBy: string,
) {
  await db.query(
    `INSERT INTO service_order_policies(
       tenant_id, service_no, version, statutory_fee_minor, processing_fee_minor,
       emergency_surcharge_minor, office_collection_fee_minor, digital_copy_fee_minor,
       charter_days, delivery_modes, urgencies, required_documents, reason, created_by)
     VALUES($1,$2,1,$3,$4,0,0,0,$5,'{office_collection}','{normal}','[]'::jsonb,'R30 fee fixture',$6)`,
    [tenant, serviceNo, statutory, processing, days, createdBy],
  );
}

async function makeDirectTenant(slug: string, demo: boolean, verification: string) {
  const t = await db.query(
    "INSERT INTO tenants(slug, name_bn, name_en, division_code, district_code, upazila_code, union_code, billing_mode, status, demo, verification_status) VALUES($1,'পরীক্ষা অফিস','Test Office','div-02','dis-19','upa-089','uni-0001','PER_CERTIFICATE','ACTIVE',$2,$3) RETURNING id",
    [slug, demo, verification],
  );
  const id = String(t.rows[0].id);
  const u = await db.query(
    "INSERT INTO platform_users(email,display_name,password_hash) VALUES($1,'Fixture admin',$2) RETURNING id",
    [`admin-${slug}@example.test`, await hashPassword(password)],
  );
  return { id, adminUserId: u.rows[0].id };
}

before(async () => {
  for (const k of ["AI_PROVIDER", "AI_API_KEY", "AI_BASE_URL", "AI_MODEL", "AI_VISION"]) savedEnv[k] = process.env[k];
  mock = http.createServer((rq, rs) => {
    let body = "";
    rq.on("data", (c) => (body += c));
    rq.on("end", () => {
      hits += 1;
      rs.writeHead(200, { "Content-Type": "application/json" });
      rs.end(JSON.stringify({ choices: [{ message: { content: "অবশ্যই, সাহায্য করছি।" } }] }));
    });
  });
  await new Promise<void>((r) => mock.listen(0, "127.0.0.1", r));
  process.env.AI_PROVIDER = "openai_compatible";
  process.env.AI_BASE_URL = `http://127.0.0.1:${(mock.address() as any).port}/v1`;
  process.env.AI_API_KEY = "test-key";
  process.env.AI_MODEL = "mock-qwen3";
  delete process.env.AI_VISION;
  await pool.query("DELETE FROM ai_provider_slots").catch(() => undefined);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as any).port}`;

  owner = await login("owner@astra.demo.test", "Demo-Phase1!");
  // Deterministic system fee for every total in this file.
  const g = await req(
    "PUT",
    "/owner/certificate-fees",
    { feeBnMinor: 1500, feeEnMinor: 1500, reason: "R30 fee fixture system fee" },
    owner,
  );
  assert.equal(g.status, 200, JSON.stringify(g.body));

  tenantSlug = `r30fee-${run}`;
  const created = await req(
    "POST",
    "/owner/tenants",
    {
      slug: tenantSlug,
      nameBn: "ফি পরীক্ষা অফিস",
      nameEn: `R30 fee test office ${tenantSlug}`,
      division: "Test Division",
      district: "Test District",
      upazila: "Test Upazila",
      officeType: "UNION",
      adminEmail: `admin-${tenantSlug}@example.test`,
      adminName: "R30 Fee Admin",
      adminPassword: password,
    },
    owner,
  );
  assert.equal(created.status, 201, JSON.stringify(created.body));
  tenantId = created.body.id;
  adminSession = await login(`admin-${tenantSlug}@example.test`);
  const ap = await req(
    "POST",
    "/admin/users",
    { email: `chairman-${tenantSlug}@example.test`, displayName: "R30 chairman", password, role: "approver" },
    adminSession,
  );
  assert.equal(ap.status, 201, JSON.stringify(ap.body));
  approver = await login(`chairman-${tenantSlug}@example.test`);
  const signup = await req("POST", "/auth/signup", {
    email: `citizen-${tenantSlug}@synthetic.test`,
    password,
    displayName: "R30 Fee Citizen",
    tenantId,
    nameBn: "পরীক্ষা নাগরিক",
    nameEn: "Test Citizen",
    dateOfBirth: "1998-02-03",
    addressBn: "পরীক্ষা ঠিকানা",
    addressEn: "Test address only",
    syntheticReference: `REF-${tenantSlug}`,
  });
  assert.equal(signup.status, 201, JSON.stringify(signup.body));
  citizen = await login(`citizen-${tenantSlug}@synthetic.test`);

  // A second union, for wrong-tenant isolation.
  const otherSlug = `r30fee2-${run}`;
  const otherCreated = await req(
    "POST",
    "/owner/tenants",
    {
      slug: otherSlug,
      nameBn: "দ্বিতীয় ফি পরীক্ষা অফিস",
      nameEn: `R30 fee test office 2 ${otherSlug}`,
      division: "Test Division",
      district: "Test District",
      upazila: "Test Upazila",
      officeType: "UNION",
      adminEmail: `admin-${otherSlug}@example.test`,
      adminName: "R30 Fee Admin 2",
      adminPassword: password,
    },
    owner,
  );
  assert.equal(otherCreated.status, 201, JSON.stringify(otherCreated.body));
  otherTenantId = otherCreated.body.id;
  const otherAdmin = await login(`admin-${otherSlug}@example.test`);
  const oap = await req(
    "POST",
    "/admin/users",
    { email: `chairman-${otherSlug}@example.test`, displayName: "R30 chairman 2", password, role: "approver" },
    otherAdmin,
  );
  assert.equal(oap.status, 201, JSON.stringify(oap.body));
  otherApprover = await login(`chairman-${otherSlug}@example.test`);

  // Chairman rows (direct insert, so the resolver tests do not depend on
  // the API contract test running first): svc 44 ৳60/3d over a ৳20 policy,
  // svc 43 ৳0 — chairman-set free, distinct from "no row".
  await db.query(
    "INSERT INTO chairman_service_fees(tenant_id,service_no,fee_minor,charter_days,updated_by) VALUES($1,44,6000,3,$2),($1,43,0,NULL,$2)",
    [tenantId, approver.user.id],
  );
  const adminRow = await db.query("SELECT id FROM platform_users WHERE email=$1", [
    `admin-${tenantSlug}@example.test`,
  ]);
  const createdBy = adminRow.rows[0].id;
  await publishPolicy(tenantId, 44, 1000, 1000, 2, createdBy);
  await publishPolicy(tenantId, 45, 4000, 1000, 4, createdBy);
  await publishPolicy(tenantId, 46, 2000, 1000, 5, createdBy);
  // Demo + unverified offices with far larger svc-46 policies: the
  // summaries aggregate must never see them.
  const demo = await makeDirectTenant(`r30demo-${run}`, true, "VERIFIED");
  const unv = await makeDirectTenant(`r30unv-${run}`, false, "PENDING");
  for (const t of [demo, unv]) {
    await db.query("INSERT INTO tenant_service_configuration(tenant_id,service_no,enabled) VALUES($1,46,true)", [t.id]);
  }
  await publishPolicy(demo.id, 46, 999000, 999, 9, demo.adminUserId);
  await publishPolicy(unv.id, 46, 888000, 888, 8, unv.adminUserId);
  // No control row for svc 46: GET /api/v1/services must report null
  // ("not published"), never the old 7-day fallback.
  await db.query("DELETE FROM service_global_controls WHERE service_no=46");
});

after(async () => {
  for (const [k, v] of Object.entries(savedEnv))
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  server?.close();
  mock?.close();
  await pool.end();
  await db.end();
});

test("R30 resolver: the chairman's fee beats the policy bridge", async () => {
  const r = await resolveChairmanServiceFee(db, tenantId, 44);
  assert.equal(r.published, true);
  assert.equal(r.feeMinor, 6000, "chairman ৳60, not the ৳20 policy");
  assert.equal(r.charterDays, 3);
  assert.equal(r.source, "chairman");
});

test("R30 resolver: the latest policy answers as the migration bridge", async () => {
  const r = await resolveChairmanServiceFee(db, tenantId, 45);
  assert.equal(r.published, true);
  assert.equal(r.feeMinor, 5000, "statutory ৳40 + processing ৳10");
  assert.equal(r.charterDays, 4);
  assert.equal(r.source, "policy_bridge");
});

test("R30 resolver: no chairman fee and no policy is NOT_PUBLISHED, never a hardcoded number", async () => {
  const r = await resolveChairmanServiceFee(db, tenantId, 47);
  assert.deepEqual(r, { published: false, feeMinor: null, charterDays: null, source: null });
  const total = await resolveTotalFee(db, { tenantId, serviceNo: 47 });
  assert.equal(total.published, false);
  assert.equal(total.totals.bnMinor, null);
  assert.equal(total.totals.enMinor, null);
  assert.equal(total.totals.bilingualMinor, null);
  assert.equal(total.systemFee.bnMinor, 1500, "the system leg is still quotable on its own");
});

test("R30 resolver: totals are chairman fee + system fee per language", async () => {
  const t44 = await resolveTotalFee(db, { tenantId, serviceNo: 44 });
  assert.equal(t44.totals.bnMinor, 7500, "chairman ৳60 + system ৳15");
  assert.equal(t44.totals.enMinor, 7500);
  assert.equal(t44.totals.bilingualMinor, 9000);
  assert.equal(t44.scope, "office");
  const t45 = await resolveTotalFee(db, { tenantId, serviceNo: 45 });
  assert.equal(t45.totals.bnMinor, 6500, "bridge ৳50 + system ৳15");
  assert.equal(t45.totals.bilingualMinor, 8000);
});

test("R30 resolver: a chairman-set ৳0 fee is published (free), not 'unset'", async () => {
  const r = await resolveChairmanServiceFee(db, tenantId, 43);
  assert.equal(r.published, true);
  assert.equal(r.feeMinor, 0);
  assert.equal(r.source, "chairman");
  const total = await resolveTotalFee(db, { tenantId, serviceNo: 43 });
  assert.equal(total.totals.bnMinor, 1500, "service free, system fee still on top");
});

test("R30 chairman API: list, get, put, guards, validation, audit, isolation", async () => {
  // Guards: unauthenticated, citizen, admin are all refused.
  assert.equal((await req("GET", "/chairman/services/fees")).status, 401);
  assert.equal((await req("GET", "/chairman/services/fees", undefined, citizen)).status, 403);
  assert.equal((await req("GET", "/chairman/services/fees", undefined, adminSession)).status, 403);
  assert.equal(
    (await req("PUT", "/chairman/services/45/fee", { feeMinor: 1, charterDays: 1, reason: "not a chairman" }, citizen))
      .status,
    403,
  );
  // List: all 47 services, stored + effective, for the chairman's own union.
  const list = await req("GET", "/chairman/services/fees", undefined, approver);
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.equal(list.body.items.length, 47);
  const svc44 = list.body.items.find((i: any) => i.serviceNo === 44);
  assert.equal(svc44.stored.feeMinor, 6000);
  assert.equal(svc44.effective.source, "chairman");
  const svc45 = list.body.items.find((i: any) => i.serviceNo === 45);
  assert.equal(svc45.stored, null);
  assert.equal(svc45.effective.source, "policy_bridge");
  assert.equal(svc45.effective.feeMinor, 5000);
  assert.equal(list.body.items.every((i: any) => i.tenantId === undefined), true, "list items carry no tenant id");
  // Get single.
  const one = await req("GET", "/chairman/services/45/fee", undefined, approver);
  assert.equal(one.status, 200);
  assert.equal(one.body.tenantId, tenantId);
  assert.equal(one.body.effective.feeMinor, 5000);
  assert.equal((await req("GET", "/chairman/services/99/fee", undefined, approver)).status, 422, "service numbers are validated to 1..47");
  // Validation: every bad body is a 422.
  const badReason = "short";
  for (const bad of [
    { feeMinor: -1, charterDays: 1, reason: "negative fee value" },
    { feeMinor: 10_000_001, charterDays: 1, reason: "over the fee ceiling" },
    { feeMinor: 100, charterDays: 0, reason: "zero charter days" },
    { feeMinor: 100, charterDays: 366, reason: "charter days too long" },
    { feeMinor: 100, charterDays: 1, reason: badReason },
  ]) {
    const r = await req("PUT", "/chairman/services/45/fee", bad, approver);
    assert.equal(r.status, 422, JSON.stringify({ bad, got: r.status, body: r.body }));
  }
  // A service that is not enabled for this union cannot be priced.
  await db.query("UPDATE tenant_service_configuration SET enabled=false WHERE tenant_id=$1 AND service_no=12", [
    tenantId,
  ]);
  const disabled = await req(
    "PUT",
    "/chairman/services/12/fee",
    { feeMinor: 100, charterDays: 1, reason: "disabled service fee" },
    approver,
  );
  assert.equal(disabled.status, 422, JSON.stringify(disabled.body));
  assert.equal(disabled.body.error.code, "SERVICE_NOT_ENABLED");
  // Put: the chairman's value replaces the bridge.
  const set = await req(
    "PUT",
    "/chairman/services/45/fee",
    { feeMinor: 7000, charterDays: 6, reason: "R30 chairman sets resident fee" },
    approver,
  );
  assert.equal(set.status, 200, JSON.stringify(set.body));
  assert.equal(set.body.stored.feeMinor, 7000);
  assert.equal(set.body.stored.charterDays, 6);
  assert.equal(set.body.effective.source, "chairman");
  assert.equal(set.body.effective.published, true);
  const after = await req("GET", "/chairman/services/45/fee", undefined, approver);
  assert.equal(after.body.stored.feeMinor, 7000);
  // Audit: the set is recorded with the previous value.
  const auditRow = (
    await db.query(
      "SELECT metadata FROM audit_events WHERE action='CHAIRMAN_SERVICE_FEE_SET' AND tenant_id=$1 ORDER BY created_at DESC LIMIT 1",
      [tenantId],
    )
  ).rows[0];
  assert.ok(auditRow, "CHAIRMAN_SERVICE_FEE_SET audit row exists");
  assert.equal(auditRow.metadata.feeMinor, 7000);
  assert.equal(auditRow.metadata.serviceNo, 45);
  assert.equal(auditRow.metadata.previousFeeMinor, null, "no chairman row existed before this put");
  // Isolation: the other union's chairman writes only his own union.
  const otherSet = await req(
    "PUT",
    "/chairman/services/45/fee",
    { feeMinor: 9000, charterDays: 2, reason: "other union chairman fee" },
    otherApprover,
  );
  assert.equal(otherSet.status, 200, JSON.stringify(otherSet.body));
  assert.equal(otherSet.body.tenantId, otherTenantId);
  const still = await req("GET", "/chairman/services/45/fee", undefined, approver);
  assert.equal(still.body.stored.feeMinor, 7000, "the other chairman cannot touch this union's fee");
  const otherOne = await req("GET", "/chairman/services/45/fee", undefined, otherApprover);
  assert.equal(otherOne.body.stored.feeMinor, 9000);
});

test("R30 summaries: demo and unverified offices never shape the aggregate", async () => {
  const res = await req("GET", "/services/summaries");
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.scope, "cross-office");
  const item = res.body.items.find((i: any) => i.serviceNo === 46);
  assert.ok(item, "svc 46 has a contributing policy");
  assert.equal(item.scope, "cross-office");
  assert.equal(item.systemFeeBnMinor, 1500);
  assert.equal(item.systemFeeEnMinor, 1500);
  assert.equal(item.feeMinMinor, 3000, "only the verified non-demo office counts");
  assert.equal(item.feeMaxMinor, 3000, "the ৳999,999 demo and ৳888,888 unverified policies are excluded");
  assert.equal(item.daysMin, 5);
  assert.equal(item.daysMax, 5);
  assert.equal(item.offices, 1);
  assert.equal(item.totalFeeBnMinMinor, 4500, "service ৳30 + system ৳15");
  assert.equal(item.totalFeeBnMaxMinor, 4500);
  assert.equal(item.totalFeeBilingualMinMinor, 6000, "service ৳30 + system ৳15 + ৳15");
});

test("R30 migration 115: the wrong office_hours fact is gone, the other five stay", async () => {
  const wrong = await db.query(
    "SELECT id FROM ai_verified_facts WHERE topic='office_hours' AND bn_text LIKE '%পৌরসভা%'",
  );
  assert.equal(wrong.rowCount, 0, "the migration-113 seed claiming পৌরসভা hours must not survive");
  const rest = await db.query(
    "SELECT topic FROM ai_verified_facts WHERE topic IN ('office_address','support_hotline','fee_note','verify_method','free_vs_fee_status') ORDER BY topic",
  );
  assert.deepEqual(
    rest.rows.map((r: any) => r.topic),
    ["fee_note", "free_vs_fee_status", "office_address", "support_hotline", "verify_method"],
  );
});

test("R30 seven-day removal: no control row means null, and a fresh guest session never gets a 7-day card", async () => {
  const services = await req("GET", "/services");
  assert.equal(services.status, 200, JSON.stringify(services.body));
  const svc46 = services.body.items.find((s: any) => s.service_no === 46);
  assert.ok(svc46, "svc 46 is listed");
  assert.equal(svc46.defaultCharterDays, null, "no control row -> null, never the old 7-day fallback");
  // A fresh guest session asking for days: deterministic, 0 LLM calls,
  // and no ৭/7 anywhere in the answer.
  const hitsBefore = hits;
  const res = await fetch(`${base}/api/v1/ai/public/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ deviceId: `r30_${run}`, language: "bn", message: "মৃত্যু প্রত্যয়ন কত দিন লাগবে?" }),
  });
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));
  assert.equal(hits, hitsBefore, "days are answered deterministically, without an LLM call");
  assert.match(body.reply, /প্রকাশ করেনি/);
  assert.doesNotMatch(body.reply, /৭|7/, `no invented 7-day figure: ${body.reply}`);
});

test("R30 guest sole-office rule: exactly one verified office attributes a fee; zero or several do not", async () => {
  const stub = (rows: any[]) => ({ query: async () => ({ rows }) });
  const one = await resolveSoleVerifiedOffice(stub([{ id: "x", slug: "only-one", name_bn: "একমাত্র", name_en: "Only" }]) as any);
  assert.equal(one?.slug, "only-one");
  assert.equal(await resolveSoleVerifiedOffice(stub([]) as any), null);
  assert.equal(
    await resolveSoleVerifiedOffice(stub([{ slug: "a" }, { slug: "b" }]) as any),
    null,
    "several verified offices -> no attribution, never the first office in the directory",
  );
});

test("R30 guest fee question: deterministic 'not published yet', 0 LLM calls, no invented total", async () => {
  const hitsBefore = hits;
  const res = await fetch(`${base}/api/v1/ai/public/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ deviceId: `r30g_${run}`, language: "bn", message: "যানবাহন লাইসেন্স এর ফি কত টাকা?" }),
  });
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));
  assert.equal(hits, hitsBefore, "an unpublished fee is answered deterministically, without an LLM call");
  const card = body.cards.find((c: any) => c.type === "fee");
  assert.ok(card, "a fee card is still returned");
  assert.equal(card.published, false);
  assert.equal(card.bnTotalBdt, null);
  assert.equal(card.enTotalBdt, null);
  assert.match(body.reply, /প্রকাশ করেনি/);
  assert.doesNotMatch(body.reply, /৳\s*[০-৯0-9]/, `no invented fee figure in the reply: ${body.reply}`);
});
