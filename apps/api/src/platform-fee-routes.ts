import express from "express";
import { z } from "zod";
import { pool, transaction } from "./db.js";
import { fail } from "./models.js";
import { certificateFeeSettings, certificateLanguagesInput } from "./certificate-fees.js";
import { logPlatformSecurityEvent } from "./security-audit.js";
import { DEFAULT_PLATFORM_FEE_MINOR } from "./platform-fee.js";
import { quoteTotalFee, resolveSoleVerifiedOffice } from "./fee-resolver.js";
import { chargeSettings, saveChargeSettings } from "./charge-settings.js";
import { invalidateAiGroundingIndex } from "./ai-index.js";
import type { Auth } from "./app.js";
import { createSharedRateLimiter, sharedRateLimitsEnabled } from "./shared-rate-limit.js";

// Codes are checked (never listed) on the public quote; cap guesses per client.
const publicQuoteBudget = createSharedRateLimiter({
  pool,
  limit: 60,
  windowMs: 10 * 60_000,
  keyPrefix: "public-read:platform-fee:",
  shared: sharedRateLimitsEnabled(),
});

/**
 * Part B (Md, 3 Dec 2026): the owner's platform-fee controls — union
 * overrides and coupon / subscription codes. The global fee itself stays on
 * PUT /owner/certificate-fees (certificate-fees.ts); the per-service matrix
 * on /owner/service-fees (part-c-phase1-routes.ts). Owner-only; every change
 * is audited (platform_security_events) and overrides keep an append-only
 * change log.
 */
type Req = express.Request & { auth?: Auth };
const wrap =
  (fn: (req: Req, res: express.Response) => Promise<unknown>) =>
  (req: Req, res: express.Response, next: express.NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);
function owner(req: Req) {
  const a = req.auth ?? fail(401, "LOGIN_REQUIRED", "Sign in required.");
  if (a.role !== "owner") fail(403, "ROLE_DENIED", "Only the platform owner can change platform fees.");
  return a;
}
const minor = z.number().int().min(0).max(10_000_000);
const reason = z.string().trim().min(3).max(500);
const uuid = z.string().uuid();
const codeInput = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .pipe(z.string().regex(/^[A-Z0-9][A-Z0-9-]{2,31}$/));

const codeRow = (r: any) => ({
  code: r.code,
  kind: r.kind,
  discountKind: r.discount_kind,
  discountValue: Number(r.discount_value),
  tenantId: r.tenant_id ?? null,
  officeNameBn: r.office_name_bn ?? null,
  officeNameEn: r.office_name_en ?? null,
  serviceNo: r.service_no ?? null,
  validFrom: r.valid_from,
  validUntil: r.valid_until ?? null,
  maxUses: r.max_uses ?? null,
  active: r.active,
  note: r.note ?? null,
  uses: Number(r.uses ?? 0),
  discountTotalMinor: Number(r.discount_total_minor ?? 0),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export const platformFeeRouter = express.Router();

/** Everything the owner's fee page shows: effective global fee, union overrides, codes. */
platformFeeRouter.get(
  "/owner/platform-fees",
  wrap(async (req, res) => {
    owner(req);
    const global = await certificateFeeSettings(pool);
    const overrides = (
      await pool.query(
        `SELECT o.tenant_id, t.slug, t.name_bn, t.name_en, o.fee_bn_minor, o.fee_en_minor, o.platform_enabled, o.updated_at
         FROM owner_union_fee_overrides o JOIN tenants t ON t.id = o.tenant_id
         ORDER BY t.name_en`,
      )
    ).rows.map((r) => ({
      tenantId: r.tenant_id,
      slug: r.slug,
      nameBn: r.name_bn,
      nameEn: r.name_en,
      feeBnMinor: Number(r.fee_bn_minor),
      feeEnMinor: Number(r.fee_en_minor),
      platformEnabled: r.platform_enabled !== false,
      updatedAt: r.updated_at,
    }));
    const offices = (
      await pool.query("SELECT id, slug, name_bn, name_en FROM tenants WHERE status = 'ACTIVE' ORDER BY name_en")
    ).rows.map((r) => ({ tenantId: r.id, slug: r.slug, nameBn: r.name_bn, nameEn: r.name_en }));
    res.json({
      defaultMinor: DEFAULT_PLATFORM_FEE_MINOR,
      global: {
        configured: global.configured,
        feeBnMinor: global.configured ? global.feeBnMinor : DEFAULT_PLATFORM_FEE_MINOR,
        feeEnMinor: global.configured ? global.feeEnMinor : DEFAULT_PLATFORM_FEE_MINOR,
        updatedAt: global.updatedAt,
      },
      overrides,
      offices,
    });
  }),
);

platformFeeRouter.put(
  "/owner/platform-fees/unions/:tenantId",
  wrap(async (req, res) => {
    const a = owner(req);
    const tenantId = uuid.parse(req.params.tenantId);
    const d = z
      .object({ feeBnMinor: minor, feeEnMinor: minor, platformEnabled: z.boolean().default(true), reason })
      .strict()
      .parse(req.body);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const t = (await client.query("SELECT id FROM tenants WHERE id=$1", [tenantId])).rows[0];
      if (!t) fail(404, "OFFICE_NOT_FOUND", "Union office not found.");
      await client.query(
        `INSERT INTO owner_union_fee_overrides(tenant_id, fee_bn_minor, fee_en_minor, platform_enabled, updated_by, updated_at)
         VALUES($1,$2,$3,$4,$5,now())
         ON CONFLICT (tenant_id) DO UPDATE SET fee_bn_minor=EXCLUDED.fee_bn_minor, fee_en_minor=EXCLUDED.fee_en_minor,
           platform_enabled=EXCLUDED.platform_enabled, updated_by=EXCLUDED.updated_by, updated_at=now()`,
        [tenantId, d.feeBnMinor, d.feeEnMinor, d.platformEnabled, a.userId],
      );
      await client.query(
        `INSERT INTO owner_union_fee_override_changes(tenant_id, fee_bn_minor, fee_en_minor, platform_enabled, reason, changed_by)
         VALUES($1,$2,$3,$4,$5,$6)`,
        [tenantId, d.feeBnMinor, d.feeEnMinor, d.platformEnabled, d.reason, a.userId],
      );
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "CERTIFICATE_FEES_CHANGED",
      metadata: { kind: "union_override_set", tenantId, feeBnMinor: d.feeBnMinor, feeEnMinor: d.feeEnMinor, platformEnabled: d.platformEnabled },
    });
    invalidateAiGroundingIndex(`union_fee_override_set:${tenantId}`);
    res.json({ tenantId, feeBnMinor: d.feeBnMinor, feeEnMinor: d.feeEnMinor, platformEnabled: d.platformEnabled });
  }),
);

platformFeeRouter.delete(
  "/owner/platform-fees/unions/:tenantId",
  wrap(async (req, res) => {
    const a = owner(req);
    const tenantId = uuid.parse(req.params.tenantId);
    const d = z.object({ reason }).strict().parse(req.body ?? {});
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const removed = await client.query("DELETE FROM owner_union_fee_overrides WHERE tenant_id=$1", [tenantId]);
      if (!removed.rowCount) fail(404, "OVERRIDE_NOT_FOUND", "This union has no fee override.");
      await client.query(
        `INSERT INTO owner_union_fee_override_changes(tenant_id, fee_bn_minor, fee_en_minor, reason, changed_by)
         VALUES($1,NULL,NULL,$2,$3)`,
        [tenantId, d.reason, a.userId],
      );
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "CERTIFICATE_FEES_CHANGED",
      metadata: { kind: "union_override_removed", tenantId },
    });
    invalidateAiGroundingIndex(`union_fee_override_removed:${tenantId}`);
    res.json({ tenantId, removed: true });
  }),
);

platformFeeRouter.get(
  "/owner/fee-codes",
  wrap(async (req, res) => {
    owner(req);
    const items = (
      await pool.query(
        `SELECT c.*, t.name_bn AS office_name_bn, t.name_en AS office_name_en,
                (SELECT count(*) FROM platform_fee_code_redemptions r WHERE r.code = c.code) AS uses,
                (SELECT coalesce(sum(discount_minor),0) FROM platform_fee_code_redemptions r WHERE r.code = c.code) AS discount_total_minor
         FROM platform_fee_codes c LEFT JOIN tenants t ON t.id = c.tenant_id
         ORDER BY c.created_at DESC`,
      )
    ).rows.map(codeRow);
    res.json({ items });
  }),
);

const newCode = z
  .object({
    code: codeInput,
    kind: z.enum(["COUPON", "SUBSCRIPTION"]),
    discountKind: z.enum(["percent", "fixed", "free"]),
    discountValue: z.number().int().min(0).max(10_000_000).default(0),
    tenantId: uuid.nullable().optional(),
    serviceNo: z.number().int().min(1).max(47).nullable().optional(),
    validFrom: z.string().datetime().optional(),
    validUntil: z.string().datetime().nullable().optional(),
    maxUses: z.number().int().min(1).max(1_000_000).nullable().optional(),
    note: z.string().trim().max(300).nullable().optional(),
  })
  .strict()
  .superRefine((d, ctx) => {
    if (d.kind === "SUBSCRIPTION" && d.discountKind !== "free")
      ctx.addIssue({ code: "custom", path: ["discountKind"], message: "A subscription code is always free use." });
    if (d.discountKind === "free" && d.discountValue !== 0)
      ctx.addIssue({ code: "custom", path: ["discountValue"], message: "A free code has no discount value." });
    if (d.discountKind === "percent" && (d.discountValue < 1 || d.discountValue > 100))
      ctx.addIssue({ code: "custom", path: ["discountValue"], message: "Percent must be 1–100." });
    if (d.discountKind === "fixed" && d.discountValue < 1)
      ctx.addIssue({ code: "custom", path: ["discountValue"], message: "Enter the taka amount in poisha." });
  });

platformFeeRouter.post(
  "/owner/fee-codes",
  wrap(async (req, res) => {
    const a = owner(req);
    const d = newCode.parse(req.body);
    const inserted = await pool
      .query(
        `INSERT INTO platform_fee_codes(code,kind,discount_kind,discount_value,tenant_id,service_no,valid_from,valid_until,max_uses,note,created_by)
         VALUES($1,$2,$3,$4,$5,$6,coalesce($7::timestamptz, now()),$8,$9,$10,$11) RETURNING *`,
        [
          d.code,
          d.kind,
          d.discountKind,
          d.discountValue,
          d.tenantId ?? null,
          d.serviceNo ?? null,
          d.validFrom ?? null,
          d.validUntil ?? null,
          d.maxUses ?? null,
          d.note ?? null,
          a.userId,
        ],
      )
      .catch((e) => {
        if (e?.code === "23505") fail(409, "FEE_CODE_EXISTS", "A code with this name already exists.");
        if (e?.code === "23514" || e?.code === "23503") fail(422, "FEE_CODE_INVALID_INPUT", "Check the code details.");
        throw e;
      });
    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "CERTIFICATE_FEES_CHANGED",
      metadata: { kind: "fee_code_created", code: d.code, codeKind: d.kind, discountKind: d.discountKind, discountValue: d.discountValue },
    });
    res.status(201).json(codeRow(inserted.rows[0]));
  }),
);

platformFeeRouter.patch(
  "/owner/fee-codes/:code",
  wrap(async (req, res) => {
    const a = owner(req);
    const code = codeInput.parse(req.params.code);
    const d = z
      .object({
        active: z.boolean().optional(),
        validUntil: z.string().datetime().nullable().optional(),
        maxUses: z.number().int().min(1).max(1_000_000).nullable().optional(),
        note: z.string().trim().max(300).nullable().optional(),
      })
      .strict()
      .parse(req.body);
    const sets: string[] = [];
    const vals: unknown[] = [code];
    for (const [k, col] of [
      ["active", "active"],
      ["validUntil", "valid_until"],
      ["maxUses", "max_uses"],
      ["note", "note"],
    ] as const) {
      if ((d as any)[k] !== undefined) {
        vals.push((d as any)[k]);
        sets.push(`${col}=$${vals.length}`);
      }
    }
    if (!sets.length) fail(422, "NOTHING_TO_CHANGE", "Nothing to change.");
    const updated = await pool
      .query(`UPDATE platform_fee_codes SET ${sets.join(",")}, updated_at=now() WHERE code=$1 RETURNING *`, vals)
      .catch((e) => {
        if (e?.code === "23514") fail(422, "FEE_CODE_INVALID_INPUT", "Check the code details.");
        throw e;
      });
    if (!updated.rowCount) fail(404, "FEE_CODE_NOT_FOUND", "Code not found.");
    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "CERTIFICATE_FEES_CHANGED",
      metadata: { kind: "fee_code_updated", code, ...d },
    });
    res.json(codeRow(updated.rows[0]));
  }),
);

/**
 * Public quote (guests, office finder, AI): the TOTAL fee for a service
 * and language — chairman service fee + owner system fee — optionally for
 * one union (by slug) and with a code. Codes are checked but never listed;
 * an invalid code just returns its reason. With no office, the single
 * VERIFIED office answers when there is exactly one (fee-resolver.ts);
 * otherwise published:false and null totals — the fee is not published
 * yet, never an invented number. R30 (2026-12-08): this used to quote
 * the platform fee only as if it were the total.
 */
export const publicPlatformFeeRouter = express.Router();

publicPlatformFeeRouter.get(
  "/public/platform-fee",
  publicQuoteBudget.middleware(),
  wrap(async (req, res) => {
    const q = z
      .object({
        serviceNo: z.coerce.number().int().min(1).max(47),
        languages: certificateLanguagesInput.default("bn"),
        office: z.string().trim().max(80).optional(),
        code: z.string().trim().max(40).optional(),
      })
      .strict()
      .parse(req.query);
    let tenantId: string | null = null;
    let officeSlug: string | null = null;
    if (q.office) {
      const row = (
        await pool.query(
          "SELECT id, slug FROM tenants WHERE slug=$1 AND status='ACTIVE' AND verification_status='VERIFIED'",
          [q.office],
        )
      ).rows[0];
      if (!row) fail(404, "OFFICE_NOT_FOUND", "Union office not found.");
      tenantId = row.id;
      officeSlug = row.slug;
    } else {
      // Guest default: the single VERIFIED office, when there is exactly one.
      const sole = await resolveSoleVerifiedOffice(pool);
      if (sole) {
        tenantId = sole.id;
        officeSlug = sole.slug;
      }
    }
    // RLS: chairman_service_fees and service_order_policies are FORCE
    // RLS with a tenant_scope policy (tenant_id = astra.tenant_id). The
    // raw pool carries no tenant context, so the bridge reads as "no row"
    // and the fee would wrongly report NOT_PUBLISHED. Quote inside the
    // tenant's transaction whenever a tenant is known.
    const quote = tenantId
      ? await transaction(tenantId, (db) =>
          quoteTotalFee(db, {
            tenantId,
            serviceNo: q.serviceNo,
            languages: q.languages,
            officeSlug,
            code: q.code ?? null,
          }),
        )
      : await quoteTotalFee(pool, {
          tenantId,
          serviceNo: q.serviceNo,
          languages: q.languages,
          officeSlug,
          code: q.code ?? null,
        });
    res.json({
      serviceNo: quote.serviceNo,
      languages: quote.languages,
      scope: quote.scope,
      officeSlug: quote.officeSlug,
      published: quote.published,
      serviceFeeMinor: quote.serviceFeeMinor,
      serviceFeeSource: quote.serviceFeeSource,
      charterDays: quote.charterDays,
      systemFeeMinor: quote.systemBaseMinor,
      systemFeeSource: quote.systemFee.source,
      source: quote.systemFee.source,
      baseMinor: quote.published ? quote.serviceFeeMinor! + quote.systemBaseMinor : null,
      discountMinor: quote.discountMinor,
      totalMinor: quote.totalMinor,
      codeApplied: quote.code ? { code: quote.code.code, kind: quote.code.kind } : null,
      codeError: quote.codeError,
    });
  }),
);

// ---------------------------------------------------------------------------
// Add-on 3 (Md, 3 Dec 2026): both charges fully owner-managed.
// ---------------------------------------------------------------------------
const labelText = z.string().trim().min(2).max(60);

/** Both charges' global settings (on/off, office default credits, labels). */
platformFeeRouter.get(
  "/owner/charge-settings",
  wrap(async (req, res) => {
    owner(req);
    const settings = await chargeSettings(pool);
    const officeOverrides = (
      await pool.query(
        `SELECT o.tenant_id, t.name_bn, t.name_en, o.enabled, o.price_credits, o.updated_at
         FROM owner_union_credit_overrides o JOIN tenants t ON t.id = o.tenant_id ORDER BY t.name_en`,
      )
    ).rows.map((r) => ({
      tenantId: r.tenant_id,
      nameBn: r.name_bn,
      nameEn: r.name_en,
      enabled: r.enabled,
      priceCredits: r.price_credits === null ? null : Number(r.price_credits),
      updatedAt: r.updated_at,
    }));
    res.json({ ...settings, officeOverrides });
  }),
);

platformFeeRouter.put(
  "/owner/charge-settings",
  wrap(async (req, res) => {
    const a = owner(req);
    const d = z
      .object({
        platform: z
          .object({ enabled: z.boolean().optional(), labelBn: labelText.optional(), labelEn: labelText.optional() })
          .strict()
          .optional(),
        office: z
          .object({
            enabled: z.boolean().optional(),
            defaultCredits: z.number().int().min(0).max(100000).optional(),
            labelBn: labelText.optional(),
            labelEn: labelText.optional(),
          })
          .strict()
          .optional(),
        reason: z.string().trim().min(3).max(500),
      })
      .strict()
      .parse(req.body);
    const saved = await saveChargeSettings(pool, { platform: d.platform, office: d.office }, a.userId);
    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "CERTIFICATE_FEES_CHANGED",
      metadata: { kind: "charge_settings", platform: d.platform ?? null, office: d.office ?? null, reason: d.reason },
    });
    invalidateAiGroundingIndex("charge_settings_updated");
    res.json(saved);
  }),
);

/** Office credit charge for one union: a custom credit price, or switched off. */
platformFeeRouter.put(
  "/owner/office-credit/unions/:tenantId",
  wrap(async (req, res) => {
    const a = owner(req);
    const tenantId = uuid.parse(req.params.tenantId);
    const d = z
      .object({ enabled: z.boolean(), priceCredits: z.number().int().min(0).max(100000).nullable(), reason })
      .strict()
      .parse(req.body);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      if (!(await client.query("SELECT 1 FROM tenants WHERE id=$1", [tenantId])).rowCount)
        fail(404, "OFFICE_NOT_FOUND", "Union office not found.");
      await client.query(
        `INSERT INTO owner_union_credit_overrides(tenant_id, enabled, price_credits, updated_by, updated_at) VALUES($1,$2,$3,$4,now())
         ON CONFLICT (tenant_id) DO UPDATE SET enabled=EXCLUDED.enabled, price_credits=EXCLUDED.price_credits, updated_by=EXCLUDED.updated_by, updated_at=now()`,
        [tenantId, d.enabled, d.priceCredits, a.userId],
      );
      await client.query(
        "INSERT INTO owner_union_credit_override_changes(tenant_id, enabled, price_credits, reason, changed_by) VALUES($1,$2,$3,$4,$5)",
        [tenantId, d.enabled, d.priceCredits, d.reason, a.userId],
      );
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "CERTIFICATE_FEES_CHANGED",
      metadata: { kind: "office_credit_union_override", tenantId, enabled: d.enabled, priceCredits: d.priceCredits },
    });
    invalidateAiGroundingIndex(`office_credit_override_set:${tenantId}`);
    res.json({ tenantId, enabled: d.enabled, priceCredits: d.priceCredits });
  }),
);

platformFeeRouter.delete(
  "/owner/office-credit/unions/:tenantId",
  wrap(async (req, res) => {
    const a = owner(req);
    const tenantId = uuid.parse(req.params.tenantId);
    const d = z.object({ reason }).strict().parse(req.body ?? {});
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const removed = await client.query("DELETE FROM owner_union_credit_overrides WHERE tenant_id=$1", [tenantId]);
      if (!removed.rowCount) fail(404, "OVERRIDE_NOT_FOUND", "This union has no office credit override.");
      await client.query(
        "INSERT INTO owner_union_credit_override_changes(tenant_id, removed, reason, changed_by) VALUES($1,true,$2,$3)",
        [tenantId, d.reason, a.userId],
      );
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "CERTIFICATE_FEES_CHANGED",
      metadata: { kind: "office_credit_union_override_removed", tenantId },
    });
    invalidateAiGroundingIndex(`office_credit_override_removed:${tenantId}`);
    res.json({ tenantId, removed: true });
  }),
);

/** Citizen-facing labels of both charges (public: the fee step and AI use them). */
publicPlatformFeeRouter.get(
  "/public/charge-labels",
  wrap(async (_req, res) => {
    const s = await chargeSettings(pool);
    res.json({
      platform: { bn: s.platform.labelBn, en: s.platform.labelEn, enabled: s.platform.enabled },
      office: { bn: s.office.labelBn, en: s.office.labelEn, enabled: s.office.enabled },
    });
  }),
);
