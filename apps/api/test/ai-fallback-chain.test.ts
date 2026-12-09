import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { app } from "../src/app.js";
import { pool, adminConnectionString } from "../src/db.js";

/**
 * Part A2 (Md add-on, 3 Dec 2026): the owner's AI fallback chain. A model
 * that answers 429 (quota) or 5xx hands over to the next one; the answering
 * model is logged; keys are write-only; image reading only happens when a
 * vision model is in the chain (otherwise an honest limitation message).
 */
type Session = { cookie: string; csrf: string; user: any };
const admin = new pg.Pool({ connectionString: adminConnectionString });
let server: ReturnType<typeof app.listen>, base: string;
let owner: Session;
let staff: Session;
const hits: Record<string, number> = { busy: 0, broken: 0, good: 0, vision: 0 };
let mock: http.Server;
let mockUrl: string;
const savedEnv: Record<string, string | undefined> = {};
const KEY_GOOD = `sk-test-good-${randomUUID()}`;

async function req(method: string, path: string, data?: unknown, session?: Session) {
  const response = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: {
      ...(data === undefined ? {} : { "Content-Type": "application/json" }),
      ...(session ? { Cookie: session.cookie, "X-CSRF-Token": session.csrf } : {}),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null, raw: text };
}
async function login(email: string, password: string): Promise<Session> {
  const r = await fetch(`${base}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const json = await r.json();
  assert.equal(r.status, 200, JSON.stringify(json));
  return { cookie: r.headers.get(["set", "cookie"].join("-"))!.split(";")[0], csrf: json.csrfToken, user: json.user };
}

before(async () => {
  for (const k of ["AI_PROVIDER", "AI_API_KEY", "AI_BASE_URL", "AI_MODEL", "AI_VISION"]) {
    savedEnv[k] = process.env[k];
    delete process.env[k];
  }
  // One mock host, four "providers" told apart by path.
  mock = http.createServer((rq, rs) => {
    let body = "";
    rq.on("data", (c) => (body += c));
    rq.on("end", () => {
      const kind = (rq.url ?? "").split("/")[1];
      hits[kind] = (hits[kind] ?? 0) + 1;
      if (kind === "busy") {
        rs.writeHead(429, { "Content-Type": "application/json" });
        return rs.end(JSON.stringify({ error: { message: "quota exhausted" } }));
      }
      if (kind === "broken") {
        rs.writeHead(503, { "Content-Type": "application/json" });
        return rs.end("{}");
      }
      const parsed = JSON.parse(body || "{}");
      const last = parsed.messages?.at(-1);
      const hasImage = Array.isArray(last?.content) && last.content.some((p: any) => p.type === "image_url");
      const auth = rq.headers.authorization ?? "";
      const reply =
        kind === "vision" && hasImage
          ? "এটি একটি জাতীয় পরিচয়পত্রের ছবি। নম্বর 1234567890123 পড়া যাচ্ছে, নিচের অংশ ঝাপসা।"
          : auth === `Bearer ${KEY_GOOD}`
            ? "আসসালামু আলাইকুম! আমি সহায়িকা AI — কীভাবে সাহায্য করতে পারি?"
            : "wrong key";
      rs.writeHead(200, { "Content-Type": "application/json" });
      rs.end(JSON.stringify({ choices: [{ message: { content: reply } }] }));
    });
  });
  await new Promise<void>((r) => mock.listen(0, "127.0.0.1", r));
  mockUrl = `http://127.0.0.1:${(mock.address() as any).port}`;
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
  owner = await login("owner@astra.demo.test", "Demo-Phase1!");
  staff = await login("staff@alpha.local.test", "Demo-Phase1!");
  await admin.query("DELETE FROM ai_provider_slots");
});
after(async () => {
  try {
    await admin.query("DELETE FROM ai_provider_slots");
  } finally {
    for (const [k, v] of Object.entries(savedEnv)) if (v === undefined) delete process.env[k];
    else process.env[k] = v;
    server?.close();
    mock?.close();
    await admin.end();
    await pool.end();
  }
});

test("AI-CHAIN-01: with no provider anywhere the assistant still answers (never-error)", async () => {
  const st = await req("GET", "/ai/status");
  assert.equal(st.body.available, true); // never-error: chat open, deterministic answers
  const chat = await req("POST", "/ai/public/chat", { deviceId: `chain_${randomUUID().slice(0, 8)}`, message: "হ্যালো" });
  assert.equal(chat.status, 200, JSON.stringify(chat.body));
  assert.ok(chat.body.reply.length > 0);
  assert.ok(!/সমস্যা হচ্ছে|somossa hochhe/i.test(chat.body.reply), chat.body.reply);
});

test("AI-CHAIN-02: the owner adds models by key; a 429 and a 503 fall back to the next model, which is logged", async () => {
  const add = (label: string, path: string, apiKey: string, extra: object = {}) =>
    req(
      "POST",
      "/owner/ai-providers",
      { label, provider: "openai_compatible", model: `${path}-model`, apiKey, baseUrl: `${mockUrl}/${path}/v1`, ...extra },
      owner,
    );
  assert.equal((await add("Busy primary", "busy", "sk-test-busy-0001")).status, 201);
  assert.equal((await add("Broken second", "broken", "sk-test-broken-0002")).status, 201);
  const good = await add("Good third", "good", KEY_GOOD);
  assert.equal(good.status, 201, JSON.stringify(good.body));
  // Keys are write-only.
  const list = await req("GET", "/owner/ai-providers", undefined, owner);
  assert.equal(list.status, 200);
  assert.ok(!list.raw.includes(KEY_GOOD) && !list.raw.includes("sk-test-busy-0001"), "no key in any response");
  assert.equal(list.body.slots.find((s: any) => s.label === "Good third").keyHint, `••••${KEY_GOOD.slice(-4)}`);
  const stored = (await admin.query("SELECT key_cipher FROM ai_provider_slots WHERE label='Good third'")).rows[0];
  assert.ok(!stored.key_cipher.includes(KEY_GOOD), "keys are stored encrypted");
  // Owner only.
  assert.equal((await req("GET", "/owner/ai-providers", undefined, staff)).status, 403);
  assert.equal(
    (await req("POST", "/owner/ai-providers", { label: "x", provider: "openai", model: "m", apiKey: "sk-test-xxxxxxxx" }, staff)).status,
    403,
  );

  const device = `chain_${randomUUID().slice(0, 8)}`;
  const chat = await req("POST", "/ai/public/chat", { deviceId: device, message: "আপনারা কী ধরনের সেবা দেন?" }); // a greeting is answered without the model (Part 1 G15), so ask something real
  assert.equal(chat.status, 200, JSON.stringify(chat.body));
  assert.match(chat.body.reply, /সহায়িকা AI/);
  assert.ok(hits.busy >= 1 && hits.broken >= 1 && hits.good >= 1, JSON.stringify(hits));
  const logged = (
    await admin.query("SELECT answered_by FROM ai_interaction_audit_logs WHERE answered_by IS NOT NULL ORDER BY created_at DESC LIMIT 1")
  ).rows[0];
  assert.match(logged.answered_by, /Good third/);
  const health = (await req("GET", "/owner/ai-providers", undefined, owner)).body.slots;
  assert.equal(health.find((s: any) => s.label === "Busy primary").status, "rate_limited");
  assert.equal(health.find((s: any) => s.label === "Broken second").status, "unavailable");
  assert.equal(health.find((s: any) => s.label === "Good third").status, "ok");
  // A cooling-down model goes to the back: the next request asks the good one first.
  const before = { ...hits };
  assert.equal((await req("POST", "/ai/public/chat", { deviceId: device, message: "ধন্যবাদ" })).status, 200);
  assert.equal(hits.busy, before.busy, "the rate-limited model is not asked again while it cools down");
  // Test button and disable.
  const slotId = health.find((s: any) => s.label === "Good third").id;
  const probe = await req("POST", `/owner/ai-providers/${slotId}/test`, {}, owner);
  assert.equal(probe.status, 200);
  assert.equal(probe.body.ok, true);
  const off = await req("PATCH", `/owner/ai-providers/${slotId}`, { enabled: false }, owner);
  assert.equal(off.body.enabled, false);
  await req("PATCH", `/owner/ai-providers/${slotId}`, { enabled: true }, owner);
});

test("AI-CHAIN-03: documents are read only by a vision model; otherwise an honest limitation; never stored", async () => {
  // A tiny PNG (1x1) — the clarity check runs, the file is never stored.
  const png =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const device = `chain_${randomUUID().slice(0, 8)}`;
  const noVision = await req("POST", "/ai/public/check-document", { imageDataUrl: png, deviceId: device });
  assert.equal(noVision.status, 200, JSON.stringify(noVision.body));
  assert.equal(noVision.body.stored, false);
  assert.equal(noVision.body.reading.available, false);
  assert.match(noVision.body.reading.reasonBn, /vision/);
  const blurry = await req("POST", "/ai/public/check-document", {
    imageDataUrl: png,
    deviceId: device,
    pixelMetrics: {
      width: 1,
      height: 1,
      meanLuma: 40,
      lumaStd: 10,
      sharpness: 12,
      darkRatio: 0.7,
      brightRatio: 0,
      edgeAtBorder: 0.4,
    },
  });
  assert.equal(blurry.status, 200, JSON.stringify(blurry.body));
  assert.equal(blurry.body.pixelChecked, true);
  assert.deepEqual(blurry.body.issues.sort(), ["blurry", "cropped", "dark", "low_contrast"]);
  assert.equal(blurry.body.clear, false);

  const add = await req(
    "POST",
    "/owner/ai-providers",
    {
      label: "Vision model",
      provider: "openai_compatible",
      model: "vision-model",
      apiKey: "sk-test-vision-0003",
      baseUrl: `${mockUrl}/vision/v1`,
      supportsVision: true,
    },
    owner,
  );
  assert.equal(add.status, 201, JSON.stringify(add.body));
  assert.equal((await req("GET", "/ai/status")).body.features.documentReading, true);
  const read = await req("POST", "/ai/public/check-document", { imageDataUrl: png, deviceId: device });
  assert.equal(read.status, 200, JSON.stringify(read.body));
  assert.equal(read.body.reading.available, true);
  assert.match(read.body.reading.answeredBy, /Vision model/);
  assert.ok(!read.body.reading.textBn.includes("1234567890123"), "an ID number is never echoed in full");
  const files = Number(
    (await admin.query("SELECT count(*)::int n FROM attachments WHERE created_at > now() - interval '2 minutes'")).rows[0].n,
  );
  assert.equal(files, 0, "nothing was stored");
});
