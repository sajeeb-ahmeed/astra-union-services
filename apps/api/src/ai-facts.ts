import express from "express";
import { z } from "zod";
import { pool } from "./db.js";
import { fail } from "./models.js";
import { factRowToDto, invalidateAiGroundingIndex, loadVerifiedFacts } from "./ai-index.js";
import { logPlatformSecurityEvent } from "./security-audit.js";
import type { Auth } from "./app.js";

/**
 * H6: Owner-verified facts store CRUD API.
 * Grounding order puts owner-verified facts first, then live DB tables, then LLM text.
 */
type Req = express.Request & { auth?: Auth };
const wrap =
  (fn: (req: Req, res: express.Response) => Promise<unknown>) =>
  (req: Req, res: express.Response, next: express.NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);

function owner(req: Req): Auth {
  const a = req.auth ?? fail(401, "LOGIN_REQUIRED", "Sign in required.");
  if (a.role !== "owner") fail(403, "ROLE_DENIED", "Only the platform owner manages AI verified facts.");
  return a;
}

const uuidParam = z.string().uuid();
const topicSchema = z
  .string()
  .trim()
  .min(2)
  .max(80)
  .regex(/^[a-z0-9][a-z0-9_-]{1,79}$/i, "Topic must use letters, digits, underscores, or hyphens.")
  .transform((v) => v.toLowerCase());

const createFactBody = z
  .object({
    topic: topicSchema,
    bnText: z.string().trim().min(2).max(2000),
    enText: z.string().trim().min(2).max(2000),
    banglishText: z.string().trim().max(2000).optional().default(""),
    enabled: z.boolean().optional().default(true),
    sortOrder: z.number().int().min(1).max(10000).optional().default(100),
  })
  .strict();

const updateFactBody = z
  .object({
    topic: topicSchema.optional(),
    bnText: z.string().trim().min(2).max(2000).optional(),
    enText: z.string().trim().min(2).max(2000).optional(),
    banglishText: z.string().trim().max(2000).optional(),
    enabled: z.boolean().optional(),
    sortOrder: z.number().int().min(1).max(10000).optional(),
  })
  .strict();

export const aiFactsRouter = express.Router();

aiFactsRouter.get(
  "/ai/verified-facts",
  wrap(async (_req, res) => {
    const facts = await loadVerifiedFacts(pool, { includeDisabled: false });
    res.json({ facts });
  }),
);

aiFactsRouter.get(
  "/owner/ai-verified-facts",
  wrap(async (req, res) => {
    owner(req);
    const facts = await loadVerifiedFacts(pool, { includeDisabled: true });
    res.json({ facts });
  }),
);

aiFactsRouter.post(
  "/owner/ai-verified-facts",
  wrap(async (req, res) => {
    const a = owner(req);
    const d = createFactBody.parse(req.body);
    try {
      const row = (
        await pool.query(
          `INSERT INTO ai_verified_facts(topic, bn_text, en_text, banglish_text, enabled, sort_order, created_by)
           VALUES($1, $2, $3, $4, $5, $6, $7)
           RETURNING *`,
          [d.topic, d.bnText, d.enText, d.banglishText ?? "", d.enabled, d.sortOrder, a.userId],
        )
      ).rows[0];
      invalidateAiGroundingIndex(`fact_created:${d.topic}`);
      await logPlatformSecurityEvent(pool, {
        actorId: a.userId,
        actorRole: a.role,
        action: "AI_VERIFIED_FACT_CHANGED",
        metadata: { action: "CREATED", id: row.id, topic: d.topic, enabled: d.enabled },
      });
      res.status(201).json({ fact: factRowToDto(row) });
    } catch (e: any) {
      if (e?.code === "23505") {
        fail(409, "FACT_TOPIC_EXISTS", "A verified fact with this topic already exists.");
      }
      throw e;
    }
  }),
);

async function applyFactUpdate(req: Req, res: express.Response) {
  const a = owner(req);
  const id = uuidParam.parse(req.params.id);
  const d = updateFactBody.parse(req.body);
  const sets: string[] = [];
  const vals: unknown[] = [id];
  const push = (col: string, val: unknown) => {
    vals.push(val);
    sets.push(`${col} = $${vals.length}`);
  };
  if (d.topic !== undefined) push("topic", d.topic);
  if (d.bnText !== undefined) push("bn_text", d.bnText);
  if (d.enText !== undefined) push("en_text", d.enText);
  if (d.banglishText !== undefined) push("banglish_text", d.banglishText);
  if (d.enabled !== undefined) push("enabled", d.enabled);
  if (d.sortOrder !== undefined) push("sort_order", d.sortOrder);
  if (sets.length === 0) fail(422, "NOTHING_TO_UPDATE", "Provide at least one field to update.");

  try {
    const row = (
      await pool.query(
        `UPDATE ai_verified_facts SET ${sets.join(", ")}, updated_at = now() WHERE id = $1 RETURNING *`,
        vals,
      )
    ).rows[0];
    if (!row) fail(404, "FACT_NOT_FOUND", "Verified fact not found.");
    invalidateAiGroundingIndex(`fact_updated:${row.topic}`);
    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "AI_VERIFIED_FACT_CHANGED",
      metadata: { action: "UPDATED", id: row.id, topic: row.topic, enabled: row.enabled },
    });
    res.json({ fact: factRowToDto(row) });
  } catch (e: any) {
    if (e?.code === "23505") {
      fail(409, "FACT_TOPIC_EXISTS", "A verified fact with this topic already exists.");
    }
    throw e;
  }
}

aiFactsRouter.put("/owner/ai-verified-facts/:id", wrap(applyFactUpdate));
aiFactsRouter.patch("/owner/ai-verified-facts/:id", wrap(applyFactUpdate));

aiFactsRouter.delete(
  "/owner/ai-verified-facts/:id",
  wrap(async (req, res) => {
    const a = owner(req);
    const id = uuidParam.parse(req.params.id);
    const row = (await pool.query("DELETE FROM ai_verified_facts WHERE id = $1 RETURNING id, topic", [id])).rows[0];
    if (!row) fail(404, "FACT_NOT_FOUND", "Verified fact not found.");
    invalidateAiGroundingIndex(`fact_deleted:${row.topic}`);
    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "AI_VERIFIED_FACT_CHANGED",
      metadata: { action: "DELETED", id: row.id, topic: row.topic },
    });
    res.json({ removed: true, id: row.id, topic: row.topic });
  }),
);
