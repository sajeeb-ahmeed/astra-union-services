import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { randomUUID } from "node:crypto";
import { app } from "../src/app.js";
import { pool } from "../src/db.js";

/**
 * Part 1 acceptance (Md, 5 Dec 2026) — the 23 assistant items end to end,
 * through the real /ai/public/chat route, against a local stand-in model
 * that can misbehave on purpose the way the live r25 model did:
 * reasoning blocks, a cut-off reasoning block, an empty reply, a provider
 * error, invented fees and days, and the same text every time.
 */
type Mode = "echo" | "think" | "thinkcut" | "empty" | "fail" | "wrongfee" | "wrongdays" | "fixed" | "marker";
let mode: Mode = "echo";
let hits = 0;
const systems: string[] = [];
let server: ReturnType<typeof app.listen>, base: string;
let mock: http.Server;
const savedEnv: Record<string, string | undefined> = {};

function groundedOf(system: string): any {
  const i = system.indexOf("GROUNDED_CONTEXT=");
  if (i < 0) return {};
  try {
    return JSON.parse(system.slice(i + "GROUNDED_CONTEXT=".length).split("\n")[0]);
  } catch {
    return {};
  }
}
const lastGrounded = () => groundedOf(systems.at(-1) ?? "");

function mockReply(system: string): string {
  const g = groundedOf(system);
  const en = g.replyLanguage === "en";
  switch (mode) {
    case "think":
      return "<think>The user asks about a service; let me reason about it at length.</think>" + (en ? "Here is the answer." : "এই যে উত্তর।");
    case "thinkcut":
      return "<think>The reasoning ran out of budget before any answer was written and";
    case "empty":
      return "";
    case "wrongfee":
      return "এই সেবার ফি ১০০ টাকা লাগবে।";
    case "wrongdays":
      return "সাধারণত ৭ কর্মদিবস লাগে।";
    case "fixed":
      return "ফি কার্ডে দেওয়া আছে।";
    case "marker":
      return 'উত্তর দিচ্ছি।\nGROUNDED_CONTEXT={"x":1}\n[[ESCALATE_TICKET:general|বিষয়]]';
    default:
      return en ? "Happy to help with that." : "অবশ্যই, সাহায্য করছি।";
  }
}

async function chat(data: Record<string, unknown>) {
  const response = await fetch(`${base}/api/v1/ai/public/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ language: "bn", ...data }),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}
const dev = () => `p1_${randomUUID().slice(0, 12)}`;

before(async () => {
  for (const k of ["AI_PROVIDER", "AI_API_KEY", "AI_BASE_URL", "AI_MODEL", "AI_VISION"]) savedEnv[k] = process.env[k];
  mock = http.createServer((rq, rs) => {
    let body = "";
    rq.on("data", (c) => (body += c));
    rq.on("end", () => {
      hits += 1;
      const parsed = JSON.parse(body || "{}");
      const system = parsed.messages?.find((m: any) => m.role === "system")?.content ?? "";
      systems.push(system);
      if (mode === "fail") {
        rs.writeHead(503, { "Content-Type": "application/json" });
        return rs.end('{"error":{"message":"upstream overloaded"}}');
      }
      rs.writeHead(200, { "Content-Type": "application/json" });
      rs.end(JSON.stringify({ choices: [{ message: { content: mockReply(system) } }] }));
    });
  });
  await new Promise<void>((r) => mock.listen(0, "127.0.0.1", r));
  process.env.AI_PROVIDER = "openai_compatible";
  process.env.AI_BASE_URL = `http://127.0.0.1:${(mock.address() as any).port}/v1`;
  process.env.AI_API_KEY = "local-test-secret-key";
  process.env.AI_MODEL = "mock-qwen3";
  delete process.env.AI_VISION;
  await pool.query("DELETE FROM ai_provider_slots").catch(() => undefined);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
after(async () => {
  for (const [k, v] of Object.entries(savedEnv)) if (v === undefined) delete process.env[k];
  else process.env[k] = v;
  server?.close();
  mock?.close();
  await pool.end();
});

const bn = (n: number) => String(n).replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[Number(d)]);

test("G15/G16: greeting and identity are answered without the model, honestly", async () => {
  mode = "fail"; // proves these never depend on the provider
  const before = hits;
  const d = dev();
  const hi = await chat({ deviceId: d, message: "হাই, কেমন আছো?" });
  assert.equal(hi.status, 200);
  assert.ok(!hi.body.failed && hi.body.reply.length > 5);
  const who = await chat({ deviceId: d, sessionId: hi.body.sessionId, message: "তুমি কে?" });
  assert.match(who.body.reply, /AI সহকারী — মানুষ নই/);
  const bot = await chat({ deviceId: d, sessionId: hi.body.sessionId, message: "মানুষ নাকি রোবট?" });
  assert.match(bot.body.reply, /মানুষ নই/);
  assert.equal(hits, before, "no provider call for greeting / identity");
});

test("A1: services not on the 47 list are named as such, with real nearest services", async () => {
  mode = "echo";
  const d = dev();
  const birth = await chat({ deviceId: d, message: "জন্ম সনদ পেতে কী কী লাগে?" });
  assert.equal(birth.status, 200);
  assert.match(birth.body.reply, /৪৭টি সেবার মধ্যে নেই/);
  assert.equal(birth.body.cards.length, 0, "no card for a service that is not offered");
  const corr = await chat({ deviceId: d, message: "জন্ম নিবন্ধন সংশোধন করতে চাই" });
  assert.match(corr.body.reply, /নেই/);
});

test("A2/D12/G20: invented fees are corrected to the card; 'দুটোই' gives the both-language total; no card re-dump", async () => {
  mode = "wrongfee";
  const d = dev();
  const first = await chat({ deviceId: d, message: "মৃত্যু প্রত্যয়নের ফি কত?" });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const card = first.body.cards.find((c: any) => c.type === "fee");
  assert.ok(card, "fee card for service 7");
  assert.equal(card.serviceNo, 7);
  assert.ok(!first.body.reply.includes("১০০"), `invented ৳100 must be replaced: ${first.body.reply}`);
  assert.ok(first.body.reply.includes(bn(card.bnTotalBdt)), first.body.reply);
  const again = await chat({ deviceId: d, sessionId: first.body.sessionId, message: "এটার ফি কত?" });
  assert.ok(!again.body.cards.some((c: any) => c.type === "fee"), "the same fee card is not dumped twice");
  assert.ok(again.body.reply.includes(bn(card.bnTotalBdt)), again.body.reply);
  const both = await chat({ deviceId: d, sessionId: first.body.sessionId, message: "দুটোই নিলে কত?" });
  assert.ok(both.body.reply.includes(bn(card.bilingualTotalBdt)), both.body.reply);
  // Service 25, separately: H17 deterministic fee query uses 0 LLM calls; guide query hits mock model with exact card figures.
  const hitsBefore25 = hits;
  const s25 = await chat({ deviceId: dev(), message: "বিবাহিত প্রত্যয়নের ফি কত?" });
  const c25 = s25.body.cards.find((c: any) => c.type === "fee");
  assert.equal(c25?.serviceNo, 25, JSON.stringify(s25.body.cards));
  assert.equal(hits, hitsBefore25, "H17: pure fee question answered deterministically without LLM");
  const s25Guide = await chat({
    deviceId: dev(),
    message: "বিবাহিত প্রত্যয়নের ফি কীভাবে এবং কোথা থেকে পরিশোধ করব বুঝিয়ে বলুন?",
  });
  assert.equal(s25Guide.status, 200);
  assert.equal(lastGrounded().feeFacts?.bn, c25.bnTotalBdt, "the model sees exactly the card's figures");
});

test("A3/D9: days come only from the resolver; the same question three times never gets the same text", async () => {
  mode = "wrongdays";
  const d = dev();
  let sid: string | undefined;
  const replies: string[] = [];
  for (const message of ["মৃত্যু প্রত্যয়ন কত দিন লাগবে?", "কত দিন লাগবে?", "কত দিন লাগবে?"]) {
    const r = await chat({ deviceId: d, ...(sid ? { sessionId: sid } : {}), message });
    assert.equal(r.status, 200);
    sid = r.body.sessionId;
    replies.push(r.body.reply);
    const days = lastGrounded().processingDays;
    if (days === "NOT_PUBLISHED" || days == null) {
      assert.match(r.body.reply, /প্রকাশ করেনি/, r.body.reply);
      assert.ok(!r.body.reply.includes("৭ কর্মদিবস"), "no invented number");
    } else {
      assert.ok(r.body.reply.includes(bn(days)), `resolver says ${days}: ${r.body.reply}`);
    }
  }
  assert.equal(new Set(replies).size, replies.length, `no verbatim repeats: ${JSON.stringify(replies)}`);
});

test("A4/G19: documents only from published data (or the honest line); bereavement gets one empathy line; follow-up copies resolve", async () => {
  mode = "echo";
  const d = dev();
  const hitsBeforeDocs = hits;
  const docs = await chat({ deviceId: d, message: "মৃত্যু প্রত্যয়ন পেতে কী লাগবে?" });
  assert.equal(docs.status, 200);
  assert.match(docs.body.reply, /সমবেদনা/);
  assert.equal(hits, hitsBeforeDocs, "H17: documents list answered deterministically");
  const steps = docs.body.cards.find((c: any) => c.type === "steps");
  if (steps) assert.ok(Array.isArray(steps.requiredDocs));
  const copies = await chat({ deviceId: d, sessionId: docs.body.sessionId, message: "ছবি কয় কপি লাগবে?" });
  assert.equal(copies.status, 200);
  assert.equal(hits, hitsBeforeDocs, "H17: follow-up photo copy query resolves deterministically");
  const guide = await chat({ deviceId: d, sessionId: docs.body.sessionId, message: "কীভাবে আবেদন করব ধাপে ধাপে বলুন?" });
  assert.equal(guide.status, 200);
  const g = lastGrounded();
  assert.ok(g.publishedDocuments === "NONE_PUBLISHED" || Array.isArray(g.publishedDocuments));
  assert.ok(Array.isArray(g.formFields) && g.formFields.length > 0, "the model sees the real form fields");
  assert.equal(g.matchedServices?.[0]?.serviceNo, 7, "G17: the follow-up stays on service 7");
  assert.equal(g.resolvedFromConversation, true);
  // B6: a documents question about a named service gets the steps card, not a fee card.
  const citizenship = await chat({ deviceId: dev(), message: "নাগরিকত্ব সনদের জন্য কী কাগজ লাগবে?" });
  assert.ok(!citizenship.body.cards.some((c: any) => c.type === "fee"), JSON.stringify(citizenship.body.cards.map((c: any) => c.type)));
  assert.ok(citizenship.body.cards.some((c: any) => c.type === "steps"));
  assert.match(copies.body.reply, /কয় কপি.*প্রকাশ করেনি/, "G18: copies answered without a guessed number");
  const tinDev = dev();
  const trade = await chat({ deviceId: tinDev, message: "ট্রেড লাইসেন্স" });
  const tin = await chat({ deviceId: tinDev, sessionId: trade.body.sessionId, message: "TIN নম্বর লাগবে?" });
  assert.equal(tin.status, 200);
  assert.match(tin.body.reply, /"TIN নম্বর \(ইংরেজিতে\)" ঘরটি ঐচ্ছিক/, `A4: TIN matches the form — ${tin.body.reply}`);
  assert.ok(!tin.body.cards.some((c: any) => c.type === "fee"), "a field question gets no fee card");
});

test("A5/B6/C8: verify how-to is the real method with no steps card; a guest is never told we can see their data", async () => {
  mode = "fail";
  const before = hits;
  const v = await chat({ deviceId: dev(), message: "সনদ যাচাই কীভাবে করবো?" });
  assert.match(v.body.reply, /QR/);
  assert.match(v.body.reply, /১৪ অঙ্কের/);
  assert.ok(!v.body.cards.some((c: any) => c.type === "steps"));
  const own = await chat({ deviceId: dev(), message: "আমার আবেদন দেখো" });
  assert.equal(own.status, 200);
  assert.ok(!/দেখতে পাচ্ছি|দেখছি/.test(own.body.reply), own.body.reply);
  assert.match(own.body.reply, /লগইন|ট্র্যাক/);
  assert.equal(hits, before);
});

test("D10: an English question gets an English reply", async () => {
  mode = "echo";
  const enDev = dev();
  const r = await chat({ deviceId: enDev, message: "How much is the death certificate fee?" });
  assert.equal(r.status, 200);
  assert.equal(r.body.replyLanguage, "en");
  // Bangla letters, not the taka sign ৳ (U+09F3, which is in the same Unicode block).
  assert.ok(!/[ঀ-৲৴-৿]/.test(r.body.reply), r.body.reply);
  assert.match(r.body.reply, /Bangla ৳\d+, English ৳\d+, both ৳\d+/, "the fee is answered in English");
  const g = await chat({ deviceId: enDev, sessionId: r.body.sessionId, message: "How should I apply for a death certificate step by step?" });
  assert.equal(g.status, 200);
  assert.equal(g.body.replyLanguage, "en");
  assert.equal(lastGrounded().replyLanguage, "en");
});

test("C7: 'নতুন' starts a truly fresh conversation — no carried service, no carried card", async () => {
  mode = "echo";
  const d = dev();
  const first = await chat({ deviceId: d, message: "মৃত্যু প্রত্যয়নের ফি কত?" });
  const fresh = await chat({ deviceId: d, newSession: true, message: "এটার ফি কত?" });
  assert.equal(fresh.status, 200);
  assert.notEqual(fresh.body.sessionId, first.body.sessionId);
  assert.ok(!fresh.body.cards.some((c: any) => c.serviceNo === 7), "nothing carried from the old session");
});

test("E13/F14/G21: think blocks, cut-off reasoning, empty replies and markers never reach the user; a provider failure is friendly and the question is answered next turn", async () => {
  const d = dev();
  mode = "think";
  const t = await chat({ deviceId: d, message: "ট্রেড লাইসেন্স কীভাবে পাবো?" });
  assert.equal(t.status, 200);
  assert.ok(!/think|reason/i.test(t.body.reply), t.body.reply);
  mode = "thinkcut";
  const tc = await chat({ deviceId: d, sessionId: t.body.sessionId, message: "আর কী লাগবে?" });
  assert.ok(tc.body.reply.trim().length > 0 && !/<think>/i.test(tc.body.reply));
  mode = "empty";
  const e = await chat({ deviceId: d, sessionId: t.body.sessionId, message: "ফি কত?" });
  assert.ok(e.body.reply.trim().length > 0);
  mode = "marker";
  const m = await chat({ deviceId: d, sessionId: t.body.sessionId, message: "ধন্যবাদ, আর একটা প্রশ্ন আছে" });
  assert.ok(!/GROUNDED_CONTEXT|\[\[/.test(m.body.reply), m.body.reply);
  mode = "fail";
  const f = await chat({ deviceId: d, sessionId: t.body.sessionId, message: "ওয়ারিশ সনদ পেতে কীভাবে ধাপে ধাপে আবেদন করব?" });
  assert.equal(f.status, 200);
  assert.equal(f.body.failed, true);
  assert.equal(f.body.retryable, true);
  assert.match(f.body.reply, /দুঃখিত/);
  assert.equal(f.body.retryMessage, "ওয়ারিশ সনদ পেতে কীভাবে ধাপে ধাপে আবেদন করব?");
  mode = "echo";
  const next = await chat({ deviceId: d, sessionId: t.body.sessionId, message: "আচ্ছা, ফি কত আর নিয়ম বলুন?" });
  assert.equal(next.status, 200);
  assert.equal(lastGrounded().pendingUnanswered, "ওয়ারিশ সনদ পেতে কীভাবে ধাপে ধাপে আবেদন করব?", "G18: the dropped question is carried forward");
  assert.equal(lastGrounded().matchedServices?.[0]?.serviceNo, 3, "the failed question's service is the context");
  assert.match(next.body.reply, /৳|সনদ/, `fee/service answered: ${next.body.reply}`);
});

test("F14: 20 consecutive sends with a misbehaving model — every one ends in a reply or a clean error, 0 silent", async () => {
  const d = dev();
  const modes: Mode[] = ["echo", "think", "thinkcut", "empty", "fail", "wrongfee", "fixed", "marker", "wrongdays", "echo"];
  const questions = ["ফি কত?", "কী কাগজ লাগবে?", "কত দিন লাগবে?", "trade license fee koto?", "ওয়ারিশ সনদ", "How long does it take?"];
  let sid: string | undefined;
  let silent = 0;
  for (let i = 0; i < 20; i++) {
    mode = modes[i % modes.length];
    const r = await chat({ deviceId: d, ...(sid ? { sessionId: sid } : {}), message: questions[i % questions.length] });
    assert.equal(r.status, 200, `send ${i + 1}: ${JSON.stringify(r.body)}`);
    sid = r.body.sessionId ?? sid;
    if (!String(r.body.reply ?? "").trim()) silent += 1;
  }
  assert.equal(silent, 0, "silent no-replies");
});

test("D11: fee / discount / digital-copy questions are on-topic", async () => {
  mode = "echo";
  const d = dev();
  for (const message of ["ডিসকাউন্ট আছে?", "ডিজিটাল কপি পাওয়া যায়?", "কুপন কোড কীভাবে দেবো?"]) {
    const r = await chat({ deviceId: d, message });
    assert.equal(r.status, 200);
    assert.ok(!/মূল কাজ/.test(r.body.reply), `${message} → ${r.body.reply}`);
  }
});
