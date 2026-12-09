import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { randomUUID } from "node:crypto";
import { app } from "../src/app.js";
import { pool } from "../src/db.js";
import { classifyCasual, humanFallbackReply, isShortUnknownMessage } from "../src/ai-reply.js";
import { detectLanguageMode } from "../src/ai-harin-guards.js";

/**
 * Md never-error rule (2026-12-09): Sohayika must NEVER reply
 * "sorry, ekhon ektu somossa hochhe / connection fail" — whatever the
 * message (slang, rude, gibberish, off-topic, service), it answers like a
 * human assistant. Live evidence: "mair dimu"/"hoop" fresh -> English or
 * provider error; "oi" intermittent error; dashboard Test OK but chat 429
 * (full prompt eats free-tier TPM; Test payload is tiny).
 */
const BANGLA_SCRIPT = /[ঀ-৿]/;
const ERROR_SURFACE = /somossa hochhe|সমস্যা হচ্ছে|connection fail|something went wrong|try again in a minute|এক মিনিট পর আবার/i;

test("NEVER-01 slang/playful/rude/short-unknown classification + language", () => {
  for (const m of ["mair dimu", "hoop", "dhur", "kire", "haha", "মাইর দিমু"]) assert.equal(classifyCasual(m), "playful", m);
  for (const m of ["pagol", "stupid", "chup koro", "পাগল"]) assert.equal(classifyCasual(m), "rude", m);
  for (const m of ["asdf", "xyz", "qqq", "zxcv"]) assert.equal(isShortUnknownMessage(m), true, m);
  // Never hijack real questions.
  for (const m of ["fee koto", "warish sonod", "ki korbo", "trade license", "কী কাগজ লাগবে"])
    assert.equal(isShortUnknownMessage(m), false, m);
  assert.equal(detectLanguageMode("mair dimu", "en"), "banglish");
  assert.equal(detectLanguageMode("hoop", "bn"), "banglish");
  for (const mode of ["banglish", "bn", "en"] as const) {
    const r = humanFallbackReply(mode === "en" ? "en" : "bn", mode, 1, null);
    assert.ok(!ERROR_SURFACE.test(r), r);
    assert.ok(r.length > 40, r);
  }
});

/* Mock providers by path: /busy 429, /broken 503, /good OK,
   /tpm rejects big payloads (chat) but accepts compact ones (Test-sized). */
let mock: http.Server;
let appServer: ReturnType<typeof app.listen>;
let baseUrl = "";
let mockUrl = "";
const hits: Record<string, number> = {};
const savedEnv: Record<string, string | undefined> = {};
const ENV_KEYS = ["", "_2", "_3"].flatMap((s) => [`AI_PROVIDER${s}`, `AI_API_KEY${s}`, `AI_BASE_URL${s}`, `AI_MODEL${s}`]);

function setEnvChain(paths: Array<string | null>) {
  ["", "_2", "_3"].forEach((sfx, i) => {
    const path = paths[i];
    if (!path) {
      delete process.env[`AI_PROVIDER${sfx}`];
      delete process.env[`AI_API_KEY${sfx}`];
      delete process.env[`AI_BASE_URL${sfx}`];
      delete process.env[`AI_MODEL${sfx}`];
      return;
    }
    process.env[`AI_PROVIDER${sfx}`] = "openai_compatible";
    process.env[`AI_BASE_URL${sfx}`] = `${mockUrl}/${path}/v1`;
    process.env[`AI_API_KEY${sfx}`] = "sk-test-never-error";
    process.env[`AI_MODEL${sfx}`] = `${path}-model`;
  });
}

async function chatFresh(message: string, language = "bn") {
  const res = await fetch(`${baseUrl}/api/v1/ai/public/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ deviceId: `never_${randomUUID().slice(0, 10)}`, message, language }),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

before(async () => {
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
  mock = http.createServer((rq, rs) => {
    let body = "";
    rq.on("data", (c) => (body += c));
    rq.on("end", () => {
      const kind = (rq.url ?? "").split("/")[1];
      hits[kind] = (hits[kind] ?? 0) + 1;
      if (kind === "busy") {
        rs.writeHead(429, { "Content-Type": "application/json" });
        return rs.end(JSON.stringify({ error: { code: "rate_limit_exceeded", message: "TPM limit reached" } }));
      }
      if (kind === "broken") {
        rs.writeHead(503, { "Content-Type": "application/json" });
        return rs.end(JSON.stringify({ error: { message: "upstream down" } }));
      }
      if (kind === "tpm" && body.length > 6000) {
        rs.writeHead(429, { "Content-Type": "application/json" });
        return rs.end(JSON.stringify({ error: { code: "rate_limit_exceeded", message: "tokens per minute" } }));
      }
      rs.writeHead(200, { "Content-Type": "application/json" });
      rs.end(JSON.stringify({ choices: [{ message: { content: "Ami Sohayika, bolun kon service niye jante chan?" } }] }));
    });
  });
  await new Promise<void>((r) => mock.listen(0, "127.0.0.1", r));
  mockUrl = `http://127.0.0.1:${(mock.address() as any).port}`;
  await pool.query("DELETE FROM ai_provider_slots").catch(() => undefined);
  await pool.query("DELETE FROM ai_provider_alerts").catch(() => undefined);
  appServer = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => appServer.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${(appServer.address() as any).port}`;
});

after(async () => {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  await pool.query("DELETE FROM ai_provider_alerts").catch(() => undefined);
  appServer?.close();
  mock?.close();
  await pool.end();
});

test("NEVER-02 E2E fresh slang/rude/gibberish: Banglish human reply, 0 LLM, no error surface", async () => {
  setEnvChain(["busy", null, null]); // provider would fail if reached
  const beforeHits = { ...hits };
  for (const m of ["mair dimu", "hoop", "oi", "pagol", "asdf", "dhur"]) {
    const r = await chatFresh(m);
    assert.equal(r.status, 200, `${m}: ${JSON.stringify(r.body)}`);
    assert.ok(!BANGLA_SCRIPT.test(r.body.reply), `"${m}" -> Bangla script: ${r.body.reply}`);
    assert.ok(!ERROR_SURFACE.test(r.body.reply), `"${m}" -> error surface: ${r.body.reply}`);
    assert.notEqual(r.body.failed, true, m);
  }
  assert.deepEqual(hits, beforeHits, "slang/short turns are deterministic, no provider call");
});

test("NEVER-03 chain: primary 429 -> slot answers; primary+second 429 -> third answers", async () => {
  setEnvChain(["busy", "good", null]);
  let r = await chatFresh("apnara ki dhoroner service den bistarito bolun");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.match(r.body.reply, /Sohayika/);
  setEnvChain(["busy", "busy", "good"]);
  r = await chatFresh("apnara ki dhoroner service den bistarito bolun");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.match(r.body.reply, /Sohayika/);
});

test("NEVER-04 compact retry: full chat payload 429 (TPM) -> compact payload answers", async () => {
  setEnvChain(["tpm", null, null]);
  const r = await chatFresh("apnara ki dhoroner service den bistarito bolun");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.match(r.body.reply, /Sohayika/, `compact retry should answer: ${r.body.reply}`);
  assert.ok((hits.tpm ?? 0) >= 2, "full pass + compact pass both tried");
});

test("NEVER-05 all providers down: human fallback, no failed flag, owner alert recorded", async () => {
  setEnvChain(["busy", "broken", null]);
  const alertsBefore = Number(
    (await pool.query("SELECT count(*)::int AS n FROM ai_provider_alerts").catch(() => ({ rows: [{ n: 0 }] }))).rows[0].n,
  );
  const r = await chatFresh("apnara ki dhoroner service den bistarito bolun");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.notEqual(r.body.failed, true);
  assert.equal(r.body.errorRef, undefined);
  assert.ok(!ERROR_SURFACE.test(r.body.reply), r.body.reply);
  assert.ok(r.body.reply.length > 40, r.body.reply);
  const alertsAfter = Number(
    (await pool.query("SELECT count(*)::int AS n FROM ai_provider_alerts").catch(() => ({ rows: [{ n: 0 }] }))).rows[0].n,
  );
  assert.ok(alertsAfter > alertsBefore, "owner alert row recorded");
  const latest = (await pool.query("SELECT attempts_json FROM ai_provider_alerts ORDER BY created_at DESC LIMIT 1")).rows[0];
  const attempts = latest.attempts_json as Array<any>;
  assert.ok(attempts.length >= 2, JSON.stringify(attempts));
  assert.ok(attempts.some((a) => /TPM|rate_limit/.test(String(a.detail ?? ""))), JSON.stringify(attempts));
});

test("NEVER-06 zero providers: greeting + service question still answered, never 503", async () => {
  setEnvChain([null, null, null]);
  const g = await chatFresh("oi");
  assert.equal(g.status, 200, JSON.stringify(g.body));
  assert.ok(!ERROR_SURFACE.test(g.body.reply), g.body.reply);
  const q = await chatFresh("apnara ki dhoroner service den bistarito bolun");
  assert.equal(q.status, 200, JSON.stringify(q.body));
  assert.ok(!ERROR_SURFACE.test(q.body.reply), q.body.reply);
});
