import express from "express";
import { z } from "zod";
import { pool } from "./db.js";
import { fail } from "./models.js";
import { encryptAiText } from "./ai-crypto.js";
import {
  AI_PROVIDER_KEY_SCOPE,
  AI_PROVIDER_KINDS,
  AI_PROVIDER_PRESETS,
  aiProviderStatus,
  envProviderHealth,
  probeAiSlot,
  safeBaseUrl,
} from "./ai-provider.js";
import { logPlatformSecurityEvent } from "./security-audit.js";
import type { Auth } from "./app.js";

/**
 * Part A2 (Md add-on, 3 Dec 2026): the owner manages the AI fallback chain
 * from the owner dashboard. Adding a model = entering its API key + provider
 * + model; no code change. Keys are write-only: stored encrypted
 * (AI_HISTORY_ENCRYPTION_KEY), never returned — the list shows only the last
 * 4 characters. Every change is audited (AI_PROVIDER_CHANGED). Owner only.
 */
type Req = express.Request & { auth?: Auth };
const wrap =
  (fn: (req: Req, res: express.Response) => Promise<unknown>) =>
  (req: Req, res: express.Response, next: express.NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);
function owner(req: Req) {
  const a = req.auth ?? fail(401, "LOGIN_REQUIRED", "Sign in required.");
  if (a.role !== "owner") fail(403, "ROLE_DENIED", "Only the platform owner manages AI providers.");
  return a;
}
const MAX_SLOTS = 100;
const provider = z.enum(AI_PROVIDER_KINDS as unknown as [string, ...string[]]);
const apiKey = z
  .string()
  .trim()
  .min(8)
  .max(400)
  .regex(/^[\x21-\x7e]+$/, "API key must be printable ASCII without spaces.");
const label = z.string().trim().min(1).max(60);
const model = z.string().trim().min(1).max(120);
const baseUrl = z.string().trim().max(300).nullable().optional();
const uuid = z.string().uuid();

function checkedBaseUrl(kind: string, raw: string | null | undefined): string | null {
  if (!raw) {
    if (kind === "openai_compatible") fail(422, "AI_BASE_URL_REQUIRED", "An OpenAI-compatible provider needs its base URL.");
    return null;
  }
  const safe = safeBaseUrl(raw);
  if (!safe) fail(422, "AI_BASE_URL_INVALID", "Use an https:// provider URL (no local or internal addresses).");
  return safe;
}

const slotView = (r: any) => ({
  id: r.id,
  position: r.position,
  label: r.label,
  provider: r.provider,
  baseUrl: r.base_url ?? null,
  model: r.model,
  keyHint: `••••${r.key_hint}`,
  supportsVision: r.supports_vision,
  enabled: r.enabled,
  status: r.last_status,
  lastErrorCode: r.last_error_code ?? null,
  lastErrorDetail: r.last_error_detail ?? null,
  lastLatencyMs: r.last_latency_ms ?? null,
  lastCheckedAt: r.last_checked_at ?? null,
  lastSuccessAt: r.last_success_at ?? null,
  coolingDownUntil: r.cooldown_until && new Date(r.cooldown_until).getTime() > Date.now() ? r.cooldown_until : null,
  successCount: Number(r.success_count),
  failureCount: Number(r.failure_count),
  updatedAt: r.updated_at,
});

export const aiProviderRouter = express.Router();

/** The whole chain in answer order, with live status (Owner Platform Health). */
aiProviderRouter.get(
  "/owner/ai-providers",
  wrap(async (req, res) => {
    owner(req);
    const env = aiProviderStatus();
    const slots = (await pool.query("SELECT * FROM ai_provider_slots ORDER BY position, created_at")).rows.map(slotView);
    const answeredBy = (
      await pool.query(
        `SELECT answered_by, count(*)::int AS n FROM ai_interaction_audit_logs
         WHERE answered_by IS NOT NULL AND created_at > now() - interval '24 hours'
         GROUP BY answered_by ORDER BY n DESC LIMIT 20`,
      )
    ).rows.map((r) => ({ answeredBy: r.answered_by, count: r.n }));
    const alerts = await pool
      .query(
        `SELECT id, attempts_json, created_at FROM ai_provider_alerts
         WHERE acknowledged_at IS NULL ORDER BY created_at DESC LIMIT 5`,
      )
      .then((r) => r.rows)
      .catch(() => []);
    const alertCount24h = await pool
      .query(`SELECT count(*)::int AS n FROM ai_provider_alerts WHERE created_at > now() - interval '24 hours'`)
      .then((r) => Number(r.rows[0]?.n ?? 0))
      .catch(() => 0);
    res.json({
      alerts: alerts.map((a: any) => ({ id: a.id, attempts: a.attempts_json, createdAt: a.created_at })),
      alertCount24h,
      env: env.configured
        ? { configured: true, provider: env.provider, model: env.model, ...envProviderHealth() }
        : { configured: false },
      slots,
      answeredLast24h: answeredBy,
      maxSlots: MAX_SLOTS,
      providers: AI_PROVIDER_KINDS.map((kind) => ({
        kind,
        baseUrl: AI_PROVIDER_PRESETS[kind]?.baseUrl ?? null,
        defaultModel: AI_PROVIDER_PRESETS[kind]?.model ?? null,
        free: Boolean(AI_PROVIDER_PRESETS[kind]?.free),
        localOnly: Boolean(AI_PROVIDER_PRESETS[kind]?.localOnly),
      })),
    });
  }),
);

aiProviderRouter.post(
  "/owner/ai-providers",
  wrap(async (req, res) => {
    const a = owner(req);
    const d = z
      .object({
        label,
        provider,
        model,
        apiKey,
        baseUrl,
        supportsVision: z.boolean().default(false),
        position: z.number().int().min(1).max(MAX_SLOTS).optional(),
      })
      .strict()
      .parse(req.body);
    const count = Number((await pool.query("SELECT count(*)::int n FROM ai_provider_slots")).rows[0].n);
    if (count >= MAX_SLOTS) fail(422, "AI_SLOTS_FULL", "The fallback chain is full.");
    const url = checkedBaseUrl(d.provider, d.baseUrl);
    const position = d.position ?? count + 1;
    const row = (
      await pool.query(
        `INSERT INTO ai_provider_slots(position,label,provider,base_url,model,key_cipher,key_hint,supports_vision,created_by)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [
          position,
          d.label,
          d.provider,
          url,
          d.model,
          encryptAiText(AI_PROVIDER_KEY_SCOPE, d.apiKey),
          d.apiKey.slice(-4),
          d.supportsVision,
          a.userId,
        ],
      )
    ).rows[0];
    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "AI_PROVIDER_CHANGED",
      metadata: { kind: "added", id: row.id, label: d.label, provider: d.provider, model: d.model, position },
    });
    res.status(201).json(slotView(row));
  }),
);

aiProviderRouter.patch(
  "/owner/ai-providers/:id",
  wrap(async (req, res) => {
    const a = owner(req);
    const id = uuid.parse(req.params.id);
    const d = z
      .object({
        label: label.optional(),
        model: model.optional(),
        apiKey: apiKey.optional(),
        baseUrl,
        supportsVision: z.boolean().optional(),
        enabled: z.boolean().optional(),
        position: z.number().int().min(1).max(MAX_SLOTS).optional(),
      })
      .strict()
      .parse(req.body);
    const current = (await pool.query("SELECT * FROM ai_provider_slots WHERE id=$1", [id])).rows[0];
    if (!current) fail(404, "AI_SLOT_NOT_FOUND", "AI provider not found.");
    const sets: string[] = [];
    const vals: unknown[] = [id];
    const set = (col: string, v: unknown) => {
      vals.push(v);
      sets.push(`${col}=$${vals.length}`);
    };
    if (d.label !== undefined) set("label", d.label);
    if (d.model !== undefined) set("model", d.model);
    if (d.baseUrl !== undefined) set("base_url", checkedBaseUrl(current.provider, d.baseUrl));
    if (d.supportsVision !== undefined) set("supports_vision", d.supportsVision);
    if (d.enabled !== undefined) set("enabled", d.enabled);
    if (d.position !== undefined) set("position", d.position);
    if (d.apiKey !== undefined) {
      set("key_cipher", encryptAiText(AI_PROVIDER_KEY_SCOPE, d.apiKey));
      set("key_hint", d.apiKey.slice(-4));
      // A new key starts with a clean bill of health.
      sets.push("last_status='untested'", "cooldown_until=NULL", "last_error_code=NULL");
    }
    if (!sets.length) fail(422, "NOTHING_TO_CHANGE", "Nothing to change.");
    const row = (
      await pool.query(`UPDATE ai_provider_slots SET ${sets.join(",")}, updated_at=now() WHERE id=$1 RETURNING *`, vals)
    ).rows[0];
    const { apiKey: _secret, ...safe } = d;
    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "AI_PROVIDER_CHANGED",
      metadata: { kind: "updated", id, ...safe, keyReplaced: d.apiKey !== undefined },
    });
    res.json(slotView(row));
  }),
);

aiProviderRouter.delete(
  "/owner/ai-providers/:id",
  wrap(async (req, res) => {
    const a = owner(req);
    const id = uuid.parse(req.params.id);
    const removed = (await pool.query("DELETE FROM ai_provider_slots WHERE id=$1 RETURNING label, model", [id])).rows[0];
    if (!removed) fail(404, "AI_SLOT_NOT_FOUND", "AI provider not found.");
    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "AI_PROVIDER_CHANGED",
      metadata: { kind: "removed", id, label: removed.label, model: removed.model },
    });
    res.json({ id, removed: true });
  }),
);

/** "Test now": one tiny request; the slot's live status is updated. */
aiProviderRouter.post(
  "/owner/ai-providers/:id/test",
  wrap(async (req, res) => {
    owner(req);
    const id = uuid.parse(req.params.id);
    const exists = (await pool.query("SELECT 1 FROM ai_provider_slots WHERE id=$1", [id])).rowCount;
    if (!exists) fail(404, "AI_SLOT_NOT_FOUND", "AI provider not found.");
    try {
      res.json(await probeAiSlot(id));
    } catch (e: any) {
      fail(409, e?.code ?? "AI_SLOT_NOT_USABLE", e?.message ?? "This provider cannot be tested.");
    }
  }),
);

/** Owner acknowledges all-provider-failure alerts (banner clears). */
aiProviderRouter.post(
  "/owner/ai-providers/alerts/ack",
  wrap(async (req, res) => {
    owner(req);
    const r = await pool
      .query(`UPDATE ai_provider_alerts SET acknowledged_at = now() WHERE acknowledged_at IS NULL`)
      .catch(() => ({ rowCount: 0 }));
    res.json({ acknowledged: r.rowCount ?? 0 });
  }),
);
