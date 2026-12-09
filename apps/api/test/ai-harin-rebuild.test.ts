import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { app } from "../src/app.js";
import { adminConnectionString, pool } from "../src/db.js";
import { hashPassword } from "../src/security.js";
import { getIndexedServiceSchemas } from "../src/ai-index.js";
import {
  creatorCreditReply,
  customerRequestedDetail,
  detectLanguageMode,
  enforceContactWhitelist,
  enforceCrossServiceScopeGuard,
  enforceOneQuestionRule,
  isCreatorCreditQuestion,
  pickVariedBalancedServices,
  stripDeflectionsAndInternals,
  temperatureForMode,
  trimContextBudget,
  trimTruncatedFragment,
  wholeSchemaFieldGuard,
} from "../src/ai-harin-guards.js";

/**
 * H11 Fixed Q&A Regression Suite — DigitalUnion r29 Phase 3 (Harin-style AI rebuild).
 * Tests H1–H22 deterministically + end-to-end through /ai/public/chat, /ai/chat,
 * /owner/ai-verified-facts, and /owner/ai-logs.
 */
type MockBehavior =
  | "clean"
  | "wrong_fee_and_leak_service"
  | "fake_contact"
  | "truncated"
  | "invented_field"
  | "internal_deflection"
  | "slow_hang";

let mockBehavior: MockBehavior = "clean";
let llmCalls = 0;
let lastRequestPayload: any = null;
let mockServer: http.Server;
let appServer: ReturnType<typeof app.listen>;
let baseUrl = "";
const savedEnv: Record<string, string | undefined> = {};
const runTag = randomUUID().slice(0, 8);
const db = new pg.Pool({ connectionString: adminConnectionString });

const createdIds = {
  tenantId: "",
  ownerId: "",
  citizenId: "",
  noticeId: "",
  factId: "",
  certNumber: `202699${String(Math.floor(10000000 + Math.random() * 89999999))}`,
};

async function apiReq(method: string, path: string, session: { cookie: string; csrf?: string } | null, body?: unknown) {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (session?.cookie) headers.Cookie = session.cookie;
  if (session?.csrf) headers["x-csrf-token"] = session.csrf;
  const res = await fetch(`${baseUrl}/api/v1${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
}

async function loginAs(
  email: string,
  password: string,
  accountType: "citizen" | "administrative" = "citizen",
): Promise<{ cookie: string; csrf: string }> {
  const r = await apiReq("POST", "/auth/login", null, { accountType, email, password });
  assert.equal(r.status, 200, `login failed for ${email}: ${JSON.stringify(r.body)}`);
  const raw = r.headers.get("set-cookie") ?? "";
  const cookiePair = raw.split(";")[0];
  assert.ok(cookiePair.includes("="), "expected session cookie");
  return { cookie: cookiePair, csrf: String(r.body?.csrfToken ?? "") };
}

before(async () => {
  for (const k of ["AI_PROVIDER", "AI_API_KEY", "AI_BASE_URL", "AI_MODEL", "AI_TIMEOUT_MS"]) {
    savedEnv[k] = process.env[k];
  }
  mockServer = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      llmCalls += 1;
      lastRequestPayload = JSON.parse(raw || "{}");
      if (mockBehavior === "slow_hang") {
        // Hold open until AbortSignal cancels
        setTimeout(() => {
          if (!res.writableEnded) {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ choices: [{ message: { content: "Late." } }] }));
          }
        }, 4000);
        return;
      }
      let content = "সব তথ্য সিস্টেম অনুযায়ী এখানে রয়েছে।";
      if (mockBehavior === "wrong_fee_and_leak_service") {
        content =
          "এই সেবার ফি ৫০০ টাকা এবং ৭ কর্মদিবস লাগে। উত্তরাধিকার সনদ পেতে ফি ২০০ টাকা ও ১০ দিন লাগবে।";
      } else if (mockBehavior === "fake_contact") {
        content =
          "সহায়তার জন্য 01799887766 নম্বরে কল করুন, fake@evil.example ইমেইল করুন অথবা https://phish.invalid/help দেখুন।";
      } else if (mockBehavior === "truncated") {
        content =
          "আবেদন জমা দেওয়ার আগে তথ্যগুলো মিলিয়ে নিন। প্রয়োজনে আপনার ঠিকানা যাচাই করুন এবং ৩) জাতীয় পরিচয়প";
      } else if (mockBehavior === "invented_field") {
        content =
          "আবেদনের সময় আপনার TIN নম্বর দিতে হবে এবং জমির খতিয়ান নম্বর জমা দিতে হবে। ধাপে ধাপে আবেদন করুন।";
      } else if (mockBehavior === "internal_deflection") {
        content =
          "As an AI language model using mock-qwen3, আমি দুঃখিত তবে আপনি সেবা ৩ আবেদন করতে পারেন।";
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
  });
  await new Promise<void>((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
  const port = (mockServer.address() as any).port;
  await pool.query("DELETE FROM ai_provider_slots").catch(() => undefined);
  process.env.AI_PROVIDER = "openai_compatible";
  process.env.AI_BASE_URL = `http://127.0.0.1:${port}/v1`;
  process.env.AI_API_KEY = "harin-test-key";
  process.env.AI_MODEL = "mock-qwen3";

  appServer = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => appServer.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${(appServer.address() as any).port}`;

  // Provision isolated test owner, union, citizen, and certificate using admin DB role
  const pwHash = await hashPassword("Harin-Test!2026");
  const ownerEmail = `harin-owner-${runTag}@synthetic.test`;
  const citEmail = `harin-cit-${runTag}@synthetic.test`;
  createdIds.ownerId = (
    await db.query(
      `INSERT INTO platform_users(email, display_name, password_hash, platform_role, email_verified_at)
       VALUES($1, 'Harin Test Owner', $2, 'owner', now()) RETURNING id`,
      [ownerEmail, pwHash],
    )
  ).rows[0].id;

  const tenantRow = (
    await db.query(
      `INSERT INTO tenants(slug, name_bn, name_en, division_code, district_code, upazila_code, union_code, billing_mode, status, verification_status, verified_at, demo)
       VALUES($1, 'হারিন টেস্ট ইউনিয়ন', 'Harin Test Union', 'div-02', 'dis-19', 'upa-089', 'uni-0001', 'PER_CERTIFICATE', 'ACTIVE', 'VERIFIED', now(), true)
       RETURNING id`,
      [`harin-up-${runTag}`],
    )
  ).rows[0];
  createdIds.tenantId = tenantRow.id;

  createdIds.citizenId = (
    await db.query(
      `INSERT INTO platform_users(email, display_name, password_hash, platform_role, email_verified_at)
       VALUES($1, 'Harin Citizen', $2, NULL, now()) RETURNING id`,
      [citEmail, pwHash],
    )
  ).rows[0].id;
  await db.query(
    `INSERT INTO staff_memberships(user_id, tenant_id, role, active) VALUES($1, $2, 'citizen', true)`,
    [createdIds.citizenId, createdIds.tenantId],
  );
  await db.query(
    `INSERT INTO tenant_service_configuration(tenant_id, service_no, enabled, union_charter_days)
     VALUES($1, 3, true, 5), ($1, 25, true, 0)
     ON CONFLICT (tenant_id, service_no) DO UPDATE SET enabled = EXCLUDED.enabled, union_charter_days = EXCLUDED.union_charter_days`,
    [createdIds.tenantId],
  );
  // R30: the fixture union publishes its warish fee (৳50 + ৳10, 5 days)
  // so the H18 conflict check has a published fee to conflict with the
  // free-week notice. Guests still get "not published" (no single
  // attributable office), and the citizen days check for svc 25 is
  // unaffected (no svc-25 policy here).
  await db.query(
    `INSERT INTO service_order_policies(
       tenant_id, service_no, version, statutory_fee_minor, processing_fee_minor,
       emergency_surcharge_minor, office_collection_fee_minor, digital_copy_fee_minor,
       charter_days, delivery_modes, urgencies, required_documents, reason, created_by)
     VALUES($1, 3, 1, 5000, 1000, 0, 0, 0, 5, '{office_collection}', '{normal}', '[]'::jsonb, 'Harin fixture published policy', $2)`,
    [createdIds.tenantId, createdIds.ownerId],
  );
});

after(async () => {
  if (createdIds.factId) {
    await db.query("DELETE FROM ai_verified_facts WHERE id = $1", [createdIds.factId]).catch(() => undefined);
  }
  if (createdIds.noticeId) {
    await db.query("DELETE FROM platform_notices WHERE id = $1", [createdIds.noticeId]).catch(() => undefined);
  }
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  appServer?.close();
  mockServer?.close();
  await db.end();
  await pool.end();
});

test("HARIN-01..05 (Unit guards): H2 whole-schema field, H3 truncation, H4 cross-service scope, H5 contact whitelist, H22 deflections", () => {
  const schemas = getIndexedServiceSchemas().list;

  // H2: service 7 (death certificate) does NOT ask for TIN or land khatian
  const h2 = wholeSchemaFieldGuard({
    reply: "মৃত্যু প্রত্যয়ন পেতে TIN নম্বর দিতে হবে এবং মৃতের নাম সঠিক দিন।",
    primaryServiceNo: 7,
    schemas,
    publishedDocs: [],
    lang: "bn",
  });
  assert.ok(!h2.reply.includes("TIN"), h2.reply);
  assert.ok(h2.droppedFields.length >= 1);

  // H3: incomplete trailing list item and cut clause trimmed cleanly
  const h3 = trimTruncatedFragment("প্রথম ধাপ শেষ করুন। ৩) জাতীয় পরিচয়প");
  assert.equal(h3, "প্রথম ধাপ শেষ করুন।");

  // H4: sentence carrying another service's fee (উত্তরাধিকার সনদ) removed when scoped to service 3 (ওয়ারিশ সনদ)
  const h4 = enforceCrossServiceScopeGuard({
    reply: "ওয়ারিশ সনদের ফি ১৫ টাকা। উত্তরাধিকার সনদ পেতে ২০০ টাকা লাগবে।",
    primaryServiceNo: 3,
    schemas,
  });
  assert.ok(!h4.reply.includes("২০০"), h4.reply);
  assert.equal(h4.removedCrossService.length, 1);

  // H5: unverified phone, email, URL stripped while verified hotline stays intact
  const wl = enforceContactWhitelist({
    reply: "কল করুন +8801799887766 অথবা 01811000111, ইমেইল test@fake.invalid, অথবা https://bad.example এ যান।",
    whitelist: {
      phones: new Set(["01811000111"]),
      emails: new Set(["support@belabo.example.bd"]),
      hosts: new Set(["digitalunion.gov.bd"]),
      refs: new Set(),
    },
    lang: "bn",
  });
  assert.ok(wl.reply.includes("01811000111"), "verified hotline preserved");
  assert.ok(!wl.reply.includes("01799887766"), "unverified phone stripped");
  assert.ok(!wl.reply.includes("test@fake.invalid"), "unverified email stripped");
  assert.ok(!wl.reply.includes("https://bad.example"), "unverified url stripped");
  assert.equal(wl.strippedContacts.length, 3);

  // H22: deflection & model name stripping, creator credit, one-question rule, context budget, balanced picks
  const cleaned = stripDeflectionsAndInternals("As an AI language model using mock-qwen3, আমি সাহায্য করছি।");
  assert.ok(!/language model|mock-qwen3/i.test(cleaned), cleaned);
  assert.equal(isCreatorCreditQuestion("তোমাকে কে বানিয়েছে?"), true);
  assert.match(creatorCreditReply("bn"), /Mohamed Sajib \(Sajeeb Ahmed\)/);
  assert.equal(enforceOneQuestionRule("কোন সেবা চান? ফি জানবেন? কাগজ লাগবে?"), "কোন সেবা চান?");
  assert.equal(detectLanguageMode("warish sonoder fee koto taka?", "en"), "banglish");
  assert.equal(customerRequestedDetail("বিস্তারিত বলুন"), true);
  assert.equal(temperatureForMode("fact"), 0.12);
  assert.equal(temperatureForMode("guide"), 0.22);
  assert.equal(temperatureForMode("casual"), 0.28);
  assert.ok(trimContextBudget(Array.from({ length: 10 }, (_, i) => ({ role: "user", content: "x".repeat(1200) })), 3000, 6).length <= 3);
  const picksA = pickVariedBalancedServices(schemas, 0, 3);
  const picksB = pickVariedBalancedServices(schemas, 2, 3);
  assert.equal(picksA.length, 3);
  assert.equal(new Set(picksA.map((p) => p.category)).size, 3, "H19: family-balanced categories");
  assert.notDeepEqual(picksA.map((p) => p.serviceNo), picksB.map((p) => p.serviceNo), "H19: varied discovery picks");
});

test("HARIN-06..12 (E2E H17 + H1-H10 + H18 + H20 + H22): deterministic facts, verified facts priority, live invalidation, conflict & timeout", async () => {
  const ownerCookie = await loginAs(`harin-owner-${runTag}@synthetic.test`, "Harin-Test!2026", "administrative");
  const citCookie = await loginAs(`harin-cit-${runTag}@synthetic.test`, "Harin-Test!2026", "citizen");

  // H1 + H17: Deterministic fee, "দুটোই", and charterDays=null (0 LLM calls)
  const devId = `harin_e2e_${runTag}`;
  const beforeFeeCalls = llmCalls;
  const feeRes = await apiReq("POST", "/ai/public/chat", null, {
    deviceId: devId,
    message: "ওয়ারিশ সনদের ফি কত আর দুটোই নিলে কত?",
    language: "bn",
  });
  assert.equal(feeRes.status, 200);
  assert.equal(llmCalls, beforeFeeCalls, "H17: fee + dutoi answered without calling LLM");
  assert.equal(feeRes.body.responseMode, "fact");
  assert.ok(feeRes.body.knowledge && typeof feeRes.body.knowledge.indexedItems === "number");
  assert.ok(feeRes.body.knowledge.indexedItems >= 47);

  // Charter days unpublished (service 25 union_charter_days is NULL) -> never invent 7
  const daysRes = await apiReq("POST", "/ai/chat", citCookie, {
    message: "বিবাহিত প্রত্যয়ন কত দিন লাগবে?",
    language: "bn",
  });
  assert.equal(daysRes.status, 200);
  assert.equal(llmCalls, beforeFeeCalls, "H17: charter days answered without LLM");
  assert.match(daysRes.body.reply, /প্রকাশ করেনি/);
  assert.ok(!/৭|7/.test(daysRes.body.reply), "never invent 7 days when charter_days is NULL");

  // H6 + H7: Owner adds a verified fact -> index version increments -> chat reflects it immediately
  const vBefore = feeRes.body.knowledge.version;
  const addFact = await apiReq("POST", "/owner/ai-verified-facts", ownerCookie, {
    topic: `harin_hotline_${runTag}`,
    bnText: "যাচাইকৃত হটলাইন নম্বর: 01811223344 (সকাল ৯টা–বিকাল ৫টা)।",
    enText: "Verified hotline: 01811223344 (9 AM - 5 PM).",
    banglishText: "Verified hotline: 01811223344.",
    enabled: true,
    sortOrder: 5,
  });
  assert.equal(addFact.status, 201, JSON.stringify(addFact.body));
  createdIds.factId = addFact.body.fact.id;

  // Owner updates support_hotline verified fact or check hours reply includes updated index version
  const afterFactChat = await apiReq("POST", "/ai/public/chat", null, {
    deviceId: devId,
    message: "অফিস কখন খোলা থাকে ও হটলাইন নম্বর কী?",
    language: "bn",
  });
  assert.equal(afterFactChat.status, 200);
  assert.ok(afterFactChat.body.knowledge.version > vBefore, "H7: grounding index invalidated on verified fact write");

  // H18: Fee conflict honesty — notice says free while billing schedule > 0
  const noticeRes = await apiReq("POST", "/owner/notices", ownerCookie, {
    titleBn: "ওয়ারিশ সনদ বিনামূল্যে সেবা সপ্তাহ",
    titleEn: "Warish Certificate Free Week",
    bodyBn: "এই সপ্তাহে ওয়ারিশ সনদ বিনামূল্যে প্রদান করা হবে।",
    bodyEn: "Warish certificate is free this week.",
    linkUrl: null,
    startsAt: new Date(Date.now() - 60_000).toISOString(),
    endsAt: null,
    published: true,
    reason: "Harin fee conflict honesty regression test",
  });
  assert.equal(noticeRes.status, 201, JSON.stringify(noticeRes.body));
  createdIds.noticeId = noticeRes.body.notice.id;
  // R30: run as the fixture citizen — the conflict needs a published fee
  // (the fixture's ৳60 warish policy), and a guest has no attributable
  // office, so a guest fee answer is honestly "not published yet" and
  // cannot carry a conflict note about a fee they cannot see.
  const conflictFeeRes = await apiReq("POST", "/ai/chat", citCookie, {
    message: "ওয়ারিশ সনদের ফি কত?",
    language: "bn",
  });
  assert.equal(conflictFeeRes.status, 200);
  assert.match(conflictFeeRes.body.reply, /সূত্রের ভিন্নতা নোট|ভিন্নতা/);
  assert.ok(conflictFeeRes.body.knowledge.counts.notices >= 1);

  // H2 + H3 + H4 + H5 + H22 on open-ended guide turns going through misbehaving mock LLM
  mockBehavior = "wrong_fee_and_leak_service";
  const g1 = await apiReq("POST", "/ai/public/chat", null, {
    deviceId: devId,
    message: "ওয়ারিশ সনদ পেতে কীভাবে ধাপে ধাপে আবেদন করব আর কত দিন লাগে বুঝিয়ে বলুন?",
    language: "bn",
  });
  assert.equal(g1.status, 200);
  assert.ok(!g1.body.reply.includes("২০০ টাকা"), "H4 cross-service fee stripped");
  assert.ok(!g1.body.reply.includes("৫০০ টাকা"), "H1 invented fee corrected");
  assert.equal(temperatureForMode(g1.body.responseMode), 0.22);

  mockBehavior = "fake_contact";
  const g2 = await apiReq("POST", "/ai/public/chat", null, {
    deviceId: devId,
    message: "ওয়ারিশ সনদ আবেদনে সমস্যা হলে কীভাবে সাহায্য পাবো?",
    language: "bn",
  });
  assert.equal(g2.status, 200);
  assert.ok(!g2.body.reply.includes("01799887766"), "H5 unverified phone stripped");
  assert.ok(!g2.body.reply.includes("fake@evil.example"), "H5 unverified email stripped");
  assert.ok(!g2.body.reply.includes("phish.invalid"), "H5 unverified link stripped");

  mockBehavior = "truncated";
  const g3 = await apiReq("POST", "/ai/public/chat", null, {
    deviceId: devId,
    message: "নাগরিকত্ব সনদের ধাপগুলো কীভাবে সম্পন্ন করব?",
    language: "bn",
  });
  assert.equal(g3.status, 200);
  assert.ok(!g3.body.reply.includes("জাতীয় পরিচয়প"), "H3 truncated fragment dropped cleanly");

  mockBehavior = "invented_field";
  const g4 = await apiReq("POST", "/ai/public/chat", null, {
    deviceId: devId,
    message: "মৃত্যু প্রত্যয়নের আবেদন কীভাবে করব বিস্তারিত নিয়ম বলুন?",
    language: "bn",
  });
  assert.equal(g4.status, 200);
  assert.ok(!g4.body.reply.includes("TIN"), "H2 unverified foreign field stripped");
  assert.ok(!g4.body.reply.includes("খতিয়ান"), "H2 unverified foreign field stripped");

  // Audit logs recorded guard actions without PII/secrets
  const logsRes = await apiReq("GET", "/owner/ai-logs", ownerCookie);
  assert.equal(logsRes.status, 200);
  const flags = new Set((logsRes.body.logs ?? []).map((l: any) => l.securityFlag).filter(Boolean));
  assert.ok(flags.has("CONTACT_WHITELIST_STRIPPED") || flags.has("CROSS_SERVICE_SCOPE_GUARD") || flags.has("SCHEMA_FIELD_GUARD"));

  // H22: Creator question answered deterministically without calling LLM or leaking model name
  const callsBeforeCreator = llmCalls;
  const creatorRes = await apiReq("POST", "/ai/public/chat", null, {
    deviceId: devId,
    message: "সহায়িকা-কে কে বানিয়েছে এবং কোন মডেল চলে?",
    language: "bn",
  });
  assert.equal(creatorRes.status, 200);
  assert.equal(llmCalls, callsBeforeCreator, "Creator credit answered deterministically");
  assert.match(creatorRes.body.reply, /Mohamed Sajib \(Sajeeb Ahmed\)/);
  assert.ok(!/mock-qwen3/i.test(creatorRes.body.reply), "Never leak internal model name");

  // H20: Eligibility / union coverage guard (service 25 disabled for this tenant -> no Apply recommendation)
  await db.query(
    `UPDATE tenant_service_configuration SET enabled = false WHERE tenant_id = $1 AND service_no = 25`,
    [createdIds.tenantId],
  );
  mockBehavior = "clean";
  const ineligRes = await apiReq("POST", "/ai/chat", citCookie, {
    message: "বিবাহিত প্রত্যয়ন কীভাবে আবেদন করব?",
    language: "bn",
  });
  assert.equal(ineligRes.status, 200);
  assert.match(ineligRes.body.reply, /সক্রিয় নেই|সুপারিশ করা যাচ্ছে না/);
  const stepsCard = (ineligRes.body.cards ?? []).find((c: any) => c.type === "steps");
  if (stepsCard) {
    assert.equal(stepsCard.eligible, false);
    assert.equal(stepsCard.action, undefined, "H20: Apply button suppressed when disabled in union");
  }

  // H8: Provider timeout degrades gracefully inside budget
  process.env.AI_TIMEOUT_MS = "1000";
  mockBehavior = "slow_hang";
  const timeoutRes = await apiReq("POST", "/ai/public/chat", null, {
    deviceId: devId,
    message: "ট্রেড লাইসেন্স ও নাগরিকত্বের মধ্যে কোনটি আগে করা ভালো?",
    language: "bn",
  });
  assert.equal(timeoutRes.status, 200);
  assert.notEqual(timeoutRes.body.failed, true);
  assert.ok(!/সমস্যা হচ্ছে|somossa hochhe|connection/i.test(timeoutRes.body.reply), timeoutRes.body.reply);
});
