import express from "express";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { createRateLimiter } from "./http-hardening.js";
import { pool, transaction, audit, setActingUser, declareNewUser } from "./db.js";
import { resolveOfficeForGeography } from "./office-resolution.js";
import {
  hashPassword,
  checkPassword,
  isCommonPassword,
  randomToken,
  digest,
} from "./security.js";
import { ApiError, camelRow, fail, fieldFail } from "./models.js";
import { applySubscriptionAction } from "./subscriptions.js";
import { invalidateAiGroundingIndex } from "./ai-index.js";
import { resolvePlatformSystemFee } from "./fee-resolver.js";
import { consumeSignupOtp } from "./otp.js";
import {
  emailAvailable,
  emailHint,
  isPlaceholderEmail,
  placeholderEmail,
  sendEmail,
} from "./mailer.js";
import { decodeUpload, imageUploadMimeSchema } from "./attachments.js";
import {
  citizenDataAvailable,
  citizenDetailColumns,
  duplicateNumberError,
  numberDigest,
} from "./citizen-data.js";
import {
  issueEmailVerificationToken,
  sendEmailVerificationMessage,
} from "./email-verification.js";
import {
  identifierDigest,
  identifierHint,
  identifiersAvailable,
  normalizeIdentifier,
} from "./identifiers.js";
import { citizenReferenceExists, mintReference } from "./references.js";
import { recordRegistrationDemand } from "./demand.js";
import type { Auth } from "./app.js";
import { canManageOrderPolicies } from "./orders.js";
import {
  lockAccount,
  accountTransaction,
  consumeAccountRecoveryLinks,
  accountAudit,
  logOwnerAccountAction,
  accountActionLimiter,
} from "./account-security.js";
import {
  accountScope,
  invalidateMfaChallenges,
  securityAudit,
  logPlatformSecurityEvent,
} from "./security-audit.js";
import {
  listSessions,
  revokeSession,
} from "./session-hygiene.js";
import {
  geographyInput,
  geographyRow,
  geographyValues,
  validateGeography,
  validateOfficeJurisdiction,
  presentAddressInput,
  presentAddressValues,
} from "./geography.js";
const officeRow = (row: any) =>
  row ? { ...camelRow(row), geography: geographyRow(row) } : null;

type Req = express.Request & { auth?: Auth };
const uuid = z.string().uuid();
const wrap =
  (fn: (req: Req, res: express.Response) => Promise<unknown>) =>
  (req: Req, res: express.Response, next: express.NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);
function role(req: Req, allowed: string[]) {
  if (!req.auth || !allowed.includes(req.auth.role))
    fail(403, "ROLE_DENIED", "This role is not permitted.");
  return req.auth!;
}

/**
 * S-014: owner actions also go to the durable platform audit stream
 * (platform_security_events). Best-effort after commit: the action already
 * succeeded, so a failed audit insert must not turn it into a 500 — it is
 * reported loudly on stdout instead (the pre-S-014 record) so the gap is
 * visible rather than silent.
 */
async function logOwnerPlatformEvent(
  event: Parameters<typeof logPlatformSecurityEvent>[1],
) {
  try {
    await logPlatformSecurityEvent(pool, event);
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "PLATFORM_AUDIT_FAILED",
        action: event.action,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}
// Pentest SQL-1: escape LIKE metacharacters so a typed % or _ matches
// literally (same pattern as part-b-routes escapeLike / app.ts F8).
const escapeLike = (raw: string) => raw.replace(/[\\%_]/g, (c) => `\\${c}`);

const pageInput = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(12),
});
const roleInput = z.enum([
  "admin",
  "approver",
  "reviewer",
  "staff",
  "finance",
  "citizen",
]);
// Security Audit 01, F5: every password set/change point in this module (signup,
// staff create, tenant create, recovery consume, password change) shares this
// schema, so the common-password blocklist refine covers all of them at once.
// FORM-UX (owner directive 19 Nov): every password a user sets is 6–18
// characters — one rule everywhere, so no form can disagree with the API.
const password = z
  .string()
  .min(6, "Password must be at least 6 characters.")
  // QAFIX-01 (live QA §1): the owner's standing rule is ONE password rule
  // everywhere — 6–18 characters. QA-09's 64-character allowance made the
  // API disagree with the change-password form; the 6–18 rule wins.
  .max(18, "Password must be at most 18 characters.")
  .refine((value) => !isCommonPassword(value), {
    message: "This password is too common. Choose a less predictable password.",
  });
const email = z
  .string()
  .email()
  .max(150)
  .transform((s) => s.toLowerCase());
const officeInput = z.object({
  slug: z.string().regex(/^[a-z][a-z0-9-]{2,49}$/),
  nameBn: z.string().min(2).max(150),
  nameEn: z.string().min(2).max(150),
  division: z.string().min(2).max(100).optional(),
  district: z.string().min(2).max(100).optional(),
  upazila: z.string().min(2).max(100).optional(),
  geography: geographyInput.optional(),
  officeType: z.enum(["UNION", "MUNICIPALITY", "CITY_CORPORATION"]),
});
/** REG-UX Phase 1: the one-screen signup shape (design note §2.1, §3.1). */
const BENGALI_SCRIPT = /[ঀ-৿]/;
const shortSignupInput = z
  .object({
    // Home-office model (owner decision, 30 Nov 2026): registration never
    // asks for an office. tenantId is accepted only from legacy API callers;
    // when absent the host office resolves server-side (geography, then the
    // configured default office).
    tenantId: uuid.optional(),
    name: z
      .string()
      .trim()
      .min(2, "নাম কমপক্ষে ২ অক্ষরের হতে হবে। / Name must be at least 2 characters.")
      .max(120, "নাম ১২০ অক্ষরের বেশি হতে পারবে না। / Name must be at most 120 characters."),
    mobile: z
      .string()
      .trim()
      .min(1, "মোবাইল নম্বর দিন। / Enter your mobile number.")
      .max(40),
    password,
    // K2 lean: optional. An empty string from the form means "not given".
    email: z.preprocess(
      (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
      email.optional(),
    ),
    // Optional identity numbers at short signup (Issue 1, 2–3 Dec 2026).
    nid: z.preprocess(
      (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
      z.string().trim().max(40).optional(),
    ),
    birthReg: z.preprocess(
      (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
      z.string().trim().max(40).optional(),
    ),
    // Optional profile photo (ঐচ্ছিক) — the same PNG/JPEG rule as PUT /citizens/:id/photo.
    photo: z
      .object({
        mimeType: imageUploadMimeSchema,
        base64: z.string().min(1).max(3_000_000),
      })
      .strict()
      .optional(),
    // OTP-first (owner decision, 2 Dec 2026): the verified one-time code for
    // this mobile. Optional in this schema only because /auth/signup/precheck
    // shares it and runs before any code exists; POST /auth/signup refuses a
    // short payload without it (422 OTP_REQUIRED) — no code, no account.
    otpToken: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  })
  .strict();
type SignupRecord = {
  email?: string;
  password: string;
  displayName: string;
  tenantId?: string;
  nameBn: string | null;
  nameEn: string | null;
  dateOfBirth: string | null;
  addressBn: string | null;
  addressEn: string | null;
  nid?: string;
  birthReg?: string;
  syntheticReference?: string;
  geography?: z.infer<typeof geographyInput>;
  presentAddress?: z.infer<typeof presentAddressInput>;
  mobile?: string;
  otpToken?: string;
  photo?: { mimeType: "image/png" | "image/jpeg"; base64: string };
};
const emailTaken = () =>
  fieldFail(
    409,
    "EMAIL_TAKEN",
    "এই ইমেইল দিয়ে আগেই একটি অ্যাকাউন্ট খোলা হয়েছে। আপনি কি সাইন ইন করতে চান? / This email already has an account. Would you like to sign in instead?",
    "email",
  );
const mobileTaken = () =>
  fieldFail(
    409,
    "IDENTIFIER_TAKEN",
    "এই মোবাইল নম্বর দিয়ে আগেই একটি অ্যাকাউন্ট আছে। নম্বরটি আপনার হলে সাইন ইন করুন। / This mobile number already has an account. If it is yours, sign in.",
    "mobile",
  );
export const publicManagementRouter = express.Router();
export const managementRouter = express.Router();
async function recoveryEligible(
  db: import("./db.js").DB,
  tenantId: string,
  userId: string,
  lock = true,
) {
  const u = (
    await db.query(
      `SELECT u.id FROM platform_users u JOIN staff_memberships m ON m.user_id=u.id WHERE u.id=$1 AND m.tenant_id=$2 AND u.active AND m.active AND u.platform_role IS NULL AND m.role<>'admin' AND NOT EXISTS(SELECT 1 FROM staff_memberships other WHERE other.user_id=u.id AND other.tenant_id<>$2) ${lock ? "FOR SHARE OF u,m" : ""}`,
      [userId, tenantId],
    )
  ).rows[0];
  if (!u)
    fail(
      404,
      "RECOVERY_UNAVAILABLE",
      "Recovery is unavailable for this account.",
    );
  await accountScope(db, userId);
  if (
    (
      await db.query(
        "SELECT 1 FROM account_mfa WHERE user_id=$1 AND enabled_at IS NOT NULL",
        [userId],
      )
    ).rowCount
  )
    fail(
      409,
      "MFA_RECOVERY_REQUIRED",
      "Password reset is unavailable for authenticator-protected accounts. Assisted recovery requires an approved recovery policy, which is not yet configured.",
    );
}
managementRouter.post(
  "/admin/users/:id/recovery",
  wrap(async (req, res) => {
    const a = role(req, ["admin"]),
      id = uuid.parse(req.params.id);
    z.object({})
      .strict()
      .parse(req.body ?? {});
    const token = randomToken();
    // S-007: the plaintext token is NEVER returned in JSON and NEVER put
    // in a URL query param. It is delivered out-of-band only, to the
    // account holder's own email, in a fragment link (`/recover#token=…`
    // — the fragment never reaches the server, a proxy, or a log). Where
    // no mail provider is configured, or the account has no real email,
    // the response carries only a masked hint: the token is then
    // undeliverable until a channel exists (owner decision — configure
    // EMAIL_PROVIDER=smtp), and a new grant can be created once one does.
    const created = await transaction(a.tenantId!, async (db) => {
      // Same ordering as login and password changes: account, then recovery token.
      // An office admin cannot inspect another office's account via this check.
      await recoveryEligible(db, a.tenantId!, id, false);
      await lockAccount(db, id);
      await recoveryEligible(db, a.tenantId!, id);
      const target = (
        await db.query(
          "SELECT email, display_name FROM platform_users WHERE id=$1",
          [id],
        )
      ).rows[0];
      await db.query(
        "UPDATE password_recovery_tokens SET consumed_at=now() WHERE user_id=$1 AND consumed_at IS NULL",
        [id],
      );
      const row = (
        await db.query(
          "INSERT INTO password_recovery_tokens(token_hash,tenant_id,user_id,created_by,expires_at) VALUES($1,$2,$3,$4,now()+interval '15 minutes') RETURNING expires_at",
          [digest(token), a.tenantId, id, a.userId],
        )
      ).rows[0];
      const deliverable =
        emailAvailable() && !isPlaceholderEmail(target?.email);
      await audit(db, a.tenantId!, a.userId, "PASSWORD_RECOVERY_CREATED", id, {
        delivery: deliverable ? "EMAIL" : "UNAVAILABLE",
        ...(deliverable ? { recipientHint: emailHint(target.email) } : {}),
      });
      return {
        expiresAt: row.expires_at,
        email: deliverable ? target.email : null,
        displayName: target?.display_name ?? null,
      };
    });
    // Sent only after the transaction commits (same pattern as the signup
    // verification email): a failed send must not roll back the grant,
    // and the grant must exist before the link goes out. The audit above
    // records the intended channel; the response reports the actual
    // delivery outcome.
    let delivery: "EMAIL" | "EMAIL_FAILED" | "UNAVAILABLE" = "UNAVAILABLE";
    let recipientHint: string | undefined;
    if (created.email) {
      recipientHint = emailHint(created.email);
      const origin = process.env.PUBLIC_ORIGIN ?? "http://127.0.0.1:5173";
      const sent = await sendEmail({
        to: created.email,
        subject: "DigitalUnion — password recovery",
        text: [
          `A password recovery link was created for your DigitalUnion office account${created.displayName ? ` (${created.displayName})` : ""} by your office administrator.`,
          "Use this link within 15 minutes to choose a new password. It works once.",
          `${origin}/recover#token=${token}`,
          "If you did not ask for this, tell your office administrator.",
        ].join("\n\n"),
      });
      delivery = sent ? "EMAIL" : "EMAIL_FAILED";
    }
    res.setHeader("Cache-Control", "no-store");
    res.status(201).json({
      created: true,
      userId: id,
      expiresAt: created.expiresAt,
      delivery,
      ...(recipientHint ? { recipientHint } : {}),
      ...(delivery === "UNAVAILABLE"
        ? {
            tokenHint: `…${token.slice(-4)}`,
            message:
              "No email delivery is configured for this account, so the recovery link could not be sent. Configure EMAIL_PROVIDER=smtp (or add a real email address for the account) and generate a new link.",
          }
        : {}),
      ...(delivery === "EMAIL_FAILED"
        ? {
            message:
              "Email delivery failed. Generate a new recovery link.",
          }
        : {}),
    });
  }),
);
publicManagementRouter.post(
  "/auth/recover",
  wrap(async (req, res) => {
    const d = z
        .object({
          token: z.string().regex(/^[a-f0-9]{64}$/),
          newPassword: password,
        })
        .strict()
        .parse(req.body),
      hash = digest(d.token);
    const found = (
      await pool.query("SELECT * FROM locate_password_recovery($1)", [hash])
    ).rows[0];
    if (!found)
      fail(422, "RECOVERY_INVALID", "Recovery link is invalid or expired.");
    await transaction(
      found.tenant_id,
      async (db) => {
        const candidate = (
          await db.query(
            "SELECT user_id FROM password_recovery_tokens WHERE token_hash=$1 AND consumed_at IS NULL AND expires_at>clock_timestamp()",
            [hash],
          )
        ).rows[0];
        if (!candidate)
          fail(422, "RECOVERY_INVALID", "Recovery link is invalid or expired.");
        // A-013 (migrations 082/083): the recovery acts as the recovered account.
        await setActingUser(db, candidate.user_id);
        await lockAccount(db, candidate.user_id);
        const r = (
          await db.query(
            "SELECT * FROM password_recovery_tokens WHERE token_hash=$1 AND consumed_at IS NULL AND expires_at>clock_timestamp() FOR UPDATE",
            [hash],
          )
        ).rows[0];
        if (!r)
          fail(422, "RECOVERY_INVALID", "Recovery link is invalid or expired.");
        await recoveryEligible(db, found.tenant_id, r.user_id);
        if (
          !(
            await db.query(
              "SELECT 1 FROM tenants WHERE id=$1 AND status='ACTIVE' FOR SHARE",
              [found.tenant_id],
            )
          ).rowCount
        )
          fail(422, "RECOVERY_INVALID", "Recovery link is invalid or expired.");
        // A-013: the recovery writes act as the recovered user (migrations 082/083).
        await setActingUser(db, r.user_id);
        await db.query(
          "UPDATE platform_users SET password_hash=$2 WHERE id=$1",
          [r.user_id, hashPassword(d.newPassword)],
        );
        await db.query(
          "UPDATE sessions SET expires_at=now() WHERE user_id=$1",
          [r.user_id],
        );
        await db.query(
          "UPDATE password_recovery_tokens SET consumed_at=now() WHERE user_id=$1 AND consumed_at IS NULL",
          [r.user_id],
        );
        await consumeAccountRecoveryLinks(db, r.user_id);
        await securityAudit(db, r.user_id, "PASSWORD_RECOVERY_COMPLETED");
        await audit(
          db,
          found.tenant_id,
          r.user_id,
          "PASSWORD_RECOVERY_COMPLETED",
          r.user_id,
        );
      },
      true,
    );
    res.json({ recovered: true });
  }),
);
managementRouter.get(
  "/admin/office",
  wrap(async (req, res) => {
    const a = role(req, ["admin"]);
    res.json(
      officeRow(
        (await pool.query("SELECT * FROM tenants WHERE id=$1", [a.tenantId]))
          .rows[0],
      ),
    );
  }),
);
managementRouter.patch(
  "/admin/office",
  wrap(async (req, res) => {
    const a = role(req, ["admin"]),
      d = officeInput
        .omit({ slug: true })
        .partial()
        .strict()
        .refine((v) => Object.keys(v).length > 0)
        .parse(req.body);
    const item = await transaction(a.tenantId!, async (db) => {
      const existing = (
        await db.query("SELECT * FROM tenants WHERE id=$1 FOR UPDATE", [
          a.tenantId,
        ])
      ).rows[0];
      if (
        !d.geography &&
        existing.division_code &&
        (d.division || d.district || d.upazila || d.officeType)
      )
        fail(
          400,
          "GEOGRAPHY_REQUIRED",
          "Select structured geography to change an office location or type.",
        );
      if (d.officeType && d.officeType !== existing.office_type) {
        // Phase 2a: posts such as "UP Secretary" only exist in some office types.
        const misfit = (
          await db.query(
            "SELECT count(*)::int n FROM staff_memberships m JOIN account_types t ON t.code=m.account_type WHERE m.tenant_id=$1 AND NOT ($2 = ANY(t.office_types))",
            [a.tenantId, d.officeType],
          )
        ).rows[0].n;
        if (misfit)
          fail(
            409,
            "ACCOUNT_TYPES_CONFLICT",
            "Some office accounts have posts that do not exist in the new office type. Change their account types first.",
          );
      }
      const names = d.geography
        ? await validateGeography(
            db,
            d.geography,
            d.officeType ?? existing.office_type,
          )
        : d;
      const r = (
        await db.query(
          "UPDATE tenants SET name_bn=coalesce($2,name_bn),name_en=coalesce($3,name_en),division=coalesce($4,division),district=coalesce($5,district),upazila=coalesce($6,upazila),office_type=coalesce($7,office_type),division_code=$8,district_code=$9,upazila_code=$10,union_code=$11,ward_code=$12 WHERE id=$1 RETURNING *",
          [
            a.tenantId,
            d.nameBn,
            d.nameEn,
            names.division,
            names.district,
            names.upazila,
            d.officeType,
            ...geographyValues(d.geography ?? geographyRow(existing)),
          ],
        )
      ).rows[0];
      await audit(db, a.tenantId!, a.userId, "OFFICE_UPDATED", a.tenantId, d);
      return officeRow(r);
    });
    invalidateAiGroundingIndex("office_updated");
    res.json(item);
  }),
);
// PROFILE-DYNAMIC (owner requirement, 20 Nov 2026): the office name printed on
// certificates is part of the chairman's own office identity. The full office
// editor above stays admin-only (it also moves geography and office type),
// but the NAME must be fixable by the chairman (approver) from his own
// profile — he is the one whose certificates carry it. This name-only path
// mirrors the certificate-assets actor rule (admin + approver, own tenant)
// and lands in the same OFFICE_UPDATED audit stream.
managementRouter.get(
  "/office/name",
  wrap(async (req, res) => {
    const a = role(req, ["admin", "approver"]);
    const t = (
      await pool.query(
        "SELECT slug,name_bn,name_en FROM tenants WHERE id=$1",
        [a.tenantId],
      )
    ).rows[0];
    if (!t) fail(404, "NOT_FOUND", "Office not found.");
    res.json({ slug: t.slug, nameBn: t.name_bn, nameEn: t.name_en });
  }),
);
managementRouter.patch(
  "/office/name",
  wrap(async (req, res) => {
    const a = role(req, ["admin", "approver"]);
    const d = z
      .object({
        nameBn: z.string().trim().min(2).max(150).optional(),
        nameEn: z.string().trim().min(2).max(150).optional(),
      })
      .strict()
      .refine((v) => v.nameBn !== undefined || v.nameEn !== undefined, {
        message: "Provide at least one office name.",
      })
      .parse(req.body);
    const item = await transaction(a.tenantId!, async (db) => {
      const r = (
        await db.query(
          "UPDATE tenants SET name_bn=coalesce($2,name_bn),name_en=coalesce($3,name_en) WHERE id=$1 RETURNING *",
          [a.tenantId, d.nameBn ?? null, d.nameEn ?? null],
        )
      ).rows[0];
      if (!r) fail(404, "NOT_FOUND", "Office not found.");
      await audit(db, a.tenantId!, a.userId, "OFFICE_UPDATED", a.tenantId, {
        ...d,
        via: "office-profile",
      });
      return officeRow(r);
    });
    invalidateAiGroundingIndex("office_updated");
    res.json(item);
  }),
);
// Phase 3b: the office admin turns the citizen profile completeness gate on or off for certificate issuance.
managementRouter.put(
  "/admin/office/profile-completeness",
  wrap(async (req, res) => {
    const a = role(req, ["admin"]),
      d = z.object({ requireCompleteProfile: z.boolean() }).strict().parse(req.body);
    const item = await transaction(a.tenantId!, async (db) => {
      const r = (
        await db.query("UPDATE tenants SET require_complete_profile=$2 WHERE id=$1 RETURNING *", [
          a.tenantId,
          d.requireCompleteProfile,
        ])
      ).rows[0];
      await audit(db, a.tenantId!, a.userId, "PROFILE_COMPLETENESS_ENFORCEMENT_CHANGED", a.tenantId, d);
      return officeRow(r);
    });
    invalidateAiGroundingIndex("office_updated");
    res.json(item);
  }),
);

publicManagementRouter.get(
  "/offices",
  wrap(async (req, res) => {
    const p = pageInput.parse(req.query),
      q = z
        .string()
        .max(100)
        .parse(req.query.q ?? "");
    const filters = ["division", "district", "upazila", "type"].map((k) =>
      z
        .string()
        .max(100)
        .parse(req.query[k] ?? ""),
    );
    const codes = [
      "divisionCode",
      "districtCode",
      "upazilaCode",
      "unionCode",
    ].map((k) => {
      const result = z
        .string()
        .regex(/^(?:[a-z0-9-]{3,30})?$/)
        .safeParse(req.query[k] ?? "");
      if (!result.success)
        fail(
          400,
          "GEOGRAPHY_QUERY_INVALID",
          "Office geography filters must be dataset codes.",
        );
      return result.data;
    });
    const values = [`%${escapeLike(q)}%`, ...filters, ...codes];
    // R13-GAPS: in OFFICIAL mode a demo-flagged office is a test office —
    // citizens must not see it in the public list or sign up at it. In
    // demo mode (local dev/tests, where every seed office is demo) the
    // list is unchanged.
    const demoFilter =
      process.env.ISSUANCE_MODE === "official" ? " AND demo=false" : "";
    const where =
      `status='ACTIVE' AND verification_status='VERIFIED'${demoFilter} AND (name_bn ILIKE $1 OR name_en ILIKE $1 OR slug ILIKE $1) AND ($2='' OR division=$2) AND ($3='' OR district=$3) AND ($4='' OR upazila=$4) AND ($5='' OR office_type=$5) AND ($6='' OR division_code=$6) AND ($7='' OR district_code=$7) AND ($8='' OR upazila_code=$8) AND ($9='' OR union_code=$9)`;
    const [items, count] = await Promise.all([
      pool.query(
        `SELECT id,slug,name_bn,name_en,division,district,upazila,office_type,demo,division_code,district_code,upazila_code,union_code,ward_code FROM tenants WHERE ${where} ORDER BY name_en,id LIMIT $10 OFFSET $11`,
        [...values, p.pageSize, (p.page - 1) * p.pageSize],
      ),
      pool.query(
        `SELECT count(*)::int total FROM tenants WHERE ${where}`,
        values,
      ),
    ]);
    res.json({
      items: items.rows.map(officeRow),
      total: count.rows[0].total,
      ...p,
    });
  }),
);
publicManagementRouter.get(
  "/offices/:slug",
  wrap(async (req, res) => {
    const office = (
      await pool.query(
        // R13-GAPS: same official-mode demo exclusion as the list — a
        // demo office has no public page in official mode.
        `SELECT id,slug,name_bn,name_en,division,district,upazila,office_type,demo,division_code,district_code,upazila_code,union_code,ward_code FROM tenants WHERE slug=$1 AND status='ACTIVE' AND verification_status='VERIFIED'${process.env.ISSUANCE_MODE === "official" ? " AND demo=false" : ""}`,
        [req.params.slug],
      )
    ).rows[0];
    if (!office) fail(404, "NOT_FOUND", "Office not found.");
    const services = await transaction(office.id, async (db) => {
      const rows = (
        await db.query(
          // Phase 4a: each enabled service with the office's current published price list entry, if any.
          `SELECT s.service_no,s.name_bn,s.name_en,s.readiness,c.credit_cost,
             p.version AS policy_version,p.statutory_fee_minor,p.processing_fee_minor,p.emergency_surcharge_minor,
             p.office_collection_fee_minor,p.digital_copy_fee_minor,p.delivery_modes,p.urgencies,p.charter_days,
             p.required_documents
           FROM service_catalog s JOIN tenant_service_configuration c USING(service_no)
           LEFT JOIN LATERAL (SELECT * FROM service_order_policies o WHERE o.tenant_id=c.tenant_id AND o.service_no=c.service_no ORDER BY o.version DESC LIMIT 1) p ON true
           WHERE c.enabled AND c.tenant_id=$1 ORDER BY s.service_no`,
          [office.id],
        )
      ).rows;
      // R30 (2026-12-08): the chairman's own fee rows for this union, so
      // the breakdown below prefers the chairman's value over the policy
      // bridge — the same rule fee-resolver.ts applies per service.
      const chairmanRows = (
        await db.query(
          "SELECT service_no, fee_minor, charter_days FROM chairman_service_fees WHERE tenant_id=$1",
          [office.id],
        )
      ).rows;
      const chairmanByNo = new Map<number, any>(
        chairmanRows.map((r: any) => [Number(r.service_no), r]),
      );
      return { rows, chairmanByNo };
    });
    // R30 (2026-12-08): every service carries the explicit fee breakdown
    // (chairman service fee + owner system fee = total) and scope "office",
    // from the same resolver every other fee surface reads — never a
    // platform-fee-only figure presented as the total.
    const system = await resolvePlatformSystemFee(pool);
    const enrichedServices = services.rows.map((r: any) => {
      const row: any = camelRow(r) ?? {};
      const no = Number(row.serviceNo);
      const own = services.chairmanByNo.get(no);
      const policyFee =
        row.policyVersion != null
          ? Number(row.statutoryFeeMinor ?? 0) + Number(row.processingFeeMinor ?? 0)
          : null;
      const published = own != null || policyFee != null;
      const serviceFeeMinor = own != null ? Number(own.fee_minor) : policyFee;
      const serviceFeeSource = own != null ? "chairman" : policyFee != null ? "policy_bridge" : null;
      const feeCharterDays =
        own?.charter_days != null
          ? Number(own.charter_days)
          : row.charterDays != null
            ? Number(row.charterDays)
            : null;
      return {
        ...row,
        scope: "office" as const,
        feePublished: published,
        serviceFeeMinor,
        serviceFeeSource,
        feeCharterDays,
        systemFeeBnMinor: system.bnMinor,
        systemFeeEnMinor: system.enMinor,
        systemFeeSource: system.source,
        totalFeeBnMinor: published ? serviceFeeMinor! + system.bnMinor : null,
        totalFeeEnMinor: published ? serviceFeeMinor! + system.enMinor : null,
        totalFeeBilingualMinor: published ? serviceFeeMinor! + system.bnMinor + system.enMinor : null,
      };
    });
    const notices = (
      await pool.query(
        "SELECT * FROM public_notices() WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 50",
        [office.id],
      )
    ).rows.map(camelRow);
    // Phase 6b: designated issuing officers — approvers with active authority, by name and post only.
    const officers = await transaction(office.id, async (db) =>
      (
        await db.query(
          `SELECT u.display_name, at.name_bn AS post_bn, at.name_en AS post_en, array_agg(aa.service_no ORDER BY aa.service_no) AS services
           FROM approval_authorizations aa
           JOIN staff_memberships m ON m.tenant_id=aa.tenant_id AND m.user_id=aa.user_id AND m.active AND m.role='approver'
           JOIN platform_users u ON u.id=m.user_id AND u.active
           LEFT JOIN account_types at ON at.code=m.account_type
           WHERE aa.tenant_id=$1 AND aa.active
           GROUP BY u.id, u.display_name, at.name_bn, at.name_en ORDER BY u.display_name`,
          [office.id],
        )
      ).rows.map((r) => ({ name: r.display_name, postBn: r.post_bn, postEn: r.post_en, services: r.services })),
    );
    res.json({ office: officeRow(office), scope: "office" as const, services: enrichedServices, notices, officers });
  }),
);
// Phase 6: public per-service view across participating offices — for each ACTIVE office that offers
// the service, its current published fee policy (fees, citizen-charter time, required documents).
// Offices without a published policy are returned with policyVersion null; no values are inferred.
publicManagementRouter.get(
  "/services/:no/office-info",
  wrap(async (req, res) => {
    const no = z.coerce.number().int().min(1).max(47).parse(req.params.no);
    const service = (
      await pool.query(
        "SELECT service_no,name_bn,name_en,category FROM service_catalog WHERE service_no=$1",
        [no],
      )
    ).rows[0];
    if (!service) fail(404, "NOT_FOUND", "Service not found.");
    const allOffices = (
      await pool.query("SELECT * FROM public_service_office_info($1)", [no])
    ).rows.map(camelRow);
    // R13-GAPS: public_service_office_info() has no demo column; in
    // OFFICIAL mode drop demo-flagged offices here so a test office
    // never appears on a public service page.
    // CERT-FEE: an office not yet verified by the owner is never listed.
    const listed = new Set(
      (
        await pool.query(
          `SELECT slug FROM tenants WHERE status='ACTIVE' AND verification_status='VERIFIED'${
            process.env.ISSUANCE_MODE === "official" ? " AND demo=false" : ""
          }`,
        )
      ).rows.map((r: any) => r.slug as string),
    );
    const offices = allOffices.filter((o: any) => listed.has(o.slug));
    // R30 (2026-12-08): per-office rows — scope is explicit so /fees and
    // cards can label them against the cross-office aggregate.
    res.json({ service: camelRow(service), scope: "office" as const, offices });
  }),
);
// F-011: one aggregate fee/time summary per service across all ACTIVE
// offices — the single request the catalog cards need. Previously the
// client built this from /offices?pageSize=100 plus one detail request
// per office (11+ requests per page load, refired on every navigation);
// the aggregation now runs server-side in one query over the same
// published-policy rows the office detail endpoint reads, so the numbers
// cannot drift from the per-office view. Only offices with a published
// policy for the service contribute; services with none are absent
// (the cards then show the honest "not yet published" line).
// The aggregate spans tenants, so it reads through the SECURITY DEFINER
// function public_service_summaries() (migration 077, formerly Phase 4 071) — the app role is
// restricted by the tenant_scope RLS policy and a plain query here
// would see nothing.
publicManagementRouter.get(
  "/services/summaries",
  wrap(async (req, res) => {
    const rows = (
      await pool.query("SELECT * FROM public_service_summaries()")
    ).rows.map(camelRow);
    // R30 (2026-12-08): the aggregate is a CROSS-OFFICE range (scope is
    // explicit now, so /fees can label it against an office's own price),
    // and the range is the chairman SERVICE fee only — the payable total
    // adds the owner's platform-wide SYSTEM fee on top, from the same
    // resolver every other fee surface reads.
    const system = await resolvePlatformSystemFee(pool);
    const items = rows.map((r: any) => ({
      ...r,
      scope: "cross-office" as const,
      systemFeeBnMinor: system.bnMinor,
      systemFeeEnMinor: system.enMinor,
      systemFeeSource: system.source,
      totalFeeBnMinMinor: r.feeMinMinor + system.bnMinor,
      totalFeeBnMaxMinor: r.feeMaxMinor + system.bnMinor,
      totalFeeEnMinMinor: r.feeMinMinor + system.enMinor,
      totalFeeEnMaxMinor: r.feeMaxMinor + system.enMinor,
      totalFeeBilingualMinMinor: r.feeMinMinor + system.bnMinor + system.enMinor,
      totalFeeBilingualMaxMinor: r.feeMaxMinor + system.bnMinor + system.enMinor,
    }));
    res.json({ items, scope: "cross-office" as const });
  }),
);
publicManagementRouter.get(
  "/notices",
  wrap(async (req, res) => {
    const p = pageInput.parse(req.query),
      office = z
        .string()
        .max(50)
        .parse(req.query.office ?? "");
    const search = `%${escapeLike(
      z
        .string()
        .max(100)
        .parse(req.query.q ?? ""),
    )}%`;
    // R13-GAPS (integration fix): in OFFICIAL mode a demo-flagged office's
    // notices are not public either (its page and list entry are already
    // hidden). Notices with no office stay visible.
    const hiddenSlugs: string[] =
      process.env.ISSUANCE_MODE === "official"
        ? (
            await pool.query("SELECT slug FROM tenants WHERE demo=true")
          ).rows.map((r: { slug: string }) => r.slug)
        : [];
    const [rows, count] = await Promise.all([
      pool.query(
        "SELECT * FROM public_notices() WHERE ($1='' OR office_slug=$1) AND (office_slug IS NULL OR office_slug <> ALL($5::text[])) AND (title_bn ILIKE $4 OR title_en ILIKE $4 OR body_bn ILIKE $4 OR body_en ILIKE $4) ORDER BY created_at DESC,id LIMIT $2 OFFSET $3",
        [office, p.pageSize, (p.page - 1) * p.pageSize, search, hiddenSlugs],
      ),
      pool.query(
        "SELECT count(*)::int total FROM public_notices() WHERE ($1='' OR office_slug=$1) AND (office_slug IS NULL OR office_slug <> ALL($3::text[])) AND (title_bn ILIKE $2 OR title_en ILIKE $2 OR body_bn ILIKE $2 OR body_en ILIKE $2)",
        [office, search, hiddenSlugs],
      ),
    ]);
    res.json({
      items: rows.rows.map(camelRow),
      total: count.rows[0].total,
      ...p,
    });
  }),
);
function validateOptionalSignupIdentity(input: { nid?: string; birthReg?: string }) {
  const result: { nid?: string; birthReg?: string } = {};
  if (input.nid) {
    const normalized = normalizeIdentifier("nid", input.nid);
    if (!normalized)
      fieldFail(
        422,
        "IDENTIFIER_INVALID",
        "১০, ১৩ বা ১৭ সংখ্যার সঠিক NID নম্বর দিন। / Enter a 10, 13 or 17 digit NID number.",
        "nid",
      );
    result.nid = normalized;
  }
  if (input.birthReg) {
    const normalized = normalizeIdentifier("birth_reg", input.birthReg);
    if (!normalized)
      fieldFail(
        422,
        "IDENTIFIER_INVALID",
        "১৭ সংখ্যার সঠিক জন্ম নিবন্ধন নম্বর দিন। / Enter a 17-digit birth registration number.",
        "birthReg",
      );
    result.birthReg = normalized;
  }
  if ((result.nid || result.birthReg) && !citizenDataAvailable()) {
    fail(
      503,
      "CITIZEN_DATA_UNAVAILABLE",
      "Storing NID or birth registration numbers is not enabled on this server.",
    );
  }
  return result;
}

async function resolveDefaultSignupTenantId() {
  const slug = process.env.DEFAULT_SIGNUP_OFFICE_SLUG?.trim();
  if (!slug) return undefined;
  return (
    await pool.query(
      "SELECT id FROM tenants WHERE slug=$1 AND status='ACTIVE' AND verification_status='VERIFIED'",
      [slug],
    )
  ).rows[0]?.id as string | undefined;
}

async function validateShortSignupAvailability(short: z.infer<typeof shortSignupInput>) {
  const mobile = normalizeIdentifier("mobile", short.mobile);
  if (!mobile)
    fieldFail(
      422,
      "IDENTIFIER_INVALID",
      "০১ দিয়ে শুরু ১১ সংখ্যার মোবাইল নম্বর দিন। / Enter an 11-digit Bangladeshi mobile number starting with 01.",
      "mobile",
    );
  if (!short.email && !identifiersAvailable())
    fieldFail(
      422,
      "EMAIL_REQUIRED",
      "এই সার্ভারে শুধু মোবাইল দিয়ে সাইন ইন চালু নেই — একটি ইমেইল দিন। / Mobile sign-in is not configured on this server — please add an email.",
      "email",
    );
  const identity = validateOptionalSignupIdentity(short);
  if (short.photo) decodeUpload(short.photo);
  if (
    short.email &&
    (await pool.query("SELECT auth_email_taken($1) AS taken", [short.email])).rows[0]?.taken
  )
    emailTaken();
  const mobileDigest = identifierDigest("mobile", mobile);
  if (
    (
      await pool.query(
        "SELECT 1 FROM account_identifiers WHERE kind='mobile' AND digest=$1",
        [mobileDigest],
      )
    ).rowCount
  )
    mobileTaken();
  if (identity.nid || identity.birthReg) {
    const targetTenantId = short.tenantId ?? (await resolveDefaultSignupTenantId());
    if (targetTenantId) {
      await transaction(targetTenantId, async (db) => {
        if (identity.nid) {
          const dup = (
            await db.query(
              "SELECT 1 FROM citizens WHERE tenant_id=$1 AND nid_digest=$2",
              [targetTenantId, numberDigest(identity.nid, "nid")],
            )
          ).rowCount;
          if (dup)
            fieldFail(
              409,
              "CITIZEN_NUMBER_TAKEN",
              "এই অফিসে অন্য একজন নাগরিকের এই NID নম্বর আগে থেকেই আছে। / Another citizen in this office already has this NID number.",
              "nid",
            );
        }
        if (identity.birthReg) {
          const dup = (
            await db.query(
              "SELECT 1 FROM citizens WHERE tenant_id=$1 AND birth_reg_digest=$2",
              [targetTenantId, numberDigest(identity.birthReg, "birth_reg")],
            )
          ).rowCount;
          if (dup)
            fieldFail(
              409,
              "CITIZEN_NUMBER_TAKEN",
              "এই অফিসে অন্য একজন নাগরিকের এই জন্ম নিবন্ধন নম্বর আগে থেকেই আছে। / Another citizen in this office already has this birth registration number.",
              "birthReg",
            );
        }
      });
    }
  }
  return mobile;
}

publicManagementRouter.post(
  "/auth/signup/precheck",
  wrap(async (req, res) => {
    const short = shortSignupInput.parse(req.body);
    const mobile = await validateShortSignupAvailability(short);
    res.json({ ok: true, mobile });
  }),
);

publicManagementRouter.post(
  "/auth/signup",
  wrap(async (req, res) => {
    const full = () => z
      .object({
        email,
        password,
        displayName: z.string().min(2).max(120),
        tenantId: uuid.optional(),
        nameBn: z.string().min(2).max(120),
        nameEn: z.string().min(2).max(120),
        dateOfBirth: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .refine(
            (v) =>
              Number.isFinite(Date.parse(v)) &&
              new Date(v).toISOString().slice(0, 10) === v,
          )
          // QA-16: the browser blocked future dates but the API accepted them.
          .refine(
            (v) =>
              v <= new Date().toISOString().slice(0, 10) && v >= "1900-01-01",
            "জন্ম তারিখ আজকের বা তার আগের হতে হবে। / Date of birth must be today or earlier.",
          ),
        addressBn: z.string().min(4).max(500),
        addressEn: z.string().min(4).max(500),
        syntheticReference: z
          .string()
          .regex(/^REF-[A-Za-z0-9-]{3,50}$/)
          .optional(),
        geography: geographyInput.optional(),
        presentAddress: presentAddressInput.optional(),
        // Phase 2c: a mobile number is accepted only with a verified one-time code.
        mobile: z.string().min(1).max(40).optional(),
        otpToken: z.string().regex(/^[a-f0-9]{64}$/).optional(),
      })
      .strict()
      .refine((v) => (v.mobile === undefined) === (v.otpToken === undefined), {
        message: "A mobile number needs its verified code.",
      })
      .parse(req.body);
    // REG-UX Phase 1: the one-screen form sends { tenantId, name, mobile, password,
    // email?, photo? }. It is normalised into the same internal record the full
    // payload builds — one transaction, one audit event, one reference path.
    const isShort =
      !!req.body && typeof req.body === "object" && "name" in req.body && !("nameBn" in req.body);
    const short = isShort ? shortSignupInput.parse(req.body) : null;
    const d: SignupRecord = short
      ? {
          email: short.email,
          password: short.password,
          displayName: short.name,
          tenantId: short.tenantId,
          // The name lands in the column of the script it is written in; the other
          // script is collected at profile completion (never guessed here).
          nameBn: BENGALI_SCRIPT.test(short.name) ? short.name : null,
          nameEn: BENGALI_SCRIPT.test(short.name) ? null : short.name,
          dateOfBirth: null,
          addressBn: null,
          addressEn: null,
          mobile: short.mobile,
          otpToken: short.otpToken,
          photo: short.photo,
          nid: short.nid,
          birthReg: short.birthReg,
        }
      : full();
    const signupIdentity = validateOptionalSignupIdentity(d);
    const mobile = d.mobile ? normalizeIdentifier("mobile", d.mobile) : null;
    if (d.mobile && !mobile)
      fieldFail(
        422,
        "IDENTIFIER_INVALID",
        "০১ দিয়ে শুরু ১১ সংখ্যার মোবাইল নম্বর দিন। / Enter an 11-digit Bangladeshi mobile number starting with 01.",
        "mobile",
      );
    // OTP-first (owner decision, 2 Dec 2026): the short signup must carry a
    // verified one-time code for its mobile — no code, no account; a delivery
    // failure therefore never creates an account either. This supersedes
    // S-001's pending-mobile signup. Pending identifiers created before this
    // gate still verify via POST /auth/otp/verify-mobile. The full payload
    // already enforces the same rule (mobile ⟺ otpToken, above).
    if (short && !short.otpToken)
      fieldFail(
        422,
        "OTP_REQUIRED",
        "অ্যাকাউন্ট তৈরির আগে একটি কোড দিয়ে এই মোবাইল নম্বরটি যাচাই করুন। / Verify this mobile number with a code before creating the account.",
        "mobile",
      );
    // K2 (owner decision open; lean built: email optional). An account without an
    // email signs in with its mobile number, so that path needs the identifier secret.
    if (short && !short.email && !identifiersAvailable())
      fieldFail(
        422,
        "EMAIL_REQUIRED",
        "এই সার্ভারে শুধু মোবাইল দিয়ে সাইন ইন চালু নেই — একটি ইমেইল দিন। / Mobile sign-in is not configured on this server — please add an email.",
        "email",
      );
    const photoBytes = d.photo ? decodeUpload(d.photo) : null;
    // platform_users.email is UNIQUE NOT NULL: an email-less account gets an
    // internal address on the reserved .invalid domain — machine-only, never shown,
    // never mailed (sendEmail refuses it), replaced when the citizen adds an email.
    const accountEmail = d.email ?? placeholderEmail(randomUUID());
    // Phase X: when email delivery is configured, a verification token is created inside the
    // registration transaction and the message is sent only after it commits.
    const verification: { current: { token: string; email: string } | null } = { current: null };
    // Whether the mobile bound by this registration was OTP-verified
    // (always true when a mobile is present — both payload shapes require
    // the code; kept explicit for the response below).
    const mobileVerification: { current: boolean } = { current: false };
    // Home-office model (owner decision, 30 Nov 2026): registration never
    // asks for an office. The account's host office resolves server-side:
    // an explicit legacy tenantId, else the office serving the claimed
    // permanent-address union, else the configured default office. An
    // uncovered union no longer refuses registration — the account is
    // hosted at the default office, the profile stays functional, and the
    // coverage gate at application time decides service access. The
    // attempt is still captured for the owner's demand list.
    const explicitTenantId = d.tenantId;
    const uncoveredSignup: { current: boolean } = { current: false };
    if (!d.tenantId && d.geography?.unionCode) {
      const resolved = await resolveOfficeForGeography(pool, d.geography);
      if (resolved) d.tenantId = resolved.id;
      else uncoveredSignup.current = true;
    }
    if (!d.tenantId) {
      d.tenantId = await resolveDefaultSignupTenantId();
    }
    if (!d.tenantId) fail(404, "NOT_FOUND", "Active office not found.");
    const tenantId = d.tenantId;
    try {
      await transaction(tenantId, async (db) => {
      const office = (
        await db.query(
          // CERT-FEE: citizens sign up only at an owner-verified office.
          "SELECT * FROM tenants WHERE id=$1 AND status='ACTIVE' AND verification_status='VERIFIED' FOR SHARE",
          [tenantId],
        )
      ).rows[0];
      if (!office) fail(404, "NOT_FOUND", "Active office not found.");
      // R13-GAPS (integration fix): in OFFICIAL mode a demo-flagged office is a
      // test office that citizens must not sign up at. The public list already
      // hides it; a direct POST with its tenantId is refused the same way.
      if (process.env.ISSUANCE_MODE === "official" && office.demo)
        fail(404, "NOT_FOUND", "Active office not found.");
      // REG-UX §2.2/§3.5: the short form makes no area claim — the citizen's area is
      // the chosen office's own (division…union; the ward is a deferred profile item).
      // Jurisdiction holds by construction and UNION_NOT_LISTED cannot arise.
      if (short && office.division_code)
        d.geography = {
          divisionCode: office.division_code,
          districtCode: office.district_code,
          upazilaCode: office.upazila_code,
          ...(office.union_code ? { unionCode: office.union_code } : {}),
        };
      else if (office.division_code && !d.geography)
        fail(
          400,
          "GEOGRAPHY_REQUIRED",
          "Select an address hierarchy for this participating office.",
        );
      if (d.geography && !short) {
        await validateGeography(db, d.geography, "citizen");
        // Home-office model: jurisdiction binds only an explicit legacy
        // tenantId. A resolved host serves the claimed union by
        // construction; a default host may hold a citizen whose union is
        // not covered yet — service access is decided by the coverage
        // gate at application time, not by refusing registration.
        if (explicitTenantId) validateOfficeJurisdiction(office, d.geography);
        // Demand list: an uncovered claimed union is captured for the
        // owner after the (successful) registration.
        if (
          d.geography.unionCode &&
          !(await resolveOfficeForGeography(db, d.geography))
        )
          uncoveredSignup.current = true;
      }
      // REG-UX §4.1: a taken email is named, with the remedy, at the email field
      // (the generic DUPLICATE message named neither the field nor a way out).
      if (
        d.email &&
        (await db.query("SELECT auth_email_taken($1) AS taken", [d.email])).rows[0].taken
      )
        emailTaken();
      const shortMobileDigest = short && mobile ? identifierDigest("mobile", mobile) : null;
      if (
        shortMobileDigest &&
        (await db.query("SELECT 1 FROM account_identifiers WHERE kind='mobile' AND digest=$1", [shortMobileDigest])).rowCount
      )
        mobileTaken();
      // A-013 (migration 083): declare the new account's id, then act as it.
      const newUserId = randomUUID();
      await declareNewUser(db, newUserId);
      const user = (
        await db.query(
          "INSERT INTO platform_users(id,email,display_name,password_hash) VALUES($4,$1,$2,$3) RETURNING id",
          [accountEmail, d.displayName, hashPassword(d.password), newUserId],
        )
      ).rows[0];
      await db.query(
        "INSERT INTO staff_memberships(user_id,tenant_id,role) VALUES($1,$2,'citizen')",
        [user.id, tenantId],
      );
      // CERTNO-01: self-registration mints the new 16-digit public reference when the
      // caller did not supply one (Asia/Dhaka registration date + 8 random digits,
      // uniqueness-checked). Caller-supplied REF-… references and previously issued
      // references are unchanged.
      const citizenId = randomUUID();
      const syntheticReference =
        d.syntheticReference ??
        (await mintReference(citizenReferenceExists(db, tenantId)));
      await db.query(
        "INSERT INTO citizens(id,tenant_id,user_id,full_name_bn,full_name_en,date_of_birth,address_bn,address_en,synthetic_reference,division_code,district_code,upazila_code,union_code,ward_code,present_same_as_permanent,present_address_bn,present_address_en,present_division_code,present_district_code,present_upazila_code,present_union_code,present_ward_code) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)",
        [
          citizenId,
          tenantId,
          user.id,
          d.nameBn,
          d.nameEn,
          d.dateOfBirth,
          d.addressBn,
          d.addressEn,
          syntheticReference,
          ...geographyValues(d.geography),
          ...(await presentAddressValues(db, d.presentAddress)),
        ],
      );
      if (short) {
        // OTP-first: the short form's mobile is the citizen's contact number
        // and the sign-in identifier, and it is TRUSTED only because a
        // one-time code proved it — the gate above refuses a short signup
        // without an otpToken, so here the code is always consumed and the
        // identifier verified at once. A provider outage can therefore
        // never mark a mobile verified, and never creates an account.
        const identityCols =
          signupIdentity.nid || signupIdentity.birthReg
            ? citizenDetailColumns(
                {
                  ...(signupIdentity.nid ? { nid: signupIdentity.nid } : {}),
                  ...(signupIdentity.birthReg ? { birthReg: signupIdentity.birthReg } : {}),
                },
                tenantId,
              )
            : {};
        const identityNames = Object.keys(identityCols);
        if (identityNames.length) {
          await db.query("SAVEPOINT signup_identity");
          try {
            const setSql = identityNames.map((col, idx) => `${col}=$${idx + 3}`).join(",");
            await db.query(
              `UPDATE citizens SET ${setSql} WHERE tenant_id=$1 AND id=$2`,
              [tenantId, citizenId, ...identityNames.map((col) => identityCols[col])],
            );
            await db.query("RELEASE SAVEPOINT signup_identity");
          } catch (err) {
            await db.query("ROLLBACK TO SAVEPOINT signup_identity");
            duplicateNumberError(err);
          }
        }
        await db.query(
          "UPDATE citizens SET contact_mobile=$3, photo=$4, photo_mime=$5, photo_updated_at=CASE WHEN $4::bytea IS NULL THEN NULL ELSE now() END WHERE tenant_id=$1 AND id=$2",
          [tenantId, citizenId, mobile, photoBytes, photoBytes ? d.photo!.mimeType : null],
        );
        if (shortMobileDigest) {
          await consumeSignupOtp(db, d.otpToken!, mobile!);
          await db.query(
            "INSERT INTO account_identifiers(user_id,kind,digest,hint,self_declared,verified_at) VALUES($1,'mobile',$2,$3,false,clock_timestamp())",
            [user.id, shortMobileDigest, identifierHint("mobile", mobile!)],
          );
          mobileVerification.current = true;
        }
      } else if (mobile) {
        const digestValue = identifierDigest("mobile", mobile);
        if ((await db.query("SELECT 1 FROM account_identifiers WHERE kind='mobile' AND digest=$1", [digestValue])).rowCount)
          mobileTaken();
        await consumeSignupOtp(db, d.otpToken!, mobile);
        await db.query(
          "INSERT INTO account_identifiers(user_id,kind,digest,hint,verified_at) VALUES($1,'mobile',$2,$3,clock_timestamp())",
          [user.id, digestValue, identifierHint("mobile", mobile)],
        );
        mobileVerification.current = true;
      }
      if (emailAvailable() && d.email) {
        const issued = await issueEmailVerificationToken(db, tenantId, user.id, d.email);
        verification.current = { token: issued.token, email: d.email };
      }
      await audit(db, tenantId, user.id, "DEMO_SELF_REGISTRATION", user.id);
      });
    } catch (error: any) {
      // Backstop for a concurrent signup with the same email (the pre-check runs
      // first; this keeps the race from surfacing as the generic DUPLICATE).
      if (error?.code === "23505" && error?.constraint === "platform_users_email_key")
        emailTaken();
      throw error;
    }
    // Demand list (§3.6, owner-approved 18 Nov 08:01): a signup whose union
    // is not covered yet is captured for the owner — the account was still
    // created (home-office model), so the capture now follows success, in
    // the failure-isolated write of demand.ts.
    if (uncoveredSignup.current && d.geography?.unionCode)
      await recordRegistrationDemand({
        nameBn: d.nameBn ?? d.displayName,
        nameEn: d.nameEn ?? d.displayName,
        phone: mobile,
        geography: d.geography,
      });
    // Verification never gates the account: it is reported honestly as sent, failed or
    // unavailable (no mail provider configured), and sign-in works in every case.
    let emailVerification: "sent" | "failed" | "unavailable" = "unavailable";
    if (verification.current)
      emailVerification = (await sendEmailVerificationMessage(verification.current.email, verification.current.token))
        ? "sent"
        : "failed";
    res.status(201).json({
      registered: true,
      // OTP-first: a mobile that reaches this response was verified by its
      // code during registration, so mobile sign-in works at once.
      mobileVerified: mobile ? mobileVerification.current : null,
      mobileVerification: mobile
        ? mobileVerification.current
          ? "verified"
          : "pending"
        : null,
      // BUNDLE06-R5 D1: demo wording is internal vocabulary — in OFFICIAL
      // mode citizens must never see "SYNTHETIC_DEMO" in an API response.
      // The citizens.verification_state column keeps its stored value; only
      // this citizen-facing response label changes with the issuance mode.
      verificationState:
        process.env.ISSUANCE_MODE === "official"
          ? "UNVERIFIED"
          : "SYNTHETIC_DEMO",
      geography: d.geography ?? null,
      emailVerification,
    });
  }),
);
managementRouter.post(
  "/auth/password",
  accountActionLimiter,
  wrap(async (req, res) => {
    const a = role(req, [
      "owner",
      "admin",
      "staff",
      "reviewer",
      "approver",
      "finance",
      "citizen",
    ]);
    const d = z
      .object({
        currentPassword: z.string().min(1).max(200),
        newPassword: password,
      })
      .strict()
      .parse(req.body);
    const revoked = await accountTransaction(a, async (db, user) => {
      if (!checkPassword(d.currentPassword, user.password_hash))
        fail(422, "PASSWORD_MISMATCH", "Current password is incorrect.");
      await db.query("UPDATE platform_users SET password_hash=$2 WHERE id=$1", [
        a.userId,
        hashPassword(d.newPassword),
      ]);
      const expired = await db.query(
        "UPDATE sessions SET expires_at=clock_timestamp() WHERE user_id=$1 AND csrf_token<>$2 AND expires_at>clock_timestamp()",
        [a.userId, a.csrfTokenHash ?? a.csrfToken],
      );
      await consumeAccountRecoveryLinks(db, a.userId);
      await accountAudit(db, a, "PASSWORD_CHANGED", expired.rowCount ?? 0);
      return expired.rowCount ?? 0;
    });
    logOwnerAccountAction(a, "PASSWORD_CHANGED", revoked);
    // S-014: the durable owner audit stream, alongside the stdout line.
    if (!a.tenantId)
      await logOwnerPlatformEvent({
        actorId: a.userId,
        actorRole: a.role,
        action: "OWNER_PASSWORD_CHANGED",
        metadata: { revokedSessions: revoked },
      });
    res.json({ changed: true });
  }),
);
managementRouter.get(
  "/auth/sessions",
  wrap(async (req, res) => {
    const a = req.auth!;
    const summary = await accountTransaction(a, async (db, user) => {
      const rows = (
        await db.query(
          `SELECT s.csrf_token=$2 AS current,s.expires_at FROM sessions s
         WHERE s.user_id=$1 AND s.expires_at>clock_timestamp() AND (
           (s.tenant_id IS NULL AND $3::text='owner') OR EXISTS (
             SELECT 1 FROM staff_memberships m JOIN tenants t ON t.id=m.tenant_id
             WHERE m.user_id=s.user_id AND m.tenant_id=s.tenant_id AND m.active AND t.status='ACTIVE'))`,
          [a.userId, a.csrfTokenHash ?? a.csrfToken, user.platform_role],
        )
      ).rows;
      const current = rows.find((row) => row.current);
      if (!current)
        fail(
          401,
          "SESSION_INACTIVE",
          "This session or tenant membership is inactive.",
        );
      return {
        activeSessions: rows.length,
        otherSessions: rows.filter((row) => !row.current).length,
        currentSessionExpiresAt: current.expires_at,
      };
    });
    res.json(summary);
  }),
);
managementRouter.post(
  "/auth/sessions/revoke-others",
  accountActionLimiter,
  wrap(async (req, res) => {
    const a = req.auth!;
    const d = z
      .object({ currentPassword: z.string().min(1).max(200) })
      .strict()
      .parse(req.body);
    const revoked = await accountTransaction(a, async (db, user) => {
      if (!checkPassword(d.currentPassword, user.password_hash))
        fail(422, "PASSWORD_MISMATCH", "Current password is incorrect.");
      const result = await db.query(
        "UPDATE sessions SET expires_at=clock_timestamp() WHERE user_id=$1 AND csrf_token<>$2 AND expires_at>clock_timestamp()",
        [a.userId, a.csrfTokenHash ?? a.csrfToken],
      );
      await invalidateMfaChallenges(db, a.userId);
      await accountAudit(db, a, "OTHER_SESSIONS_REVOKED", result.rowCount ?? 0);
      return result.rowCount ?? 0;
    });
    logOwnerAccountAction(a, "OTHER_SESSIONS_REVOKED", revoked);
    // S-014: the durable owner audit stream, alongside the stdout line.
    if (!a.tenantId)
      await logOwnerPlatformEvent({
        actorId: a.userId,
        actorRole: a.role,
        action: "OWNER_SESSIONS_REVOKED",
        metadata: { revokedSessions: revoked },
      });
    res.json({ revoked, remainingSessions: 1 });
  }),
);
/** S-005: list the caller's own active sessions with their public ids, so
 * one session can be revoked without touching the others. GET
 * /auth/sessions keeps its pinned summary shape (see
 * account-security.test.ts); the list lives here instead of growing it.
 * The csrf_token is never returned — the public id is the only identifier
 * a client needs. */
managementRouter.get(
  "/auth/sessions/list",
  wrap(async (req, res) => {
    const a = req.auth!;
    const sessions = await accountTransaction(a, async (db, user) =>
      listSessions(db, a.userId, a.csrfTokenHash ?? a.csrfToken, user.platform_role),
    );
    res.json({ sessions });
  }),
);
/** S-005: revoke exactly one of the caller's own sessions, identified by
 * its public id from GET /auth/sessions/list. Requires the current
 * password (same reauthentication as revoke-others). The caller's own
 * current session is refused with SESSION_CURRENT (409) — sign-out ends
 * it; a session that is not the caller's, or already expired, is
 * SESSION_NOT_FOUND (404). */
managementRouter.post(
  "/auth/sessions/revoke",
  accountActionLimiter,
  wrap(async (req, res) => {
    const a = req.auth!;
    const d = z
      .object({
        sessionId: uuid,
        currentPassword: z.string().min(1).max(200),
      })
      .strict()
      .parse(req.body);
    const result = await accountTransaction(a, async (db, user) => {
      if (!checkPassword(d.currentPassword, user.password_hash))
        fail(422, "PASSWORD_MISMATCH", "Current password is incorrect.");
      const revoked = await revokeSession(
        db,
        a.userId,
        d.sessionId,
        a.csrfTokenHash ?? a.csrfToken,
      );
      if (revoked.reason === "NOT_FOUND")
        fail(404, "SESSION_NOT_FOUND", "Session not found.");
      if (revoked.reason === "CURRENT")
        fail(
          409,
          "SESSION_CURRENT",
          "The current session cannot be revoked here. Sign out to end it.",
        );
      await invalidateMfaChallenges(db, a.userId);
      await securityAudit(db, a.userId, "SESSION_REVOKED", {
        revokedSessions: 1,
        sessionId: d.sessionId,
      });
      if (a.tenantId) {
        await db.query("SELECT set_config('astra.tenant_id',$1,true)", [
          a.tenantId,
        ]);
        await audit(db, a.tenantId, a.userId, "SESSION_REVOKED", a.userId, {
          revokedSessions: 1,
          sessionId: d.sessionId,
        });
      }
      const remaining = (
        await db.query(
          "SELECT count(*)::int n FROM sessions WHERE user_id=$1 AND expires_at>clock_timestamp()",
          [a.userId],
        )
      ).rows[0].n;
      return { revoked: 1, remainingSessions: remaining };
    });
    logOwnerAccountAction(a, "SESSION_REVOKED", result.revoked);
    // S-014: the durable owner audit stream, alongside the stdout line.
    if (!a.tenantId)
      await logOwnerPlatformEvent({
        actorId: a.userId,
        actorRole: a.role,
        action: "OWNER_SESSION_REVOKED",
        metadata: { sessionId: d.sessionId, revokedSessions: 1 },
      });
    res.json(result);
  }),
);
/** Phase 2a: office posts this office may assign, with the role each one grants. */
managementRouter.get(
  "/admin/account-types",
  wrap(async (req, res) => {
    const a = role(req, ["admin"]);
    const items = await transaction(a.tenantId!, async (db) =>
      (
        await db.query(
          `SELECT t.code,t.name_bn,t.name_en,t.role,t.status,t.office_types,
                  (o.office_type = ANY(t.office_types)) AS available
             FROM account_types t CROSS JOIN (SELECT office_type FROM tenants WHERE id=$1) o
            ORDER BY t.sort_order`,
          [a.tenantId],
        )
      ).rows.map(camelRow),
    );
    res.json({ items });
  }),
);
async function accountTypeFor(
  db: { query: (q: string, v?: unknown[]) => Promise<any> },
  code: string,
  tenantId: string,
) {
  const t = (
    await db.query(
      "SELECT t.*, (SELECT office_type FROM tenants WHERE id=$2) AS office_type FROM account_types t WHERE t.code=$1",
      [code, tenantId],
    )
  ).rows[0];
  if (!t) fail(422, "ACCOUNT_TYPE_UNKNOWN", "Choose a listed account type.");
  if (!t.office_types.includes(t.office_type))
    fail(
      422,
      "ACCOUNT_TYPE_OFFICE_MISMATCH",
      "This post does not exist in this kind of office.",
    );
  return t as { code: string; role: string };
}
const accountTypeCode = z.string().regex(/^[a-z][a-z0-9_]{2,39}$/);
managementRouter.get(
  "/admin/users",
  wrap(async (req, res) => {
    const a = role(req, ["admin"]);
    const rows = await transaction(a.tenantId!, async (db) => {
      const users = (
        await db.query(
          "SELECT u.id,u.email,u.display_name,m.role,m.active,m.account_type,t.name_bn account_type_bn,t.name_en account_type_en FROM staff_memberships m JOIN platform_users u ON u.id=m.user_id LEFT JOIN account_types t ON t.code=m.account_type WHERE m.tenant_id=$1 ORDER BY u.display_name",
          [a.tenantId],
        )
      ).rows;
      // CH-008: MFA posture per user, so the office admin can see which
      // approvers still need to enroll before APPROVER_MFA_REQUIRED is
      // switched on. account_mfa is account-scoped by forced RLS, so each
      // user's row is only visible after scoping to that user — the same
      // pattern recoveryEligible uses for a single target account.
      for (const u of users) {
        await accountScope(db, u.id);
        u.mfa_enabled =
          (
            await db.query(
              "SELECT 1 FROM account_mfa WHERE user_id=$1 AND enabled_at IS NOT NULL",
              [u.id],
            )
          ).rowCount! > 0;
      }
      return users.map((u) => ({ ...camelRow(u), self: u.id === a.userId }));
    });
    res.json({ items: rows });
  }),
);
managementRouter.post(
  "/admin/users",
  wrap(async (req, res) => {
    const a = role(req, ["admin"]),
      d = z
        .object({
          email,
          displayName: z.string().min(2).max(120),
          password,
          role: roleInput.optional(),
          accountType: accountTypeCode.optional(),
        })
        .strict()
        // Either an office post (which fixes the role) or a role chosen directly, as before.
        .refine((v) => (v.role === undefined) !== (v.accountType === undefined), {
          message: "Provide either accountType or role.",
        })
        .parse(req.body);
    const item = await transaction(a.tenantId!, async (db) => {
      const type = d.accountType
        ? await accountTypeFor(db, d.accountType, a.tenantId!)
        : null;
      const membershipRole = type ? type.role : d.role!;
      const newUserId = randomUUID();
      await declareNewUser(db, newUserId);
      const u = (
        await db.query(
          "INSERT INTO platform_users(id,email,display_name,password_hash) VALUES($4,$1,$2,$3) RETURNING id,email,display_name",
          [d.email, d.displayName, hashPassword(d.password), newUserId],
        )
      ).rows[0];
      await db.query(
        "INSERT INTO staff_memberships(user_id,tenant_id,role,account_type) VALUES($1,$2,$3,$4)",
        [u.id, a.tenantId, membershipRole, type?.code ?? null],
      );
      await audit(db, a.tenantId!, a.userId, "MEMBERSHIP_CREATED", u.id, {
        role: membershipRole,
        ...(type ? { accountType: type.code } : {}),
      });
      return {
        ...camelRow(u),
        role: membershipRole,
        accountType: type?.code ?? null,
        active: true,
      };
    });
    res.status(201).json(item);
  }),
);
managementRouter.patch(
  "/admin/users/:id",
  wrap(async (req, res) => {
    const a = role(req, ["admin"]),
      id = uuid.parse(req.params.id),
      d = z
        .object({
          role: roleInput.optional(),
          accountType: accountTypeCode.optional(),
          active: z.boolean().optional(),
        })
        .strict()
        .refine((v) => Object.keys(v).length > 0)
        .refine((v) => !(v.role && v.accountType), {
          message: "Provide either accountType or role, not both.",
        })
        .parse(req.body);
    const effectiveRole = d.accountType
      ? (
          await transaction(a.tenantId!, (db) =>
            accountTypeFor(db, d.accountType!, a.tenantId!),
          )
        ).role
      : d.role;
    if (
      id === a.userId &&
      ((effectiveRole && effectiveRole !== "admin") || d.active === false)
    )
      fail(
        422,
        "SELF_ADMIN_CHANGE",
        "Another administrator must change your administrative membership.",
      );
    const item = await transaction(a.tenantId!, async (db) => {
      const r = (
        await db.query(
          // A direct role change drops the post; choosing a post sets its role.
          `UPDATE staff_memberships SET role=coalesce($3,role),active=coalesce($4,active),
             account_type=CASE WHEN $5::text IS NOT NULL THEN $5 WHEN $3::text IS NOT NULL THEN NULL ELSE account_type END
           WHERE tenant_id=$1 AND user_id=$2 RETURNING user_id,role,active,account_type`,
          [a.tenantId, id, effectiveRole, d.active, d.accountType ?? null],
        )
      ).rows[0];
      if (!r) fail(404, "NOT_FOUND", "Membership not found.");
      await audit(db, a.tenantId!, a.userId, "MEMBERSHIP_UPDATED", id, d);
      return camelRow(r);
    });
    invalidateAiGroundingIndex("office_updated");
    res.json(item);
  }),
);
managementRouter.get(
  "/admin/authorizations",
  wrap(async (req, res) => {
    const a = role(req, ["admin"]);
    res.json({
      items: await transaction(a.tenantId!, async (db) =>
        (
          await db.query(
            "SELECT * FROM approval_authorizations ORDER BY user_id,service_no",
          )
        ).rows.map(camelRow),
      ),
    });
  }),
);
managementRouter.put(
  "/admin/authorizations/:userId/:serviceNo",
  wrap(async (req, res) => {
    const a = role(req, ["admin"]),
      id = uuid.parse(req.params.userId),
      no = z.coerce.number().int().min(1).max(47).parse(req.params.serviceNo),
      d = z
        .object({
          active: z.boolean(),
          authorityNote: z.string().trim().min(12).max(500),
        })
        .strict()
        .parse(req.body);
    const item = await transaction(a.tenantId!, async (db) => {
      if (
        !(
          await db.query(
            "SELECT 1 FROM staff_memberships WHERE tenant_id=$1 AND user_id=$2 AND active AND role='approver'",
            [a.tenantId, id],
          )
        ).rowCount
      )
        fail(
          422,
          "APPROVER_REQUIRED",
          "Select an active approver in this office.",
        );
      const r = (
        await db.query(
          "INSERT INTO approval_authorizations(tenant_id,user_id,service_no,active,authority_note) VALUES($1,$2,$3,$4,$5) ON CONFLICT(tenant_id,user_id,service_no) DO UPDATE SET active=excluded.active,authority_note=excluded.authority_note RETURNING *",
          [a.tenantId, id, no, d.active, d.authorityNote],
        )
      ).rows[0];
      await audit(
        db,
        a.tenantId!,
        a.userId,
        "DEMO_APPROVAL_GRANT_UPDATED",
        id,
        { serviceNo: no, active: d.active },
      );
      return camelRow(r);
    });
    invalidateAiGroundingIndex("office_updated");
    res.json(item);
  }),
);
managementRouter.get(
  "/admin/services",
  wrap(async (req, res) => {
    const a = role(req, ["admin", "approver"]);
    res.json({
      items: await transaction(a.tenantId!, async (db) => {
        if (!(await canManageOrderPolicies(db, a)))
          fail(403, "ROLE_DENIED", "This role is not permitted.");
        return (
          await db.query(
            "SELECT c.*,s.name_bn,s.name_en FROM tenant_service_configuration c JOIN service_catalog s USING(service_no) ORDER BY service_no",
          )
        ).rows.map(camelRow);
      }),
    });
  }),
);
managementRouter.patch(
  "/admin/services/:no",
  wrap(async (req, res) => {
    const a = role(req, ["admin"]),
      no = z.coerce.number().int().min(1).max(47).parse(req.params.no),
      d = z
        .object({
          enabled: z.boolean().optional(),
          creditCost: z.number().int().min(1).max(10000).optional(),
        })
        .strict()
        .refine((v) => Object.keys(v).length > 0)
        .parse(req.body);
    const r = await transaction(a.tenantId!, async (db) => {
      const r = (
        await db.query(
          "UPDATE tenant_service_configuration SET enabled=coalesce($3,enabled),credit_cost=coalesce($4,credit_cost) WHERE tenant_id=$1 AND service_no=$2 RETURNING *",
          [a.tenantId, no, d.enabled, d.creditCost],
        )
      ).rows[0];
      if (!r) fail(404, "NOT_FOUND", "Service setting not found.");
      await audit(
        db,
        a.tenantId!,
        a.userId,
        "SERVICE_CONFIGURATION_UPDATED",
        String(no),
        d,
      );
      return camelRow(r);
    });
    res.json(r);
  }),
);
const noticeInput = z.object({
  titleBn: z.string().min(2).max(180),
  titleEn: z.string().min(2).max(180),
  bodyBn: z.string().min(2).max(5000),
  bodyEn: z.string().min(2).max(5000),
  published: z.boolean(),
});
managementRouter.get(
  "/admin/notices",
  wrap(async (req, res) => {
    const a = role(req, ["admin"]);
    res.json({
      items: await transaction(a.tenantId!, async (db) =>
        (
          await db.query("SELECT * FROM notices ORDER BY created_at DESC")
        ).rows.map(camelRow),
      ),
    });
  }),
);
managementRouter.post(
  "/admin/notices",
  wrap(async (req, res) => {
    const a = role(req, ["admin"]),
      d = noticeInput.strict().parse(req.body);
    const item = await transaction(a.tenantId!, async (db) => {
      const r = (
        await db.query(
          "INSERT INTO notices(tenant_id,title_bn,title_en,body_bn,body_en,published,created_by) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *",
          [
            a.tenantId,
            d.titleBn,
            d.titleEn,
            d.bodyBn,
            d.bodyEn,
            d.published,
            a.userId,
          ],
        )
      ).rows[0];
      await audit(db, a.tenantId!, a.userId, "NOTICE_CREATED", r.id);
      return camelRow(r);
    });
    res.status(201).json(item);
  }),
);
managementRouter.patch(
  "/admin/notices/:id",
  wrap(async (req, res) => {
    const a = role(req, ["admin"]),
      id = uuid.parse(req.params.id),
      d = noticeInput
        .partial()
        .strict()
        .refine((v) => Object.keys(v).length > 0)
        .parse(req.body);
    const item = await transaction(a.tenantId!, async (db) => {
      const r = (
        await db.query(
          "UPDATE notices SET title_bn=coalesce($2,title_bn),title_en=coalesce($3,title_en),body_bn=coalesce($4,body_bn),body_en=coalesce($5,body_en),published=coalesce($6,published),updated_at=now() WHERE id=$1 RETURNING *",
          [id, d.titleBn, d.titleEn, d.bodyBn, d.bodyEn, d.published],
        )
      ).rows[0];
      if (!r) fail(404, "NOT_FOUND", "Notice not found.");
      await audit(db, a.tenantId!, a.userId, "NOTICE_UPDATED", id);
      return camelRow(r);
    });
    invalidateAiGroundingIndex("office_updated");
    res.json(item);
  }),
);
/**
 * The records every new office needs, shared by the owner's onboarding
 * (POST /owner/tenants) and CERT-FEE self-service setup
 * (POST /public/offices/self-register): the tenant row, its first admin
 * account and membership, the credit wallet, an EXPIRED subscription and
 * every catalog service configured. A self-registered office starts PENDING
 * verification on PER_CERTIFICATE billing; an owner-onboarded office is
 * VERIFIED by construction (the owner created it) and keeps the existing
 * SUBMIT_CREDIT billing.
 */
async function insertOfficeRecords(
  db: import("./db.js").DB,
  id: string,
  d: {
    slug: string;
    nameBn: string;
    nameEn: string;
    officeType: "UNION" | "MUNICIPALITY" | "CITY_CORPORATION";
    division?: string;
    district?: string;
    upazila?: string;
    geography?: any;
    adminEmail: string;
    adminName: string;
    adminPassword: string;
  },
  opts: { selfRegistered: boolean },
) {
  const names = d.geography
    ? await validateGeography(db, d.geography, d.officeType)
    : d;
  if (!names.division || !names.district || !names.upazila)
    fail(
      400,
      "GEOGRAPHY_REQUIRED",
      "Select office geography or provide all legacy location names.",
    );
  if (
    opts.selfRegistered &&
    (await db.query("SELECT auth_email_taken($1) AS taken", [d.adminEmail.toLowerCase()])).rows[0].taken
  )
    emailTaken();
  const t = (
    await db.query(
      "INSERT INTO tenants(id,slug,name_bn,name_en,division,district,upazila,office_type,division_code,district_code,upazila_code,union_code,ward_code,demo,verification_status,self_registered,billing_mode,verified_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,false,$14,$15,$16,CASE WHEN $15 THEN NULL ELSE now() END) RETURNING *",
      [
        id,
        d.slug,
        d.nameBn,
        d.nameEn,
        names.division,
        names.district,
        names.upazila,
        d.officeType,
        ...geographyValues(d.geography),
        opts.selfRegistered ? "PENDING" : "VERIFIED",
        opts.selfRegistered,
        opts.selfRegistered ? "PER_CERTIFICATE" : "SUBMIT_CREDIT",
      ],
    )
  ).rows[0];
  const newUserId = randomUUID();
  await declareNewUser(db, newUserId);
  const u = (
    await db.query(
      "INSERT INTO platform_users(id,email,display_name,password_hash) VALUES($4,$1,$2,$3) RETURNING id",
      [d.adminEmail, d.adminName, hashPassword(d.adminPassword), newUserId],
    )
  ).rows[0];
  await db.query(
    "INSERT INTO staff_memberships(user_id,tenant_id,role) VALUES($1,$2,'admin')",
    [u.id, id],
  );
  await db.query("INSERT INTO tenant_wallets(tenant_id) VALUES($1)", [id]);
  await db.query(
    "INSERT INTO tenant_subscriptions(tenant_id,plan_id,valid_until,status,plan_duration_days,plan_grant_credits,plan_allowance_limit) SELECT $1,id,now(),'EXPIRED',duration_days,grant_credits,monthly_allowance_limit FROM subscription_plans WHERE id='standard-monthly'",
    [id],
  );
  await db.query(
    "INSERT INTO tenant_service_configuration(tenant_id,service_no) SELECT $1,service_no FROM service_catalog",
    [id],
  );
  return { ...t, adminUserId: u.id as string };
}

/** CERT-FEE: a readable, unique office address derived from the English name. */
function selfServiceSlug(nameEn: string) {
  const base =
    nameEn
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 36) || "office";
  const lead = /^[a-z]/.test(base) ? base : `u-${base}`;
  return `${lead}-${randomUUID().replace(/-/g, "").slice(0, 6)}`;
}

const selfRegisterLimiter = createRateLimiter({ limit: 3, windowMs: 60 * 60_000 });
/**
 * CERT-FEE: a union office opens itself on the platform. Its admin can sign
 * in and set the office up at once; the office stays hidden from the public
 * directory and cannot issue a certificate until the platform owner verifies
 * it (POST /owner/tenants/:id/verification, certificate-fees.ts).
 */
publicManagementRouter.post(
  "/public/offices/self-register",
  selfRegisterLimiter,
  wrap(async (req, res) => {
    const d = officeInput
      .omit({ slug: true, division: true, district: true, upazila: true })
      .extend({
        geography: geographyInput,
        adminEmail: email,
        adminName: z.string().trim().min(2).max(120),
        adminPassword: password,
        acceptTerms: z.literal(true),
      })
      .strict()
      .parse(req.body);
    const id = randomUUID();
    const created = await transaction(id, async (db) => {
      const t = await insertOfficeRecords(
        db,
        id,
        { ...d, slug: selfServiceSlug(d.nameEn) },
        { selfRegistered: true },
      );
      await audit(db, id, t.adminUserId, "TENANT_SELF_REGISTERED", id, {
        officeType: d.officeType,
      });
      return t;
    });
    await logOwnerPlatformEvent({
      actorId: created.adminUserId,
      actorRole: "admin",
      action: "TENANT_SELF_REGISTERED",
      metadata: { tenantId: id, slug: created.slug },
    });
    res.status(201).json({
      id,
      slug: created.slug,
      verificationStatus: created.verification_status,
      billingMode: created.billing_mode,
    });
  }),
);

managementRouter.post(
  "/owner/tenants",
  wrap(async (req, res) => {
    const a = role(req, ["owner"]),
      d = officeInput
        .extend({
          adminEmail: email,
          adminName: z.string().min(2).max(120),
          adminPassword: password,
          // Phase 3A: office creation is the owner's approval moment (there is
          // no pending-office queue), so the owner may activate the new
          // office's subscription in the same step instead of leaving it
          // EXPIRED for a second action.
          activateSubscription: z
            .object({
              planId: z.string().min(1).max(50).optional(),
              days: z.number().int().min(1).max(3650).optional(),
              grantCredits: z.boolean().optional(),
            })
            .strict()
            .optional(),
        })
        .strict()
        .parse(req.body),
      id = randomUUID();
    const item = await transaction(id, async (db) => {
      const t = await insertOfficeRecords(db, id, d, { selfRegistered: false });
      if (d.activateSubscription)
        await applySubscriptionAction(db, id, a.userId, {
          action: "activate",
          planId: d.activateSubscription.planId,
          days: d.activateSubscription.days,
          grantCredits: d.activateSubscription.grantCredits,
          reason: "Subscription activated on office approval",
        });
      await audit(db, id, a.userId, "TENANT_CREATED", id, { demo: false });
      return officeRow(t);
    });
    // S-014: the durable owner audit stream. The tenant-scoped audit row
    // above lives inside the new tenant; the platform row is the record
    // that survives even if the tenant is later removed.
    await logOwnerPlatformEvent({
      actorId: a.userId,
      actorRole: a.role,
      action: "TENANT_CREATED",
      metadata: { tenantId: id, slug: d.slug },
    });
    res.status(201).json(item);
  }),
);
managementRouter.patch(
  "/owner/tenants/:id",
  wrap(async (req, res) => {
    const a = role(req, ["owner"]),
      id = uuid.parse(req.params.id),
      d = z
        .object({
          status: z.enum(["ACTIVE", "SUSPENDED"]).optional(),
          // R19 owner control centre: the owner may also correct the
          // office's display names (audited like the status change).
          nameBn: z.string().min(2).max(150).optional(),
          nameEn: z.string().min(2).max(150).optional(),
        })
        .strict()
        .refine((v) => v.status !== undefined || v.nameBn !== undefined || v.nameEn !== undefined, {
          message: "Nothing to change.",
        })
        .parse(req.body);
    const item = await transaction(id, async (db) => {
      const t = (
        await db.query(
          "UPDATE tenants SET status=coalesce($2,status),name_bn=coalesce($3,name_bn),name_en=coalesce($4,name_en) WHERE id=$1 RETURNING *",
          [id, d.status ?? null, d.nameBn ?? null, d.nameEn ?? null],
        )
      ).rows[0];
      if (!t) fail(404, "NOT_FOUND", "Tenant not found.");
      await audit(db, id, a.userId, "TENANT_STATUS_UPDATED", id, d);
      return camelRow(t);
    });
    // S-014: the durable owner audit stream, alongside the tenant audit row.
    await logOwnerPlatformEvent({
      actorId: a.userId,
      actorRole: a.role,
      action: "TENANT_STATUS_UPDATED",
      metadata: { tenantId: id, ...d },
    });
    invalidateAiGroundingIndex("office_updated");
    res.json(item);
  }),
);
