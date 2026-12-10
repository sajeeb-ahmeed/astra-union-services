import express from "express";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { serviceCatalog } from "@astra/shared-schemas";
import type { Auth } from "./app.js";
import { pool, transaction } from "./db.js";
import { camelRow, fail } from "./models.js";
import { otpAvailable } from "./otp.js";
import { smsAvailable } from "./sms.js";
import { quotePlatformFee } from "./platform-fee.js";
import { logPlatformSecurityEvent } from "./security-audit.js";
import {
  createFailureBudget,
  sharedRateLimitsEnabled,
} from "./shared-rate-limit.js";

type Req = express.Request & { auth?: Auth };

const wrap =
  (fn: (req: Req, res: express.Response) => Promise<unknown>) =>
  (req: Req, res: express.Response, next: express.NextFunction) => {
    Promise.resolve(fn(req, res)).catch(next);
  };

function authUser(req: Req) {
  if (!req.auth) fail(401, "LOGIN_REQUIRED", "Sign in required.");
  return req.auth;
}

function owner(req: Req) {
  const a = authUser(req);
  if (a.role !== "owner") fail(403, "ROLE_DENIED", "Platform owner access required.");
  return a;
}

const uuidSchema = z.string().uuid();

const createTicketSchema = z
  .object({
    subject: z.string().trim().min(3).max(160),
    category: z.enum(["certificate", "payment", "account", "technical", "other"]),
    message: z.string().trim().min(5).max(2000),
    priority: z.enum(["low", "normal", "high"]).default("normal"),
  })
  .strict();

const updateTicketSchema = z
  .object({
    status: z.enum(["OPEN", "IN_PROGRESS", "RESOLVED", "CLOSED"]).optional(),
    adminReply: z.string().trim().max(2000).optional(),
  })
  .strict();

const directPaymentIntentSchema = z
  .object({
    gateway: z.enum(["bkash", "nagad", "card"]),
    languages: z.enum(["bn", "en", "bilingual"]).default("bn"),
  })
  .strict();

export const publicPartCPhase4Router = express.Router();

// #9: Guide video catalog (BN+EN)
publicPartCPhase4Router.get(
  "/public/guide-videos",
  wrap(async (_req, res) => {
    const { rows } = await pool.query(
      `SELECT id, slug, title_bn, title_en, summary_bn, summary_en,
              duration_text, target_role, video_url
       FROM guide_videos
       ORDER BY sort_order ASC, id ASC`,
    );
    res.json({ videos: rows.map((r) => camelRow(r)) });
  }),
);

// Pentest M-4: same per-number failure budget as /verify/by-number (S-006),
// same store + key prefix, so this alias cannot be used to guess around it.
const verifyLookupBudget = createFailureBudget({
  pool,
  limit: 10,
  windowMs: 15 * 60_000,
  keyPrefix: "lookup:",
  shared: sharedRateLimitsEnabled(),
});

// #1: Enhanced QR Verify metadata endpoint (keeps strict /verify/:token allowlist intact)
publicPartCPhase4Router.get(
  "/public/verify-enhanced/:number",
  wrap(async (req, res) => {
    const raw = String(req.params.number ?? "")
      .trim()
      .replace(/[০-৯]/g, (d) => String("০১২৩৪৫৬৭৮৯".indexOf(d)))
      .toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9 -]{3,79}$/.test(raw))
      fail(404, "NOT_FOUND", "Verification record not found.");
    const digitsOnly = raw.replace(/\D/g, "");
    const budgetKey = digitsOnly.length === 14 || digitsOnly.length === 16 ? digitsOnly : raw;
    if (await verifyLookupBudget.blocked(budgetKey))
      fail(
        429,
        "VERIFY_RATE_LIMIT",
        "Too many failed lookups for this number. Try again later.",
      );
    const candidates = digitsOnly.length === 14 || digitsOnly.length === 16 ? [raw, digitsOnly, `DEMO-${digitsOnly}`] : [raw];
    let record: any;
    let matched = "";
    for (const candidate of candidates) {
      const r = await pool.query("SELECT * FROM public_verify_by_number($1)", [candidate]);
      if (r.rows[0]) {
        record = r.rows[0];
        matched = candidate;
        break;
      }
    }
    if (!record) {
      await verifyLookupBudget.recordFailure(budgetKey);
      fail(404, "NOT_FOUND", "Verification record not found.");
    }
    await verifyLookupBudget.clear(budgetKey);
    const data = camelRow(record);
    const isDemo = Boolean(data?.demo) || matched.startsWith("DEMO-");
    const isRevoked = String(data?.status ?? "") === "REVOKED";
    res.json({
      ...data,
      demo: isDemo,
      qrVerifyEnhanced: true,
      verifiedAt: new Date().toISOString(),
      // Md 5 Dec 2026: no demo wording — a record is valid or cancelled.
      authenticBadgeBn: isRevoked ? "বাতিলকৃত সনদ" : "ডিজিটাল QR যাচাইকৃত ও বৈধ",
      authenticBadgeEn: isRevoked ? "Cancelled Certificate" : "Digitally QR-Verified & Authentic",
    });
  }),
);

export const partCPhase4Router = express.Router();

// #8: User/Office Helpdesk Tickets
partCPhase4Router.get(
  "/tickets",
  wrap(async (req, res) => {
    const a = authUser(req);
    if (a.role === "owner") {
      const { rows } = await pool.query("SELECT * FROM owner_list_helpdesk_tickets()");
      return res.json({ tickets: rows.map((r) => camelRow(r)) });
    }
    const { rows } = await pool.query(
      `SELECT id, ticket_no, user_id, tenant_id, subject, category, message,
              priority, status, admin_reply, created_at, updated_at
       FROM helpdesk_tickets
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 50`,
      [a.userId],
    );
    return res.json({ tickets: rows.map((r) => camelRow(r)) });
  }),
);

partCPhase4Router.post(
  "/tickets",
  wrap(async (req, res) => {
    const a = authUser(req);
    const body = createTicketSchema.parse(req.body);
    const ticketNo = `HLP-${randomBytes(3).toString("hex").toUpperCase()}`;
    const { rows } = await pool.query(
      `INSERT INTO helpdesk_tickets (
         ticket_no, user_id, tenant_id, subject, category, message, priority
       ) VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, ticket_no, user_id, tenant_id, subject, category, message,
                 priority, status, admin_reply, created_at, updated_at`,
      [
        ticketNo,
        a.userId,
        a.tenantId ?? null,
        body.subject,
        body.category,
        body.message,
        body.priority,
      ],
    );
    res.status(201).json({ ticket: camelRow(rows[0]) });
  }),
);

partCPhase4Router.get(
  "/owner/tickets",
  wrap(async (req, res) => {
    owner(req);
    const { rows } = await pool.query("SELECT * FROM owner_list_helpdesk_tickets()");
    res.json({ tickets: rows.map((r) => camelRow(r)) });
  }),
);

function officeAdmin(req: Req) {
  const a = authUser(req);
  if (a.role === "owner") return a;
  if ((a.role === "admin" || a.role === "approver") && a.tenantId) return a;
  fail(403, "ROLE_DENIED", "Union admin or owner access required.");
}

partCPhase4Router.get(
  "/admin/tickets",
  wrap(async (req, res) => {
    const a = officeAdmin(req);
    if (a.role === "owner") {
      const { rows } = await pool.query("SELECT * FROM owner_list_helpdesk_tickets()");
      return res.json({ tickets: rows.map((r) => camelRow(r)) });
    }
    const { rows } = await pool.query(
      "SELECT * FROM tenant_list_helpdesk_tickets($1)",
      [a.tenantId],
    );
    return res.json({ tickets: rows.map((r) => camelRow(r)) });
  }),
);

partCPhase4Router.patch(
  "/admin/tickets/:id",
  wrap(async (req, res) => {
    const a = officeAdmin(req);
    const id = uuidSchema.parse(req.params.id);
    const body = updateTicketSchema.parse(req.body);
    let updated: any;
    if (a.role === "owner") {
      const { rows } = await pool.query(
        `UPDATE helpdesk_tickets
         SET status = COALESCE($2, status),
             admin_reply = COALESCE($3, admin_reply),
             replied_by = $4,
             updated_at = clock_timestamp()
         WHERE id = $1
         RETURNING id, ticket_no, user_id, tenant_id, subject, category, message,
                   priority, status, admin_reply, created_at, updated_at`,
        [id, body.status ?? null, body.adminReply ?? null, a.userId],
      );
      updated = rows[0];
    } else {
      const { rows } = await pool.query(
        "SELECT * FROM tenant_reply_helpdesk_ticket($1, $2, $3, $4, $5)",
        [id, a.tenantId, body.status ?? null, body.adminReply ?? null, a.userId],
      );
      updated = rows[0];
    }
    if (!updated) fail(404, "TICKET_NOT_FOUND", "Helpdesk ticket not found.");
    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "HELPDESK_TICKET_UPDATED",
      metadata: { ticketId: id, tenantId: a.tenantId ?? null, status: updated.status },
    });
    res.json({ ticket: camelRow(updated) });
  }),
);

partCPhase4Router.patch(
  "/owner/tickets/:id",
  wrap(async (req, res) => {
    const a = owner(req);
    const id = uuidSchema.parse(req.params.id);
    const body = updateTicketSchema.parse(req.body);
    const { rows } = await pool.query(
      `UPDATE helpdesk_tickets
       SET status = COALESCE($2, status),
           admin_reply = COALESCE($3, admin_reply),
           replied_by = $4,
           updated_at = clock_timestamp()
       WHERE id = $1
       RETURNING id, ticket_no, user_id, tenant_id, subject, category, message,
                 priority, status, admin_reply, created_at, updated_at`,
      [id, body.status ?? null, body.adminReply ?? null, a.userId],
    );
    if (!rows[0]) fail(404, "TICKET_NOT_FOUND", "Helpdesk ticket not found.");
    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "HELPDESK_TICKET_UPDATED",
      metadata: { ticketId: id, status: rows[0].status },
    });
    res.json({ ticket: camelRow(rows[0]) });
  }),
);

// #2, #3, #4, #5, #6: Owner SVG Analytics Charts + Auto Commission + Channel Readiness
partCPhase4Router.get(
  "/owner/analytics/charts",
  wrap(async (req, res) => {
    owner(req);
    const overview = (
      await pool.query("SELECT owner_analytics_overview() AS data")
    ).rows[0]?.data ?? {};

    const catalogMap = new Map(
      serviceCatalog.map((s) => [s.service_no, { bn: s.name_bn, en: s.name_en }]),
    );
    const topServices = (overview.topServices ?? []).map((item: any) => ({
      serviceNo: Number(item.service_no),
      count: Number(item.count),
      nameBn: catalogMap.get(Number(item.service_no))?.bn ?? `সেবা ${item.service_no}`,
      nameEn: catalogMap.get(Number(item.service_no))?.en ?? `Service ${item.service_no}`,
    }));

    const commissionSetting = (
      await pool.query(
        "SELECT value_json FROM platform_runtime_settings WHERE key = 'commission'",
      )
    ).rows[0]?.value_json ?? { defaultBps: 0 } // R36: no invented 5% commission default;

    res.json({
      daily: overview.daily ?? [],
      topServices,
      commission: {
        totalApplyMinor: Number(overview.commission?.totalApplyMinor ?? 0),
        totalCommissionMinor: Number(overview.commission?.totalCommissionMinor ?? 0),
        paymentCount: Number(overview.commission?.paymentCount ?? 0),
        defaultCommissionBps: Number(commissionSetting.defaultBps ?? 0),
      },
      platformReadiness: {
        digitalSignatureOffices: Number(overview.signatureOffices ?? 0),
        activeOffices: Number(overview.activeOffices ?? 0),
        smsEnabled: smsAvailable(),
        otpEnabled: otpAvailable(),
        directGateways: ["bkash", "nagad", "card"],
        qrVerifyEnhanced: true,
        pwaEnabled: true,
      },
    });
  }),
);

// #3 & #5: Direct payment intent hook (bKash / Nagad / Card + SMS alert readiness)
partCPhase4Router.post(
  "/applications/:id/direct-payment-intent",
  wrap(async (req, res) => {
    const a = authUser(req);
    if (!a.tenantId) fail(403, "ROLE_DENIED", "Tenant context required.");
    const appId = uuidSchema.parse(req.params.id);
    const { gateway, languages } = directPaymentIntentSchema.parse(req.body);

    const appRow = await transaction(a.tenantId, async (db) => {
      const r = (
        await db.query(
          "SELECT id, service_no, state, reference FROM applications WHERE id = $1",
          [appId],
        )
      ).rows[0];
      if (!r) fail(404, "APPLICATION_NOT_FOUND", "Application not found.");
      // Part B: the same owner-controlled platform fee the submit charges.
      const quote = await quotePlatformFee(db, {
        tenantId: a.tenantId!,
        serviceNo: Number(r.service_no),
        languages,
      });
      const commissionMinor = Math.round((quote.totalMinor * quote.commissionBps) / 10000);
      return { app: r, breakdown: { totalMinor: quote.totalMinor, commissionMinor } };
    });

    const intentRef = `${gateway.toUpperCase()}-${randomBytes(4).toString("hex").toUpperCase()}`;
    res.json({
      intentRef,
      gateway,
      applicationId: appRow.app.id,
      reference: appRow.app.reference,
      languages,
      totalMinor: appRow.breakdown.totalMinor,
      commissionMinor: appRow.breakdown.commissionMinor,
      netUnionMinor: appRow.breakdown.totalMinor - appRow.breakdown.commissionMinor,
      smsHookReady: smsAvailable(),
      otpHookReady: otpAvailable(),
      instructionsBn: `${gateway.toUpperCase()} গেটওয়েতে ৳${(appRow.breakdown.totalMinor / 100).toFixed(2)} পরিশোধের ইন্টেন্ট তৈরি হয়েছে (রেফ: ${intentRef})।`,
      instructionsEn: `Created ${gateway.toUpperCase()} checkout intent for BDT ${(appRow.breakdown.totalMinor / 100).toFixed(2)} (ref: ${intentRef}).`,
    });
  }),
);
