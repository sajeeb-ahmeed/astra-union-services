import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { getDemoPayload } from "@astra/shared-schemas";
import { app } from "../src/app.js";
import { pool, adminConnectionString } from "../src/db.js";
import { closePdfBrowser } from "../src/pdf.js";
import { buildFeeCardForService } from "../src/ai-context.js";

/**
 * Part B (Md, 3 Dec 2026), fee model superseded 2026-12-08 (R30): the total
 * is the chairman's service fee + the owner's system fee. The system fee is
 * one owner-controlled value per certificate language — union override →
 * global (default ৳15), minus an owner coupon / subscription code — and the
 * chairman's fee comes from chairman_service_fees, or the latest order
 * policy as a migration bridge. The old owner per-service schedule
 * (service_fee_schedules) no longer feeds any figure here. The fee step
 * (fee-preview), the submit charge and the public quote must agree in
 * every case; when the chairman has published no fee, every surface says
 * NOT_PUBLISHED instead of inventing one.
 */
type Session = { cookie: string; csrf: string; user: any };
const run = randomUUID().slice(0, 8);
const password = randomBytes(12).toString("base64url");
const admin = new pg.Pool({ connectionString: adminConnectionString });
let server: ReturnType<typeof app.listen>, base: string;
let owner: Session;
const SERVICE = 45;
let feesBefore: any = null;
let scheduleBefore: any = null;
type Office = { tenant: any; admin: Session; approver: Session; staff: Session; citizen: Session; citizenId: string };
let office: Office;
let other: Office;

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
async function login(email: string, p = password): Promise<Session> {
  const r = await fetch(`${base}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: p }),
  });
  const json = await r.json();
  assert.equal(r.status, 200, JSON.stringify(json));
  const cookieHeader = r.headers.get(["set", "cookie"].join("-"));
  assert.ok(cookieHeader);
  return { cookie: cookieHeader.split(";")[0], csrf: json.csrfToken, user: json.user };
}
async function buildOffice(slug: string): Promise<Office> {
  const created = await req(
    "POST",
    "/owner/tenants",
    {
      slug,
      nameBn: "প্ল্যাটফর্ম ফি পরীক্ষা অফিস",
      nameEn: `Platform fee test office ${slug}`,
      division: "Test Division",
      district: "Test District",
      upazila: "Test Upazila",
      officeType: "UNION",
      adminEmail: `admin@${slug}.test`,
      adminName: "Fee Test Admin",
      adminPassword: password,
    },
    owner,
  );
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const adminSession = await login(`admin@${slug}.test`);
  const u = await req(
    "POST",
    "/admin/users",
    { email: `staff@${slug}.test`, displayName: "Test staff", password, role: "staff" },
    adminSession,
  );
  assert.equal(u.status, 201, JSON.stringify(u.body));
  const staff = await login(`staff@${slug}.test`);
  // R30: the union Chairman (approver) sets the service fee from his profile.
  const ap = await req(
    "POST",
    "/admin/users",
    { email: `chairman@${slug}.test`, displayName: "Test chairman", password, role: "approver" },
    adminSession,
  );
  assert.equal(ap.status, 201, JSON.stringify(ap.body));
  const approver = await login(`chairman@${slug}.test`);
  const email = `citizen-${slug}@synthetic.test`;
  const signup = await req("POST", "/auth/signup", {
    email,
    password,
    displayName: "Fee Test Citizen",
    tenantId: created.body.id,
    nameBn: "পরীক্ষা নাগরিক",
    nameEn: "Test Citizen",
    dateOfBirth: "1998-02-03",
    addressBn: "পরীক্ষা ঠিকানা",
    addressEn: "Test address only",
    syntheticReference: `REF-${slug}`,
  });
  assert.equal(signup.status, 201, JSON.stringify(signup.body));
  const citizen = await login(email);
  const citizenId = (await req("GET", "/citizens", undefined, citizen)).body.items[0].id;
  // The office-credit charge at submit is a separate bill (office ↔ platform);
  // per-certificate billing keeps it out of these platform-fee checks.
  await admin.query("UPDATE tenants SET billing_mode='PER_CERTIFICATE' WHERE id=$1", [created.body.id]);
  return { tenant: created.body, admin: adminSession, approver, staff, citizen, citizenId };
}
async function draft(o: Office, language: "bn" | "en" | "bilingual") {
  const created = await req(
    "POST",
    "/applications",
    {
      citizenId: o.citizenId,
      serviceNo: SERVICE,
      payload: {
        ...getDemoPayload(SERVICE),
        ...(language === "en"
          ? { language_bn: false, language_en: true }
          : language === "bilingual"
            ? { language_bn: true, language_en: true }
            : { language_bn: true, language_en: false }),
      },
    },
    o.staff,
  );
  assert.equal(created.status, 201, JSON.stringify(created.body));
  return created.body.id as string;
}
const submit = (o: Office, id: string, extra: object) =>
  req("POST", `/applications/${id}/transition`, { action: "submit", applyGateway: "manual", ...extra }, o.staff);
const payment = async (id: string) =>
  (await admin.query("SELECT * FROM application_apply_payments WHERE application_id=$1", [id])).rows[0];
const preview = async (o: Office, code?: string) =>
  (await req("GET", `/services/${SERVICE}/fee-preview${code ? `?code=${code}` : ""}`, undefined, o.citizen)).body;

before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
  owner = await login("owner@astra.demo.test", "Demo-Phase1!");
  feesBefore = (await req("GET", "/owner/certificate-fees", undefined, owner)).body;
  scheduleBefore = (await admin.query("SELECT * FROM service_fee_schedules WHERE service_no=$1", [SERVICE])).rows[0];
  // A clean starting point: no global price, no per-service schedule for the test service.
  await admin.query("DELETE FROM platform_settings WHERE key IN ('certificate_fee_bn_minor','certificate_fee_en_minor')");
  await admin.query("DELETE FROM service_fee_schedules WHERE service_no=$1", [SERVICE]);
  office = await buildOffice(`pfee-${run}`);
  other = await buildOffice(`pfee2-${run}`);
});
after(async () => {
  try {
    if (feesBefore?.configured)
      await req(
        "PUT",
        "/owner/certificate-fees",
        { feeBnMinor: feesBefore.feeBnMinor, feeEnMinor: feesBefore.feeEnMinor, reason: "Restore after platform-fee test" },
        owner,
      );
    else
      await admin.query("DELETE FROM platform_settings WHERE key IN ('certificate_fee_bn_minor','certificate_fee_en_minor')");
    if (scheduleBefore) {
      const s = scheduleBefore;
      await admin.query(
        `INSERT INTO service_fee_schedules(service_no,fee_bn_minor,fee_en_minor,facilitation_minor,extra_minor,commission_bps,updated_by)
         VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (service_no) DO NOTHING`,
        [s.service_no, s.fee_bn_minor, s.fee_en_minor, s.facilitation_minor, s.extra_minor, s.commission_bps, s.updated_by],
      );
    }
  } finally {
    server?.close();
    await closePdfBrowser();
    await admin.end();
    await pool.end();
  }
});

test("PFEE-01 (R30): with no chairman fee published, every surface says NOT_PUBLISHED — the system fee is shown on its own, never as the total", async () => {
  const p = await preview(office);
  // R36: an unconfigured system fee stays 0 (source labelled) — never
  // an invented ৳15 default.
  assert.equal(p.platformFee.bn.totalMinor, 0);
  assert.equal(p.platformFee.en.totalMinor, 0);
  assert.equal(p.platformFee.bilingual.totalMinor, 0, "both languages = two certificates, both 0 until configured");
  assert.equal(p.platformFee.bn.source, "global_default");
  // ...but the TOTAL is not published: no chairman fee, no policy bridge.
  assert.equal(p.breakdowns.bn.published, false);
  assert.equal(p.breakdowns.bn.serviceFeeMinor, null);
  assert.equal(p.breakdowns.bn.totalMinor, null);
  assert.equal(p.breakdowns.bilingual.totalMinor, null);
  assert.equal(p.breakdowns.bn.scope, "office");
  const pub = await req("GET", `/public/platform-fee?serviceNo=${SERVICE}&languages=bilingual`);
  assert.equal(pub.status, 200, JSON.stringify(pub.body));
  assert.equal(pub.body.published, false, "no single verified office can attribute a fee to a guest");
  assert.equal(pub.body.totalMinor, null);
  assert.equal(pub.body.systemFeeMinor, 0, "the system leg is still quotable on its own (0 until configured)");
  // Part A #2: the AI assistant reads the same configured fee (never 0) —
  // as the system leg only, with no invented total.
  const guestCard = await buildFeeCardForService(SERVICE, undefined);
  assert.equal(guestCard?.published, false);
  assert.equal(guestCard?.bnTotalBdt, null);
  assert.equal(guestCard?.platformBnBdt, 0);
  assert.equal(guestCard?.platformBilingualBdt, 0);
  assert.equal(guestCard?.feeSource, "global_default");
  assert.equal(guestCard?.officeBn, undefined, "a guest is never shown another union's office fees");
  // The submit still charges the owner system leg (the order snapshot
  // carries no office fee without a policy). NOTE: the submit snapshot
  // still reads service_order_policies directly — when a chairman fee
  // differs from the policy, the fee step and the submit can disagree
  // until the policy is re-published (named follow-up, apply-flow work).
  const id = await draft(office, "bilingual");
  const s = await submit(office, id, {});
  assert.equal(s.status, 200, JSON.stringify(s.body));
  const row = await payment(id);
  assert.equal(Number(row.platform_fee_minor), 0);
  assert.equal(row.fee_source, "global_default");
});

test("PFEE-02 (R30): chairman fee + owner global fee + union override compose into one total; the other union keeps the global fee", async () => {
  const g = await req("PUT", "/owner/certificate-fees", { feeBnMinor: 2000, feeEnMinor: 2500, reason: "QA global fee" }, owner);
  assert.equal(g.status, 200, JSON.stringify(g.body));
  assert.equal((await preview(office)).platformFee.en.totalMinor, 2500);
  // The chairman sets his union's service fee from his profile (R30 fee model).
  const set = await req(
    "PUT",
    `/chairman/services/${SERVICE}/fee`,
    { feeMinor: 6000, charterDays: 3, reason: "QA chairman fee" },
    office.approver,
  );
  assert.equal(set.status, 200, JSON.stringify(set.body));
  assert.equal(set.body.stored.feeMinor, 6000);
  assert.equal(set.body.stored.charterDays, 3);
  assert.equal(set.body.effective.source, "chairman");
  assert.equal(set.body.effective.published, true);
  const p0 = await preview(office);
  assert.equal(p0.breakdowns.bn.published, true);
  assert.equal(p0.breakdowns.bn.serviceFeeMinor, 6000);
  assert.equal(p0.breakdowns.bn.serviceFeeSource, "chairman");
  assert.equal(p0.breakdowns.bn.charterDays, 3);
  assert.equal(p0.breakdowns.bn.systemFeeMinor, 2000);
  assert.equal(p0.breakdowns.bn.totalMinor, 8000, "chairman ৳60 + system ৳20");
  assert.equal(p0.breakdowns.en.totalMinor, 8500, "chairman ৳60 + system ৳25");
  assert.equal(p0.breakdowns.bilingual.totalMinor, 10500, "chairman ৳60 + system ৳20 + ৳25");
  const o = await req(
    "PUT",
    `/owner/platform-fees/unions/${office.tenant.id}`,
    { feeBnMinor: 1000, feeEnMinor: 1200, reason: "QA union override" },
    owner,
  );
  assert.equal(o.status, 200, JSON.stringify(o.body));
  const p = await preview(office);
  assert.equal(p.platformFee.bn.totalMinor, 1000);
  assert.equal(p.platformFee.bilingual.totalMinor, 2200);
  assert.equal(p.platformFee.bn.source, "union_override");
  assert.equal(p.breakdowns.bn.totalMinor, 7000, "chairman ৳60 + override ৳10");
  assert.equal(p.breakdowns.bilingual.totalMinor, 8200);
  assert.equal((await preview(other)).platformFee.bn.totalMinor, 2000, "other unions keep the global fee");
  // Policy bridge: the other union has no chairman fee, but a published
  // order policy (৳40 + ৳10, 4 days) answers as the migration bridge.
  const policy = await req(
    "POST",
    "/admin/services/45/order-policies",
    {
      expectedVersion: 0,
      reason: "QA bridge policy; not a government tariff",
      statutoryFeeMinor: 4000,
      processingFeeMinor: 1000,
      emergencySurchargeMinor: 0,
      deliveryFeesMinor: { office_collection: 0, digital_copy: 0 },
      deliveryModes: ["office_collection"],
      urgencies: ["normal"],
      charterDays: 4,
      requiredDocuments: [],
    },
    other.admin,
  );
  assert.equal(policy.status, 201, JSON.stringify(policy.body));
  const pOther = await preview(other);
  assert.equal(pOther.breakdowns.bn.published, true);
  assert.equal(pOther.breakdowns.bn.serviceFeeMinor, 5000);
  assert.equal(pOther.breakdowns.bn.serviceFeeSource, "policy_bridge");
  assert.equal(pOther.breakdowns.bn.charterDays, 4);
  assert.equal(pOther.breakdowns.bn.totalMinor, 7000, "bridge ৳50 + global ৳20");
  const citizenAuth = { userId: office.citizen.user.id, tenantId: office.tenant.id, role: "citizen" } as any;
  const ownCard = await buildFeeCardForService(SERVICE, citizenAuth);
  assert.equal(ownCard?.platformBnBdt, 10, "the AI quotes the union override to that union's citizen");
  assert.equal(ownCard?.platformEnBdt, 12);
  assert.equal(ownCard?.feeSource, "union_override");
  assert.equal(ownCard?.published, true);
  assert.equal(ownCard?.bnTotalBdt, 70, "chairman ৳60 + override ৳10");
  assert.equal(ownCard?.charterDays, 3);
  assert.equal((await buildFeeCardForService(SERVICE, undefined))?.platformBnBdt, 20, "guests get the global fee");
  const pub = await req("GET", `/public/platform-fee?serviceNo=${SERVICE}&office=${office.tenant.slug}`);
  assert.equal(pub.body.published, true);
  assert.equal(pub.body.scope, "office");
  assert.equal(pub.body.serviceFeeMinor, 6000);
  assert.equal(pub.body.totalMinor, 7000, "chairman ৳60 + override ৳10, Bangla");
  const id = await draft(office, "en");
  assert.equal((await submit(office, id, {})).status, 200);
  assert.equal(Number((await payment(id)).platform_fee_minor), 1200);
  // Owner-only, audited, and removable.
  assert.equal(
    (await req("PUT", `/owner/platform-fees/unions/${office.tenant.id}`, { feeBnMinor: 0, feeEnMinor: 0, reason: "nope" }, office.admin)).status,
    403,
  );
  const listed = (await req("GET", "/owner/platform-fees", undefined, owner)).body;
  assert.ok(listed.overrides.some((r: any) => r.tenantId === office.tenant.id && r.feeEnMinor === 1200));
  const del = await req("DELETE", `/owner/platform-fees/unions/${office.tenant.id}`, { reason: "QA remove override" }, owner);
  assert.equal(del.status, 200, JSON.stringify(del.body));
  assert.equal((await preview(office)).platformFee.bn.totalMinor, 2000);
});

test("PFEE-03: an owner coupon discounts and a subscription code makes it free; each use is recorded once", async () => {
  const coupon = `HALF-${run}`.toUpperCase();
  const sub = `FREE-${run}`.toUpperCase();
  const c1 = await req("POST", "/owner/fee-codes", { code: coupon, kind: "COUPON", discountKind: "percent", discountValue: 50, maxUses: 1 }, owner);
  assert.equal(c1.status, 201, JSON.stringify(c1.body));
  const c2 = await req(
    "POST",
    "/owner/fee-codes",
    { code: sub, kind: "SUBSCRIPTION", discountKind: "free", tenantId: office.tenant.id },
    owner,
  );
  assert.equal(c2.status, 201, JSON.stringify(c2.body));
  assert.equal(
    (await req("POST", "/owner/fee-codes", { code: `X-${run}`, kind: "SUBSCRIPTION", discountKind: "percent", discountValue: 10 }, owner)).status,
    422,
    "a subscription code is always free use",
  );
  const withCoupon = await preview(office, coupon);
  assert.equal(withCoupon.platformFee.bn.totalMinor, 1000, "50% of the ৳20 global fee");
  assert.equal(withCoupon.platformFee.bn.discountMinor, 1000);
  const id = await draft(office, "bn");
  assert.equal((await submit(office, id, { feeCode: coupon.toLowerCase() })).status, 200);
  const row = await payment(id);
  assert.equal(Number(row.platform_fee_minor), 1000);
  assert.equal(row.fee_code, coupon);
  // The coupon allowed one use: the next submit with it is refused and stays a draft.
  const id2 = await draft(office, "bn");
  const refused = await submit(office, id2, { feeCode: coupon });
  assert.equal(refused.status, 422, JSON.stringify(refused.body));
  assert.equal(refused.body.error.code, "FEE_CODE_INVALID");
  assert.equal((await admin.query("SELECT state FROM applications WHERE id=$1", [id2])).rows[0].state, "DRAFT");
  // The union's subscription code is free here — and refused in another union.
  assert.equal((await submit(office, id2, { feeCode: sub })).status, 200);
  assert.equal(Number((await payment(id2)).platform_fee_minor), 0);
  assert.equal((await preview(other, sub)).platformFee.bn.codeError.code, sub);
  // Turning a code off stops it at once.
  const off = await req("PATCH", `/owner/fee-codes/${sub}`, { active: false }, owner);
  assert.equal(off.status, 200, JSON.stringify(off.body));
  assert.equal((await preview(office, sub)).platformFee.bn.totalMinor, 2000);
  const codes = (await req("GET", "/owner/fee-codes", undefined, owner)).body.items;
  assert.equal(codes.find((c: any) => c.code === coupon).uses, 1);
  assert.equal(codes.find((c: any) => c.code === sub).uses, 1);
});

test("PFEE-04 (add-on 3): both charges are owner-managed — amount, on/off, union override, distinct labels — and the fee step and AI follow", async () => {
  const settingsBefore = (await req("GET", "/owner/charge-settings", undefined, owner)).body;
  try {
    // Labels must differ.
    const same = await req(
      "PUT",
      "/owner/charge-settings",
      { platform: { labelBn: "একই নাম", labelEn: "Same name" }, office: { labelBn: "একই নাম", labelEn: "Other" }, reason: "QA same labels" },
      owner,
    );
    assert.equal(same.status, 422);
    assert.equal(same.body.error.code, "CHARGE_LABELS_NOT_DISTINCT");
    const saved = await req(
      "PUT",
      "/owner/charge-settings",
      {
        platform: { enabled: true, labelBn: "ডিজিটাল সেবা চার্জ", labelEn: "Digital service charge" },
        office: { enabled: true, defaultCredits: 2, labelBn: "অফিস ক্রেডিট খরচ", labelEn: "Office credit cost" },
        reason: "QA labels and office default",
      },
      owner,
    );
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal((await req("PUT", "/owner/charge-settings", { office: { enabled: false }, reason: "not owner" }, other.staff)).status, 403);

    const fp = (await req("GET", `/fee-preview?serviceNo=${SERVICE}`, undefined, other.staff)).body;
    assert.deepEqual(fp.label, { bn: "অফিস ক্রেডিট খরচ", en: "Office credit cost" });
    const p = await preview(other);
    assert.equal(p.labels.platform.bn, "ডিজিটাল সেবা চার্জ");
    assert.equal(p.labels.office, null, "R36: citizen preview hides the office-credit label");
    const card1 = await buildFeeCardForService(SERVICE, { userId: other.citizen.user.id, tenantId: other.tenant.id, role: "citizen" } as any);
    assert.equal(card1?.platformLabelBn, "ডিজিটাল সেবা চার্জ");
    // R36: the legacy office-credit leg is not on the citizen AI fee card.
    assert.equal((card1 as any)?.officeCredits, undefined);
    assert.equal((card1 as any)?.officeCreditLabelBn, undefined);

    // Office credit: union override 5, then off for the union, then off globally.
    const ov = await req("PUT", `/owner/office-credit/unions/${other.tenant.id}`, { enabled: true, priceCredits: 5, reason: "QA union credits" }, owner);
    assert.equal(ov.status, 200, JSON.stringify(ov.body));
    assert.equal((await preview(other)).officeCredit, null, "R36: citizen preview hides office credit");
    assert.equal((await req("GET", `/services/${SERVICE}/fee-preview`, undefined, other.staff)).body.officeCredit.price, 5);
    assert.equal(((await buildFeeCardForService(SERVICE, { userId: other.citizen.user.id, tenantId: other.tenant.id, role: "citizen" } as any)) as any)?.officeCredits, undefined, "R36: office credit stays off the citizen card even when configured");
    await req("PUT", `/owner/office-credit/unions/${other.tenant.id}`, { enabled: false, priceCredits: null, reason: "QA union credits off" }, owner);
    assert.deepEqual((await req("GET", `/services/${SERVICE}/fee-preview`, undefined, other.staff)).body.officeCredit, { price: 0, version: 0, source: "union_off" });
    await req("DELETE", `/owner/office-credit/unions/${other.tenant.id}`, { reason: "QA remove" }, owner);
    await req("PUT", "/owner/charge-settings", { office: { enabled: false }, reason: "QA office off" }, owner);
    assert.equal((await req("GET", `/services/${SERVICE}/fee-preview`, undefined, other.staff)).body.officeCredit.source, "global_off");

    // Platform fee: off for one union, then off globally — the citizen pays nothing for it.
    await req("PUT", `/owner/platform-fees/unions/${other.tenant.id}`, { feeBnMinor: 0, feeEnMinor: 0, platformEnabled: false, reason: "QA platform off" }, owner);
    const off = await preview(other);
    assert.equal(off.platformFee.bn.source, "disabled");
    assert.equal(off.platformFee.bn.totalMinor, 0);
    assert.equal((await buildFeeCardForService(SERVICE, { userId: other.citizen.user.id, tenantId: other.tenant.id, role: "citizen" } as any))?.platformEnabled, false);
    assert.equal((await preview(office)).platformFee.bn.source !== "disabled", true, "other unions unaffected");
    await req("DELETE", `/owner/platform-fees/unions/${other.tenant.id}`, { reason: "QA remove" }, owner);
    await req("PUT", "/owner/charge-settings", { platform: { enabled: false }, reason: "QA platform off globally" }, owner);
    assert.equal((await preview(office)).platformFee.bn.totalMinor, 0);
    const id = await draft(office, "bn");
    assert.equal((await submit(office, id, {})).status, 200);
    const row = await payment(id);
    assert.equal(row.fee_source, "disabled");
    assert.equal(Number(row.platform_fee_minor), 0);
  } finally {
    await req(
      "PUT",
      "/owner/charge-settings",
      {
        platform: { enabled: settingsBefore.platform.enabled, labelBn: settingsBefore.platform.labelBn, labelEn: settingsBefore.platform.labelEn },
        office: { enabled: settingsBefore.office.enabled, labelBn: settingsBefore.office.labelBn, labelEn: settingsBefore.office.labelEn },
        reason: "Restore after QA",
      },
      owner,
    );
    await admin.query("DELETE FROM platform_settings WHERE key='office_credit_default_price'");
  }
});

