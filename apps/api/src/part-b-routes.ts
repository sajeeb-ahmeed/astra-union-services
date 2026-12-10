import express from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import QRCode from "qrcode";
import { citizenProfileCompleteness, flattenFields, type FieldDefinition, type FormSchema } from "@astra/shared-schemas";
import {
  pool,
  transaction,
  audit,
  setActingUser,
  type DB,
} from "./db.js";
import { camelRow, citizenRow, fail, isPointsInsufficientError } from "./models.js";
import {
  renderCertificateHtml,
  renderHtmlPdf,
  DEMO_TEMPLATE_VERSION,
} from "./pdf.js";
import { resolveCertificateAssets } from "./certificate-assets.js";
import { certificateFeeSettings } from "./certificate-fees.js";
import { quoteTotalFee, type TotalFeeQuote } from "./fee-resolver.js";
import { chargeSettings, resolveOfficeCredit } from "./charge-settings.js";
import {
  citizenDataAvailable,
  decryptNumber,
  maskIdentityNumber,
  revealPayloadIdentity,
  tryDecryptNumber,
} from "./citizen-data.js";
import {
  citizenAddressParts,
  officeAddressParts,
  payloadGeographyNames,
} from "./geography.js";
import { referenceDigits } from "./references.js";
import { maskCitizenSummary, maskQueueContacts } from "./privacy.js";
import type { Auth } from "./app.js";

type Req = express.Request & { auth?: Auth };
const uuid = z.string().uuid();
const serviceNumber = z.coerce.number().int().min(1).max(47);

const wrap =
  (fn: (req: Req, res: express.Response) => Promise<unknown>) =>
  (req: Req, res: express.Response, next: express.NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);

function role(req: Req, allowed: string[]) {
  const a = req.auth ?? fail(401, "LOGIN_REQUIRED", "Sign in required.");
  if (!allowed.includes(a.role))
    fail(403, "ROLE_DENIED", "This role is not permitted for this action.");
  return a;
}

function scoped(req: Req, allowed: string[]): Auth & { tenantId: string } {
  const a = role(req, allowed);
  if (!a.tenantId)
    fail(403, "TENANT_REQUIRED", "An active office membership is required.");
  return a as Auth & { tenantId: string };
}

const esc = (v: unknown): string =>
  String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

function foldDigits(raw: string): string {
  return raw.replace(/[০-৯]/g, (d) => String(d.charCodeAt(0) - 0x09e6)).trim();
}

function escapeLike(raw: string): string {
  return raw.replace(/[\\%_]/g, (c) => `\\${c}`);
}

const taka = (minor: number) =>
  `৳${(minor / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

async function loadScopedApp(db: DB, id: string, a: Auth & { tenantId: string }) {
  uuid.parse(id);
  const r = (
    await db.query(
      `SELECT a.* FROM applications a
       JOIN citizens c ON c.id=a.citizen_id AND c.tenant_id=a.tenant_id
       WHERE a.id=$1 AND a.tenant_id=$2 ${a.role === "citizen" ? "AND c.user_id=$3" : ""}`,
      a.role === "citizen" ? [id, a.tenantId, a.userId] : [id, a.tenantId],
    )
  ).rows[0];
  if (!r) fail(404, "NOT_FOUND", "Application not found.");
  return r;
}

async function authorizeApprover(db: DB, a: Auth & { tenantId: string }, serviceNo: number) {
  const ok = (
    await db.query(
      `SELECT 1 FROM approval_authorizations aa
       JOIN staff_memberships m ON m.tenant_id=aa.tenant_id AND m.user_id=aa.user_id
       JOIN platform_users u ON u.id=m.user_id
       JOIN tenants t ON t.id=m.tenant_id
       WHERE aa.tenant_id=$1 AND aa.user_id=$2 AND aa.service_no=$3
         AND aa.active AND m.active AND m.role='approver' AND u.active AND t.status='ACTIVE'`,
      [a.tenantId, a.userId, serviceNo],
    )
  ).rowCount;
  if (a.role !== "approver" || !ok)
    fail(403, "APPROVAL_AUTHORITY_REQUIRED", "An active service-specific approval authorization is required.");
}

function printableDocHtml(titleBn: string, titleEn: string, unionBn: string, unionEn: string, bodyHtml: string) {
  return `<!DOCTYPE html><html lang="bn"><head><meta charset="utf-8"/>
<title>${esc(titleEn)}</title>
<style>
  @page { size: A4; margin: 14mm; }
  body { font-family: "Noto Serif Bengali","SolaimanLipi",Georgia,serif; color:#182026; font-size:12.5px; line-height:1.5; margin:0; }
  .header { text-align:center; border-bottom:2px solid #0d4a35; padding-bottom:10px; margin-bottom:14px; }
  .union { font-size:18px; font-weight:700; color:#0d4a35; margin:0; }
  .union-en { font-size:12px; color:#4f5b62; margin:2px 0 8px; }
  .badge { display:inline-block; background:#edf6f1; border:1px solid #0d4a35; color:#0d4a35; padding:3px 12px; border-radius:4px; font-weight:700; font-size:13px; }
  table { width:100%; border-collapse:collapse; margin:10px 0 14px; }
  th, td { border:1px solid #d0d7de; padding:6px 9px; text-align:left; vertical-align:top; font-size:12px; }
  th { background:#f4f7f5; color:#24302b; font-weight:700; width:34%; }
  .total-row th, .total-row td { background:#edf6f1; font-weight:700; font-size:13px; border-top:2px solid #0d4a35; }
  .meta { display:flex; justify-content:space-between; font-size:11.5px; color:#4f5b62; margin-bottom:10px; }
  .footer { margin-top:20px; border-top:1px dashed #9fb0a8; padding-top:8px; font-size:11px; color:#4f5b62; display:flex; justify-content:space-between; }
</style></head><body>
  <div class="header">
    <p class="union">${esc(unionBn)}</p>
    <p class="union-en">${esc(unionEn)}</p>
    <div class="badge">${esc(titleBn)} / ${esc(titleEn)}</div>
  </div>
  ${bodyHtml}
  <div class="footer">
    <span>ডিজিটাল ইউনিয়ন — নাগরিক সেবা প্ল্যাটফর্ম / DigitalUnion</span>
    <span>মুদ্রণের সময়: ${esc(new Date().toISOString().slice(0, 16).replace("T", " "))} UTC</span>
  </div>
</body></html>`;
}

export const partBRouter = express.Router();

/** Part B #1/#2: Fee + wallet preview for any service (keeps /order-options schema strict).
 * R30 (2026-12-08): the preview reads the ONE fee resolver (fee-resolver.ts) —
 * chairman service fee + owner system fee = total, with the breakdown. The
 * superseded owner per-service schedule no longer feeds any figure here. */
partBRouter.get(
  "/services/:no/fee-preview",
  wrap(async (req, res) => {
    const a = scoped(req, ["citizen", "staff", "admin", "reviewer", "approver", "finance"]);
    const no = serviceNumber.parse(req.params.no);
    const code = typeof req.query.code === "string" ? req.query.code.slice(0, 40) : null;
    const data = await transaction(a.tenantId, async (db) => {
      const feeSettings = await certificateFeeSettings(db);
      // The total quote per language choice: chairman service fee + owner
      // system fee (minus an owner code discount on the system leg only).
      // q.system is the system leg on its own, for the fee step's
      // system-fee line; q.totalMinor is what the citizen actually pays
      // (null + published:false when the chairman has published no fee).
      const quotes = {
        bn: await quoteTotalFee(db, { tenantId: a.tenantId, serviceNo: no, languages: "bn", code }),
        en: await quoteTotalFee(db, { tenantId: a.tenantId, serviceNo: no, languages: "en", code }),
        bilingual: await quoteTotalFee(db, { tenantId: a.tenantId, serviceNo: no, languages: "bilingual", code }),
      };
      const asBreakdown = (q: TotalFeeQuote) => ({
        languages: q.languages,
        langCount: q.langCount,
        published: q.published,
        scope: q.scope,
        serviceFeeMinor: q.serviceFeeMinor,
        serviceFeeSource: q.serviceFeeSource,
        charterDays: q.charterDays,
        systemFeeMinor: q.systemBaseMinor,
        systemFeeSource: q.systemFee.source,
        baseFeeMinor: q.published ? q.serviceFeeMinor! + q.systemBaseMinor : null,
        extraMinor: q.system.extraMinor,
        discountMinor: q.discountMinor,
        totalMinor: q.totalMinor,
        // R36 two-fee model: no legacy commission leg on any fee surface.
        source: q.systemFee.source,
        code: q.code,
        codeError: q.codeError,
      });
      const policy = (
        await db.query(
          "SELECT version,statutory_fee_minor,processing_fee_minor,emergency_surcharge_minor,office_collection_fee_minor,digital_copy_fee_minor,charter_days,required_documents FROM service_order_policies WHERE tenant_id=$1 AND service_no=$2 ORDER BY version DESC LIMIT 1",
          [a.tenantId, no],
        )
      ).rows[0];
      const wallet =
        a.role === "citizen"
          ? null
          : (await db.query("SELECT balance_minor FROM point_wallets WHERE tenant_id=$1", [a.tenantId])).rows[0];
      return {
        serviceNo: no,
        certificateFee: feeSettings,
        breakdowns: {
          bn: asBreakdown(quotes.bn),
          en: asBreakdown(quotes.en),
          bilingual: asBreakdown(quotes.bilingual),
        },
        // The system leg on its own (what the submit charges as the
        // platform fee, on top of the office fee in the order snapshot).
        platformFee: {
          bn: quotes.bn.system,
          en: quotes.en.system,
          bilingual: quotes.bilingual.system,
        },
        // Add-on 3: both charges, each with the owner's own label.
        labels: await (async () => {
          const s = await chargeSettings(db);
          return {
            platform: { bn: s.platform.labelBn, en: s.platform.labelEn, enabled: s.platform.enabled },
            office: a.role === "citizen" ? null : { bn: s.office.labelBn, en: s.office.labelEn, enabled: s.office.enabled },
          };
        })(),
        // Office-wallet credit is an office-internal charge, never a
        // citizen fee line (R36): hidden from citizen previews.
        officeCredit: a.role === "citizen" ? null : await resolveOfficeCredit(db, a.tenantId, no),
        orderPolicyConfigured: Boolean(policy),
        orderPolicy: policy ? camelRow(policy) : null,
        walletBalanceMinor:
          a.role === "citizen" ? null : wallet ? Number(wallet.balance_minor) : null,
      };
    });
    res.json(data);
  }),
);

/** Part B #3: Verify & locate a citizen inside the office by mobile, NID, birth reg, or tracking ref. */
partBRouter.get(
  "/citizens/verify",
  wrap(async (req, res) => {
    const a = scoped(req, ["staff", "admin", "approver"]);
    const q = z
      .object({
        kind: z.enum(["mobile", "nid", "birth_reg", "reference"]).default("mobile"),
        value: z.string().trim().min(3).max(80),
      })
      .strict()
      .parse(req.query);
    const folded = foldDigits(q.value);
    const likeVal = `%${escapeLike(folded)}%`;
    const digitsOnly = referenceDigits(folded);
    const rows = await transaction(a.tenantId, async (db) => {
      const tenantRow = (await db.query("SELECT division_code FROM tenants WHERE id=$1", [a.tenantId])).rows[0];
      let candidates: any[] = [];
      if (q.kind === "mobile") {
        candidates = (
          await db.query(
            "SELECT * FROM citizens WHERE tenant_id=$1 AND (contact_mobile=$2 OR contact_mobile ILIKE $3) ORDER BY created_at DESC LIMIT 15",
            [a.tenantId, folded, likeVal],
          )
        ).rows;
      } else if (q.kind === "reference") {
        candidates = (
          await db.query(
            "SELECT * FROM citizens WHERE tenant_id=$1 AND (synthetic_reference ILIKE $2 OR ($3::text IS NOT NULL AND replace(synthetic_reference,'-','') ILIKE $3)) ORDER BY created_at DESC LIMIT 15",
            [a.tenantId, likeVal, digitsOnly ? `%${digitsOnly}%` : null],
          )
        ).rows;
      } else {
        // Exact encrypted identifier match via citizen-data decrypt when key is loaded, fallback to suffix digits
        const all = (
          await db.query(
            `SELECT * FROM citizens WHERE tenant_id=$1 AND ${q.kind === "nid" ? "nid_cipher IS NOT NULL" : "birth_reg_cipher IS NOT NULL"} ORDER BY created_at DESC LIMIT 200`,
            [a.tenantId],
          )
        ).rows;
        for (const c of all) {
          if (!citizenDataAvailable()) break;
          try {
            const plain = decryptNumber(q.kind === "nid" ? c.nid_cipher : c.birth_reg_cipher, a.tenantId, q.kind);
            if (plain === folded || plain.endsWith(folded)) candidates.push(c);
          } catch {
            // Skip unreadable cipher rows
          }
          if (candidates.length >= 15) break;
        }
      }
      return candidates.map((c) => {
        // R36 picker privacy: masked summary only (full detail stays on
        // the citizen/application detail the chairman opens).
        const mapped = maskCitizenSummary(citizenRow(c))!;
        const comp = citizenProfileCompleteness(mapped, {
          geographyRequired: Boolean(tenantRow?.division_code),
        });
        return {
          ...mapped,
          nidMasked: maskIdentityNumber(tryDecryptNumber(c.nid_cipher, a.tenantId, "nid")),
          birthRegMasked: maskIdentityNumber(tryDecryptNumber(c.birth_reg_cipher, a.tenantId, "birth_reg")),
          profileCompleteness: comp.percent,
          profileComplete: comp.complete,
        };
      });
    });
    res.json({ items: rows, verified: rows.length > 0 });
  }),
);

/** Part B #2: Proshashonik wallet top-up requests (Office submit + Owner decide). */
partBRouter.get(
  "/wallet/points/topups",
  wrap(async (req, res) => {
    const a = scoped(req, ["admin", "finance", "approver", "staff"]);
    const items = await transaction(a.tenantId, async (db) =>
      (
        await db.query(
          "SELECT id,amount_minor,payment_method,reference_no,note,status,decision_note,decided_at,created_at FROM point_wallet_topups WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 50",
          [a.tenantId],
        )
      ).rows.map(camelRow),
    );
    res.json({ items });
  }),
);

partBRouter.post(
  "/wallet/points/topups",
  wrap(async (req, res) => {
    const a = scoped(req, ["admin", "approver", "staff"]);
    const d = z
      .object({
        amountBdt: z.number().min(10).max(500000),
        gateway: z.enum(["sonali", "sslcommerz", "bkash", "bank", "manual"]).default("sonali"),
        referenceNo: z.string().trim().min(3).max(80).optional(),
        note: z.string().trim().min(3).max(400).optional(),
      })
      .strict()
      .parse(req.body);
    const amountMinor = Math.round(d.amountBdt * 100);
    const paymentMethod = d.gateway === "sonali" ? "bank" : d.gateway;
    const row = await transaction(a.tenantId, async (db) => {
      const inserted = (
        await db.query(
          `INSERT INTO point_wallet_topups(tenant_id,requested_by,amount_minor,payment_method,reference_no,note)
           VALUES($1,$2,$3,$4,$5,$6) RETURNING *`,
          [a.tenantId, a.userId, amountMinor, paymentMethod, d.referenceNo ?? `TOP-${Date.now()}`, d.note ?? null],
        )
      ).rows[0];
      await audit(db, a.tenantId, a.userId, "WALLET_TOPUP_REQUESTED", inserted.id, {
        amountMinor,
        gateway: d.gateway,
        paymentMethod,
      });
      return camelRow(inserted);
    });
    res.status(201).json(row);
  }),
);

partBRouter.get(
  "/owner/wallet-topups",
  wrap(async (req, res) => {
    role(req, ["owner"]);
    const status = z.enum(["PENDING", "APPROVED", "REJECTED"]).default("PENDING").parse(req.query.status ?? undefined);
    const items = (await pool.query("SELECT * FROM owner_wallet_topup_queue($1)", [status])).rows.map((r: any) => maskQueueContacts(camelRow(r)));
    res.json({ items });
  }),
);

async function findOwnerQueueTenant(
  fn: "owner_wallet_topup_queue" | "owner_wallet_withdrawal_queue",
  id: string,
) {
  const row = (
    await pool.query(
      `SELECT tenant_id FROM ${fn}('PENDING') WHERE id=$1
       UNION ALL SELECT tenant_id FROM ${fn}('APPROVED') WHERE id=$1
       UNION ALL SELECT tenant_id FROM ${fn}('REJECTED') WHERE id=$1
       LIMIT 1`,
      [id],
    )
  ).rows[0];
  return row?.tenant_id as string | undefined;
}

partBRouter.post(
  "/owner/wallet-topups/:id/decide",
  wrap(async (req, res) => {
    const a = role(req, ["owner"]);
    const id = uuid.parse(req.params.id);
    const d = z
      .object({
        decision: z.enum(["approve", "reject"]),
        reason: z.string().trim().min(5).max(400).optional(),
      })
      .strict()
      .refine((v) => v.decision === "approve" || v.reason, {
        message: "Rejection reason is required.",
      })
      .parse(req.body);
    const targetTenantId = await findOwnerQueueTenant("owner_wallet_topup_queue", id);
    if (!targetTenantId) fail(404, "NOT_FOUND", "Top-up request not found.");
    const result = await transaction(targetTenantId, async (db) => {
      const r = (
        await db.query("SELECT * FROM point_wallet_topups WHERE id=$1 AND tenant_id=$2 FOR UPDATE", [id, targetTenantId])
      ).rows[0];
      if (!r) fail(404, "NOT_FOUND", "Top-up request not found.");
      if (r.status !== "PENDING") fail(409, "ALREADY_DECIDED", "This top-up request has already been decided.");
      if (d.decision === "approve") {
        await db.query(
          "INSERT INTO point_ledger(tenant_id,delta_minor,kind,idempotency_key,actor_id,reason,balance_after) VALUES($1,$2,'RECHARGE',$3,$4,$5,0)",
          [targetTenantId, r.amount_minor, `topup:${r.id}`, a.userId, `Owner approved top-up (${r.payment_method})`],
        );
      }
      const updated = (
        await db.query(
          "UPDATE point_wallet_topups SET status=$2,decision_note=$3,decided_by=$4,decided_at=clock_timestamp() WHERE id=$1 RETURNING *",
          [id, d.decision === "approve" ? "APPROVED" : "REJECTED", d.reason ?? null, a.userId],
        )
      ).rows[0];
      await audit(db, targetTenantId, a.userId, d.decision === "approve" ? "WALLET_TOPUP_APPROVED" : "WALLET_TOPUP_REJECTED", id, {
        amountMinor: Number(r.amount_minor),
        ...(d.reason ? { reason: d.reason } : {}),
      });
      return camelRow(updated);
    });
    res.json(result);
  }),
);

/** Part B #2: Proshashonik wallet withdrawal requests (> 3,000 BDT). */
partBRouter.get(
  "/wallet/points/withdrawals",
  wrap(async (req, res) => {
    const a = scoped(req, ["admin", "finance", "approver"]);
    const items = await transaction(a.tenantId, async (db) =>
      (
        await db.query(
          "SELECT id,amount_minor,payout_method,account_name,account_number,bank_name,status,decision_note,decided_at,created_at FROM point_withdrawal_requests WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 50",
          [a.tenantId],
        )
      ).rows.map(camelRow),
    );
    res.json({ items });
  }),
);

partBRouter.post(
  "/wallet/points/withdrawals",
  wrap(async (req, res) => {
    const a = scoped(req, ["admin", "approver"]);
    const d = z
      .object({
        amountBdt: z.number().max(500000).refine((v) => v > 3000, {
          message: "উত্তোলনের পরিমাণ অবশ্যই ৩,০০০ টাকার বেশি হতে হবে। / Withdrawal amount must exceed ৳3,000.",
        }),
        payoutMethod: z.enum(["bank", "bkash", "rocket"]).default("bank"),
        accountTitle: z.string().trim().min(2).max(150),
        accountNumber: z.string().trim().min(4).max(60),
        bankName: z.string().trim().min(2).max(150),
      })
      .strict()
      .parse(req.body);
    const amountMinor = Math.round(d.amountBdt * 100);
    if (amountMinor <= 300000)
      fail(422, "WITHDRAWAL_MIN_EXCEED_3000", "উত্তোলনের পরিমাণ ৩,০০০ টাকার বেশি হতে হবে। / Withdrawal amount must be over ৳3,000.");
    const row = await transaction(a.tenantId, async (db) => {
      const wallet = (await db.query("SELECT balance_minor FROM lock_point_wallet()")).rows[0];
      const balanceMinor = Number(wallet?.balance_minor ?? 0);
      if (balanceMinor < amountMinor)
        fail(409, "WALLET_INSUFFICIENT", "উত্তোলনের জন্য পর্যাপ্ত ব্যালেন্স নেই। / Insufficient wallet balance for withdrawal.");
      const id = randomUUID();
      const inserted = (
        await db.query(
          `INSERT INTO point_withdrawal_requests(id,tenant_id,requested_by,amount_minor,payout_method,account_name,account_number,bank_name)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
          [id, a.tenantId, a.userId, amountMinor, d.payoutMethod, d.accountTitle, d.accountNumber, d.bankName],
        )
      ).rows[0];
      try {
        await db.query(
          "INSERT INTO point_ledger(tenant_id,delta_minor,kind,idempotency_key,actor_id,reason,balance_after) VALUES($1,$2,'ADJUSTMENT',$3,$4,$5,0)",
          [a.tenantId, -amountMinor, `withdraw_hold:${id}`, a.userId, `Withdrawal hold (${d.bankName})`],
        );
      } catch (error) {
        if (isPointsInsufficientError(error))
          fail(409, "WALLET_INSUFFICIENT", "উত্তোলনের জন্য পর্যাপ্ত ব্যালেন্স নেই। / Insufficient wallet balance for withdrawal.");
        throw error;
      }
      await audit(db, a.tenantId, a.userId, "WALLET_WITHDRAWAL_REQUESTED", id, { amountMinor });
      return camelRow(inserted);
    });
    res.status(201).json(row);
  }),
);

partBRouter.get(
  "/owner/wallet-withdrawals",
  wrap(async (req, res) => {
    role(req, ["owner"]);
    const status = z.enum(["PENDING", "APPROVED", "REJECTED"]).default("PENDING").parse(req.query.status ?? undefined);
    const items = (await pool.query("SELECT * FROM owner_wallet_withdrawal_queue($1)", [status])).rows.map((r: any) => maskQueueContacts(camelRow(r)));
    res.json({ items });
  }),
);

partBRouter.post(
  "/owner/wallet-withdrawals/:id/decide",
  wrap(async (req, res) => {
    const a = role(req, ["owner"]);
    const id = uuid.parse(req.params.id);
    const d = z
      .object({
        decision: z.enum(["approve", "reject"]),
        reason: z.string().trim().min(5).max(400).optional(),
      })
      .strict()
      .refine((v) => v.decision === "approve" || v.reason, {
        message: "Rejection reason is required.",
      })
      .parse(req.body);
    const targetTenantId = await findOwnerQueueTenant("owner_wallet_withdrawal_queue", id);
    if (!targetTenantId) fail(404, "NOT_FOUND", "Withdrawal request not found.");
    const result = await transaction(targetTenantId, async (db) => {
      const r = (
        await db.query("SELECT * FROM point_withdrawal_requests WHERE id=$1 AND tenant_id=$2 FOR UPDATE", [id, targetTenantId])
      ).rows[0];
      if (!r) fail(404, "NOT_FOUND", "Withdrawal request not found.");
      if (r.status !== "PENDING") fail(409, "ALREADY_DECIDED", "This withdrawal request has already been decided.");
      if (d.decision === "reject") {
        await db.query(
          "INSERT INTO point_ledger(tenant_id,delta_minor,kind,idempotency_key,actor_id,reason,balance_after) VALUES($1,$2,'REVERSAL',$3,$4,$5,0)",
          [targetTenantId, r.amount_minor, `withdraw_refund:${id}`, a.userId, `Withdrawal rejected refund: ${d.reason}`],
        );
      }
      const updated = (
        await db.query(
          "UPDATE point_withdrawal_requests SET status=$2,decision_note=$3,decided_by=$4,decided_at=clock_timestamp() WHERE id=$1 RETURNING *",
          [id, d.decision === "approve" ? "APPROVED" : "REJECTED", d.reason ?? null, a.userId],
        )
      ).rows[0];
      await audit(db, targetTenantId, a.userId, d.decision === "approve" ? "WALLET_WITHDRAWAL_APPROVED" : "WALLET_WITHDRAWAL_REJECTED", id, {
        amountMinor: Number(r.amount_minor),
        ...(d.reason ? { reason: d.reason } : {}),
      });
      return camelRow(updated);
    });
    res.json(result);
  }),
);

/** Part B #7: খসড়া সনদ (Draft Certificate Preview PDF — never mints a cert or verifies QR). */
partBRouter.get(
  "/applications/:id/draft-certificate.pdf",
  wrap(async (req, res) => {
    const a = scoped(req, ["citizen", "staff", "admin", "reviewer", "approver"]);
    const id = uuid.parse(req.params.id);
    const lang = z.enum(["bn", "en"]).default("bn").parse(req.query.language ?? undefined);
    const prep = await transaction(a.tenantId, async (db) => {
      const r = await loadScopedApp(db, id, a);
      const payloadRow = (
        await db.query("SELECT payload,tenant_id FROM application_payload_versions WHERE application_id=$1 AND version=$2", [r.id, r.latest_version])
      ).rows[0];
      const payload = payloadRow ? revealPayloadIdentity(payloadRow.payload, payloadRow.tenant_id) : {};
      const schema = (
        await db.query("SELECT schema_json FROM service_versions WHERE service_no=$1 AND version=$2", [r.service_no, r.schema_version])
      ).rows[0].schema_json;
      const tenantRow = (await db.query("SELECT * FROM tenants WHERE id=$1", [a.tenantId])).rows[0];
      const citizen = (await db.query("SELECT * FROM citizens WHERE id=$1", [r.citizen_id])).rows[0];
      const service = (await db.query("SELECT * FROM service_catalog WHERE service_no=$1", [r.service_no])).rows[0];
      const orderRow = (
        await db.query("SELECT total_minor FROM application_order_snapshots WHERE application_id=$1", [r.id])
      ).rows[0];
      const issuerRow = (
        await db.query(
          `SELECT u.display_name, u.name_bn, m.account_type
           FROM staff_memberships m JOIN platform_users u ON u.id=m.user_id
           WHERE m.tenant_id=$1 AND m.role='approver' AND m.active LIMIT 1`,
          [a.tenantId],
        )
      ).rows[0];
      const draftPayload = {
        ...payload,
        delivery_language: lang,
        language_bn: lang === "bn",
        language_en: lang === "en",
      };
      return {
        r,
        tenant: tenantRow,
        service,
        citizen,
        schema,
        payload: draftPayload,
        geographyNames: await payloadGeographyNames(db, schema, draftPayload),
        citizenGeography: await citizenAddressParts(db, citizen, tenantRow),
        officeGeography: await officeAddressParts(db, tenantRow),
        assets: await resolveCertificateAssets(db, a.tenantId),
        order: orderRow ? { totalMinor: Number(orderRow.total_minor), renewal: false } : null,
        issuer: {
          nameBn: issuerRow?.name_bn ?? "ইউপি চেয়ারম্যান",
          nameEn: issuerRow?.display_name ?? "UP Chairman",
          accountType: issuerRow?.account_type ?? "UP_CHAIRMAN",
        },
        citizenPhoto:
          citizen.photo && citizen.photo_mime
            ? `data:${citizen.photo_mime};base64,${Buffer.from(citizen.photo).toString("base64")}`
            : null,
      };
    });
    const qr = await QRCode.toDataURL("DRAFT-PREVIEW-NOT-VALID-FOR-VERIFICATION", {
      width: 160,
      errorCorrectionLevel: "M",
      margin: 1,
    });
    const rawHtml = renderCertificateHtml(
      {
        number: `DRAFT-${prep.r.reference}`,
        verificationUrl: "DRAFT-PREVIEW",
        tenant: prep.tenant,
        service: prep.service,
        citizen: prep.citizen,
        schema: prep.schema,
        payload: prep.payload,
        geographyNames: prep.geographyNames,
        citizenGeography: prep.citizenGeography,
        officeGeography: prep.officeGeography,
        assets: prep.assets,
        order: prep.order,
        issuer: prep.issuer,
        citizenPhoto: prep.citizenPhoto,
        issuedAt: new Date().toISOString(),
      } as any,
      qr,
      DEMO_TEMPLATE_VERSION,
    );
    const watermarkInject = `
      <style>
        .draft-wm-bar { background:#9b1c1c; color:#fff; text-align:center; padding:6px 12px; font-weight:700; font-size:12px; letter-spacing:.03em; }
        .draft-wm-float { position:fixed; top:45%; left:50%; transform:translate(-50%,-50%) rotate(-28deg); font-size:52px; font-weight:800; color:rgba(155,28,28,0.14); pointer-events:none; white-space:nowrap; z-index:9999; }
      </style>
      <div class="draft-wm-bar">খসড়া সনদ (DRAFT PREVIEW) — অনুমোদিত ও বৈধ সনদ নয় • আবেদন নম্বর: ${esc(prep.r.reference)}</div>
      <div class="draft-wm-float">খসড়া সনদ / DRAFT</div>`;
    const html = rawHtml.includes("<body")
      ? rawHtml.replace(/<body([^>]*)>/i, `<body$1>${watermarkInject}`)
      : `${watermarkInject}${rawHtml}`;
    const pdf = await renderHtmlPdf(html);
    res.type("pdf").setHeader("Content-Disposition", `inline; filename="draft-${prep.r.reference}.pdf"`);
    res.send(pdf);
  }),
);

/** Part B #8: আবেদন কপি প্রিন্ট (Application Copy PDF). */
partBRouter.get(
  "/applications/:id/application-copy.pdf",
  wrap(async (req, res) => {
    const a = scoped(req, ["citizen", "staff", "admin", "reviewer", "approver"]);
    const id = uuid.parse(req.params.id);
    const info = await transaction(a.tenantId, async (db) => {
      const r = await loadScopedApp(db, id, a);
      const payloadRow = (
        await db.query("SELECT payload,tenant_id FROM application_payload_versions WHERE application_id=$1 AND version=$2", [r.id, r.latest_version])
      ).rows[0];
      const payload = payloadRow ? revealPayloadIdentity(payloadRow.payload, payloadRow.tenant_id) : {};
      const citizen = (await db.query("SELECT * FROM citizens WHERE id=$1", [r.citizen_id])).rows[0];
      const service = (await db.query("SELECT * FROM service_catalog WHERE service_no=$1", [r.service_no])).rows[0];
      const tenantRow = (await db.query("SELECT * FROM tenants WHERE id=$1", [a.tenantId])).rows[0];
      const schema = (
        await db.query("SELECT schema_json FROM service_versions WHERE service_no=$1 AND version=$2", [r.service_no, r.schema_version])
      ).rows[0]?.schema_json;
      return { r, payload, citizen: citizenRow(citizen)!, service, tenantRow, schema };
    });
    const schemaObj = info.schema as FormSchema | undefined;
    const rawFields: readonly any[] = schemaObj?.sections
      ? flattenFields(schemaObj)
      : ((info.schema?.fields ?? []) as any[]);
    const formatCopyValue = (f: FieldDefinition | any, val: unknown): string => {
      if (typeof val === "boolean") return val ? "হ্যাঁ / Yes" : "না / No";
      if (Array.isArray(val)) {
        return val
          .map((item) =>
            item && typeof item === "object"
              ? Object.values(item).filter((v) => v !== null && v !== undefined && v !== "").join(", ")
              : String(item ?? ""),
          )
          .filter(Boolean)
          .join(" | ");
      }
      if (val && typeof val === "object") {
        const obj = val as Record<string, unknown>;
        if (typeof obj.attachmentId === "string") return `সংযুক্ত নথি / Attached (${obj.mimeType ?? "file"})`;
        return Object.values(obj).filter((v) => v !== null && v !== undefined && v !== "").join(", ");
      }
      if (f?.options && Array.isArray(f.options)) {
        const opt = f.options.find((o: any) => o.value === val);
        if (opt?.label) return `${opt.label.bn} / ${opt.label.en}`;
      }
      return String(val);
    };
    const fields = rawFields
      .map((f) => {
        const key = f.id ?? f.name;
        const val = key ? info.payload?.[key] : undefined;
        if (val === undefined || val === null || val === "") return "";
        const labelBn = f.label?.bn ?? f.label_bn ?? key;
        const labelEn = f.label?.en ?? f.label_en ?? key;
        const display = formatCopyValue(f, val);
        if (!display) return "";
        return `<tr><th>${esc(labelBn)} / ${esc(labelEn)}</th><td>${esc(display)}</td></tr>`;
      })
      .join("");
    const body = `
      <div class="meta">
        <span>ট্র্যাকিং কোড / Reference: <strong>${esc(info.r.reference)}</strong></span>
        <span>অবস্থা / Status: <strong>${esc(info.r.state)}</strong></span>
      </div>
      <table>
        <tr><th>সেবা / Service</th><td>${esc(info.r.service_no)}. ${esc(info.service.name_bn)} / ${esc(info.service.name_en)}</td></tr>
        <tr><th>আবেদনকারীর নাম / Applicant</th><td>${esc(info.citizen.nameBn)} / ${esc(info.citizen.nameEn)}</td></tr>
        <tr><th>নাগরিক রেফারেন্স / Citizen Ref</th><td>${esc(info.citizen.syntheticReference)}</td></tr>
        <tr><th>জন্ম তারিখ / Date of Birth</th><td>${esc(info.citizen.dateOfBirth)}</td></tr>
        <tr><th>ঠিকানা / Address</th><td>${esc(info.citizen.addressBn)} / ${esc(info.citizen.addressEn)}</td></tr>
        <tr><th>জমাদানের সময় / Created</th><td>${esc(new Date(info.r.created_at).toISOString().slice(0, 10))}</td></tr>
      </table>
      <h4>আবেদনের বিস্তারিত তথ্য / Application Form Data</h4>
      <table>${fields || "<tr><td colspan='2'>কোনো অতিরিক্ত তথ্য নেই / No additional fields</td></tr>"}</table>`;
    const pdf = await renderHtmlPdf(
      printableDocHtml("আবেদন কপি", "Application Copy", info.tenantRow.name_bn, info.tenantRow.name_en, body),
    );
    res.type("pdf").setHeader("Content-Disposition", `inline; filename="application-copy-${info.r.reference}.pdf"`);
    res.send(pdf);
  }),
);

/** Part B #8: চালান প্রিন্ট (Challan / Payment Receipt PDF). */
partBRouter.get(
  "/applications/:id/challan.pdf",
  wrap(async (req, res) => {
    const a = scoped(req, ["citizen", "staff", "admin", "reviewer", "approver", "finance"]);
    const id = uuid.parse(req.params.id);
    const info = await transaction(a.tenantId, async (db) => {
      const r = await loadScopedApp(db, id, a);
      const citizen = (await db.query("SELECT * FROM citizens WHERE id=$1", [r.citizen_id])).rows[0];
      const service = (await db.query("SELECT * FROM service_catalog WHERE service_no=$1", [r.service_no])).rows[0];
      const tenantRow = (await db.query("SELECT * FROM tenants WHERE id=$1", [a.tenantId])).rows[0];
      const orderRow = (
        await db.query("SELECT * FROM application_order_snapshots WHERE application_id=$1", [r.id])
      ).rows[0];
      const certFee = (
        await db.query("SELECT * FROM certificate_fees WHERE tenant_id=$1 AND application_id=$2 AND status<>'CANCELLED' ORDER BY created_at DESC LIMIT 1", [a.tenantId, r.id])
      ).rows[0];
      const feeConfig = await certificateFeeSettings(db);
      const applyPayment = (
        await db.query("SELECT * FROM application_apply_payments WHERE tenant_id=$1 AND application_id=$2", [a.tenantId, r.id])
      ).rows[0];
      const gatewayPayment = (
        await db.query(
          "SELECT provider, status FROM gateway_payment_intents WHERE tenant_id=$1 AND application_id=$2 AND status='PAID' ORDER BY updated_at DESC LIMIT 1",
          [a.tenantId, r.id],
        )
      ).rows[0];
      return { r, citizen: citizenRow(citizen)!, service, tenantRow, orderRow, certFee, feeConfig, applyPayment, gatewayPayment };
    });
    const statutory = Number(info.orderRow?.statutory_fee_minor ?? info.applyPayment?.base_fee_minor ?? 0);
    const processing = Number(info.orderRow?.processing_fee_minor ?? info.applyPayment?.facilitation_minor ?? 0);
    const urgent = Number(info.orderRow?.emergency_surcharge_minor ?? 0);
    const delivery = Number(info.orderRow?.delivery_fee_minor ?? info.applyPayment?.extra_minor ?? 0);
    const certFeeMinor = Number(info.certFee?.amount_minor ?? 0);
    const grandTotal = statutory + processing + urgent + delivery + certFeeMinor;
    const isRealPaid =
      info.certFee?.status === "PAID" ||
      info.applyPayment?.status === "PAID" ||
      info.gatewayPayment?.status === "PAID";
    const paidVia =
      info.gatewayPayment?.provider ??
      (info.applyPayment?.status === "PAID" ? info.applyPayment?.gateway : undefined) ??
      (info.certFee?.status === "PAID" ? info.certFee?.payment_method : undefined) ??
      "VERIFIED";
    const paidLabel = isRealPaid
      ? `পরিশোধিত (${paidVia}) / PAID`
      : "অপরিশোধিত / PENDING";
    const body = `
      <div class="meta">
        <span>চালান / আবেদন রেফারেন্স: <strong>${esc(info.r.reference)}</strong></span>
        <span>পেমেন্ট অবস্থা: <strong>${esc(paidLabel)}</strong></span>
      </div>
      <table>
        <tr><th>জমাদানকারী / Applicant</th><td>${esc(info.citizen.nameBn)} / ${esc(info.citizen.nameEn)} (${esc(info.citizen.syntheticReference)})</td></tr>
        <tr><th>সেবার নাম / Service</th><td>${esc(info.r.service_no)}. ${esc(info.service.name_bn)} / ${esc(info.service.name_en)}</td></tr>
        <tr><th>সনদের ভাষা / Certificate Language</th><td>${esc(info.orderRow?.certificate_language === "en" ? "ইংরেজী / English" : "বাংলা / Bangla")}</td></tr>
        <tr><th>সরবরাহ পদ্ধতি / Delivery</th><td>${esc(info.orderRow?.delivery_mode ?? "office_collection")}</td></tr>
      </table>
      <h4>ফি ও চালান বিবরণী / Fee &amp; Challan Breakdown</h4>
      <table>
        <tr><th>অফিস ফি / Statutory Fee</th><td>${taka(statutory)}</td></tr>
        <tr><th>প্রক্রিয়াকরণ ও সহজীকরণ ফি / Processing Fee</th><td>${taka(processing)}</td></tr>
        <tr><th>জরুরি সারচার্জ / Emergency Surcharge</th><td>${taka(urgent)}</td></tr>
        <tr><th>ডেলিভারি / ডিজিটাল কপি ফি / Delivery Fee</th><td>${taka(delivery)}</td></tr>
        ${certFeeMinor > 0 ? `<tr><th>প্ল্যাটফর্ম সনদ ফি / Certificate Fee (${esc(info.certFee.payment_method)})</th><td>${taka(certFeeMinor)}</td></tr>` : ""}
        <tr class="total-row"><th>সর্বমোট / Grand Total</th><td>${taka(grandTotal)}</td></tr>
      </table>`;
    const pdf = await renderHtmlPdf(
      printableDocHtml("ফি পরিশোধ চালান", "Payment Challan", info.tenantRow.name_bn, info.tenantRow.name_en, body),
    );
    res.type("pdf").setHeader("Content-Disposition", `inline; filename="challan-${info.r.reference}.pdf"`);
    res.send(pdf);
  }),
);

/** Part B #12: Certificate revocation (বাতিল) request + Chairman decision. */
partBRouter.post(
  "/certificates/:id/revocation-requests",
  wrap(async (req, res) => {
    const a = scoped(req, ["citizen", "staff", "admin", "approver"]);
    const certId = uuid.parse(req.params.id);
    const d = z.object({ reason: z.string().trim().min(5).max(500) }).strict().parse(req.body);
    const row = await transaction(a.tenantId, async (db) => {
      const c = (
        await db.query(
          `SELECT cert.* FROM certificates cert
           JOIN applications ap ON ap.id=cert.application_id AND ap.tenant_id=cert.tenant_id
           JOIN citizens ct ON ct.id=ap.citizen_id AND ct.tenant_id=ap.tenant_id
           WHERE cert.id=$1 AND cert.tenant_id=$2 ${a.role === "citizen" ? "AND ct.user_id=$3" : ""}`,
          a.role === "citizen" ? [certId, a.tenantId, a.userId] : [certId, a.tenantId],
        )
      ).rows[0];
      if (!c) fail(404, "NOT_FOUND", "Certificate not found.");
      if (c.status === "REVOKED") fail(409, "ALREADY_REVOKED", "This certificate is already revoked.");
      const pending = (
        await db.query(
          "SELECT 1 FROM certificate_revocation_requests WHERE tenant_id=$1 AND certificate_id=$2 AND status='PENDING'",
          [a.tenantId, certId],
        )
      ).rowCount;
      if (pending) fail(409, "REQUEST_ALREADY_PENDING", "এই সনদের বাতিলের অনুরোধ ইতোমধ্যে প্রক্রিয়াধীন আছে। / A revocation request for this certificate is already pending.");
      const inserted = (
        await db.query(
          "INSERT INTO certificate_revocation_requests(tenant_id,certificate_id,application_id,requested_by,requester_role,reason) VALUES($1,$2,$3,$4,$5,$6) RETURNING *",
          [a.tenantId, certId, c.application_id, a.userId, a.role, d.reason],
        )
      ).rows[0];
      await db.query(
        "INSERT INTO outbox_events(tenant_id,kind,resource_id,detail) VALUES($1,'REVOCATION_REQUESTED',$2,$3)",
        [a.tenantId, certId, d.reason],
      );
      await audit(db, a.tenantId, a.userId, "REVOCATION_REQUESTED", inserted.id, { certificateId: certId, reason: d.reason });
      return camelRow(inserted);
    });
    res.status(201).json(row);
  }),
);

partBRouter.get(
  "/revocation-requests",
  wrap(async (req, res) => {
    const a = scoped(req, ["citizen", "staff", "admin", "approver"]);
    const status = z.enum(["PENDING", "APPROVED", "REJECTED"]).optional().parse(req.query.status ?? undefined);
    const items = await transaction(a.tenantId, async (db) =>
      (
        await db.query(
          `SELECT rr.*, c.number AS certificate_number, c.service_no, c.status AS certificate_status,
                  ap.reference AS application_reference, s.name_bn AS service_name_bn, s.name_en AS service_name_en,
                  ct.full_name_bn AS citizen_name_bn, ct.full_name_en AS citizen_name_en
           FROM certificate_revocation_requests rr
           JOIN certificates c ON c.id=rr.certificate_id AND c.tenant_id=rr.tenant_id
           JOIN applications ap ON ap.id=c.application_id AND ap.tenant_id=c.tenant_id
           JOIN citizens ct ON ct.id=ap.citizen_id AND ct.tenant_id=ap.tenant_id
           JOIN service_catalog s ON s.service_no=c.service_no
           WHERE rr.tenant_id=$1
             AND ($2::text IS NULL OR rr.status=$2)
             AND ($3::uuid IS NULL OR ct.user_id=$3)
           ORDER BY rr.created_at DESC LIMIT 100`,
          [a.tenantId, status ?? null, a.role === "citizen" ? a.userId : null],
        )
      ).rows.map(camelRow),
    );
    res.json({ items });
  }),
);

partBRouter.post(
  "/revocation-requests/:id/decide",
  wrap(async (req, res) => {
    const a = scoped(req, ["approver"]);
    const id = uuid.parse(req.params.id);
    const d = z
      .object({
        decision: z.enum(["approve", "reject"]),
        reason: z.string().trim().min(5).max(500).optional(),
      })
      .strict()
      .refine((v) => v.decision === "approve" || v.reason, {
        message: "Rejection reason is required.",
      })
      .parse(req.body);
    const result = await transaction(a.tenantId, async (db) => {
      const rr = (
        await db.query(
          "SELECT * FROM certificate_revocation_requests WHERE id=$1 AND tenant_id=$2 FOR UPDATE",
          [id, a.tenantId],
        )
      ).rows[0];
      if (!rr) fail(404, "NOT_FOUND", "Revocation request not found.");
      if (rr.status !== "PENDING") fail(409, "ALREADY_DECIDED", "This request has already been decided.");
      const c = (
        await db.query("SELECT * FROM certificates WHERE id=$1 AND tenant_id=$2 FOR UPDATE", [rr.certificate_id, a.tenantId])
      ).rows[0];
      if (!c) fail(404, "NOT_FOUND", "Certificate not found.");
      await authorizeApprover(db, a, c.service_no);
      if (d.decision === "approve" && c.status !== "REVOKED") {
        await db.query(
          "UPDATE certificates SET status='REVOKED',revoked_at=now(),revocation_reason=$2 WHERE id=$1",
          [c.id, d.reason ?? rr.reason],
        );
        await db.query(
          "UPDATE applications SET state='REVOKED',updated_at=now() WHERE id=$1 AND tenant_id=$2",
          [c.application_id, a.tenantId],
        );
        await db.query(
          "INSERT INTO outbox_events(tenant_id,kind,resource_id,detail) VALUES($1,'CERTIFICATE_REVOKED',$2,$3)",
          [a.tenantId, c.id, d.reason ?? rr.reason],
        );
      } else if (d.decision === "reject") {
        await db.query(
          "INSERT INTO outbox_events(tenant_id,kind,resource_id,detail) VALUES($1,'REVOCATION_REJECTED',$2,$3)",
          [a.tenantId, c.id, d.reason!],
        );
      }
      const updated = (
        await db.query(
          "UPDATE certificate_revocation_requests SET status=$2,decision_note=$3,decided_by=$4,decided_at=clock_timestamp() WHERE id=$1 RETURNING *",
          [id, d.decision === "approve" ? "APPROVED" : "REJECTED", d.reason ?? null, a.userId],
        )
      ).rows[0];
      await audit(db, a.tenantId, a.userId, d.decision === "approve" ? "REVOCATION_REQUEST_APPROVED" : "REVOCATION_REQUEST_REJECTED", id, {
        certificateId: c.id,
        ...(d.reason ? { reason: d.reason } : {}),
      });
      return camelRow(updated);
    });
    res.json(result);
  }),
);

/** Part B #14: Chairman / Office admin approve or reject employer registration requests in their tenant. */
partBRouter.get(
  "/office/account-requests",
  wrap(async (req, res) => {
    const a = scoped(req, ["admin", "approver"]);
    const status = z.enum(["PENDING", "APPROVED", "REJECTED"]).default("PENDING").parse(req.query.status ?? undefined);
    const items = await transaction(a.tenantId, async (db) =>
      (
        await db.query(
          `SELECT r.id, r.tenant_id, r.user_id, r.account_type, r.status, r.reason, r.decided_at, r.created_at,
                  o.email, o.display_name, coalesce(r.applicant_name_bn, o.display_name) AS name_bn,
                  o.account_type_bn AS account_label_bn, o.account_type_en AS account_label_en, o.mobile_hint
           FROM office_account_requests r
           JOIN owner_account_requests($2) o ON o.id=r.id
           WHERE r.tenant_id=$1 AND r.status=$2
           ORDER BY r.created_at DESC LIMIT 100`,
          [a.tenantId, status],
        )
      ).rows.map(camelRow),
    );
    res.json({ items });
  }),
);

partBRouter.post(
  "/office/account-requests/:id/decision",
  wrap(async (req, res) => {
    const a = scoped(req, ["admin", "approver"]);
    const id = uuid.parse(req.params.id);
    const d = z
      .object({
        decision: z.enum(["approve", "reject"]),
        reason: z.string().trim().min(8).max(500).optional(),
      })
      .strict()
      .refine((v) => v.decision === "approve" || v.reason, {
        message: "Rejection reason (8+ chars) is required.",
      })
      .parse(req.body);
    const result = await transaction(a.tenantId, async (db) => {
      const r = (
        await db.query(
          "SELECT * FROM office_account_requests WHERE id=$1 AND tenant_id=$2 FOR UPDATE",
          [id, a.tenantId],
        )
      ).rows[0];
      if (!r) fail(404, "NOT_FOUND", "Account request not found.");
      if (r.status !== "PENDING") fail(409, "ALREADY_DECIDED", "This request has already been decided.");
      if (d.decision === "approve") {
        const type = (await db.query("SELECT role FROM account_types WHERE code=$1", [r.account_type])).rows[0];
        await db.query(
          "INSERT INTO staff_memberships(user_id,tenant_id,role,account_type) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
          [r.user_id, r.tenant_id, type.role, r.account_type],
        );
        await setActingUser(db, r.user_id);
        await db.query("UPDATE platform_users SET active=true WHERE id=$1", [r.user_id]);
      }
      const updated = (
        await db.query(
          `UPDATE office_account_requests SET status=$2,reason=$3,decided_by=$4,decided_at=clock_timestamp()
           WHERE id=$1 RETURNING id,status,reason,decided_at`,
          [id, d.decision === "approve" ? "APPROVED" : "REJECTED", d.reason ?? null, a.userId],
        )
      ).rows[0];
      await audit(db, a.tenantId, a.userId, d.decision === "approve" ? "OFFICE_ACCOUNT_APPROVED" : "OFFICE_ACCOUNT_REJECTED", id, {
        accountType: r.account_type,
        via: a.role,
        ...(d.reason ? { reason: d.reason } : {}),
      });
      return camelRow(updated);
    });
    res.json(result);
  }),
);

/** Part B #9 & #10: ট্রেড লাইসেন্স তথ্য প্রদান (Service 42 Registry & Renewal list). */
partBRouter.get(
  "/trade-licenses",
  wrap(async (req, res) => {
    const a = scoped(req, ["citizen", "staff", "admin", "reviewer", "approver", "finance"]);
    const q = z.object({ q: z.string().trim().max(100).optional() }).strict().parse(req.query);
    const items = await transaction(a.tenantId, async (db) => {
      const like = q.q ? `%${escapeLike(foldDigits(q.q))}%` : null;
      const rows = (
        await db.query(
          `SELECT a.id AS application_id, a.reference AS application_reference, a.state, a.created_at,
                  ct.id AS citizen_id, ct.full_name_bn AS citizen_name_bn, ct.full_name_en AS citizen_name_en,
                  ct.synthetic_reference AS citizen_reference,
                  pv.payload,
                  cert.id AS certificate_id, cert.number AS certificate_number, cert.issued_at, cert.status AS certificate_status
           FROM applications a
           JOIN citizens ct ON ct.id=a.citizen_id AND ct.tenant_id=a.tenant_id
           JOIN application_payload_versions pv ON pv.application_id=a.id AND pv.version=a.latest_version
           LEFT JOIN certificates cert ON cert.application_id=a.id AND cert.tenant_id=a.tenant_id
           WHERE a.tenant_id=$1 AND a.service_no=42
             AND ($2::uuid IS NULL OR ct.user_id=$2)
             AND ($3::text IS NULL OR a.reference ILIKE $3 OR ct.full_name_bn ILIKE $3 OR ct.full_name_en ILIKE $3 OR coalesce(cert.number,'') ILIKE $3 OR coalesce(pv.payload->>'business_name_bn','') ILIKE $3 OR coalesce(pv.payload->>'business_name_en','') ILIKE $3)
           ORDER BY COALESCE(cert.issued_at, a.created_at) DESC LIMIT 100`,
          [a.tenantId, a.role === "citizen" ? a.userId : null, like],
        )
      ).rows;
      return rows.map((r: any) => ({
        applicationId: r.application_id,
        applicationReference: r.application_reference,
        state: r.state,
        createdAt: r.created_at,
        citizenId: r.citizen_id,
        citizenNameBn: r.citizen_name_bn,
        citizenNameEn: r.citizen_name_en,
        citizenReference: r.citizen_reference,
        businessNameBn: r.payload?.business_name_bn ?? r.payload?.organization_name_bn ?? null,
        businessNameEn: r.payload?.business_name_en ?? r.payload?.organization_name_en ?? null,
        businessAddressBn: r.payload?.business_address_bn ?? null,
        businessType: r.payload?.business_type ?? r.payload?.trade_type ?? null,
        fiscalYear: r.payload?.fiscal_year ?? r.payload?.tax_year ?? null,
        certificateId: r.certificate_id,
        certificateNumber: r.certificate_number,
        issuedAt: r.issued_at,
        certificateStatus: r.certificate_status,
        canRenew: r.state === "ISSUED" && r.certificate_status !== "REVOKED",
      }));
    });
    res.json({ items });
  }),
);
