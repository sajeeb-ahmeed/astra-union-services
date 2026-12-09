/**
 * AI Support Assistant provider transport.
 *
 * Phase 1: one provider from the server environment (AI_PROVIDER, AI_API_KEY,
 * AI_MODEL, AI_BASE_URL). When nothing is configured the assistant fails
 * closed with AI_NOT_CONFIGURED — it never simulates a reply and never leaks
 * keys or URLs in errors or logs.
 *
 * Part A2 (Md add-on, 3 Dec 2026): an owner-configurable FALLBACK CHAIN. The
 * owner adds providers/models in the owner dashboard (ai_provider_slots,
 * migration 105) by entering an API key + provider/model. A request tries the
 * server .env provider first (when set), then the enabled slots in position
 * order; a 429 / quota, 5xx, timeout, auth failure or unreadable reply moves
 * on to the next target, so the assistant keeps answering under load. Each
 * target's live status is recorded for Owner Platform Health, and the caller
 * learns which model answered. Keys stay server-side: slot keys are stored
 * encrypted and decrypted only here, just before the provider call.
 */
import { pool } from "./db.js";
import { decryptAiText } from "./ai-crypto.js";

export type AiProviderKind =
  | "gemini"
  | "openai"
  | "anthropic"
  | "openai_compatible"
  | "nvidia"
  | "groq"
  | "openrouter"
  | "opencode"
  | "cloudflare"
  | "sambanova"
  | "zai"
  | "cohere"
  | "mistral"
  | "cerebras"
  | "vercel"
  | "alibaba"
  | "ollama"
  | "lmstudio";

export type AiChatTurn = {
  role: "user" | "assistant";
  content: string;
};

export const AI_PROVIDER_KINDS: readonly AiProviderKind[] = [
  "gemini",
  "groq",
  "openrouter",
  "opencode",
  "nvidia",
  "cerebras",
  "sambanova",
  "mistral",
  "zai",
  "cohere",
  "cloudflare",
  "vercel",
  "alibaba",
  "openai",
  "anthropic",
  "ollama",
  "lmstudio",
  "openai_compatible",
];

/**
 * Named presets (Md 2026-12-09: the owner dashboard must offer every provider
 * he uses, free-first, not just three). All of these speak the
 * OpenAI-compatible chat API except gemini/anthropic (native kinds, no
 * preset base URL). `free` = a usable free tier exists at the time of
 * writing. Cloudflare's base URL is a template: the owner must replace
 * {account_id} with his Cloudflare account id. Ollama/LM Studio are
 * local-only presets — production cannot reach the owner's PC, and the
 * SSRF guard (safeBaseUrl) rejects their localhost base URL in production,
 * so such a slot/env target is skipped there rather than called.
 */
export const AI_PROVIDER_PRESETS: Partial<Record<AiProviderKind, { baseUrl: string; model: string; free?: boolean; localOnly?: boolean }>> = {
  groq: { baseUrl: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile", free: true },
  openrouter: { baseUrl: "https://openrouter.ai/api/v1", model: "meta-llama/llama-3.3-70b-instruct:free", free: true },
  opencode: { baseUrl: "https://opencode.ai/zen/v1", model: "deepseek-v4.1-flash-free", free: true },
  nvidia: { baseUrl: "https://integrate.api.nvidia.com/v1", model: "meta/llama-3.3-70b-instruct", free: true },
  cerebras: { baseUrl: "https://api.cerebras.ai/v1", model: "llama-3.3-70b", free: true },
  sambanova: { baseUrl: "https://api.sambanova.ai/v1", model: "Meta-Llama-3.3-70B-Instruct" },
  mistral: { baseUrl: "https://api.mistral.ai/v1", model: "mistral-small-latest" },
  zai: { baseUrl: "https://api.z.ai/api/paas/v4", model: "glm-4.5-flash", free: true },
  cohere: { baseUrl: "https://api.cohere.com/compatibility/v1", model: "command-r7b-12-2024", free: true },
  cloudflare: {
    baseUrl: "https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1",
    model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    free: true,
  },
  vercel: { baseUrl: "https://ai-gateway.vercel.sh/v1", model: "openai/gpt-4o-mini" },
  alibaba: { baseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1", model: "qwen-plus" },
  ollama: { baseUrl: "http://localhost:11434/v1", model: "llama3.1", localOnly: true },
  lmstudio: { baseUrl: "http://localhost:1234/v1", model: "local-model", localOnly: true },
};

const DEFAULT_MODELS: Record<AiProviderKind, string> = {
  gemini: "gemini-2.5-flash",
  openai: "gpt-4o-mini",
  anthropic: "claude-3-5-haiku-latest",
  openai_compatible: "gpt-4o-mini",
  nvidia: "meta/llama-3.3-70b-instruct",
  groq: "llama-3.3-70b-versatile",
  openrouter: "meta-llama/llama-3.3-70b-instruct:free",
  opencode: "deepseek-v4.1-flash-free",
  cloudflare: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  sambanova: "Meta-Llama-3.3-70B-Instruct",
  zai: "glm-4.5-flash",
  cohere: "command-r7b-12-2024",
  mistral: "mistral-small-latest",
  cerebras: "llama-3.3-70b",
  vercel: "openai/gpt-4o-mini",
  alibaba: "qwen-plus",
  ollama: "llama3.1",
  lmstudio: "local-model",
};

/** Friendly env/dashboard aliases → canonical kind (AI_PROVIDER=opencode etc.). */
const PROVIDER_ALIASES: Record<string, AiProviderKind> = {
  "groqcloud": "groq",
  "opencode-zen": "opencode",
  "opencode-console": "opencode",
  "zen": "opencode",
  "workers-ai": "cloudflare",
  "cloudflare-workers-ai": "cloudflare",
  "z.ai": "zai",
  "zhipu": "zai",
  "dashscope": "alibaba",
  "alibaba-model-studio": "alibaba",
  "qwen": "alibaba",
  "vercel-ai-gateway": "vercel",
  "ai-gateway": "vercel",
  "nvidia-nim": "nvidia",
  "nim": "nvidia",
  "google": "gemini",
  "google-gemini": "gemini",
  "claude": "anthropic",
  "custom": "openai_compatible",
  "hermes": "openai_compatible",
  "lm-studio": "lmstudio",
};

/** AAD scope for slot keys (encryptAiText / decryptAiText). */
export const AI_PROVIDER_KEY_SCOPE = "ai-provider-key";

export type AiTarget = {
  source: "env" | "slot";
  id: string;
  label: string;
  provider: AiProviderKind;
  baseUrl: string | null;
  model: string;
  apiKey: string;
  supportsVision: boolean;
};

export type AiAnsweredBy = { source: "env" | "slot"; id: string; label: string; provider: AiProviderKind; model: string };

type FailureKind = "rate_limited" | "unavailable" | "timeout" | "auth_failed" | "invalid_reply";

function codedError(code: string, message: string, extra: Record<string, unknown> = {}): Error {
  return Object.assign(new Error(message), { code, ...extra });
}

export function normalizedProvider(raw: unknown): AiProviderKind | null {
  const v = String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, "-");
  if ((AI_PROVIDER_KINDS as readonly string[]).includes(v)) return v as AiProviderKind;
  if ((AI_PROVIDER_KINDS as readonly string[]).includes(v.replace(/-/g, "_"))) return v.replace(/-/g, "_") as AiProviderKind;
  return PROVIDER_ALIASES[v] ?? null;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

function timeoutMs(): number {
  const parsed = Number(process.env.AI_TIMEOUT_MS);
  return Number.isFinite(parsed) && parsed >= 1000 && parsed <= 60_000 ? Math.floor(parsed) : 20_000;
}

/** Loopback / private / link-local / internal-suffix host (SSRF guard). */
function isPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (h.includes(":") && (h === "::1" || h.startsWith("fc") || h.startsWith("fd") || h.startsWith("fe80:"))) return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 127 || a === 10 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}

/**
 * A provider base URL is accepted only as http(s); in production only https
 * and never a loopback/private/internal host (no server-side request to
 * internal services — local Ollama/LM Studio presets are therefore skipped
 * in production, where the server cannot reach the owner's PC anyway).
 */
export function safeBaseUrl(rawInput: unknown): string | null {
  const raw = String(rawInput ?? "").trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (process.env.NODE_ENV === "production") {
      if (parsed.protocol !== "https:" || isPrivateHost(parsed.hostname)) return null;
    } else if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return parsed.toString().replace(/\/$/, "");
  } catch {
    return null;
  }
}

/** The server .env provider, when one is fully configured. */
function envTarget(suffix = ""): AiTarget | null {
  const provider = normalizedProvider(process.env[`AI_PROVIDER${suffix}`]);
  const apiKey = String(process.env[`AI_API_KEY${suffix}`] ?? "").trim();
  if (!provider || !apiKey) return null;
  const preset = AI_PROVIDER_PRESETS[provider];
  const baseUrl = safeBaseUrl(process.env[`AI_BASE_URL${suffix}`]) ?? safeBaseUrl(preset?.baseUrl) ?? null;
  if ((provider === "openai_compatible" || preset) && !baseUrl) return null;
  const model = String(process.env[`AI_MODEL${suffix}`] ?? "").trim() || DEFAULT_MODELS[provider];
  return {
    source: "env",
    id: suffix ? `env${suffix}` : "env",
    label: suffix ? `Server (.env fallback ${suffix.slice(1)})` : "Server (.env)",
    provider,
    baseUrl,
    model,
    apiKey,
    supportsVision: /^(1|true|yes)$/i.test(String(process.env[`AI_VISION${suffix}`] ?? "")),
  };
}

/** Ordered env chain: primary, then AI_*_2, AI_*_3 (free-first by Md's order). */
export function envTargets(): AiTarget[] {
  return ["", "_2", "_3"].map((sfx) => envTarget(sfx)).filter((t): t is AiTarget => Boolean(t));
}

/** Sync status of the server .env provider (kept for existing callers). */
export function aiProviderStatus(): {
  configured: boolean;
  provider: AiProviderKind | null;
  model: string | null;
} {
  const t = envTarget();
  return t ? { configured: true, provider: t.provider, model: t.model } : { configured: false, provider: null, model: null };
}

type SlotRow = {
  id: string;
  label: string;
  provider: string;
  base_url: string | null;
  model: string;
  key_cipher: string;
  supports_vision: boolean;
  cooldown_until: string | null;
};

async function slotRows(): Promise<SlotRow[]> {
  try {
    return (
      await pool.query(
        `SELECT id, label, provider, base_url, model, key_cipher, supports_vision, cooldown_until
         FROM ai_provider_slots WHERE enabled ORDER BY position, created_at`,
      )
    ).rows;
  } catch {
    // Before migration 105 (or with the table unreadable) the chain is the .env provider alone.
    return [];
  }
}

/** In-memory health of the .env target (it has no table row). */
const envHealth: {
  lastStatus: string;
  lastErrorCode: string | null;
  lastLatencyMs: number | null;
  lastCheckedAt: string | null;
  cooldownUntil: number;
} = { lastStatus: "untested", lastErrorCode: null, lastLatencyMs: null, lastCheckedAt: null, cooldownUntil: 0 };

export function envProviderHealth() {
  return { ...envHealth, cooldownUntil: envHealth.cooldownUntil ? new Date(envHealth.cooldownUntil).toISOString() : null };
}

/**
 * The ordered chain: .env provider first, then enabled owner slots. A target
 * still cooling down after a failure goes to the back, so a healthy one
 * answers first — but it is still tried rather than leaving the user with no
 * answer.
 */
export async function aiProviderChain(opts: { requireVision?: boolean } = {}): Promise<AiTarget[]> {
  const now = Date.now();
  const fresh: AiTarget[] = [];
  const cooling: AiTarget[] = [];
  for (const env of envTargets()) (envHealth.cooldownUntil > now && env.id === "env" ? cooling : fresh).push(env);
  for (const r of await slotRows()) {
    const provider = normalizedProvider(r.provider);
    const apiKey = decryptAiText(AI_PROVIDER_KEY_SCOPE, r.key_cipher);
    if (!provider || !apiKey) continue;
    const baseUrl = safeBaseUrl(r.base_url) ?? safeBaseUrl(AI_PROVIDER_PRESETS[provider]?.baseUrl) ?? null;
    if ((provider === "openai_compatible" || AI_PROVIDER_PRESETS[provider]) && !baseUrl) continue;
    const t: AiTarget = {
      source: "slot",
      id: r.id,
      label: r.label,
      provider,
      baseUrl,
      model: r.model,
      apiKey,
      supportsVision: r.supports_vision,
    };
    (r.cooldown_until && new Date(r.cooldown_until).getTime() > now ? cooling : fresh).push(t);
  }
  const all = [...fresh, ...cooling];
  return opts.requireVision ? all.filter((t) => t.supportsVision) : all;
}

export async function aiChainStatus(): Promise<{
  configured: boolean;
  targets: number;
  visionAvailable: boolean;
  primary: { label: string; provider: AiProviderKind; model: string } | null;
}> {
  const chain = await aiProviderChain();
  const first = chain[0];
  return {
    configured: chain.length > 0,
    targets: chain.length,
    visionAvailable: chain.some((t) => t.supportsVision),
    primary: first ? { label: first.label, provider: first.provider, model: first.model } : null,
  };
}

const COOLDOWN_MS: Record<FailureKind, number> = {
  rate_limited: 60_000,
  unavailable: 30_000,
  timeout: 30_000,
  invalid_reply: 30_000,
  auth_failed: 10 * 60_000,
};

async function recordOutcome(target: AiTarget, outcome: { ok: true; latencyMs: number } | { ok: false; kind: FailureKind; latencyMs: number }) {
  const status = outcome.ok ? "ok" : outcome.kind;
  const cooldownUntil = outcome.ok ? null : Date.now() + COOLDOWN_MS[outcome.kind];
  if (target.source === "env") {
    envHealth.lastStatus = status;
    envHealth.lastErrorCode = outcome.ok ? null : outcome.kind.toUpperCase();
    envHealth.lastLatencyMs = outcome.latencyMs;
    envHealth.lastCheckedAt = new Date().toISOString();
    envHealth.cooldownUntil = cooldownUntil ?? 0;
    return;
  }
  await pool
    .query(
      `UPDATE ai_provider_slots SET
         last_status=$2, last_error_code=$3, last_latency_ms=$4, last_checked_at=now(),
         last_success_at=CASE WHEN $5 THEN now() ELSE last_success_at END,
         cooldown_until=$6,
         success_count=success_count + CASE WHEN $5 THEN 1 ELSE 0 END,
         failure_count=failure_count + CASE WHEN $5 THEN 0 ELSE 1 END
       WHERE id=$1`,
      [
        target.id,
        status,
        outcome.ok ? null : outcome.kind.toUpperCase(),
        outcome.latencyMs,
        outcome.ok,
        cooldownUntil ? new Date(cooldownUntil).toISOString() : null,
      ],
    )
    .catch(() => undefined);
}

type CompletionRequest = {
  systemPrompt: string;
  messages: AiChatTurn[];
  temperature?: number;
  maxTokens?: number;
  /** H8: total deadline budget across the entire fallback chain (default 30s). */
  budgetMs?: number;
  /** H8: tight per-provider cap inside the total budget (default 12s, clamped by remaining budget). */
  perProviderTimeoutMs?: number;
  /** data:image/...;base64,... — attached to the last user turn (vision targets only). */
  images?: string[];
};

function splitDataUrl(dataUrl: string): { mime: string; data: string } | null {
  const m = /^data:(image\/(?:png|jpe?g|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  return m ? { mime: m[1], data: m[2] } : null;
}

/** One provider call. Throws an error carrying `failure` (FailureKind) on any failure. */
async function callTarget(target: AiTarget, req: CompletionRequest, signalTimeoutMs?: number): Promise<string> {
  const effectiveTimeout = Math.max(500, Math.min(timeoutMs(), signalTimeoutMs ?? req.perProviderTimeoutMs ?? 12_000));
  const temperature = req.temperature ?? 0.35;
  const maxTokens = req.maxTokens ?? 700;
  const images = (req.images ?? []).map(splitDataUrl).filter((x): x is { mime: string; data: string } => Boolean(x));
  const lastUser = (() => {
    for (let i = req.messages.length - 1; i >= 0; i--) if (req.messages[i].role === "user") return i;
    return -1;
  })();
  const fail = (failure: FailureKind, code: string, message: string) => codedError(code, message, { failure });
  let res: Response;
  try {
    if (target.provider === "gemini") {
      const base = target.baseUrl || "https://generativelanguage.googleapis.com";
      const url = `${base}/v1beta/models/${encodeURIComponent(target.model)}:generateContent`;
      res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": target.apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: req.systemPrompt }] },
          contents: req.messages.map((m, i) => ({
            role: m.role === "assistant" ? "model" : "user",
            parts: [
              { text: m.content },
              ...(i === lastUser ? images.map((im) => ({ inline_data: { mime_type: im.mime, data: im.data } })) : []),
            ],
          })),
          generationConfig: { temperature, maxOutputTokens: maxTokens },
        }),
        signal: AbortSignal.timeout(effectiveTimeout),
        redirect: "error",
      });
    } else if (target.provider === "anthropic") {
      const base = target.baseUrl || "https://api.anthropic.com";
      res = await fetch(`${base}/v1/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": target.apiKey, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({
          model: target.model,
          system: req.systemPrompt,
          max_tokens: maxTokens,
          temperature,
          messages: req.messages.map((m, i) =>
            i === lastUser && images.length
              ? {
                  role: m.role,
                  content: [
                    ...images.map((im) => ({ type: "image", source: { type: "base64", media_type: im.mime, data: im.data } })),
                    { type: "text", text: m.content },
                  ],
                }
              : { role: m.role, content: m.content },
          ),
        }),
        signal: AbortSignal.timeout(effectiveTimeout),
        redirect: "error",
      });
    } else {
      const base = target.baseUrl || "https://api.openai.com/v1";
      const endpoint = base.endsWith("/chat/completions") ? base : `${base}/chat/completions`;
      res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "User-Agent": "DigitalUnion-AI-Support/1.0",
          Authorization: `Bearer ${target.apiKey}`,
        },
        body: JSON.stringify({
          model: target.model,
          temperature,
          max_tokens: maxTokens,
          // Part 1 F14 (r25 no-reply): reasoning models on Groq (e.g. Qwen3) put
          // <think>…</think> in the reply text and can spend the whole token
          // budget there. Ask Groq to keep the reasoning out of the reply.
          ...(/(^|\.)groq\.com$/i.test(hostOf(endpoint)) ? { reasoning_format: "hidden" } : {}),
          messages: [
            { role: "system", content: req.systemPrompt },
            ...req.messages.map((m, i) =>
              i === lastUser && images.length
                ? {
                    role: m.role,
                    content: [
                      { type: "text", text: m.content },
                      ...images.map((im) => ({ type: "image_url", image_url: { url: `data:${im.mime};base64,${im.data}` } })),
                    ],
                  }
                : { role: m.role, content: m.content },
            ),
          ],
        }),
        signal: AbortSignal.timeout(effectiveTimeout),
        redirect: "error",
      });
    }
  } catch (e: any) {
    const timedOut = e?.name === "TimeoutError" || e?.name === "AbortError";
    throw fail(timedOut ? "timeout" : "unavailable", "AI_UNAVAILABLE", "AI provider service could not be reached right now.");
  }
  if (!res.ok) {
    if (res.status === 401 || res.status === 403)
      throw fail("auth_failed", "AI_AUTH_FAILED", "AI provider credentials were rejected.");
    if (res.status === 429) throw fail("rate_limited", "AI_RATE_LIMITED", "AI provider is busy right now. Please try again.");
    throw fail("unavailable", "AI_UNAVAILABLE", "AI provider failed to generate a reply.");
  }
  let data: any;
  try {
    data = await res.json();
  } catch {
    throw fail("invalid_reply", "AI_INVALID_RESPONSE", "AI provider returned an unreadable response.");
  }
  let text = "";
  if (target.provider === "gemini") {
    text = String(data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "").trim();
  } else if (target.provider === "anthropic") {
    const first = Array.isArray(data?.content) ? data.content.find((c: any) => c?.type === "text") : null;
    text = String(first?.text ?? "").trim();
  } else {
    text = String(data?.choices?.[0]?.message?.content ?? "").trim();
  }
  if (!text) throw fail("invalid_reply", "AI_EMPTY_REPLY", "AI provider returned an empty reply.");
  return text;
}

/**
 * Tries the chain in order and returns the first answer plus who gave it.
 * With images, only vision-capable targets are used (AI_NO_VISION_MODEL when
 * none is configured). When every target fails, the last error is thrown.
 */
export async function generateAiCompletionWithMeta(
  req: CompletionRequest & { requireVision?: boolean },
): Promise<{ text: string; answeredBy: AiAnsweredBy; attempts: number; budgetExhausted?: boolean }> {
  const requireVision = Boolean(req.requireVision || (req.images && req.images.length));
  const chain = await aiProviderChain({ requireVision });
  if (chain.length === 0) {
    if (requireVision) throw codedError("AI_NO_VISION_MODEL", "No image-capable AI model is configured.");
    throw codedError("AI_NOT_CONFIGURED", "AI assistant is not configured on this server.");
  }
  const budgetMs = req.budgetMs && req.budgetMs >= 1000 ? req.budgetMs : 30_000;
  const deadline = Date.now() + budgetMs;
  const perProviderCap = req.perProviderTimeoutMs ?? Math.min(timeoutMs(), 12_000);
  let lastError: any = null;
  let attempts = 0;
  for (const target of chain) {
    const remaining = deadline - Date.now();
    if (remaining < 600) {
      throw lastError ?? codedError("AI_DEADLINE_EXCEEDED", "AI response budget elapsed before remaining providers could run.", { failure: "timeout", budgetExhausted: true });
    }
    attempts++;
    const started = Date.now();
    try {
      const text = await callTarget(target, req, Math.min(perProviderCap, remaining));
      await recordOutcome(target, { ok: true, latencyMs: Date.now() - started });
      return {
        text,
        answeredBy: { source: target.source, id: target.id, label: target.label, provider: target.provider, model: target.model },
        attempts,
      };
    } catch (e: any) {
      lastError = e;
      await recordOutcome(target, { ok: false, kind: (e?.failure as FailureKind) ?? "unavailable", latencyMs: Date.now() - started });
    }
  }
  throw lastError ?? codedError("AI_UNAVAILABLE", "AI provider failed to generate a reply.");
}

export async function generateAiCompletion(req: CompletionRequest): Promise<string> {
  return (await generateAiCompletionWithMeta(req)).text;
}

/** Owner "test" button: one tiny request to one slot, recording its status. */
export async function probeAiSlot(id: string): Promise<{ ok: boolean; status: string; latencyMs: number }> {
  const target = (await aiProviderChain()).find((t) => t.source === "slot" && t.id === id);
  if (!target) throw codedError("AI_SLOT_NOT_USABLE", "This provider is disabled or its key cannot be read.");
  const started = Date.now();
  try {
    await callTarget(target, {
      systemPrompt: "Health check. Reply with the single word OK.",
      messages: [{ role: "user", content: "OK?" }],
      maxTokens: 5,
      temperature: 0,
    });
    const latencyMs = Date.now() - started;
    await recordOutcome(target, { ok: true, latencyMs });
    return { ok: true, status: "ok", latencyMs };
  } catch (e: any) {
    const latencyMs = Date.now() - started;
    const kind = (e?.failure as FailureKind) ?? "unavailable";
    await recordOutcome(target, { ok: false, kind, latencyMs });
    return { ok: false, status: kind, latencyMs };
  }
}
