import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  AI_PROVIDER_KINDS,
  AI_PROVIDER_PRESETS,
  AI_PROVIDER_KEY_SCOPE,
  aiProviderChain,
  envTargets,
  normalizedProvider,
  safeBaseUrl,
} from "../src/ai-provider.js";
import pg from "pg";
import { pool, adminConnectionString } from "../src/db.js";
import { encryptAiText } from "../src/ai-crypto.js";

/**
 * Md 2026-12-09: the owner dashboard offered only 3 provider options.
 * Every provider he uses must be a preset (kind + base URL + default free
 * model), env slots must accept the new names, and the SSRF guard must keep
 * blocking localhost/private addresses in production (Ollama/LM Studio are
 * local-only and are skipped there, never called).
 */
const ENV_KEYS = ["AI_PROVIDER", "AI_API_KEY", "AI_BASE_URL", "AI_MODEL", "AI_VISION", "AI_PROVIDER_2", "AI_API_KEY_2", "AI_BASE_URL_2", "AI_MODEL_2", "NODE_ENV"];
function withEnv(vars: Record<string, string | undefined>, fn: () => void) {
  const saved: Record<string, string | undefined> = {};
  for (const k of ENV_KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  for (const [k, v] of Object.entries(vars)) if (v !== undefined) process.env[k] = v;
  try {
    fn();
  } finally {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

test("PROV-01 every preset kind resolves base URL + default model from env alone", () => {
  for (const kind of AI_PROVIDER_KINDS) {
    withEnv({ NODE_ENV: "test", AI_PROVIDER: kind, AI_API_KEY: "test-key-123456", ...(kind === "openai_compatible" ? { AI_BASE_URL: "https://example.com/v1" } : {}) }, () => {
      const targets = envTargets();
      assert.equal(targets.length, 1, `${kind}: one env target`);
      assert.equal(targets[0].provider, kind);
      assert.ok(targets[0].model.length > 0, `${kind}: default model`);
      const preset = AI_PROVIDER_PRESETS[kind];
      if (preset) assert.equal(targets[0].baseUrl, safeBaseUrl(preset.baseUrl), `${kind}: preset base URL`);
      if (kind === "gemini" || kind === "openai" || kind === "anthropic") assert.equal(targets[0].baseUrl, null, `${kind}: native kind, no base URL needed`);
    });
  }
});

test("PROV-02 Md's provider list is fully present with known base URLs", () => {
  const expected: Record<string, string> = {
    groq: "https://api.groq.com/openai/v1",
    openrouter: "https://openrouter.ai/api/v1",
    opencode: "https://opencode.ai/zen/v1",
    nvidia: "https://integrate.api.nvidia.com/v1",
    cerebras: "https://api.cerebras.ai/v1",
    sambanova: "https://api.sambanova.ai/v1",
    mistral: "https://api.mistral.ai/v1",
    zai: "https://api.z.ai/api/paas/v4",
    cohere: "https://api.cohere.com/compatibility/v1",
    vercel: "https://ai-gateway.vercel.sh/v1",
    alibaba: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
  };
  for (const [kind, url] of Object.entries(expected)) {
    assert.equal(AI_PROVIDER_PRESETS[kind as keyof typeof AI_PROVIDER_PRESETS]?.baseUrl, url, kind);
  }
  assert.match(AI_PROVIDER_PRESETS.cloudflare!.baseUrl, /\{account_id\}/, "cloudflare is an editable template");
  assert.equal(AI_PROVIDER_PRESETS.ollama!.localOnly, true);
  assert.equal(AI_PROVIDER_PRESETS.lmstudio!.localOnly, true);
  for (const kind of ["gemini", "openai", "anthropic", "openai_compatible"]) {
    assert.ok((AI_PROVIDER_KINDS as readonly string[]).includes(kind), kind);
  }
});

test("PROV-03 env aliases resolve (opencode, groqcloud, dashscope, hermes/custom)", () => {
  assert.equal(normalizedProvider("opencode"), "opencode");
  assert.equal(normalizedProvider("OpenCode-Zen"), "opencode");
  assert.equal(normalizedProvider("groqcloud"), "groq");
  assert.equal(normalizedProvider("dashscope"), "alibaba");
  assert.equal(normalizedProvider("z.ai"), "zai");
  assert.equal(normalizedProvider("workers-ai"), "cloudflare");
  assert.equal(normalizedProvider("hermes"), "openai_compatible");
  assert.equal(normalizedProvider("custom"), "openai_compatible");
  assert.equal(normalizedProvider("openai-compatible"), "openai_compatible");
  assert.equal(normalizedProvider("openai_compatible"), "openai_compatible");
  assert.equal(normalizedProvider("not-a-provider"), null);
  // Hermes via any endpoint: custom kind + user base URL + user model.
  withEnv(
    { NODE_ENV: "test", AI_PROVIDER: "hermes", AI_API_KEY: "test-key-123456", AI_BASE_URL: "https://my-endpoint.example/v1", AI_MODEL: "hermes-3-llama-3.1-8b" },
    () => {
      const [t] = envTargets();
      assert.equal(t.provider, "openai_compatible");
      assert.equal(t.baseUrl, "https://my-endpoint.example/v1");
      assert.equal(t.model, "hermes-3-llama-3.1-8b");
    },
  );
  // Fallback slot _2 with a new provider name.
  withEnv({ NODE_ENV: "test", AI_PROVIDER_2: "cerebras", AI_API_KEY_2: "test-key-123456" }, () => {
    const [t] = envTargets();
    assert.equal(t.provider, "cerebras");
    assert.equal(t.baseUrl, "https://api.cerebras.ai/v1");
  });
});

test("PROV-04 SSRF guard: production blocks localhost/private, local presets skipped", () => {
  withEnv({ NODE_ENV: "production" }, () => {
    for (const bad of [
      "http://localhost:11434/v1",
      "https://localhost/v1",
      "https://127.0.0.1/v1",
      "https://10.0.0.5/v1",
      "https://172.16.0.9/v1",
      "https://192.168.1.10/v1",
      "https://169.254.169.254/latest",
      "https://[::1]/v1",
      "https://ollama.local/v1",
      "https://api.internal/v1",
      "http://api.groq.com/openai/v1",
    ]) {
      assert.equal(safeBaseUrl(bad), null, bad);
    }
    assert.equal(safeBaseUrl("https://api.groq.com/openai/v1"), "https://api.groq.com/openai/v1");
  });
  // Production env target for a local-only preset resolves to nothing (skipped, never called).
  withEnv({ NODE_ENV: "production", AI_PROVIDER: "ollama", AI_API_KEY: "test-key-123456" }, () => {
    assert.equal(envTargets().length, 0);
  });
  withEnv({ NODE_ENV: "production", AI_PROVIDER: "lmstudio", AI_API_KEY: "test-key-123456" }, () => {
    assert.equal(envTargets().length, 0);
  });
  // Outside production local presets resolve (owner PC development).
  withEnv({ NODE_ENV: "test", AI_PROVIDER: "ollama", AI_API_KEY: "test-key-123456" }, () => {
    assert.equal(envTargets()[0].baseUrl, "http://localhost:11434/v1");
  });
});

test("PROV-05 dashboard dropdown lists every preset by name with auto-fill data", () => {
  const ui = readFileSync(new URL("../../web/src/OwnerAiProviders.tsx", import.meta.url), "utf8");
  for (const kind of AI_PROVIDER_KINDS) {
    assert.ok(ui.includes(`value: "${kind}"`), `UI lists ${kind}`);
  }
  for (const name of ["Google Gemini", "GroqCloud", "OpenRouter", "OpenCode Console (Zen)", "Cloudflare Workers AI", "SambaNova Cloud", "Z.AI", "Cohere", "Mistral AI", "NVIDIA NIM", "Cerebras", "Vercel AI Gateway", "Alibaba Model Studio", "Custom / Hermes"]) {
    assert.ok(ui.includes(name), `UI shows ${name}`);
  }
  assert.ok(ui.includes("pickProvider"), "selecting a preset auto-fills base URL + model");
});

test("PROV-06 same provider + same key, 3 different models = 3 slots, chain order preserved", async () => {
  const admin = new pg.Pool({ connectionString: adminConnectionString });
  const owner =
    (await admin.query("SELECT id FROM platform_users LIMIT 1")).rows[0] ??
    (
      await admin.query(
        "INSERT INTO platform_users(email,display_name,password_hash,platform_role) VALUES($1,'PROV-06 fixture','x','owner') RETURNING id",
        [`prov06-${Date.now()}@example.invalid`],
      )
    ).rows[0];
  await admin.end();
  const key = "test-key-multi-model-123456";
  const models = ["deepseek-v4.1-flash-free", "mimo-v2.5-free", "big-pickle"];
  const ids: string[] = [];
  const saved: Record<string, string | undefined> = {};
  for (const k of ["AI_PROVIDER", "AI_API_KEY", "AI_PROVIDER_2", "AI_API_KEY_2", "AI_PROVIDER_3", "AI_API_KEY_3"]) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  try {
    // Also proves migration 116: 'opencode' passes the provider CHECK.
    for (let i = 0; i < models.length; i++) {
      const row = (
        await pool.query(
          `INSERT INTO ai_provider_slots(position,label,provider,base_url,model,key_cipher,key_hint,supports_vision,created_by)
           VALUES($1,$2,'opencode',NULL,$3,$4,$5,false,$6) RETURNING id`,
          [90 + i, `PROV-06 model ${i + 1}`, models[i], encryptAiText(AI_PROVIDER_KEY_SCOPE, key), key.slice(-4), owner.id],
        )
      ).rows[0];
      ids.push(row.id);
    }
    const chain = (await aiProviderChain()).filter((t) => ids.includes(t.id));
    assert.deepEqual(chain.map((t) => t.model), models, "chain order = slot position order");
    assert.ok(chain.every((t) => t.provider === "opencode" && t.apiKey === key), "same provider + same key");
    assert.ok(chain.every((t) => t.baseUrl === "https://opencode.ai/zen/v1"), "preset base URL resolved per slot");
  } finally {
    if (ids.length) await pool.query("DELETE FROM ai_provider_slots WHERE id = ANY($1::uuid[])", [ids]);
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
