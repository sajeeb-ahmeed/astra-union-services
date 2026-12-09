import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { randomUUID } from "node:crypto";
import { app } from "../src/app.js";
import { pool } from "../src/db.js";
import { detectLanguageMode, hasLanguageSignal, trimTruncatedFragment } from "../src/ai-harin-guards.js";
import { casualReply, classifyCasual, greetingReply, identityReply, isIdentityQuestion, isPureGreeting } from "../src/ai-reply.js";

/**
 * Md live r32 (2026-12-09): fresh first message "kim koro" got an English
 * template and "ki kro" fell through to a failing LLM provider (error
 * fallback ref 06bc1293). Prior Banglish turns masked both via language
 * stickiness, so every case here is a FRESH first message, no prior turns.
 */
const BANGLA_SCRIPT = /[ঀ-৿]/;
const DOING_BANGLISH = ["ki koro", "kim koro", "ki kro", "ki korcho", "ki koren", "ki korchen", "ki koros"];
const GREET_BANGLISH = [
  "kemon aso",
  "valo aso",
  "ki khobor",
  "hlw",
  "assalamualaikum",
  "dhonnobaad",
  "valo acho",
  "tumi kemon acho",
  "apni kemon achen",
  "kemon asen",
  "valo asen",
];

test("TYPO-01 detection: typo/casual variants are Banglish first-message", () => {
  for (const m of [...DOING_BANGLISH, ...GREET_BANGLISH, "allah hafez", "khaicho", "bhat khaicho"]) {
    assert.equal(detectLanguageMode(m, "en"), "banglish", m);
    assert.equal(detectLanguageMode(m, "bn"), "banglish", m);
    assert.equal(hasLanguageSignal(m), true, m);
  }
  assert.equal(detectLanguageMode("কি করো", "en"), "bn");
  assert.equal(detectLanguageMode("কি করছো", "en"), "bn");
});

test("TYPO-02 English stays English (regression)", () => {
  for (const m of ["what are you doing", "how are you", "bye", "hello", "thanks", "What is the fee for a trade licence?"]) {
    assert.equal(detectLanguageMode(m, "bn"), "en", m);
  }
  assert.equal(classifyCasual("what are you doing"), "doing");
  assert.equal(classifyCasual("bye"), "farewell");
});

test("TYPO-03 casual classification: doing/farewell, never hijacks service", () => {
  for (const m of [...DOING_BANGLISH, "কি করো", "কি করছো"]) assert.equal(classifyCasual(m), "doing", m);
  assert.equal(classifyCasual("allah hafez"), "farewell");
  assert.equal(classifyCasual("ki koro, fee koto?"), null);
  assert.equal(classifyCasual("trade license ki korbo?"), null);
  for (const m of GREET_BANGLISH) assert.equal(isPureGreeting(m), true, m);
  assert.equal(isPureGreeting("hi"), true);
  assert.equal(isPureGreeting("hello"), true);
});

test("TYPO-04 replies match input language and rotate", () => {
  for (const kind of ["doing", "farewell"] as const) {
    const banglish = casualReply(kind, "banglish", 1, null);
    assert.ok(!BANGLA_SCRIPT.test(banglish), `${kind}: ${banglish}`);
    assert.ok(BANGLA_SCRIPT.test(casualReply(kind, "bn", 1, null)), kind);
    assert.ok(!BANGLA_SCRIPT.test(casualReply(kind, "en", 1, null)), kind);
    assert.notEqual(casualReply(kind, "banglish", 1, null), casualReply(kind, "banglish", 2, null));
  }
  const g = greetingReply("bn", null, 1, "kemon aso", "banglish");
  assert.ok(!BANGLA_SCRIPT.test(g), g);
  assert.match(g, /valo achi/);
});

test("TYPO-07 reply never ends mid-sentence, incl. mid-reply opening line", () => {
  // Md live 2026-12-09 warish reply opening line, card/deterministic lines after.
  const warish =
    "Baba-er mritter por warish sonod nite hok, age mritter sonod (death certificate) thakla lagbe. Apni\nFee ekhono publish hoyni.";
  const trimmed = trimTruncatedFragment(warish);
  assert.ok(!/\bApni$/.test(trimmed.split("\n")[0]), trimmed);
  assert.match(trimmed, /lagbe\./);
  assert.match(trimmed, /Fee ekhono publish hoyni\./);
  // End-of-reply fragment, Bangla script, and list/decimal safety.
  assert.equal(trimTruncatedFragment("Prothom kotha shesh. Tarpor apni"), "Prothom kotha shesh.");
  assert.equal(trimTruncatedFragment("প্রথম কথা শেষ। তারপর আপনি"), "প্রথম কথা শেষ।");
  assert.equal(trimTruncatedFragment("1. NID card\n2. Photo"), "1. NID card\n2. Photo");
  assert.equal(trimTruncatedFragment("Fee 15.0 taka"), "Fee 15.0 taka");
});

/* E2E: each message is a fresh conversation (unique device, no session),
 * deterministic — 0 LLM calls even though a mock provider is configured. */
let mockServer: http.Server;
let appServer: ReturnType<typeof app.listen>;
let baseUrl = "";
let llmCalls = 0;
const savedEnv: Record<string, string | undefined> = {};
const runTag = randomUUID().slice(0, 8);

async function chatFresh(message: string, language: string) {
  const res = await fetch(`${baseUrl}/api/v1/ai/public/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ deviceId: `typo_${runTag}_${randomUUID().slice(0, 8)}`, message, language }),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

before(async () => {
  for (const k of ["AI_PROVIDER", "AI_API_KEY", "AI_BASE_URL", "AI_MODEL", "AI_TIMEOUT_MS"]) savedEnv[k] = process.env[k];
  mockServer = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      llmCalls += 1;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: "Mock reply." } }] }));
    });
  });
  await new Promise<void>((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
  const port = (mockServer.address() as any).port;
  await pool.query("DELETE FROM ai_provider_slots").catch(() => undefined);
  process.env.AI_PROVIDER = "openai_compatible";
  process.env.AI_BASE_URL = `http://127.0.0.1:${port}/v1`;
  process.env.AI_API_KEY = "mock-key";
  process.env.AI_MODEL = "mock-qwen3";
  appServer = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => appServer.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${(appServer.address() as any).port}`;
});

after(async () => {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  appServer?.close();
  mockServer?.close();
  await pool.end();
});

test("TYPO-05 E2E fresh first-message: Md's kim koro / ki kro in Banglish, 0 LLM", async () => {
  const before = llmCalls;
  for (const m of [...DOING_BANGLISH, ...GREET_BANGLISH, "allah hafez"]) {
    const r = await chatFresh(m, "bn");
    assert.equal(r.status, 200, `${m}: ${JSON.stringify(r.body)}`);
    assert.ok(!BANGLA_SCRIPT.test(r.body.reply), `"${m}" -> Bangla script: ${r.body.reply}`);
    assert.ok(
      !/I am here to help|What do you need help|somossa hochhe|couldn't verify/i.test(r.body.reply),
      `"${m}" -> English/error template: ${r.body.reply}`,
    );
  }
  assert.equal(llmCalls, before, "casual/greeting turns are deterministic, no LLM call");
});

test("TYPO-08 identity/wellbeing variants deterministic, no false identity", () => {
  for (const m of ["tmr name ki", "tmr nam ki", "tomar name ki", "tumi ke", "apnar nam ki", "who are you", "what is your name", "nam ki", "tumi ki manush", "ke tumi", "porichoy dao"])
    assert.equal(isIdentityQuestion(m), true, m);
  assert.equal(isIdentityQuestion("ami valo achi tumi kemon acho"), false);
  assert.equal(isIdentityQuestion("tumi kemon acho"), false);
  assert.match(identityReply("bn", "banglish"), /Amar nam Sohayika AI/);
  for (const m of ["ami valo", "kharap achi", "valo nai", "mon valo nai"]) assert.equal(classifyCasual(m), "wellbeing", m);
  for (const m of ["bujhsi", "accha accha", "hmm bujhlam", "clear"]) assert.equal(classifyCasual(m), "ack", m);
  for (const m of ["aro bolo", "tarpor", "shuno"]) assert.equal(classifyCasual(m), "continue", m);
  for (const m of ["hello vai", "salam vai", "thank u", "tnx", "kemon achen apni", "apni valo achen", "valo to"])
    assert.equal(isPureGreeting(m), true, m);
});

test("TYPO-09 E2E fresh: Md live 10:44 exact messages, Banglish, 0 LLM", async () => {
  const before = llmCalls;
  for (const m of ["ki koro", "valo acho?", "tmr name ki", "tomar nam ki", "apnar nam ki", "hello vai", "ami valo", "bujhsi", "aro bolo"]) {
    const r = await chatFresh(m, "bn");
    assert.equal(r.status, 200, `${m}: ${JSON.stringify(r.body)}`);
    assert.ok(!BANGLA_SCRIPT.test(r.body.reply), `"${m}" -> Bangla script: ${r.body.reply}`);
    assert.ok(!/somossa hochhe|৪৭টি সেবায় সাহায্য করি/i.test(r.body.reply), `"${m}" -> error/menu: ${r.body.reply}`);
  }
  const id = await chatFresh("tmr name ki", "bn");
  assert.match(id.body.reply, /Sohayika AI/);
  assert.equal(llmCalls, before, "identity/wellbeing/casual deterministic, no LLM call");
});

test("TYPO-10 E2E: Banglish mode reported, no offices chip, ack after error acks", async () => {
  const r = await chatFresh("ki koro", "bn");
  assert.equal(r.body.replyLanguageMode, "banglish");
  assert.deepEqual(r.body.contactActions, []);
  // Pending failed question carried by widget; pure ack must ack, not answer late.
  const res = await fetch(`${baseUrl}/api/v1/ai/public/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      deviceId: `typo_${runTag}_pending`,
      message: "accha",
      language: "bn",
      unansweredQuestion: "tmr name ki",
    }),
  });
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));
  assert.ok(!/Sohayika AI/.test(body.reply), `ack answered pending late: ${body.reply}`);
  assert.ok(!BANGLA_SCRIPT.test(body.reply), body.reply);
});

test("TYPO-06 E2E fresh first-message: bn script and English stay matched", async () => {
  const bn = await chatFresh("কি করো", "bn");
  assert.equal(bn.status, 200);
  assert.ok(BANGLA_SCRIPT.test(bn.body.reply), bn.body.reply);
  const en = await chatFresh("what are you doing", "en");
  assert.equal(en.status, 200);
  assert.ok(!BANGLA_SCRIPT.test(en.body.reply), en.body.reply);
  assert.match(en.body.reply, /talking with you|waiting to help|Sohayika/i);
  const bye = await chatFresh("bye", "en");
  assert.equal(bye.status, 200);
  assert.match(bye.body.reply, /goodbye|bye/i);
});
