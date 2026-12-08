import express from "express";
import { z } from "zod";
import { pool, transaction, audit } from "./db.js";
import { fail } from "./models.js";
import type { Auth } from "./app.js";
import { invalidateAiGroundingIndex } from "./ai-index.js";
import { resolveChairmanServiceFee } from "./fee-resolver.js";

/**
 * R30 live-QA bugfix (FEE MODEL, Md's decision 2026-12-08): the chairman's
 * per-service fee-setting path.
 *
 * The chairman (role "approver") of a union sets that union's service fee
 * per service, from the chairman's profile — the web workstream builds the
 * profile UI against this contract. The chairman NEVER touches the owner
 * paths: canManageOrderPolicies() (orders.ts) still returns admin-only,
 * and the owner certificate-fee / service-fee-matrix routes stay
 * owner-only. This is a SEPARATE gate, not a loosening of that lock.
 *
 * Guard: role === "approver" AND the caller's own tenantId only. The
 * tenant is taken from the session membership, never from the request
 * body or path, so a chairman can only ever set fees for his own union.
 * Every set is audited (CHAIRMAN_SERVICE_FEE_SET) and invalidates the AI
 * grounding index, because fee/days answers read the new value at once.
 *
 * Contract:
 *   GET  /chairman/services/fees        — all 47 services, own union
 *   GET  /chairman/services/:no/fee     — one service, own union
 *   PUT  /chairman/services/:no/fee     — set/replace the fee (upsert)
 *
 * Shapes (all minor units are poisha; feeMinor 0 = a chairman-set free
 * service, distinct from "no fee set"):
 *   stored:    { feeMinor, charterDays, updatedAt, updatedBy } | null
 *              — the chairman's own row in chairman_service_fees, if any.
 *   effective: { published, feeMinor, charterDays, source }
 *              — what citizens actually see: the chairman's row, else the
 *              latest order policy as a migration bridge
 *              (source "chairman" | "policy_bridge"), else published:false
 *              with nulls (fee not published yet — never an invented fee).
 *   PUT body:  { feeMinor: int 0..10_000_000, charterDays: int 1..365 | null,
 *                reason: string 8..500 chars }
 *   PUT response: 200, the same single-service shape as the GET.
 *   Errors: 401 LOGIN_REQUIRED, 403 ROLE_DENIED / TENANT_REQUIRED,
 *   404 SERVICE_NOT_FOUND, 422 SERVICE_NOT_ENABLED (the service is not
 *   enabled for this union) or zod validation.
 */
type Req = express.Request & { auth?: Auth };
const wrap =
  (fn: (req: Req, res: express.Response) => Promise<unknown>) =>
  (req: Req, res: express.Response, next: express.NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);

function chairman(req: Req): Auth & { tenantId: string } {
  if (!req.auth) fail(401, "LOGIN_REQUIRED", "Sign in required.");
  if (req.auth.role !== "approver")
    fail(403, "ROLE_DENIED", "Only the Union Parishad Chairman sets service fees.");
  if (!req.auth.tenantId)
    fail(403, "TENANT_REQUIRED", "An active office membership is required.");
  return req.auth as Auth & { tenantId: string };
}

const serviceNumber = z.coerce.number().int().min(1).max(47);
const feeBody = z
  .object({
    feeMinor: z.number().int().min(0).max(10_000_000),
    charterDays: z.number().int().min(1).max(365).nullable(),
    reason: z.string().trim().min(8).max(500),
  })
  .strict();

type StoredFee = {
  feeMinor: number;
  charterDays: number | null;
  updatedAt: string | null;
  updatedBy: string | null;
} | null;

function storedOf(row: any): StoredFee {
  if (row == null || row.chairman_fee_minor == null) return null;
  return {
    feeMinor: Number(row.chairman_fee_minor),
    charterDays: row.chairman_charter_days == null ? null : Number(row.chairman_charter_days),
    updatedAt: row.chairman_updated_at ? new Date(row.chairman_updated_at).toISOString() : null,
    updatedBy: row.chairman_updated_by ?? null,
  };
}

async function effectiveOf(db: { query: (...args: any[]) => Promise<any> }, tenantId: string, serviceNo: number) {
  const r = await resolveChairmanServiceFee(db, tenantId, serviceNo);
  return r.published
    ? { published: true as const, feeMinor: r.feeMinor, charterDays: r.charterDays, source: r.source }
    : { published: false as const, feeMinor: null, charterDays: null, source: null };
}

export const chairmanFeesRouter = express.Router();

/** All 47 services with the chairman's stored fee and the effective (citizen-visible) fee. */
chairmanFeesRouter.get(
  "/chairman/services/fees",
  wrap(async (req, res) => {
    const a = chairman(req);
    const items = await transaction(a.tenantId, async (db) => {
      const [catalog, ownRows, policyRows] = await Promise.all([
        db.query("SELECT service_no, name_bn, name_en FROM service_catalog ORDER BY service_no"),
        db.query(
          "SELECT service_no, fee_minor, charter_days, updated_at, updated_by FROM chairman_service_fees WHERE tenant_id=$1",
          [a.tenantId],
        ),
        db.query(
          `SELECT DISTINCT ON (service_no) service_no, statutory_fee_minor, processing_fee_minor, charter_days
             FROM service_order_policies WHERE tenant_id=$1 ORDER BY service_no, version DESC`,
          [a.tenantId],
        ),
      ]);
      const own = new Map<number, any>(ownRows.rows.map((r: any) => [Number(r.service_no), r]));
      const pol = new Map<number, any>(policyRows.rows.map((r: any) => [Number(r.service_no), r]));
      return catalog.rows.map((s: any) => {
        const no = Number(s.service_no);
        const o = own.get(no);
        const p = pol.get(no);
        const effective = o
          ? {
              published: true as const,
              feeMinor: Number(o.fee_minor),
              charterDays: o.charter_days == null ? null : Number(o.charter_days),
              source: "chairman" as const,
            }
          : p
            ? {
                published: true as const,
                feeMinor: Number(p.statutory_fee_minor) + Number(p.processing_fee_minor),
                charterDays: p.charter_days == null ? null : Number(p.charter_days),
                source: "policy_bridge" as const,
              }
            : { published: false as const, feeMinor: null, charterDays: null, source: null };
        return {
          serviceNo: no,
          nameBn: s.name_bn,
          nameEn: s.name_en,
          stored: o
            ? {
                feeMinor: Number(o.fee_minor),
                charterDays: o.charter_days == null ? null : Number(o.charter_days),
                updatedAt: o.updated_at ? new Date(o.updated_at).toISOString() : null,
                updatedBy: o.updated_by ?? null,
              }
            : null,
          effective,
        };
      });
    });
    res.json({ items });
  }),
);

/** One service: the chairman's stored fee and the effective (citizen-visible) fee. */
chairmanFeesRouter.get(
  "/chairman/services/:no/fee",
  wrap(async (req, res) => {
    const a = chairman(req);
    const no = serviceNumber.parse(req.params.no);
    const row = await transaction(a.tenantId, async (db) => {
      const found = (
        await db.query("SELECT service_no, name_bn, name_en FROM service_catalog WHERE service_no=$1", [no])
      ).rows[0];
      if (!found) fail(404, "SERVICE_NOT_FOUND", "Service not found.");
      const r = (
        await db.query(
          `SELECT csf.fee_minor AS chairman_fee_minor, csf.charter_days AS chairman_charter_days,
                  csf.updated_at AS chairman_updated_at, csf.updated_by AS chairman_updated_by
             FROM chairman_service_fees csf WHERE csf.tenant_id=$1 AND csf.service_no=$2`,
          [a.tenantId, no],
        )
      ).rows[0];
      return {
        serviceNo: no,
        nameBn: found.name_bn,
        nameEn: found.name_en,
        tenantId: a.tenantId,
        stored: storedOf(r ?? null),
        effective: await effectiveOf(db, a.tenantId, no),
      };
    });
    res.json(row);
  }),
);

/** Set (or replace) the chairman's fee for one service in his own union. */
chairmanFeesRouter.put(
  "/chairman/services/:no/fee",
  wrap(async (req, res) => {
    const a = chairman(req);
    const no = serviceNumber.parse(req.params.no);
    const d = feeBody.parse(req.body);
    const result = await transaction(a.tenantId, async (db) => {
      const svc = (
        await db.query("SELECT service_no, name_bn, name_en FROM service_catalog WHERE service_no=$1", [no])
      ).rows[0];
      if (!svc) fail(404, "SERVICE_NOT_FOUND", "Service not found.");
      const cfg = (
        await db.query(
          "SELECT enabled FROM tenant_service_configuration WHERE tenant_id=$1 AND service_no=$2",
          [a.tenantId, no],
        )
      ).rows[0];
      if (!cfg?.enabled)
        fail(
          422,
          "SERVICE_NOT_ENABLED",
          "এই সেবাটি আপনার ইউনিয়নে চালু নেই, তাই এর ফি নির্ধারণ করা যাবে না। / This service is not enabled for your union, so no fee can be set for it.",
        );
      const previous = (
        await db.query("SELECT fee_minor, charter_days FROM chairman_service_fees WHERE tenant_id=$1 AND service_no=$2", [
          a.tenantId,
          no,
        ])
      ).rows[0];
      const saved = (
        await db.query(
          `INSERT INTO chairman_service_fees(tenant_id, service_no, fee_minor, charter_days, updated_by, updated_at)
           VALUES($1,$2,$3,$4,$5,now())
           ON CONFLICT (tenant_id, service_no) DO UPDATE
             SET fee_minor=EXCLUDED.fee_minor, charter_days=EXCLUDED.charter_days,
                 updated_by=EXCLUDED.updated_by, updated_at=now()
           RETURNING fee_minor AS chairman_fee_minor, charter_days AS chairman_charter_days,
                     updated_at AS chairman_updated_at, updated_by AS chairman_updated_by`,
          [a.tenantId, no, d.feeMinor, d.charterDays, a.userId],
        )
      ).rows[0];
      await audit(db, a.tenantId, a.userId, "CHAIRMAN_SERVICE_FEE_SET", String(no), {
        serviceNo: no,
        feeMinor: d.feeMinor,
        charterDays: d.charterDays,
        reason: d.reason,
        previousFeeMinor: previous ? Number(previous.fee_minor) : null,
        previousCharterDays: previous?.charter_days == null ? null : Number(previous.charter_days),
      });
      return {
        serviceNo: no,
        nameBn: svc.name_bn,
        nameEn: svc.name_en,
        tenantId: a.tenantId,
        stored: storedOf(saved),
        effective: await effectiveOf(db, a.tenantId, no),
      };
    });
    invalidateAiGroundingIndex(`chairman_fee_set:${a.tenantId}:${no}`);
    res.json(result);
  }),
);
