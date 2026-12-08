import express from "express";
import { z } from "zod";
import { pool, transaction, type DB } from "./db.js";
import { camelRow, fail } from "./models.js";
import { certificateFeeSettings, type CertificateLanguages } from "./certificate-fees.js";
import { logPlatformSecurityEvent } from "./security-audit.js";
import { invalidateAiGroundingIndex } from "./ai-index.js";
import type { Auth } from "./app.js";

type Req = express.Request & { auth?: Auth };
const serviceNumber = z.coerce.number().int().min(1).max(47);

const wrap =
  (fn: (req: Req, res: express.Response) => Promise<unknown>) =>
  (req: Req, res: express.Response, next: express.NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);

function role(req: Req, allowed: string[]) {
  const a = req.auth ?? fail(401, "LOGIN_REQUIRED", "Sign in required.");
  if (!allowed.includes(a.role))
    fail(403, "ROLE_DENIED", "This role is not permitted.");
  return a;
}

function scoped(req: Req, allowed: string[]): Auth & { tenantId: string } {
  const a = role(req, allowed);
  if (!a.tenantId)
    fail(403, "TENANT_REQUIRED", "An active office membership is required.");
  return a as Auth & { tenantId: string };
}

export type ResolvedServiceFee = {
  serviceNo: number;
  customConfigured: boolean;
  feeBnMinor: number;
  feeEnMinor: number;
  facilitationMinor: number;
  extraMinor: number;
  commissionBps: number;
  updatedAt: string | null;
};

/** Resolve Owner-configured fee schedule for one service, falling back cleanly to global settings. */
export async function resolveServiceFeeSchedule(
  db: Pick<DB, "query">,
  serviceNo: number,
): Promise<ResolvedServiceFee> {
  const row = (
    await db.query("SELECT * FROM service_fee_schedules WHERE service_no=$1", [serviceNo])
  ).rows[0];
  if (row) {
    return {
      serviceNo,
      customConfigured: true,
      feeBnMinor: Number(row.fee_bn_minor),
      feeEnMinor: Number(row.fee_en_minor),
      facilitationMinor: Number(row.facilitation_minor),
      extraMinor: Number(row.extra_minor),
      commissionBps: Number(row.commission_bps),
      updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
    };
  }
  const globalCfg = await certificateFeeSettings(db);
  return {
    serviceNo,
    customConfigured: false,
    feeBnMinor: globalCfg.configured ? globalCfg.feeBnMinor : 0,
    feeEnMinor: globalCfg.configured ? globalCfg.feeEnMinor : 0,
    facilitationMinor: 0,
    extraMinor: 0,
    commissionBps: 0,
    updatedAt: globalCfg.updatedAt,
  };
}

export function calculateApplyBreakdown(
  schedule: ResolvedServiceFee,
  languages: CertificateLanguages,
) {
  const langCount = languages === "bilingual" ? 2 : 1;
  const baseFeeMinor =
    languages === "bn"
      ? schedule.feeBnMinor
      : languages === "en"
        ? schedule.feeEnMinor
        : schedule.feeBnMinor + schedule.feeEnMinor;
  const facilitationTotalMinor = schedule.facilitationMinor * langCount;
  const extraMinor = schedule.extraMinor;
  const totalMinor = baseFeeMinor + facilitationTotalMinor + extraMinor;
  const commissionMinor = Math.round((totalMinor * schedule.commissionBps) / 10000);
  return {
    languages,
    langCount,
    baseFeeMinor,
    facilitationPerLangMinor: schedule.facilitationMinor,
    facilitationTotalMinor,
    extraMinor,
    totalMinor,
    commissionBps: schedule.commissionBps,
    commissionMinor,
  };
}

const feeBody = z
  .object({
    feeBnMinor: z.number().int().min(0).max(100_000_000),
    feeEnMinor: z.number().int().min(0).max(100_000_000),
    facilitationMinor: z.number().int().min(0).max(100_000_000).default(1500),
    extraMinor: z.number().int().min(0).max(100_000_000).default(0),
    commissionBps: z.number().int().min(0).max(10000).default(0),
    reason: z.string().trim().min(3).max(500),
  })
  .strict();

export const partCPhase1Router = express.Router();

partCPhase1Router.get(
  "/owner/service-fees",
  wrap(async (req, res) => {
    role(req, ["owner"]);
    const rows = (
      await pool.query(
        `SELECT sc.service_no, sc.name_bn, sc.name_en, sc.category,
                sf.fee_bn_minor, sf.fee_en_minor, sf.facilitation_minor, sf.extra_minor, sf.commission_bps, sf.updated_at
         FROM service_catalog sc
         LEFT JOIN service_fee_schedules sf ON sf.service_no=sc.service_no
         ORDER BY sc.service_no`,
      )
    ).rows;
    const globalCfg = await certificateFeeSettings(pool);
    const items = rows.map((r: any) => ({
      serviceNo: r.service_no,
      nameBn: r.name_bn,
      nameEn: r.name_en,
      category: r.category,
      customConfigured: r.fee_bn_minor !== null,
      feeBnMinor: r.fee_bn_minor !== null ? Number(r.fee_bn_minor) : globalCfg.feeBnMinor,
      feeEnMinor: r.fee_en_minor !== null ? Number(r.fee_en_minor) : globalCfg.feeEnMinor,
      facilitationMinor: r.facilitation_minor !== null ? Number(r.facilitation_minor) : 1500,
      extraMinor: r.extra_minor !== null ? Number(r.extra_minor) : 0,
      commissionBps: r.commission_bps !== null ? Number(r.commission_bps) : 0,
      updatedAt: r.updated_at ?? null,
    }));
    res.json({ items, globalDefault: globalCfg });
  }),
);

partCPhase1Router.put(
  "/owner/service-fees/:no",
  wrap(async (req, res) => {
    const a = role(req, ["owner"]);
    const no = serviceNumber.parse(req.params.no);
    const d = feeBody.parse(req.body);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `INSERT INTO service_fee_schedules(service_no,fee_bn_minor,fee_en_minor,facilitation_minor,extra_minor,commission_bps,updated_by,updated_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,now())
         ON CONFLICT (service_no) DO UPDATE SET
           fee_bn_minor=EXCLUDED.fee_bn_minor,
           fee_en_minor=EXCLUDED.fee_en_minor,
           facilitation_minor=EXCLUDED.facilitation_minor,
           extra_minor=EXCLUDED.extra_minor,
           commission_bps=EXCLUDED.commission_bps,
           updated_by=EXCLUDED.updated_by,
           updated_at=now()`,
        [no, d.feeBnMinor, d.feeEnMinor, d.facilitationMinor, d.extraMinor, d.commissionBps, a.userId],
      );
      await client.query(
        `INSERT INTO service_fee_schedule_changes(service_no,fee_bn_minor,fee_en_minor,facilitation_minor,extra_minor,commission_bps,reason,changed_by)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
        [no, d.feeBnMinor, d.feeEnMinor, d.facilitationMinor, d.extraMinor, d.commissionBps, d.reason, a.userId],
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
      metadata: { serviceNo: no, ...d },
    });
    invalidateAiGroundingIndex(`service_fee_updated:${no}`);
    res.json(await resolveServiceFeeSchedule(pool, no));
  }),
);

partCPhase1Router.post(
  "/owner/service-fees/bulk",
  wrap(async (req, res) => {
    const a = role(req, ["owner"]);
    const d = feeBody
      .extend({
        serviceNos: z.union([z.literal("ALL"), z.array(z.number().int().min(1).max(47)).min(1).max(47)]),
      })
      .strict()
      .parse(req.body);
    const targets =
      d.serviceNos === "ALL"
        ? Array.from({ length: 47 }, (_, i) => i + 1)
        : Array.from(new Set(d.serviceNos));
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      for (const no of targets) {
        await client.query(
          `INSERT INTO service_fee_schedules(service_no,fee_bn_minor,fee_en_minor,facilitation_minor,extra_minor,commission_bps,updated_by,updated_at)
           VALUES($1,$2,$3,$4,$5,$6,$7,now())
           ON CONFLICT (service_no) DO UPDATE SET
             fee_bn_minor=EXCLUDED.fee_bn_minor,
             fee_en_minor=EXCLUDED.fee_en_minor,
             facilitation_minor=EXCLUDED.facilitation_minor,
             extra_minor=EXCLUDED.extra_minor,
             commission_bps=EXCLUDED.commission_bps,
             updated_by=EXCLUDED.updated_by,
             updated_at=now()`,
          [no, d.feeBnMinor, d.feeEnMinor, d.facilitationMinor, d.extraMinor, d.commissionBps, a.userId],
        );
        await client.query(
          `INSERT INTO service_fee_schedule_changes(service_no,fee_bn_minor,fee_en_minor,facilitation_minor,extra_minor,commission_bps,reason,changed_by)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
          [no, d.feeBnMinor, d.feeEnMinor, d.facilitationMinor, d.extraMinor, d.commissionBps, d.reason, a.userId],
        );
      }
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
      metadata: { count: targets.length, ...d },
    });
    invalidateAiGroundingIndex(`service_fee_bulk_updated:${targets.length}`);
    res.json({ updated: targets.length, serviceNos: targets });
  }),
);

partCPhase1Router.get(
  "/owner/service-fees/:no/history",
  wrap(async (req, res) => {
    role(req, ["owner"]);
    const no = serviceNumber.parse(req.params.no);
    const items = (
      await pool.query(
        "SELECT id,service_no,fee_bn_minor,fee_en_minor,facilitation_minor,extra_minor,commission_bps,reason,created_at FROM service_fee_schedule_changes WHERE service_no=$1 ORDER BY created_at DESC LIMIT 50",
        [no],
      )
    ).rows.map(camelRow);
    res.json({ items });
  }),
);

partCPhase1Router.get(
  "/office/apply-payments",
  wrap(async (req, res) => {
    const a = scoped(req, ["admin", "finance", "approver"]);
    const items = await transaction(a.tenantId, async (db) =>
      (
        await db.query(
          `SELECT ap.*, app.reference AS application_reference, app.service_no, app.state AS application_state
           FROM application_apply_payments ap
           JOIN applications app ON app.tenant_id=ap.tenant_id AND app.id=ap.application_id
           WHERE ap.tenant_id=$1
           ORDER BY ap.created_at DESC LIMIT 100`,
          [a.tenantId],
        )
      ).rows.map(camelRow),
    );
    res.json({ items });
  }),
);
