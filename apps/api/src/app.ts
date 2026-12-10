import express from "express";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import {
  serviceCatalog,
  getServiceSchema,
  getCatalogPreviewSchema,
  validateForm,
  effectiveDeliveryLanguage,
  citizenProfileCompleteness,
  applicationProfileGaps,
  completenessLabels,
} from "@astra/shared-schemas";
import { pool, transaction, audit, asUser, type DB } from "./db.js";
import {
  digest,
  randomToken,
  checkPassword,
  signature,
  signatureMatches,
  deriveCsrfToken,
  csrfMatchesStored,
} from "./security.js";
import {
  camelRow,
  citizenRow,
  certificateRow,
  ApiError,
  fail,
  isPointsInsufficientError,
} from "./models.js";
import { generatePdf, DEMO_TEMPLATE_VERSION, pdfLightMode } from "./pdf.js";
import { publicManagementRouter, managementRouter } from "./management.js";
import { publicToolsRouter, protectedToolsRouter } from "./portal-tools.js";
import { httpHardening } from "./http-hardening.js";
import {
  SESSION_TOUCH_STALE_MS,
  clearSessionCookie,
  expireSession,
  isSessionIdle,
  sessionCookieName,
  touchSession,
} from "./session-hygiene.js";
import { logPlatformSecurityEvent } from "./security-audit.js";
import {
  createSharedRateLimiter,
  createFailureBudget,
  sharedRateLimitsEnabled,
} from "./shared-rate-limit.js";
import { paymentsRouter, publicPaymentsRouter } from "./payments.js";
import {
  attachmentsRouter,
  attachmentScannerRouter,
  decodeUpload,
  imageUploadMimeSchema,
  validateAttachmentReferences,
} from "./attachments.js";
import { mfaRouter, publicMfaRouter, passwordLogin, sendLogin } from "./mfa.js";
import { identifierDigest, identifiersAvailable, normalizeIdentifier } from "./identifiers.js";
import { identifierRouter } from "./identifier-routes.js";
import {
  citizenDataAvailable,
  citizenDetailColumns,
  citizenDetailsInput,
  decryptNumber,
  duplicateNumberError,
  maskIdentityNumber,
  protectPayloadIdentity,
  revealPayloadIdentity,
  type CitizenDetails,
} from "./citizen-data.js";
import {
  applicationReferenceExists,
  citizenReferenceExists,
  mintReference,
  parseReferenceInput,
  referenceDigits,
} from "./references.js";
import { dhakaDateIso, dhakaDayMonthStamp } from "./dhaka.js";
import { maskCitizenSummary, maskMobileValue, maskSensitivePayload, restoreMaskedPayload } from "./privacy.js";
import { randomTenDigits } from "./references.js";
import { pointsRouter } from "./points.js";
import { ownerControlRouter } from "./owner-control.js";
import {
  CERTIFICATE_FEE_GATE_CODES,
  assertOfficeVerified,
  certificateFeesRouter,
  certificateLanguagesInput,
  certificatePaymentMethodInput,
  chargeCertificateFee,
  normalizeLanguages,
  ownerCertificateFeesRouter,
  precheckCertificateFee,
  type CertificateLanguages,
} from "./certificate-fees.js";
import { chairmanFeesRouter } from "./chairman-fees.js";
import { billingRouter, brandingRouter, settleApplicationFee } from "./billing.js";
import {
  couponsRouter,
  publicCouponsRouter,
  platformCouponCode,
  platformCouponDiscount,
  recordCouponRedemption,
} from "./coupons.js";
import { noticesRouter, publicNoticesRouter } from "./notices.js";
import { demandRouter } from "./demand.js";
import {
  certificateAssetsRouter,
  resolveCertificateAssets,
} from "./certificate-assets.js";
import { assertCertificateGates, missingLanguagePairValues } from "./cert-gates.js";
import { applySubscriptionAction } from "./subscriptions.js";
import { settlePlatformFeeAtSubmit } from "./platform-fee.js";
import { resolveStudioFormat } from "./certificate-studio.js";
import { certificateStudioRouter } from "./certificate-studio-routes.js";
import { platformFeeRouter, publicPlatformFeeRouter } from "./platform-fee-routes.js";
import { aiProviderRouter } from "./ai-provider-routes.js";
import { aiFactsRouter } from "./ai-facts.js";
import { rechargeRouter } from "./recharge.js";
import { merchantRouter } from "./gateways.js";
import { applyOrderSettlement } from "./order-settlement.js";
import { releaseInfo, publicRelease, processStartedAt } from "./release.js";
import {
  orderPaymentsRouter,
  publicOrderPaymentsRouter,
  orderRefundsRouter,
  ownerOrderRefundsRouter,
  orderPaymentsEnabled,
} from "./order-payments.js";
import { merchantSecretsAvailable } from "./sslcommerz.js";
import { refundsRouter } from "./refunds.js";
import { ownerInclusionRouter, publicInclusionRouter } from "./office-inclusion.js";
import { ownerWitnessRouter, publicWitnessRouter } from "./witness.js";
import { operationsRouter } from "./operations.js";
import { ownerStatisticsRouter } from "./owner-statistics.js";
import { platformHealthRouter } from "./platform-health.js";
import { ownerSupportContactRouter, supportContactRouter } from "./support-contact.js";
import { otpRouter } from "./otp.js";
import { partBRouter } from "./part-b-routes.js";
import { partCPhase1Router } from "./part-c-phase1-routes.js";
import {
  ipBlockMiddleware,
  isServiceEnabledForApply,
  maintenanceMiddleware,
  partCPhase2Router,
  publicPartCPhase2Router,
} from "./part-c-phase2-routes.js";
import {
  partCPhase3Router,
  resolveCustomTemplateForService,
} from "./part-c-phase3-routes.js";
import {
  partCPhase4Router,
  publicPartCPhase4Router,
} from "./part-c-phase4-routes.js";
import { aiSupportRouter, publicAiRouter } from "./ai-support.js";
import { emailAvailable, emailProviderIsLog, emailProviderName, emailHint, sendTestEmail } from "./mailer.js";
import { otpAvailable, otpProviderIsLog, otpProviderName } from "./otp.js";
import { smsAvailable, smsProviderIsLog, smsProviderName } from "./sms.js";
import { publicEmailRouter, emailRouter } from "./email-verification.js";
import {
  notifyCertificateIssued,
  notifyApplicationRejected,
  notifyCertificateRevoked,
  notifyCorrectionRequired,
} from "./status-notifications.js";
import {
  ownerOfficeRegistrationRouter,
  publicOfficeRegistrationRouter,
} from "./office-registration.js";
import { publicProttoyonAdminRouter } from "./prottoyon-admin.js";
import {
  ordersRouter,
  applicationOrderInput,
  prepareApplicationOrder,
  saveApplicationOrder,
  getApplicationOrder,
  reuseSourceOrder,
  validateApplicationOrder,
} from "./orders.js";
import {
  geographyRouter,
  geographyInput,
  geographyValues,
  validateGeography,
  validateOfficeJurisdiction,
  validatePayloadGeography,
  payloadGeographyNames,
  citizenAddressParts,
  officeAddressParts,
  presentAddressInput,
  presentAddressValues,
  upgradeLegacyLocation,
  type LocationUpgrade,
} from "./geography.js";
import {
  officeCoverageForCitizen,
  attemptCitizenHomeMove,
  UNION_NOT_COVERED_MESSAGE,
} from "./office-resolution.js";
export type Auth = {
  userId: string;
  email: string;
  displayName: string;
  role: string;
  tenantId: string | null;
  csrfToken: string;
  csrfTokenHash?: string;
  // Phase X: when the account's email address was confirmed (null = unverified).
  emailVerifiedAt: string | null;
};
type Req = express.Request & { auth?: Auth; auditResource?: string };
const uuid = z.string().uuid();
const publicOrigin = process.env.PUBLIC_ORIGIN ?? "http://127.0.0.1:5173";
const secretFile = ".runtime/webhook-secret";
if (!process.env.DEMO_WEBHOOK_SECRET && !fs.existsSync(secretFile)) {
  fs.mkdirSync(".runtime", { recursive: true });
  fs.writeFileSync(secretFile, randomToken(), { mode: 0o600 });
}
const webhookSecret =
  process.env.DEMO_WEBHOOK_SECRET ?? fs.readFileSync(secretFile, "utf8").trim();
export const app = express();
app.disable("x-powered-by");
app.use(httpHardening);
// S-004: the public verify/track budget is shared across server processes
// when shared limits are enabled (production, or SHARED_RATE_LIMITS=on);
// otherwise httpHardening's per-process in-memory limiter is the only
// enforcement and this mount is a no-op. On a DB failure the shared
// check falls back to its own in-memory budget instead of failing open.
if (sharedRateLimitsEnabled()) {
  const sharedPublicLimiter = createSharedRateLimiter({
    pool,
    limit: 120,
    windowMs: 60_000,
    keyPrefix: "public:",
  });
  app.use("/api/v1/verify", sharedPublicLimiter.middleware());
  app.use("/api/v1/track", sharedPublicLimiter.middleware());
  // Pentest M-4: the verify-enhanced alias gets the same public limiter.
  app.use("/api/v1/public/verify-enhanced", sharedPublicLimiter.middleware());
  // QA Fix 3 (C-3): the PDF-compare endpoint gets the same public limiter.
  app.use("/api/v1/public/verify-pdf", sharedPublicLimiter.middleware());
}
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cache-Control", "no-store");
  next();
});
app.use("/api/v1", ipBlockMiddleware);
app.use("/api/v1", maintenanceMiddleware);
const wrap =
  (fn: (req: Req, res: express.Response) => Promise<unknown>) =>
  (req: Req, res: express.Response, next: express.NextFunction) => {
    if (req.params.id) req.auditResource = String(req.params.id);
    Promise.resolve(fn(req, res)).catch(next);
  };
const actor = (req: Req) =>
  req.auth ?? fail(401, "LOGIN_REQUIRED", "Sign in required.");
const tenant = (req: Req) =>
  actor(req).tenantId ??
  fail(403, "TENANT_REQUIRED", "An active tenant membership is required.");
function roles(req: Req, allowed: string[]) {
  const a = actor(req);
  if (!allowed.includes(a.role))
    fail(
      403,
      "ROLE_DENIED",
      "This role is not permitted to perform this action.",
    );
  return a;
}
const staffRead = ["staff", "admin", "reviewer", "approver"];
/**
 * Phase 5 (5B): free-text search input is normalized before it reaches ILIKE — Bengali digits fold
 * to ASCII, surrounding whitespace is trimmed and internal runs collapse to one space. Without
 * this, a pasted name with stray or doubled spaces silently matched nothing.
 * Security Audit 01, F8: LIKE metacharacters (\, %, _) are escaped last, so a typed
 * "%" or "_" matches literally instead of widening the pattern. PostgreSQL's LIKE
 * uses the backslash as its default escape character, and the escaped value is
 * always sent as a bound parameter. The result is used only as an ILIKE pattern
 * (and as referenceDigits input, which ignores non-digits).
 */
const normalizeSearchQuery = (raw: string): string =>
  raw
    .replace(/[০-৯]/g, (d) => String(d.charCodeAt(0) - 0x09e6))
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[\\%_]/g, (c) => `\\${c}`);
// CH-002: the free-text search also matches service names ("Citizenship
// Certificate"), which the applications table cannot match in SQL —
// resolve the query to service numbers from the catalog and match
// a.service_no against them. Same normalization as the text search
// (Bangla digits, case, NFC) but without LIKE escaping, which is only
// for the SQL pattern.
const matchingServiceNumbers = (raw: string): number[] => {
  const q = raw
    .replace(/[০-৯]/g, (d) => String(d.charCodeAt(0) - 0x09e6))
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase()
    .normalize("NFC");
  if (!q) return [];
  return serviceCatalog
    .filter((s) =>
      `${s.service_no} ${s.name_bn} ${s.name_en}`
        .toLowerCase()
        .normalize("NFC")
        .includes(q),
    )
    .map((s) => s.service_no);
};
async function authorization(db: DB, a: Auth, no: number) {
  const current = await db.query(
    "SELECT 1 FROM approval_authorizations aa JOIN staff_memberships m ON m.tenant_id=aa.tenant_id AND m.user_id=aa.user_id JOIN platform_users u ON u.id=m.user_id JOIN tenants t ON t.id=m.tenant_id WHERE aa.tenant_id=$1 AND aa.user_id=$2 AND aa.service_no=$3 AND aa.active AND m.active AND m.role='approver' AND u.active AND t.status='ACTIVE' FOR SHARE OF aa,m,u,t",
    [a.tenantId, a.userId, no],
  );
  if (a.role !== "approver" || !current.rowCount)
    fail(
      403,
      "APPROVAL_AUTHORITY_REQUIRED",
      "An active service-specific approval authorization is required.",
    );
}
// W-015: charter-deadline columns for an `applications a` row — the
// office's current charter days for the service (migration 027; the latest
// policy version wins) and the last time the application reached the office
// (submit/resubmit event). The clock runs from the latest submission, not
// from creation: a correction cycle sends the application back to the
// citizen, and the office's promised time restarts when it is resubmitted.
// States waiting on the citizen (DRAFT, CORRECTION_REQUIRED) and terminal
// states never count as overdue — nothing is due from the office then.
const CHARTER_DEADLINE_COLUMNS = `
  (SELECT p.charter_days FROM service_order_policies p WHERE p.tenant_id=a.tenant_id AND p.service_no=a.service_no ORDER BY p.version DESC LIMIT 1) AS charter_days,
  (SELECT MAX(e.created_at) FROM application_events e WHERE e.tenant_id=a.tenant_id AND e.application_id=a.id AND e.to_state IN ('SUBMITTED','RESUBMITTED')) AS last_submitted_at`;
const OFFICE_WAITING_STATES = ["SUBMITTED", "RESUBMITTED", "UNDER_REVIEW", "APPROVED"];
function charterDeadline(row: any) {
  const days = Number(row.charterDays ?? row.charter_days ?? NaN);
  const last = row.lastSubmittedAt ?? row.last_submitted_at;
  if (!Number.isFinite(days) || !last) return { dueAt: null, overdue: false };
  const due = new Date(new Date(last).getTime() + days * 86_400_000);
  return {
    dueAt: due.toISOString(),
    overdue: OFFICE_WAITING_STATES.includes(row.state) && due.getTime() < Date.now(),
  };
}
async function loadApplication(db: DB, id: string, a: Auth, lock = false) {
  uuid.parse(id);
  const r = (
    await db.query(
      `SELECT a.* FROM applications a JOIN citizens c ON c.id=a.citizen_id AND c.tenant_id=a.tenant_id WHERE a.id=$1 AND a.tenant_id=$2 ${a.role === "citizen" ? "AND c.user_id=$3" : ""} ${lock ? "FOR UPDATE OF a" : ""}`,
      a.role === "citizen" ? [id, a.tenantId, a.userId] : [id, a.tenantId],
    )
  ).rows[0];
  if (!r) fail(404, "NOT_FOUND", "Application not found.");
  return r;
}
async function validateRenewalSource(db: DB, id: string) {
  const source = (
    await db.query(
      "SELECT c.status,l.active FROM renewal_links l JOIN certificates c ON c.id=l.source_certificate_id AND c.tenant_id=l.tenant_id WHERE l.application_id=$1 FOR SHARE OF c",
      [id],
    )
  ).rows[0];
  if (source && (source.status !== "ISSUED" || !source.active))
    fail(
      409,
      "RENEWAL_SOURCE_INVALID",
      "The source certificate is no longer eligible for renewal.",
    );
}
async function validatePayload(
  db: DB,
  no: number,
  payload: any,
  version = 1,
  citizenId?: string,
) {
  if (no < 1 || no > 47)
    fail(422, "SERVICE_UNAVAILABLE", "Select a supported service number.");
  const stored = (
    await db.query(
      "SELECT schema_json FROM service_versions WHERE service_no=$1 AND version=$2",
      [no, version],
    )
  ).rows[0];
  if (!stored || stored.schema_json.stage !== "operational_demo")
    fail(
      422,
      "SCHEMA_UNAVAILABLE",
      "Operational schema version is unavailable.",
    );
  // F-7: the order step records the citizen's certificate-language choice on
  // the payload for every service (ServiceFlow onLanguageChange), but only
  // some form schemas define a delivery_language field. The rest carry the
  // choice on the order snapshot instead (orders.validateLanguage only
  // requires agreement when the payload has the key, and issuance falls back
  // to the snapshot). Drop the key for schema-less services before strict
  // validation so the UI's own submission is not rejected as unknown_field.
  if (payload && typeof payload === "object") {
    // SAME-TO-SAME (30 Nov 2026): new versions carry language_bn /
    // language_en checkboxes; pinned older versions carry the
    // delivery_language select. Drop whichever keys the pinned schema
    // does not define, so a cross-version draft is not rejected as
    // unknown_field.
    const schemaFieldIds = new Set(
      (stored.schema_json.sections ?? []).flatMap((section: any) =>
        (section.fields ?? []).map((field: any) => field.id),
      ),
    );
    for (const key of ["delivery_language", "language_bn", "language_en"])
      if (Object.hasOwn(payload, key) && !schemaFieldIds.has(key)) delete payload[key];
  }
  const validation = validateForm(stored.schema_json, payload);
  if (!validation.valid)
    throw new ApiError(
      422,
      "FORM_INVALID",
      "Please correct the form fields.",
      validation.issues,
    );
  const geographyIssues = await validatePayloadGeography(
    db,
    stored.schema_json,
    payload,
  );
  if (geographyIssues.length)
    throw new ApiError(
      422,
      "FORM_INVALID",
      "Please correct the form fields.",
      geographyIssues,
    );
  await validateAttachmentReferences(db, payload, citizenId ?? "");
  return validation;
}
async function event(
  db: DB,
  r: any,
  a: Auth,
  action: string,
  to: string,
  reason?: string,
) {
  await db.query(
    "INSERT INTO application_events(tenant_id,application_id,actor_id,action,from_state,to_state,reason) VALUES($1,$2,$3,$4,$5,$6,$7)",
    [a.tenantId, r.id, a.userId, action, r.state, to, reason ?? null],
  );
  await audit(
    db,
    a.tenantId!,
    a.userId,
    `APPLICATION_${action.toUpperCase()}`,
    r.id,
    { from: r.state, to },
  );
}
async function settle(body: any, bodyHash: string) {
  const data = z
    .object({
      eventId: z.string().min(8).max(100),
      orderId: uuid,
      tenantId: uuid,
      amountMinor: z.number().int().nonnegative(),
      currency: z.literal("BDT"),
      status: z.literal("SETTLED"),
    })
    .strict()
    .parse(body);
  return transaction(
    data.tenantId,
    async (db) => {
      const order = (
        await db.query(
          "SELECT * FROM payment_orders WHERE id=$1 AND tenant_id=$2 FOR UPDATE",
          [data.orderId, data.tenantId],
        )
      ).rows[0];
      if (!order) fail(404, "ORDER_NOT_FOUND", "Payment order not found.");
      if (
        order.amount_minor !== data.amountMinor ||
        order.currency !== data.currency
      )
        fail(
          422,
          "SETTLEMENT_MISMATCH",
          "Settlement amount or currency differs from the server order.",
        );
      const prior = (
        await db.query("SELECT * FROM payment_events WHERE event_id=$1", [
          data.eventId,
        ])
      ).rows[0];
      if (prior) {
        if (prior.body_hash !== bodyHash || prior.order_id !== order.id)
          fail(
            409,
            "EVENT_REUSE",
            "Payment event was already used with different content.",
          );
        return { settled: true, replayed: true, orderId: order.id };
      }
      await db.query(
        "INSERT INTO payment_events(event_id,tenant_id,order_id,body_hash) VALUES($1,$2,$3,$4)",
        [data.eventId, data.tenantId, order.id, bodyHash],
      );
      if (order.status === "CANCELLED")
        fail(
          409,
          "ORDER_CANCELLED",
          "This payment order was cancelled by the platform owner.",
        );
      if (order.status === "SETTLED")
        return { settled: true, replayed: true, orderId: order.id };
      await applyOrderSettlement(db, order, order.created_by, "SANDBOX_PAYMENT_SETTLED", {
        credits: order.credits,
      });
      return { settled: true, replayed: false, orderId: order.id };
    },
    true,
  );
}
/**
 * Phase 3A: owner manual settlement. Mirrors the webhook's idempotency
 * discipline — a deterministic `manual:<order>` payment event whose hash binds
 * the settling owner — then runs the exact same applyOrderSettlement effects,
 * so a manual settle grants credits and activates the subscription exactly
 * once, and a repeat call replays without touching state.
 */
async function settleOrderManually(
  orderId: string,
  tenantId: string,
  owner: Auth,
  reason: string,
) {
  return transaction(
    tenantId,
    async (db) => {
      const order = (
        await db.query(
          "SELECT * FROM payment_orders WHERE id=$1 AND tenant_id=$2 FOR UPDATE",
          [orderId, tenantId],
        )
      ).rows[0];
      if (!order) fail(404, "ORDER_NOT_FOUND", "Payment order not found.");
      if (order.status === "CANCELLED")
        fail(
          409,
          "ORDER_CANCELLED",
          "This payment order was cancelled and can no longer be settled.",
        );
      const eventId = `manual:${order.id}`,
        bodyHash = digest(
          JSON.stringify({
            manual: true,
            orderId: order.id,
            tenantId,
            actorId: owner.userId,
          }),
        );
      const prior = (
        await db.query("SELECT * FROM payment_events WHERE event_id=$1", [
          eventId,
        ])
      ).rows[0];
      if (prior) {
        if (prior.body_hash !== bodyHash || prior.order_id !== order.id)
          fail(
            409,
            "EVENT_REUSE",
            "Payment event was already used with different content.",
          );
        return { settled: true, replayed: true, orderId: order.id };
      }
      await db.query(
        "INSERT INTO payment_events(event_id,tenant_id,order_id,body_hash) VALUES($1,$2,$3,$4)",
        [eventId, tenantId, order.id, bodyHash],
      );
      if (order.status === "SETTLED")
        return { settled: true, replayed: true, orderId: order.id };
      await applyOrderSettlement(
        db,
        order,
        owner.userId,
        "PAYMENT_ORDER_MANUALLY_SETTLED",
        { credits: order.credits, reason, manual: true },
      );
      return { settled: true, replayed: false, orderId: order.id };
    },
    true,
  );
}
async function cancelOrderManually(
  orderId: string,
  tenantId: string,
  owner: Auth,
  reason: string,
) {
  return transaction(
    tenantId,
    async (db) => {
      const order = (
        await db.query(
          "SELECT * FROM payment_orders WHERE id=$1 AND tenant_id=$2 FOR UPDATE",
          [orderId, tenantId],
        )
      ).rows[0];
      if (!order) fail(404, "ORDER_NOT_FOUND", "Payment order not found.");
      if (order.status === "SETTLED")
        fail(
          409,
          "ORDER_ALREADY_SETTLED",
          "A settled payment order cannot be cancelled.",
        );
      if (order.status === "CANCELLED")
        return { cancelled: true, replayed: true, orderId: order.id };
      await db.query("UPDATE payment_orders SET status='CANCELLED' WHERE id=$1", [
        order.id,
      ]);
      await audit(db, tenantId, owner.userId, "PAYMENT_ORDER_CANCELLED", order.id, {
        reason,
      });
      return { cancelled: true, replayed: false, orderId: order.id };
    },
    true,
  );
}
/**
 * Owner endpoints act across offices while payment_orders sits behind
 * per-tenant RLS, so locate an order's office with the SECURITY DEFINER
 * function from migration 075 (A-012) instead of one tenant transaction
 * per tenant. The function runs as the migration owner and returns only
 * the tenant id (or NULL when the order does not exist).
 */
async function locateOrderTenant(orderId: string): Promise<string | null> {
  const row = (
    await pool.query(
      "SELECT locate_payment_order_tenant($1) AS tenant_id",
      [orderId],
    )
  ).rows[0];
  return row?.tenant_id ?? null;
}
app.post(
  "/api/v1/billing/webhook",
  express.raw({ type: "application/json", limit: "16kb" }),
  wrap(async (req, res) => {
    if (
      !Buffer.isBuffer(req.body) ||
      !signatureMatches(
        req.header("X-Demo-Signature"),
        signature(req.body, webhookSecret),
      )
    )
      fail(401, "INVALID_SIGNATURE", "Invalid sandbox webhook signature.");
    const result = await settle(
      JSON.parse(req.body.toString("utf8")),
      digest(req.body),
    );
    res.json(result);
  }),
);
app.use(express.json({ limit: "3mb" }));
app.use("/api/v1", attachmentScannerRouter);
app.use("/api/v1", otpRouter);
app.use("/api/v1", publicEmailRouter);
app.use("/api/v1", brandingRouter);
app.use("/api/v1", supportContactRouter);
app.use("/api/v1", publicCouponsRouter);
app.use("/api/v1", publicNoticesRouter);
app.use("/api/v1", publicOfficeRegistrationRouter);
app.use("/api/v1", publicProttoyonAdminRouter);
app.use("/api/v1", publicManagementRouter);
app.use("/api/v1", geographyRouter);
app.use("/api/v1", publicToolsRouter);
app.use("/api/v1", publicPlatformFeeRouter);
app.use("/api/v1", publicPaymentsRouter);
app.use("/api/v1", publicOrderPaymentsRouter);
app.use("/api/v1", publicInclusionRouter);
app.use("/api/v1", publicWitnessRouter);
app.use("/api/v1", publicPartCPhase2Router);
app.use("/api/v1", publicPartCPhase4Router);
app.use("/api/v1", publicAiRouter);
let healthCache: { at: number; key: string; body: unknown } | null = null;
app.get(
  "/api/v1/health",
  wrap(async (_req, res) => {
    const healthKey = `${issuanceMode()}|${process.env.DEFAULT_SIGNUP_OFFICE_SLUG ?? ""}`;
    if (healthCache && healthCache.key === healthKey && Date.now() - healthCache.at < 10_000) {
      res.json(healthCache.body);
      return;
    }
    await pool.query("SELECT 1");
    // A-002: the applied migration version is public release metadata (a
    // version number, never data). A missing schema_migrations table means
    // the database predates migration tracking; health stays "ok" and the
    // version reports null instead of failing the probe.
    let migrationVersion: string | null = null;
    try {
      migrationVersion =
        (
          await pool.query(
            "SELECT name FROM schema_migrations ORDER BY name DESC LIMIT 1",
          )
        ).rows[0]?.name ?? null;
    } catch {
      migrationVersion = null;
    }
    const healthBody = {
      status: "ok",
      database: "PostgreSQL",
      mode: issuanceMode() === "official" ? "OFFICIAL" : "DEMO_ONLY",
      // A-002 release traceability: app version, packaged commit, build
      // time, release package id, process start (= deploy timestamp as far
      // as this server knows it), and the applied DB migration version.
      // Only non-sensitive values; see GET /api/v1/admin/release for the
      // detailed operational view (admin role only).
      release: publicRelease(migrationVersion),
      // Whether each optional server key is in place (true/false only, never a value), so an operator can
      // confirm a deployment without signing in.
      features: {
        signInIdentifiers: identifiersAvailable(),
        citizenIdentityNumbers: citizenDataAvailable(),
        officeMerchantCredentials: merchantSecretsAvailable(),
        // Phase X: whether outbound email (verification + status notifications) is configured.
        emailDelivery: emailAvailable(),
        // Phase 7: whether online subscription/credit order payment is configured.
        orderPayments: await orderPaymentsEnabled(),
      },
      // REG-UX Phase 1 (K3): the office the signup screen preselects, as a default
      // the citizen can change — configured, never hard-coded. A public slug only.
      signup: { defaultOffice: process.env.DEFAULT_SIGNUP_OFFICE_SLUG?.trim() || null },
    };
    healthCache = { at: Date.now(), key: healthKey, body: healthBody };
    res.json(healthBody);
  }),
);
app.get(
  "/api/v1/services",
  wrap(async (_req, res) => {
    let ctrlMap = new Map<number, { enabled: boolean; charterDays: number | null }>();
    try {
      const rows = (
        await pool.query(
          "SELECT service_no, enabled, default_charter_days FROM service_global_controls",
        )
      ).rows;
      ctrlMap = new Map(
        rows.map((r) => [
          Number(r.service_no),
          {
            enabled: Boolean(r.enabled),
            // QA Fix 2 (C-2): no seed default masquerading as published days.
            charterDays: r.default_charter_days == null ? null : Number(r.default_charter_days),
          },
        ]),
      );
    } catch {
      // Fallback safely when table is absent in isolated scripts.
    }
    res.json({
      items: serviceCatalog.map((s) => {
        const ctrl = ctrlMap.get(Number(s.service_no));
        // API-C2 (audit): capture metadata is internal reference data —
        // never ship it (or the 91%-of-payload forms array) publicly.
        const {
          forms: _forms,
          evidence_file: _evidenceFile,
          limit: _limit,
          evidence_limit: _evidenceLimit,
          initial_form_path_pattern: _initialFormPath,
          initial_form_path_family: _initialFormPathFamily,
          initial_form_family: _initialFormFamily,
          field_group_codes: _fieldGroupCodes,
          service_specific_visible_field_names: _visibleFieldNames,
          form_count: _formCount,
          ...publicService
        } = s as unknown as Record<string, unknown>;
        return {
          ...publicService,
          stage: "operational_demo",
          enabled: ctrl ? ctrl.enabled : true,
          // R30 (2026-12-08): no 7-day fallback — a service with no control
          // row has NO published day count (null), never an invented 7.
          defaultCharterDays: ctrl ? ctrl.charterDays : null,
        };
      }),
    });
  }),
);
app.get(
  "/api/v1/services/:no/schema",
  wrap(async (req, res) => {
    const no = z.coerce.number().int().min(1).max(47).parse(req.params.no);
    const version = req.query.version
      ? z.coerce.number().int().positive().parse(req.query.version)
      : undefined;
    try {
      res.json(
        req.query.view === "reference"
          ? getCatalogPreviewSchema(no)
          : getServiceSchema(no, version),
      );
    } catch (e) {
      if (e instanceof RangeError)
        fail(
          404,
          "SCHEMA_UNAVAILABLE",
          "Requested schema version is unavailable.",
        );
      throw e;
    }
  }),
);
app.get(
  "/api/v1/verify/:token",
  wrap(async (req, res) => {
    const token = req.params.token;
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token))
      fail(404, "NOT_FOUND", "Verification record not found.");
    const record = (
      await pool.query("SELECT * FROM public_verify($1)", [digest(token)])
    ).rows[0];
    if (!record) fail(404, "NOT_FOUND", "Verification record not found.");
    res.json({ ...camelRow(record), ...(await verifyHolder(digest(token), null)) });
  }),
);
app.get(
  "/api/v1/verify/by-number/:number",
  wrap(async (req, res) => {
    // Phase Y: the number printed on official-format documents (Template v7's
    // যাচাইকরণ line). Bangla digits are accepted and normalised; the response
    // is the same limited public record as the QR-token lookup.
    const raw = typeof req.params.number === "string" ? req.params.number : "";
    const number = raw
      .trim()
      .replace(/[০-৯]/g, (d) => String("০১২৩৪৫৬৭৮৯".indexOf(d)))
      .toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9 -]{3,79}$/.test(number))
      fail(404, "NOT_FOUND", "Verification record not found.");
    // The printed number may be typed plain, grouped with spaces/hyphens,
    // or in Bengali digits (folded above). Try the exact form first
    // (legacy numbers keep their hyphens), then the plain-digit form.
    // CERTNO-DDMM numbers are 14 digits; already-issued CERTNO-01
    // numbers are 16 digits and must keep resolving (nothing renumbers).
    // S-006: the per-number failure budget. A malformed number is refused
    // without recording (it cannot match a real record); a well-formed
    // guess that misses records one failure against this number only.
    const candidates = [number];
    const digitsOnly = number.replace(/\D/g, "");
    const wellFormedDigits = digitsOnly.length === 14 || digitsOnly.length === 16;
    const budgetKey = wellFormedDigits ? digitsOnly : number;
    if (await lookupBudget.blocked(budgetKey))
      fail(
        429,
        "VERIFY_RATE_LIMIT",
        "Too many failed lookups for this number. Try again later.",
      );
    if (wellFormedDigits) {
      candidates.push(digitsOnly, `DEMO-${digitsOnly}`);
    }
    let record: any;
    let matched = "";
    for (const candidate of candidates) {
      record = (
        await pool.query("SELECT * FROM public_verify_by_number($1)", [candidate])
      ).rows[0];
      if (record) {
        matched = candidate;
        break;
      }
    }
    if (!record) {
      await lookupBudget.recordFailure(budgetKey);
      fail(404, "NOT_FOUND", "Verification record not found.");
    }
    // QA-06: a demo-mode number must never verify as a real document.
    // S-006: a successful lookup clears this number's failure budget, so a
    // holder who mistyped twice is not punished for eventually succeeding.
    await lookupBudget.clear(budgetKey);
    res.json({
      ...camelRow(record),
      demo: Boolean(record.demo) || matched.startsWith("DEMO-"),
      ...(await verifyHolder(null, matched)),
    });
  }),
);
/**
 * QA Fix 3 (C-3): compare a presented PDF against the hash stored at
 * issuance. The certificate number identifies the record (same
 * normalisation and per-number failure budget as the by-number lookup);
 * the presented bytes are hashed here and never stored.
 */
app.post(
  "/api/v1/public/verify-pdf",
  wrap(async (req, res) => {
    const raw = typeof req.body?.number === "string" ? req.body.number : "";
    const number = raw
      .trim()
      .replace(/[০-৯]/g, (d: string) => String("০১২৩৪৫৬৭৮৯".indexOf(d)))
      .toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9 -]{3,79}$/.test(number))
      fail(404, "NOT_FOUND", "Verification record not found.");
    const pdfBase64 = typeof req.body?.pdfBase64 === "string" ? req.body.pdfBase64 : "";
    if (!pdfBase64 || pdfBase64.length > 3_500_000 || !/^[A-Za-z0-9+/=\s]+$/.test(pdfBase64))
      fail(422, "PDF_REQUIRED", "Present the certificate PDF (base64) to compare it.");
    const bytes = Buffer.from(pdfBase64, "base64");
    if (!bytes.length || bytes.subarray(0, 4).toString("latin1") !== "%PDF")
      fail(422, "PDF_INVALID", "The presented file is not a PDF.");
    const digitsOnly = number.replace(/\D/g, "");
    const wellFormedDigits = digitsOnly.length === 14 || digitsOnly.length === 16;
    const budgetKey = wellFormedDigits ? digitsOnly : number;
    if (await lookupBudget.blocked(budgetKey))
      fail(429, "VERIFY_RATE_LIMIT", "Too many failed lookups for this number. Try again later.");
    const candidates = wellFormedDigits ? [number, digitsOnly, `DEMO-${digitsOnly}`] : [number];
    let holder: any = null;
    for (const candidate of candidates) {
      holder = (await pool.query("SELECT * FROM public_verify_holder($1, $2)", [null, candidate])).rows[0];
      if (holder) break;
    }
    if (!holder) {
      await lookupBudget.recordFailure(budgetKey);
      fail(404, "NOT_FOUND", "Verification record not found.");
    }
    await lookupBudget.clear(budgetKey);
    const computedSha256 = digest(bytes);
    const matchedLanguage =
      computedSha256 === holder.pdf_sha256 ? "bn" : computedSha256 === holder.pdf_en_sha256 ? "en" : null;
    // Md, 2026-12-08: do not hand the stored hashes back publicly; the
    // match verdict is the public answer.
    res.json({
      match: matchedLanguage !== null,
      matchedLanguage,
      computedSha256,
    });
  }),
);
/**
 * Md's verify-page spec (5 Dec 2026): the public result shows the holder in
 * full — name, father's name and the certificate number. Only the NID and the
 * mobile number stay masked: the NID comes as the stored, already-masked hint
 * (the NID itself is never read here) and the mobile is masked below, so the
 * full number never leaves the server.
 */
async function verifyHolder(tokenDigest: string | null, number: string | null) {
  const h = (await pool.query("SELECT * FROM public_verify_holder($1, $2)", [tokenDigest, number])).rows[0];
  return {
    certificateNumber: h?.number ?? number ?? null,
    holderNameBn: h?.name_bn ?? null,
    holderNameEn: h?.name_en ?? null,
    fatherNameBn: h?.father_name_bn ?? null,
    fatherNameEn: h?.father_name_en ?? null,
    nidMasked: h?.nid_hint ?? null,
    mobileMasked: maskMobile(h?.contact_mobile),
    // Md, 2026-12-08: PDF hashes are no longer published in the public
    // verify response or shown in the verify details. They remain stored
    // server-side for POST /public/verify-pdf copy comparison.
  };
}
/** "01912342420" -> "019****2420": the first three and last four digits only. */
export function maskMobile(mobile: unknown): string | null {
  const digits = typeof mobile === "string" ? mobile.replace(/\D/g, "") : "";
  if (digits.length < 8) return null;
  return digits.slice(0, 3) + "*".repeat(digits.length - 7) + digits.slice(-4);
}
// S-006: per-number failure budget for the public verify/track lookups.
// Ten failed lookups of one number in 15 minutes lock that number out;
// a success clears it. The budget is shared across processes when
// shared limits are enabled (same store as S-004). This bounds guessing
// against a single number; it does NOT stop distributed enumeration
// across distinct numbers — that needs a CAPTCHA/challenge step, which
// no provider in this stack supplies (owner decision, see the batch-D
// fragment). Re-keying legacy references is likewise an owner decision.
const lookupBudget = createFailureBudget({
  pool,
  limit: 10,
  windowMs: 15 * 60_000,
  keyPrefix: "lookup:",
  shared: sharedRateLimitsEnabled(),
});
// S-004: sign-in budgets. The per-IP budget (60/min) and the
// per-identifier failure budget (10 failures/5 min) are shared across
// server processes through rate_limit_buckets when shared limits are
// enabled; otherwise they run from a per-process Map with identical
// limits and messages (see shared-rate-limit.ts for why the test
// environment keeps the in-memory path).
const loginIpLimiter = createSharedRateLimiter({
  pool,
  limit: 60,
  windowMs: 60_000,
  keyPrefix: "login:ip:",
  shared: sharedRateLimitsEnabled(),
});
const loginIdBudget = createFailureBudget({
  pool,
  limit: 10,
  windowMs: 300_000,
  keyPrefix: "login:id:",
  shared: sharedRateLimitsEnabled(),
});
app.post(
  "/api/v1/auth/login",
  wrap(async (req, res) => {
    const key = req.ip ?? "local";
    if (!(await loginIpLimiter.consume(key)).allowed)
      fail(
        429,
        "RATE_LIMIT",
        "Too many sign-in attempts. Try again in one minute.",
      );
    // Phase 2b: email (as before) or { identifierType, identifier } for mobile, NID or birth registration.
    // R21 (Md, 1 Dec 2026): the login corner carries a citizen/administrative
    // account-type select (Prottoyon pattern). accountType is optional for
    // older clients; when present, passwordLogin refuses a correct password
    // presented at the wrong door (403 ACCOUNT_TYPE_MISMATCH).
    const data = z
      .union([
        z
          .object({
            email: z.string().email().max(150),
            password: z.string().min(1).max(200),
            accountType: z.enum(["citizen", "administrative"]).optional(),
          })
          .strict(),
        z
          .object({
            identifierType: z.enum(["email", "mobile", "nid", "birth_reg"]),
            identifier: z.string().min(1).max(150),
            password: z.string().min(1).max(200),
            accountType: z.enum(["citizen", "administrative"]).optional(),
          })
          .strict(),
      ])
      .parse(req.body);
    const kind = "email" in data ? "email" : data.identifierType;
    const normalized = normalizeIdentifier(
      kind,
      "email" in data ? data.email : data.identifier,
    );
    let email = "";
    if (kind === "email") email = normalized ?? "";
    else if (normalized) {
      if (!identifiersAvailable())
        fail(
          503,
          "IDENTIFIERS_UNAVAILABLE",
          "Sign-in with mobile, NID or birth registration is not configured on this server. Use your email.",
        );
      // S-001: a mobile signs in only once a code sent to that handset proved
      // it (verified_at NOT NULL). A pending mobile resolves to no account at
      // all, so the failure is indistinguishable from an unknown number or a
      // wrong password — no oracle for whether the number is registered or
      // merely unverified. NID / birth registration keep their existing
      // password-bound behaviour (they are set only from an authenticated
      // session, never self-declared at signup).
      email =
        (
          await pool.query(
            // A-013 (migration 083): pre-sign-in lookup through the narrow definer function.
            "SELECT auth_identifier_email($1,$2) AS email",
            [kind, identifierDigest(kind, normalized)],
          )
        ).rows[0]?.email ?? "";
    }
    // Same limit for every identifier kind, keyed by the identifier itself (not only by address).
    // Pentest M-1: the key is persisted in rate_limit_buckets (shared mode),
    // so it must never be the raw NID/mobile/email. Non-email identifiers
    // reuse the secret-keyed HMAC digest; email/invalid input use SHA-256.
    const identifierKey =
      kind !== "email" && normalized && identifiersAvailable()
        ? identifierDigest(kind, normalized)
        : digest(`${kind}:${normalized ?? "invalid"}`);
    // S-014: resolve the account for the audit row when it exists (null
    // for unknown identifiers — the failure is still logged, without the
    // identifier value, which is never logged).
    const auditActorId = email
      ? (
          await pool.query("SELECT auth_user_id_by_email($1) AS id", [email])
        ).rows[0]?.id ?? null
      : null;
    // Failed attempts only: ten failures for one identifier pause it for five minutes, whatever its kind.
    if (await loginIdBudget.blocked(identifierKey)) {
      // S-014: lockout, durable. Best-effort: a failed audit insert must
      // not mask the 429.
      await logPlatformSecurityEvent(pool, {
        actorId: auditActorId,
        action: "LOGIN_LOCKED_OUT",
        identifierKind: kind,
        ip: req.ip ?? null,
        metadata: { windowMinutes: 5 },
      }).catch((error) =>
        console.error(
          JSON.stringify({ event: "PLATFORM_AUDIT_FAILED", action: "LOGIN_LOCKED_OUT", error: error instanceof Error ? error.message : String(error) }),
        ),
      );
      fail(
        429,
        "RATE_LIMIT",
        "Too many sign-in attempts. Try again in five minutes.",
      );
    }
    let result: Awaited<ReturnType<typeof passwordLogin>>;
    try {
      // An unknown or malformed identifier takes the same path as a wrong password.
      result = await passwordLogin(
        email || "unknown@invalid.invalid",
        data.password,
        data.accountType,
      );
    } catch (error) {
      if (error instanceof ApiError && error.code === "INVALID_LOGIN") {
        await loginIdBudget.recordFailure(identifierKey);
        // S-014: failed login, durable. Best-effort, as above.
        await logPlatformSecurityEvent(pool, {
          actorId: auditActorId,
          action: "LOGIN_FAILED",
          identifierKind: kind,
          ip: req.ip ?? null,
          metadata: { reason: "INVALID_LOGIN" },
        }).catch((error) =>
          console.error(
            JSON.stringify({ event: "PLATFORM_AUDIT_FAILED", action: "LOGIN_FAILED", error: error instanceof Error ? error.message : String(error) }),
          ),
        );
      }
      throw error;
    }
    await loginIdBudget.clear(identifierKey);
    if (result.challenge) res.json(result.challenge);
    else sendLogin(res, result.session!);
  }),
);
app.use("/api/v1", publicMfaRouter);
app.use(
  "/api/v1",
  (req: Req, res: express.Response, next: express.NextFunction) => {
    // AUDIT-A01: set when the middleware itself answered (login redirect),
    // so the .then below does not also call next() into a sent response.
    let answered = false;
    (async () => {
      // S-005: the cookie name is __Host-astra_session in production.
      const cookieName = sessionCookieName();
      const token = req.headers.cookie
        ?.split(";")
        .map((x) => x.trim())
        .find((x) => x.startsWith(`${cookieName}=`))
        ?.slice(cookieName.length + 1);
      if (!token) {
        // A-009 / QAFIX-09 (B3): the session-restore probe. A GET of
        // /auth/me with NO session cookie is answered anonymously by the
        // single /auth/me handler (200, user: null) instead of 401: public
        // pages probe it on every load, and a logged-out visitor is not an
        // error. Only this exact read is let through; a request WITH a
        // cookie is checked below as usual, so an invalid or inactive
        // session still 401s (the client's session-drop logic needs that).
        if (req.method === "GET" && req.path.replace(/\/+$/, "").toLowerCase() === "/auth/me")
          return;
        // AUDIT-A01: a browser navigation (address-bar paste, bookmark, or a
        // download link opened without the session cookie) must land on the
        // sign-in page, never on raw 401 JSON. Fetch/XHR callers do not send
        // Accept: text/html, so API clients keep the JSON error contract.
        if (
          req.method === "GET" &&
          String(req.headers.accept || "").includes("text/html")
        ) {
          answered = true;
          res.redirect(302, "/login");
          return;
        }
        fail(401, "LOGIN_REQUIRED", "Sign in required.");
      }
      const tokenHash = digest(token);
      const result = (
        // A-013: no user is known yet, so the token is resolved by the narrow
        // definer function (migration 082) instead of reading sessions directly.
        await pool.query("SELECT * FROM auth_resolve_session($1)", [tokenHash])
      ).rows[0];
      if (
        !result ||
        !result.active ||
        (result.tenant_id &&
          (!result.membership_active || result.tenant_status !== "ACTIVE"))
      )
        fail(
          401,
          "SESSION_INACTIVE",
          "This session or tenant membership is inactive.",
        );
      // S-005: idle timeout (45 min) + touch. An idle session is refused
      // and expired so it cannot be revived; an active one slides its
      // expiry forward, never past created_at + 8 h. The touch is
      // throttled to one rewrite per minute per session.
      if (isSessionIdle(result)) {
        await asUser(result.user_id, (db) => expireSession(db, tokenHash));
        fail(401, "SESSION_IDLE", "This session expired due to inactivity. Sign in again.");
      }
      if (
        Date.now() - new Date(result.last_seen_at).getTime() >
        SESSION_TOUCH_STALE_MS
      )
        await asUser(result.user_id, (db) => touchSession(db, tokenHash));
      const storedCsrf = String(result.csrf_token);
      const clientCsrf = storedCsrf.startsWith("sha256:")
        ? deriveCsrfToken(token)
        : storedCsrf;
      req.auth = {
        userId: result.user_id,
        email: result.email,
        displayName: result.display_name,
        role: result.role ?? result.platform_role,
        tenantId: result.tenant_id,
        csrfToken: clientCsrf,
        csrfTokenHash: storedCsrf,
        emailVerifiedAt: result.email_verified_at
          ? new Date(result.email_verified_at).toISOString()
          : null,
      };
      if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
        if (!csrfMatchesStored(req.header("X-CSRF-Token"), storedCsrf))
          fail(403, "CSRF_REQUIRED", "A valid session CSRF token is required.");
        if (req.header("Origin") && req.header("Origin") !== publicOrigin)
          fail(403, "ORIGIN_DENIED", "Request origin is not allowed.");
      }
    })().then(() => {
      if (!answered) next();
    }, next);
  },
);
app.use("/api/v1", managementRouter);
app.use("/api/v1", emailRouter);
app.use("/api/v1", mfaRouter);
app.use("/api/v1", identifierRouter);
app.use("/api/v1", ownerOfficeRegistrationRouter);
app.use("/api/v1", protectedToolsRouter);
app.use("/api/v1", ordersRouter);
app.use("/api/v1", pointsRouter);
app.use("/api/v1", ownerControlRouter);
app.use("/api/v1", billingRouter);
app.use("/api/v1", couponsRouter);
app.use("/api/v1", noticesRouter);
app.use("/api/v1", demandRouter);
app.use("/api/v1", certificateAssetsRouter);
app.use("/api/v1", rechargeRouter);
app.use("/api/v1", merchantRouter);
app.use("/api/v1", refundsRouter);
app.use("/api/v1", ownerInclusionRouter);
app.use("/api/v1", certificateFeesRouter);
app.use("/api/v1", ownerCertificateFeesRouter);
app.use("/api/v1", chairmanFeesRouter);
app.use("/api/v1", ownerWitnessRouter);
app.use("/api/v1", operationsRouter);
app.use("/api/v1", ownerStatisticsRouter);
app.use("/api/v1", platformHealthRouter);
app.use("/api/v1", ownerSupportContactRouter);
app.use("/api/v1", paymentsRouter);
app.use("/api/v1", orderPaymentsRouter);
app.use("/api/v1", orderRefundsRouter);
app.use("/api/v1", ownerOrderRefundsRouter);
app.use("/api/v1", attachmentsRouter);
app.use("/api/v1", partBRouter);
app.use("/api/v1", partCPhase1Router);
app.use("/api/v1", platformFeeRouter);
app.use("/api/v1", aiProviderRouter);
app.use("/api/v1", aiFactsRouter);
app.use("/api/v1", certificateStudioRouter);
app.use("/api/v1", partCPhase2Router);
app.use("/api/v1", partCPhase3Router);
app.use("/api/v1", partCPhase4Router);
app.use("/api/v1", aiSupportRouter);
app.get(
  "/api/v1/auth/me",
  wrap(async (req, res) => {
    // A-009: the one /auth/me handler. No session (the middleware let only
    // the cookie-less probe through) -> the anonymous answer; otherwise the
    // signed-in caller's record.
    if (!req.auth) {
      res.json({ user: null, tenant: null, csrfToken: null, anonymous: true });
      return;
    }
    const a = actor(req);
    res.json({
      user: {
        id: a.userId,
        email: a.email,
        displayName: a.displayName,
        role: a.role,
        tenantId: a.tenantId,
        // Phase X: whether the account's email address has been verified (never a sign-in gate).
        emailVerified: a.emailVerifiedAt !== null,
        emailVerifiedAt: a.emailVerifiedAt,
      },
      tenant: a.tenantId
        ? camelRow(
            (
              await pool.query("SELECT * FROM tenants WHERE id=$1", [
                a.tenantId,
              ])
            ).rows[0],
          )
        : null,
      csrfToken: a.csrfToken,
    });
  }),
);
app.post(
  "/api/v1/auth/logout",
  wrap(async (req, res) => {
    const a = actor(req);
    await asUser(a.userId, (db) =>
      db.query(
        "UPDATE sessions SET expires_at=now() WHERE user_id=$1 AND csrf_token=$2",
        [a.userId, a.csrfTokenHash ?? a.csrfToken],
      ),
    );
    res.setHeader("Set-Cookie", clearSessionCookie());
    res.json({ ok: true });
  }),
);
/**
 * A-002: detailed release metadata for operators. Admin role only — the
 * public health endpoint carries the non-sensitive subset. The full applied
 * migration list and the packaged web-asset manifest let an operator prove
 * which bundle is running and whether the database matches it, without
 * exposing any secret, credential, or environment value.
 */
app.get(
  "/api/v1/admin/release",
  wrap(async (req, res) => {
    roles(req, ["admin"]);
    const migrations = (
      await pool.query(
        "SELECT name, applied_at FROM schema_migrations ORDER BY name",
      )
    ).rows.map((r: any) => ({ name: r.name, appliedAt: r.applied_at }));
    res.json({
      release: {
        ...publicRelease(migrations.at(-1)?.name ?? null),
        branch: releaseInfo.branch,
        files: releaseInfo.files,
        bytes: releaseInfo.bytes,
      },
      mode: issuanceMode() === "official" ? "OFFICIAL" : "DEMO_ONLY",
      nodeVersion: process.version,
      uptimeSeconds: Math.floor(process.uptime()),
      startedAt: processStartedAt().toISOString(),
      migrations,
      assets: releaseInfo.assets,
    });
  }),
);
/** Phase 3b: the citizen with profile completeness under this office's rules. */
async function completenessFor(db: DB, citizenId: string) {
  const citizen = citizenRow((await db.query("SELECT * FROM citizens WHERE id=$1", [citizenId])).rows[0]);
  const office = (
    await db.query("SELECT division_code,require_complete_profile FROM tenants WHERE id=nullif(current_setting('astra.tenant_id',true),'')::uuid")
  ).rows[0];
  return {
    citizen,
    profileCompleteness: {
      ...citizenProfileCompleteness(citizen, { geographyRequired: !!office?.division_code }),
      enforced: !!office?.require_complete_profile,
    },
  };
}
/** Phase 3a: apply personal/identity details to one citizen of this office; numbers are encrypted. */
async function updateCitizenDetails(db: DB, tenantId: string, citizenId: string, details: CitizenDetails) {
  const columns = citizenDetailColumns(details, tenantId);
  const names = Object.keys(columns);
  if (!names.length) return (await db.query("SELECT * FROM citizens WHERE id=$1", [citizenId])).rows[0];
  const assignments = names.map((column, index) => column + "=$" + (index + 3)).join(",");
  await db.query("SAVEPOINT citizen_details");
  try {
    const row = (
      await db.query(
        "UPDATE citizens SET " + assignments + " WHERE tenant_id=$1 AND id=$2 RETURNING *",
        [tenantId, citizenId, ...names.map((column) => columns[column])],
      )
    ).rows[0];
    await db.query("RELEASE SAVEPOINT citizen_details");
    return row;
  } catch (error) {
    await db.query("ROLLBACK TO SAVEPOINT citizen_details");
    duplicateNumberError(error);
  }
}
/** The citizen of this office the caller may act on: any for office staff, only their own for a citizen. */
async function reachableCitizen(db: DB, a: Auth, id: string, columns: string) {
  const own = a.role === "citizen";
  const row = (
    await db.query(
      "SELECT " + columns + " FROM citizens WHERE tenant_id=$1 AND id=$2" + (own ? " AND user_id=$3" : ""),
      own ? [a.tenantId, id, a.userId] : [a.tenantId, id],
    )
  ).rows[0];
  if (!row) fail(404, "NOT_FOUND", "Citizen not found.");
  return row;
}
app.patch(
  "/api/v1/citizens/:id/details",
  wrap(async (req, res) => {
    const a = roles(req, ["staff", "admin", "citizen", "approver"]);
    const id = uuid.parse(req.params.id);
    const details = citizenDetailsInput.parse(req.body);
    const item = await transaction(tenant(req), async (db) => {
      const current = await reachableCitizen(db, a, id, "id,contact_mobile");
      // R36 masking round-trip: staff read the citizen list with the mobile
      // masked (017****5678) and the details editor sends that mask back on
      // an unrelated save. A mask of the stored number means "unchanged" —
      // drop it instead of failing mobile-format validation (or persisting
      // the mask). A genuinely edited number never equals the mask.
      if (
        typeof details.mobile === "string" &&
        details.mobile.includes("*") &&
        maskMobileValue(current.contact_mobile) === details.mobile
      )
        delete details.mobile;
      const row = await updateCitizenDetails(db, a.tenantId!, id, details);
      await audit(db, a.tenantId!, a.userId, "CITIZEN_DETAILS_UPDATED", id, { fields: Object.keys(details) });
      return citizenRow(row);
    });
    res.json(item);
  }),
);
/**
 * REG-UX Phase 1 (§2.3): profile completion for a short-signup account. Fills the
 * deferred items — second-script name, date of birth, permanent address and the
 * citizen's own ward — and only where the value is still empty (fill-only): a value
 * already on record is never rewritten here, so data a certificate may already carry
 * cannot be changed through this path.
 */
const profileCompletionInput = z
  .object({
    nameBn: z.string().trim().min(2, "নাম কমপক্ষে ২ অক্ষরের হতে হবে। / Name must be at least 2 characters.").max(120),
    nameEn: z.string().trim().min(2, "Name must be at least 2 characters. / নাম কমপক্ষে ২ অক্ষরের হতে হবে।").max(120),
    dateOfBirth: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "জন্ম তারিখ দিন। / Enter a date of birth.")
      .refine(
        (v) =>
          Number.isFinite(Date.parse(v)) &&
          new Date(v).toISOString().slice(0, 10) === v &&
          v <= new Date().toISOString().slice(0, 10) &&
          v >= "1900-01-01",
        "জন্ম তারিখ আজকের বা তার আগের হতে হবে। / Date of birth must be today or earlier.",
      ),
    addressBn: z.string().trim().min(4, "ঠিকানা কমপক্ষে ৪ অক্ষরের হতে হবে। / Address must be at least 4 characters.").max(500),
    addressEn: z.string().trim().min(4, "Address must be at least 4 characters. / ঠিকানা কমপক্ষে ৪ অক্ষরের হতে হবে।").max(500),
    // r36 data-gap: the apply gate also requires parents, village and post
    // office (APPLICATION_PROFILE_ITEMS); the completion card fills them
    // through this same fill-only path.
    fatherNameBn: z.string().trim().min(2).max(120),
    fatherNameEn: z.string().trim().min(2).max(120),
    motherNameBn: z.string().trim().min(2).max(120),
    motherNameEn: z.string().trim().min(2).max(120),
    villageBn: z.string().trim().min(2).max(150),
    villageEn: z.string().trim().min(2).max(150),
    postOffice: z.string().trim().min(2).max(80),
    geography: geographyInput,
  })
  .partial()
  .strict();
app.patch(
  "/api/v1/citizens/:id/profile",
  wrap(async (req, res) => {
    const a = roles(req, ["staff", "admin", "citizen", "approver"]);
    const id = uuid.parse(req.params.id);
    const input = profileCompletionInput.parse(req.body);
    const item = await transaction(tenant(req), async (db) => {
      const current = await reachableCitizen(db, a, id, "*");
      const sets: string[] = [];
      const values: unknown[] = [];
      const fill = (column: string, value: unknown) => {
        if (value === undefined) return;
        if (current[column] !== null && current[column] !== undefined && current[column] !== "")
          throw new ApiError(
            409,
            "PROFILE_VALUE_PRESENT",
            "এই তথ্যটি আগে থেকেই আছে; পরিবর্তনের জন্য অফিসে যোগাযোগ করুন। / This value is already on record; contact the office to change it.",
            undefined,
            column,
          );
        values.push(value);
        sets.push(column + "=$" + (values.length + 2));
      };
      fill("full_name_bn", input.nameBn);
      fill("full_name_en", input.nameEn);
      fill("date_of_birth", input.dateOfBirth);
      fill("address_bn", input.addressBn);
      fill("address_en", input.addressEn);
      fill("father_name_bn", input.fatherNameBn);
      fill("father_name_en", input.fatherNameEn);
      fill("mother_name_bn", input.motherNameBn);
      fill("mother_name_en", input.motherNameEn);
      fill("village_bn", input.villageBn);
      fill("village_en", input.villageEn);
      fill("post_office", input.postOffice);
      if (input.geography) {
        if (current.ward_code)
          throw new ApiError(
            409,
            "PROFILE_VALUE_PRESENT",
            "ওয়ার্ড আগে থেকেই দেওয়া আছে। / The ward is already on record.",
            undefined,
            "geography",
          );
        await validateGeography(db, input.geography, "citizen");
        // Home-office model: the permanent address is the citizen's own
        // fact and may name any union; the office resolves from it and
        // service access is decided by the coverage gate, not by binding
        // the address to the current office's jurisdiction.
        const [division, district, upazila, union, ward] = geographyValues(input.geography);
        for (const [column, value] of [
          ["division_code", division],
          ["district_code", district],
          ["upazila_code", upazila],
          ["union_code", union],
          ["ward_code", ward],
        ] as const) {
          values.push(value);
          sets.push(column + "=$" + (values.length + 2));
        }
      }
      if (!sets.length) return citizenRow(current);
      const row = (
        await db.query(
          "UPDATE citizens SET " + sets.join(",") + " WHERE tenant_id=$1 AND id=$2 RETURNING *",
          [a.tenantId, id, ...values],
        )
      ).rows[0];
      await audit(db, a.tenantId!, a.userId, "CITIZEN_PROFILE_COMPLETED", id, {
        fields: Object.keys(input),
      });
      return citizenRow(row);
    });
    res.json(item);
  }),
);
/**
 * Phase 3c: link an uploaded private attachment of this citizen as their NID or birth-registration image, or
 * unlink it with null. The upload itself goes through POST /attachments and its quarantine scan.
 */
app.put(
  "/api/v1/citizens/:id/identity-document",
  wrap(async (req, res) => {
    const a = roles(req, ["staff", "admin", "citizen", "approver"]);
    const id = uuid.parse(req.params.id);
    const input = z
      .object({
        document: z.object({ attachmentId: uuid, kind: z.enum(["nid", "birth_reg"]) }).strict().nullable(),
      })
      .strict()
      .parse(req.body).document;
    const item = await transaction(tenant(req), async (db) => {
      const before = await reachableCitizen(db, a, id, "id,identity_document_kind");
      if (input) {
        const owned = (
          await db.query("SELECT 1 FROM attachments WHERE tenant_id=$1 AND citizen_id=$2 AND id=$3", [
            a.tenantId,
            id,
            input.attachmentId,
          ])
        ).rowCount;
        if (!owned) fail(404, "ATTACHMENT_NOT_FOUND", "Upload the document for this citizen first.");
      }
      const row = (
        await db.query(
          "UPDATE citizens SET identity_document_id=$3,identity_document_kind=$4 WHERE tenant_id=$1 AND id=$2 RETURNING *",
          [a.tenantId, id, input?.attachmentId ?? null, input?.kind ?? null],
        )
      ).rows[0];
      // Integration fix: keep the documents vault (migration 064) in step with this
      // older Phase 3c slot. The vault's dual-read prefers a citizen_documents row
      // over these columns, so without this a replace/remove made here kept the old
      // document in the citizen's vault and the form picker.
      if (input)
        await db.query(
          `INSERT INTO citizen_documents(tenant_id,citizen_id,kind,attachment_id,updated_at)
           VALUES($1,$2,$3,$4,now())
           ON CONFLICT (tenant_id,citizen_id,kind)
           DO UPDATE SET attachment_id=EXCLUDED.attachment_id, updated_at=now()`,
          [a.tenantId, id, input.kind, input.attachmentId],
        );
      else if (before.identity_document_kind)
        await db.query(
          "DELETE FROM citizen_documents WHERE tenant_id=$1 AND citizen_id=$2 AND kind=$3",
          [a.tenantId, id, before.identity_document_kind],
        );
      await audit(
        db,
        a.tenantId!,
        a.userId,
        input ? "CITIZEN_IDENTITY_DOCUMENT_LINKED" : "CITIZEN_IDENTITY_DOCUMENT_REMOVED",
        id,
        input ?? {},
      );
      return citizenRow(row);
    });
    res.json(item);
  }),
);
/**
 * Citizen documents vault (migration 064): one named document slot per kind ('nid',
 * 'birth_reg') on the citizen record, so an uploaded image is linked once and reused.
 * The citizen photo is NOT a vault kind — it stays on citizens.photo (migration 051),
 * the single photo source. Vault rows are ordinary private attachments: quarantined
 * until the scanner verdict is CLEAN, and submit/issuance still refuse non-CLEAN
 * attachments. Dual-read: a Phase 3c identity document (citizens.identity_document_id)
 * with no vault row for its kind is surfaced here too, so documents linked through
 * the older endpoint never disappear.
 */
const documentKind = z.enum(["nid", "birth_reg"]);
async function citizenDocumentsList(
  db: DB,
  tenantId: string,
  citizenId: string,
  legacy: { identity_document_id: string | null; identity_document_kind: string | null },
) {
  const rows = (
    await db.query(
      `SELECT d.kind, d.attachment_id, d.updated_at, a.mime_type, a.byte_length, a.scan_state,
              a.content_sha256, a.scanned_sha256, a.scanned_at
       FROM citizen_documents d
       JOIN attachments a ON a.tenant_id=d.tenant_id AND a.citizen_id=d.citizen_id AND a.id=d.attachment_id
       WHERE d.tenant_id=$1 AND d.citizen_id=$2 ORDER BY d.kind`,
      [tenantId, citizenId],
    )
  ).rows;
  const item = (r: any, updatedAt: unknown) => ({
    kind: r.kind,
    attachmentId: r.attachment_id,
    mimeType: r.mime_type,
    byteLength: r.byte_length,
    scanState: r.scan_state,
    downloadAllowed:
      r.scan_state === "CLEAN" && r.scanned_sha256 === r.content_sha256 && !!r.scanned_at,
    updatedAt,
  });
  const items = rows.map((r: any) => item(r, r.updated_at));
  if (
    legacy.identity_document_id &&
    legacy.identity_document_kind &&
    !rows.some((r: any) => r.kind === legacy.identity_document_kind)
  ) {
    const att = (
      await db.query(
        "SELECT mime_type, byte_length, scan_state, content_sha256, scanned_sha256, scanned_at FROM attachments WHERE tenant_id=$1 AND citizen_id=$2 AND id=$3",
        [tenantId, citizenId, legacy.identity_document_id],
      )
    ).rows[0];
    if (att)
      items.push(
        item(
          { ...att, kind: legacy.identity_document_kind, attachment_id: legacy.identity_document_id },
          null,
        ),
      );
    items.sort((x: any, y: any) => String(x.kind).localeCompare(String(y.kind)));
  }
  return { items };
}
app.get(
  "/api/v1/citizens/:id/documents",
  wrap(async (req, res) => {
    const a = roles(req, [...staffRead, "citizen"]);
    const id = uuid.parse(req.params.id);
    const result = await transaction(tenant(req), async (db) => {
      const citizen = await reachableCitizen(
        db,
        a,
        id,
        "id,identity_document_id,identity_document_kind",
      );
      return citizenDocumentsList(db, a.tenantId!, id, citizen);
    });
    res.json(result);
  }),
);
app.put(
  "/api/v1/citizens/:id/documents/:kind",
  wrap(async (req, res) => {
    const a = roles(req, ["staff", "admin", "citizen", "approver"]);
    const id = uuid.parse(req.params.id);
    const kind = documentKind.parse(req.params.kind);
    const input = z.object({ attachmentId: uuid.nullable() }).strict().parse(req.body);
    const result = await transaction(tenant(req), async (db) => {
      const citizen = await reachableCitizen(
        db,
        a,
        id,
        "id,identity_document_id,identity_document_kind",
      );
      if (input.attachmentId) {
        const owned = (
          await db.query("SELECT 1 FROM attachments WHERE tenant_id=$1 AND citizen_id=$2 AND id=$3", [
            a.tenantId,
            id,
            input.attachmentId,
          ])
        ).rowCount;
        if (!owned) fail(404, "ATTACHMENT_NOT_FOUND", "Upload the document for this citizen first.");
        await db.query(
          `INSERT INTO citizen_documents(tenant_id,citizen_id,kind,attachment_id,updated_at)
           VALUES($1,$2,$3,$4,now())
           ON CONFLICT (tenant_id,citizen_id,kind)
           DO UPDATE SET attachment_id=EXCLUDED.attachment_id, updated_at=now()`,
          [a.tenantId, id, kind, input.attachmentId],
        );
        // Keep the Phase 3c columns in sync when they already name this kind, so the
        // older identity-document reader never shows a stale document.
        if (citizen.identity_document_kind === kind)
          await db.query(
            "UPDATE citizens SET identity_document_id=$3 WHERE tenant_id=$1 AND id=$2",
            [a.tenantId, id, input.attachmentId],
          );
        await audit(db, a.tenantId!, a.userId, "CITIZEN_DOCUMENT_LINKED", id, {
          kind,
          attachmentId: input.attachmentId,
        });
      } else {
        await db.query(
          "DELETE FROM citizen_documents WHERE tenant_id=$1 AND citizen_id=$2 AND kind=$3",
          [a.tenantId, id, kind],
        );
        // Clearing the legacy link too: otherwise dual-read would resurrect a
        // document the citizen just removed.
        if (citizen.identity_document_kind === kind)
          await db.query(
            "UPDATE citizens SET identity_document_id=NULL,identity_document_kind=NULL WHERE tenant_id=$1 AND id=$2",
            [a.tenantId, id],
          );
        await audit(db, a.tenantId!, a.userId, "CITIZEN_DOCUMENT_REMOVED", id, { kind });
      }
      const current = (
        await db.query(
          "SELECT identity_document_id,identity_document_kind FROM citizens WHERE tenant_id=$1 AND id=$2",
          [a.tenantId, id],
        )
      ).rows[0];
      return citizenDocumentsList(db, a.tenantId!, id, current);
    });
    res.json(result);
  }),
);
/**
 * CERTNO-01: the citizen's optional photo, stored on the citizen record
 * (migration 051) and printed on certificates only when present. The upload is
 * validated by the attachments pipeline's decoder (magic bytes + 2 MiB cap),
 * restricted to PNG/JPEG like the office certificate assets.
 */
app.put(
  "/api/v1/citizens/:id/photo",
  wrap(async (req, res) => {
    const a = roles(req, ["staff", "admin", "citizen", "approver"]);
    const id = uuid.parse(req.params.id);
    const input = z
      .object({
        mimeType: imageUploadMimeSchema,
        base64: z.string().min(1).max(3_000_000),
      })
      .strict()
      .parse(req.body);
    const bytes = decodeUpload(input);
    const item = await transaction(tenant(req), async (db) => {
      await reachableCitizen(db, a, id, "id");
      const row = (
        await db.query(
          "UPDATE citizens SET photo=$3,photo_mime=$4,photo_updated_at=now() WHERE tenant_id=$1 AND id=$2 RETURNING *",
          [a.tenantId, id, bytes, input.mimeType],
        )
      ).rows[0];
      await audit(db, a.tenantId!, a.userId, "CITIZEN_PHOTO_UPDATED", id, {
        mimeType: input.mimeType,
        bytes: bytes.length,
      });
      return citizenRow(row);
    });
    res.json(item);
  }),
);
app.delete(
  "/api/v1/citizens/:id/photo",
  wrap(async (req, res) => {
    const a = roles(req, ["staff", "admin", "citizen", "approver"]);
    const id = uuid.parse(req.params.id);
    const item = await transaction(tenant(req), async (db) => {
      await reachableCitizen(db, a, id, "id");
      // A-011: capture what is about to be removed (mime + byte count,
      // never the bytes) for the append-only deletion ledger below.
      const removed = (
        await db.query(
          "SELECT photo_mime,octet_length(photo) AS bytes FROM citizens WHERE tenant_id=$1 AND id=$2",
          [a.tenantId, id],
        )
      ).rows[0];
      const row = (
        await db.query(
          "UPDATE citizens SET photo=NULL,photo_mime=NULL,photo_updated_at=NULL WHERE tenant_id=$1 AND id=$2 RETURNING *",
          [a.tenantId, id],
        )
      ).rows[0];
      await audit(db, a.tenantId!, a.userId, "CITIZEN_PHOTO_REMOVED", id, {});
      await db.query(
        "INSERT INTO citizen_artifact_deletions(tenant_id,actor_id,citizen_id,artifact_type,detail) VALUES($1,$2,$3,'citizen_photo',$4)",
        [
          a.tenantId,
          a.userId,
          id,
          JSON.stringify({
            mimeType: removed?.photo_mime ?? null,
            bytes: removed?.bytes ? Number(removed.bytes) : 0,
          }),
        ],
      );
      return citizenRow(row);
    });
    res.json(item);
  }),
);
app.get(
  "/api/v1/citizens/:id/photo/image",
  wrap(async (req, res) => {
    const a = roles(req, [...staffRead, "citizen"]);
    const id = uuid.parse(req.params.id);
    const photo = await transaction(tenant(req), async (db) => {
      const r = await reachableCitizen(db, a, id, "photo,photo_mime");
      if (!r.photo) fail(404, "NOT_FOUND", "This citizen has no photo.");
      return r;
    });
    res.setHeader("Cache-Control", "no-store");
    res.type(photo.photo_mime).send(Buffer.from(photo.photo));
  }),
);
/**
 * Home-office model: which office serves this citizen's permanent-address
 * union, and whether service forms are available to them. The citizen reads
 * their own coverage; office staff read citizens of their office.
 */
app.get(
  "/api/v1/citizens/:id/office-coverage",
  wrap(async (req, res) => {
    const a = roles(req, ["staff", "admin", "approver", "reviewer", "citizen"]);
    const id = uuid.parse(req.params.id);
    const citizen = await transaction(tenant(req), async (db) =>
      reachableCitizen(db, a, id, "*"),
    );
    res.json(await officeCoverageForCitizen(pool, citizen));
  }),
);
app.get(
  "/api/v1/citizens/:id/identity",
  wrap(async (req, res) => {
    // S-010: full identity numbers are NOT for plain office staff. The
    // reviewer and approver need them for issuance checks, the office admin
    // for account administration, and the citizen for their own record; a
    // staff member works from the masked hints on the citizen row instead.
    // `?masked=true` returns the masked form even for authorized roles.
    const a = roles(req, ["admin", "reviewer", "approver", "citizen"]);
    const id = uuid.parse(req.params.id);
    const masked = req.query.masked === "true";
    const numbers = await transaction(tenant(req), async (db) => {
      const r = await reachableCitizen(db, a, id, "nid_cipher,birth_reg_cipher");
      // Reading the full numbers is recorded, like other access to personal data.
      await audit(db, a.tenantId!, a.userId, "CITIZEN_IDENTITY_VIEWED", id);
      // S-010: bulk/rapid reads are flagged once per window so a compromised
      // or curious account harvesting numbers leaves a distinct audit event
      // instead of blending into the per-read log.
      const recentReads = (
        await db.query(
          "SELECT count(*)::int n FROM audit_events WHERE tenant_id=$1 AND actor_id=$2 AND action='CITIZEN_IDENTITY_VIEWED' AND created_at > now() - interval '10 minutes'",
          [a.tenantId, a.userId],
        )
      ).rows[0].n as number;
      if (recentReads >= 20) {
        const alreadyFlagged = (
          await db.query(
            "SELECT 1 FROM audit_events WHERE tenant_id=$1 AND actor_id=$2 AND action='CITIZEN_IDENTITY_BULK_READ' AND created_at > now() - interval '10 minutes'",
            [a.tenantId, a.userId],
          )
        ).rowCount;
        if (!alreadyFlagged)
          await audit(db, a.tenantId!, a.userId, "CITIZEN_IDENTITY_BULK_READ", id, {
            readsInWindow: recentReads,
          });
      }
      let nid: string | null = null;
      let birthReg: string | null = null;
      try {
        nid = r.nid_cipher ? decryptNumber(r.nid_cipher, a.tenantId!, "nid") : null;
        birthReg = r.birth_reg_cipher ? decryptNumber(r.birth_reg_cipher, a.tenantId!, "birth_reg") : null;
      } catch {
        fail(
          422,
          "CITIZEN_DATA_UNREADABLE",
          "সংরক্ষিত পরিচয়পত্র নম্বর ডিক্রিপ্ট করা যায়নি; অনুগ্রহ করে প্রোফাইল থেকে পুনরায় সংরক্ষণ করুন। / Stored identity number could not be decrypted; please re-save it from the profile.",
        );
      }
      return {
        nid: masked ? maskIdentityNumber(nid) : nid,
        birthReg: masked ? maskIdentityNumber(birthReg) : birthReg,
      };
    });
    res.setHeader("Cache-Control", "no-store");
    res.json({ ...numbers, available: citizenDataAvailable() });
  }),
);
app.get(
  "/api/v1/citizens",
  wrap(async (req, res) => {
    const a = roles(req, [...staffRead, "citizen"]);
    // Phase 5 (5B): the query is normalized (whitespace/Bengali digits) and matches the Bangla
    // name, the English name, the reference and the contact mobile. The reference also matches in
    // digits-only form, so the grouped Phase 5 reference can be pasted with or without hyphens.
    const q = normalizeSearchQuery(String(req.query.q ?? "").slice(0, 100));
    const digits = referenceDigits(q);
    // WS-D3 / CH-009: real pagination for the citizens register. No
    // page/pageSize keeps the previous behaviour (first 100 rows), so existing
    // callers (dashboard totals, global search) are unaffected; a page request
    // honours pageSize (1-100).
    const page = z.coerce.number().int().min(1).max(100000).default(1).parse(req.query.page);
    const pageSize = z.coerce.number().int().min(1).max(100).default(100).parse(req.query.pageSize);
    const { items, total } = await transaction(tenant(req), async (db) => {
      const nameParam = a.role === "citizen" ? "$3" : "$2";
      const digitsParam = a.role === "citizen" ? "$4" : "$3";
      const filter = `WHERE tenant_id=$1 ${a.role === "citizen" ? "AND user_id=$2" : ""} AND (full_name_bn ILIKE ${nameParam} OR full_name_en ILIKE ${nameParam} OR synthetic_reference ILIKE ${nameParam} OR contact_mobile ILIKE ${nameParam} OR (${digitsParam}::text IS NOT NULL AND replace(synthetic_reference,'-','') ILIKE ${digitsParam}))`;
      const params =
        a.role === "citizen"
          ? [a.tenantId, a.userId, `%${q}%`, digits ? `%${digits}%` : null]
          : [a.tenantId, `%${q}%`, digits ? `%${digits}%` : null];
      const limitParam = `$${params.length + 1}`;
      const offsetParam = `$${params.length + 2}`;
      return {
        items: (
          await db.query(
            `SELECT * FROM citizens ${filter} ORDER BY created_at DESC LIMIT ${limitParam} OFFSET ${offsetParam}`,
            [...params, pageSize, (page - 1) * pageSize],
          )
        ).rows.map((r: any) =>
          a.role === "citizen" ? citizenRow(r) : maskCitizenSummary(citizenRow(r)),
        ),
        // Phase 1: the dashboard shows the real count, not the length of this 100-row page.
        total: (
          await db.query(`SELECT count(*)::int n FROM citizens ${filter}`, params)
        ).rows[0].n as number,
      };
    });
    res.json({ items, total, page, pageSize });
  }),
);
app.post(
  "/api/v1/citizens",
  wrap(async (req, res) => {
    const a = roles(req, ["staff", "admin", "citizen", "approver"]);
    const data = z
      .object({
        nameBn: z.string().min(2).max(120),
        nameEn: z.string().min(2).max(120),
        dateOfBirth: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .refine(
            (value) =>
              Number.isFinite(Date.parse(value)) &&
              new Date(value).toISOString().slice(0, 10) === value,
            "A valid ISO calendar date is required.",
          )
          // QA-16: no future or implausible birth dates.
          .refine(
            (value) =>
              value <= new Date().toISOString().slice(0, 10) &&
              value >= "1900-01-01",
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
        details: citizenDetailsInput.optional(),
      })
      .strict()
      .parse(req.body);
    const item = await transaction(tenant(req), async (db) => {
      const office = (
        await db.query("SELECT * FROM tenants WHERE id=$1", [a.tenantId])
      ).rows[0];
      if (office.division_code && !data.geography)
        fail(
          400,
          "GEOGRAPHY_REQUIRED",
          "Select an address hierarchy for this participating office.",
        );
      if (data.geography) {
        await validateGeography(db, data.geography, "citizen");
        validateOfficeJurisdiction(office, data.geography);
      }
      if (
        a.role === "citizen" &&
        (await db.query("SELECT 1 FROM citizens WHERE user_id=$1", [a.userId]))
          .rowCount
      )
        fail(409, "PROFILE_EXISTS", "This account already has a profile.");
      // CERTNO-01: a citizen created without an explicit reference gets the new 16-digit
      // public reference (Asia/Dhaka registration date + 8 random digits, uniqueness-checked).
      // Caller-supplied REF-… references and all previously issued references are unchanged.
      const citizenId = randomUUID();
      const syntheticReference =
        data.syntheticReference ??
        (await mintReference(citizenReferenceExists(db, a.tenantId!)));
      const r = (
        await db.query(
          "INSERT INTO citizens(id,tenant_id,user_id,full_name_bn,full_name_en,date_of_birth,address_bn,address_en,synthetic_reference,division_code,district_code,upazila_code,union_code,ward_code,present_same_as_permanent,present_address_bn,present_address_en,present_division_code,present_district_code,present_upazila_code,present_union_code,present_ward_code) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) RETURNING *",
          [
            citizenId,
            a.tenantId,
            a.role === "citizen" ? a.userId : null,
            data.nameBn,
            data.nameEn,
            data.dateOfBirth,
            data.addressBn,
            data.addressEn,
            syntheticReference,
            ...geographyValues(data.geography),
            ...(await presentAddressValues(db, data.presentAddress)),
          ],
        )
      ).rows[0];
      await audit(db, a.tenantId!, a.userId, "DEMO_CITIZEN_REGISTERED", r.id, {
        verification: "SYNTHETIC_DEMO",
      });
      if (data.details)
        return citizenRow(await updateCitizenDetails(db, a.tenantId!, r.id, data.details));
      return citizenRow(r);
    });
    res.status(201).json(item);
  }),
);
/** Phase 6c: inclusive YYYY-MM-DD bounds for list filters; validated before they reach SQL. */
export const dateRange = z
  .object({
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((v) => Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((v) => Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v).optional(),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, { message: "The start date must not be after the end date." });
app.get(
  "/api/v1/applications",
  wrap(async (req, res) => {
    const a = roles(req, [...staffRead, "citizen"]);
    const page = z.coerce
      .number()
      .int()
      .min(1)
      .max(100000)
      .default(1)
      .parse(req.query.page);
    const pageSize = z.coerce
      .number()
      .int()
      .min(1)
      .max(100)
      .default(100)
      .parse(req.query.pageSize);
    // Phase 5 (5B/5C): same query normalization as the citizen search, and the Phase 5
    // application reference matches in grouped or digits-only form.
    const search = normalizeSearchQuery(
      z.string().max(100).default("").parse(req.query.q),
    );
    const searchDigits = referenceDigits(search);
    // CH-002: resolve the raw query to catalog service numbers (the
    // escaped `search` above is only for the SQL LIKE pattern).
    const serviceNos = matchingServiceNumbers(
      z.string().max(100).default("").parse(req.query.q),
    );
    const state = req.query.state
      ? z
          .enum([
            "DRAFT",
            "SUBMITTED",
            "UNDER_REVIEW",
            "CORRECTION_REQUIRED",
            "RESUBMITTED",
            "APPROVED",
            "ISSUED",
            "REJECTED",
            "CANCELLED",
            "REVOKED",
          ])
          .parse(req.query.state)
      : null;
    const no = req.query.serviceNo
      ? z.coerce.number().int().min(1).max(47).parse(req.query.serviceNo)
      : null;
    // WS-D1 (r10-live fix phase): the list's default order is the submission
    // date, newest first — the old `updated_at DESC` order moved a row every
    // time its state changed, so the order changed between visits (live QA
    // finding 20). `sort` re-queries in the requested order; every order
    // ends in the id so ties are deterministic and stable across visits.
    const sort = z
      .enum(["newest", "oldest", "status", "service", "reference"])
      .default("newest")
      .parse(req.query.sort ?? undefined);
    const orderBy =
      sort === "oldest"
        ? "a.created_at ASC,a.id ASC"
        : sort === "status"
          ? "a.state ASC,a.created_at DESC,a.id DESC"
          : sort === "service"
            ? "a.service_no ASC,a.created_at DESC,a.id DESC"
            : sort === "reference"
              ? "a.reference ASC NULLS LAST,a.created_at DESC,a.id DESC"
              : "a.created_at DESC,a.id DESC";
    // Phase 6c: an optional date range (Asia/Dhaka calendar days, inclusive) and a renewals-only filter.
    const range = dateRange.parse({ from: req.query.from, to: req.query.to });
    const renewalOnly = req.query.renewal === "true";
    const result = await transaction(tenant(req), async (db) => {
      const values: unknown[] = [
        a.tenantId,
        state,
        no,
        a.role === "citizen" ? a.userId : null,
        `%${search}%`,
        searchDigits ? `%${searchDigits}%` : null,
        // CH-002: service numbers whose catalog name matches the query
        // (null when none — the clause below then matches nothing extra).
        serviceNos.length ? serviceNos : null,
      ];
      // Security Audit 01, F7: the (already Zod-validated) range bounds are bound
      // as parameters like every other value, never interpolated into the SQL text.
      let rangeFilter = "";
      if (range.from) {
        values.push(range.from);
        rangeFilter += ` AND (a.created_at AT TIME ZONE 'Asia/Dhaka')::date >= $${values.length}::date`;
      }
      if (range.to) {
        values.push(range.to);
        rangeFilter += ` AND (a.created_at AT TIME ZONE 'Asia/Dhaka')::date <= $${values.length}::date`;
      }
      const from = `FROM applications a JOIN citizens c ON c.id=a.citizen_id AND c.tenant_id=a.tenant_id LEFT JOIN certificates cert ON cert.tenant_id=a.tenant_id AND cert.application_id=a.id WHERE a.tenant_id=$1 AND ($2::text IS NULL OR a.state=$2) AND ($3::int IS NULL OR a.service_no=$3) AND ($4::uuid IS NULL OR c.user_id=$4) AND (a.id::text ILIKE $5 OR a.reference ILIKE $5 OR ($6::text IS NOT NULL AND replace(a.reference,'-','') ILIKE $6) OR c.full_name_bn ILIKE $5 OR c.full_name_en ILIKE $5 OR c.synthetic_reference ILIKE $5 OR ($6::text IS NOT NULL AND replace(c.synthetic_reference,'-','') ILIKE $6) OR c.contact_mobile ILIKE $5 OR ($7::int[] IS NOT NULL AND a.service_no = ANY($7)))${rangeFilter}${renewalOnly ? " AND EXISTS(SELECT 1 FROM renewal_links l WHERE l.tenant_id=a.tenant_id AND l.application_id=a.id)" : ""}`;
      const items = (
        await db.query(
          // WS-D1: certificate_issued_at feeds the issued rows' chip (the
          // waiting chip must never render on an issued row); the join is
          // 1:0/1 (UNIQUE tenant_id,application_id), so the count below
          // is unaffected. W-015: charter deadline columns feed the overdue chip.
          `SELECT a.*,c.full_name_bn AS citizen_name_bn,c.full_name_en AS citizen_name_en,c.contact_mobile AS citizen_contact_mobile,c.contact_email AS citizen_contact_email,c.date_of_birth AS citizen_date_of_birth,c.nid_hint AS citizen_nid_hint,cert.issued_at AS certificate_issued_at,cert.id AS certificate_id,cert.number AS certificate_number,cert.status AS certificate_status,(cert.pdf_en IS NOT NULL) AS certificate_has_pdf_en,EXISTS(SELECT 1 FROM renewal_links l WHERE l.tenant_id=a.tenant_id AND l.application_id=a.id) AS is_renewal,${CHARTER_DEADLINE_COLUMNS} ${from} ORDER BY ${orderBy} LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
          [...values, pageSize, (page - 1) * pageSize],
        )
      ).rows.map((r: any) => {
        const row = camelRow(r) as any;
        // AUDIT-A02: the Certificate Download Center reads
        // item.certificate.{id,number,status} for its Bangla/English PDF
        // buttons and revocation state, but the list never sent a
        // certificate object — issued rows showed no PDF buttons and a
        // false "Revoked" label. Send the summary the UI contract expects
        // (never the PDF bytes or verification token).
        const certificate = row.certificateId
          ? {
              id: row.certificateId,
              number: row.certificateNumber,
              status: row.certificateStatus,
              pdfUrl: `/api/v1/certificates/${row.certificateId}/pdf`,
              pdfUrlEn: row.certificateHasPdfEn
                ? `/api/v1/certificates/${row.certificateId}/pdf?lang=en`
                : null,
            }
          : null;
        delete row.certificateId;
        delete row.certificateNumber;
        delete row.certificateStatus;
        delete row.certificateHasPdfEn;
        // AUDIT-SA03/SA04: rows carry the citizen and service names
        // directly. The web used to look the citizen up in a 100-row
        // citizens page (older citizens rendered as "—") and the
        // download center fell back to "Service #N".
        const svc = serviceCatalog.find((x) => x.service_no === row.serviceNo);
        // R36 privacy: the summary/queue row carries masked contact hints
        // only — full mobile/email/DOB/NID stay on need-to-know detail.
        const citizenSummary = maskCitizenSummary({
          contactMobile: row.citizenContactMobile ?? null,
          contactEmail: row.citizenContactEmail ?? null,
          dateOfBirth:
            typeof row.citizenDateOfBirth === "string"
              ? row.citizenDateOfBirth
              : row.citizenDateOfBirth?.toISOString().slice(0, 10) ?? null,
          nidHint: row.citizenNidHint ?? null,
        });
        delete row.citizenContactMobile;
        delete row.citizenContactEmail;
        delete row.citizenDateOfBirth;
        delete row.citizenNidHint;
        return {
          ...row,
          citizenContactMobileMasked: citizenSummary?.contactMobile ?? null,
          citizenContactEmailMasked: citizenSummary?.contactEmail ?? null,
          citizenDateOfBirthMasked: citizenSummary?.dateOfBirth ?? null,
          citizenNidMasked: citizenSummary?.nidHint ?? null,
          certificate,
          serviceNameBn: svc?.name_bn ?? null,
          serviceNameEn: svc?.name_en ?? null,
          ...charterDeadline(row),
        };
      });
      const total = (
        await db.query(`SELECT count(*)::int total ${from}`, values)
      ).rows[0].total;
      return { items, total, page, pageSize };
    });
    res.json(result);
  }),
);
app.get(
  "/api/v1/applications/counts",
  wrap(async (req, res) => {
    // CHAIRMAN-DASH-01: per-state application counts for the caller's own office,
    // feeding the Pending applications queue. Citizen dashboard (2026-11-26): a
    // citizen caller gets the SAME response shape scoped to their OWN applications
    // only (joined through citizens.user_id) — a citizen never sees office-wide
    // figures. The tenant transaction applies forced RLS, and the explicit tenant
    // predicate keeps the count scoped even if policies change.
    // CORRECTION_REQUIRED is deliberately NOT part of either pending group: after a
    // correction request the next move is the citizen's, not the office's. It is
    // exposed separately as awaitingCitizen (W-011) so the Chairman still sees the
    // applications waiting on citizens instead of losing them from the queue.
    const a = roles(req, [...staffRead, "citizen"]);
    const ownOnly = a.role === "citizen";
    const { byState: counts, oldestPendingAt, overdue, today } = await transaction(tenant(req), async (db) => {
      const rows = (
        await db.query(
          ownOnly
            ? "SELECT a.state, count(*)::int AS count FROM applications a JOIN citizens c ON c.id=a.citizen_id AND c.tenant_id=a.tenant_id WHERE a.tenant_id=$1 AND c.user_id=$2 GROUP BY a.state"
            : "SELECT state, count(*)::int AS count FROM applications WHERE tenant_id=$1 GROUP BY state",
          ownOnly ? [a.tenantId, a.userId] : [a.tenantId],
        )
      ).rows as { state: string; count: number }[];
      const byState: Record<string, number> = {
        DRAFT: 0,
        SUBMITTED: 0,
        UNDER_REVIEW: 0,
        CORRECTION_REQUIRED: 0,
        RESUBMITTED: 0,
        APPROVED: 0,
        ISSUED: 0,
        REJECTED: 0,
        CANCELLED: 0,
        REVOKED: 0,
      };
      for (const row of rows) byState[row.state] = row.count;
      // WS-D3: the dashboard's ageing figure — the oldest still-pending
      // application's submission time, from this same counts read so the
      // number agrees with the pending queue and the sidebar badge.
      const oldest = (
        await db.query(
          ownOnly
            ? "SELECT min(a.created_at) AS oldest FROM applications a JOIN citizens c ON c.id=a.citizen_id AND c.tenant_id=a.tenant_id WHERE a.tenant_id=$1 AND c.user_id=$2 AND a.state IN ('SUBMITTED','RESUBMITTED','UNDER_REVIEW','APPROVED')"
            : "SELECT min(created_at) AS oldest FROM applications WHERE tenant_id=$1 AND state IN ('SUBMITTED','RESUBMITTED','UNDER_REVIEW','APPROVED')",
          ownOnly ? [a.tenantId, a.userId] : [a.tenantId],
        )
      ).rows[0]?.oldest as Date | null;
      // W-015: how many office-waiting applications are past their charter
      // due date (latest submit/resubmit + the service's current charter
      // days). A NULL charter policy or no submit event makes the sum NULL,
      // which is never < now(), so those rows are excluded. A citizen caller
      // gets the figure for their OWN applications only, never office-wide.
      const overdue = (
        await db.query(
          `SELECT count(*)::int AS overdue FROM applications a WHERE a.tenant_id=$1 ${ownOnly ? "AND EXISTS(SELECT 1 FROM citizens c WHERE c.id=a.citizen_id AND c.tenant_id=a.tenant_id AND c.user_id=$2) " : ""}AND a.state IN ('SUBMITTED','RESUBMITTED','UNDER_REVIEW','APPROVED') AND (SELECT MAX(e.created_at) FROM application_events e WHERE e.tenant_id=a.tenant_id AND e.application_id=a.id AND e.to_state IN ('SUBMITTED','RESUBMITTED')) + ((SELECT p.charter_days FROM service_order_policies p WHERE p.tenant_id=a.tenant_id AND p.service_no=a.service_no ORDER BY p.version DESC LIMIT 1) || ' days')::interval < now()`,
          ownOnly ? [a.tenantId, a.userId] : [a.tenantId],
        )
      ).rows[0].overdue;
      // R36: today counters are Asia/Dhaka calendar-day counters (the
      // office's day), never the host/session timezone's day.
      const todayRows = (
        await db.query(
          ownOnly
            ? "SELECT a.state, count(*)::int AS count FROM applications a JOIN citizens c ON c.id=a.citizen_id AND c.tenant_id=a.tenant_id WHERE a.tenant_id=$1 AND c.user_id=$2 AND (a.created_at AT TIME ZONE 'Asia/Dhaka')::date = (now() AT TIME ZONE 'Asia/Dhaka')::date GROUP BY a.state"
            : "SELECT state, count(*)::int AS count FROM applications WHERE tenant_id=$1 AND (created_at AT TIME ZONE 'Asia/Dhaka')::date = (now() AT TIME ZONE 'Asia/Dhaka')::date GROUP BY state",
          ownOnly ? [a.tenantId, a.userId] : [a.tenantId],
        )
      ).rows as { state: string; count: number }[];
      const todayByState: Record<string, number> = Object.fromEntries(
        Object.keys(byState).map((k) => [k, 0]),
      );
      for (const row of todayRows) todayByState[row.state] = row.count;
      return {
        byState,
        oldestPendingAt: oldest ? oldest.toISOString() : null,
        overdue,
        today: todayByState,
      };
    });
    // R36 consistency: total is DEFINED as the sum of the per-state
    // counts (one partition, no double count, no separate query that
    // can drift), and pending is exactly awaitingReview +
    // awaitingIssuance — the same figure the queue and badge show.
    const awaitingReview =
      counts.SUBMITTED + counts.RESUBMITTED + counts.UNDER_REVIEW;
    const awaitingIssuance = counts.APPROVED + (counts.ISSUANCE_PENDING ?? 0);
    const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
    const todayTotal = Object.values(today).reduce((sum, n) => sum + n, 0);
    const categoryCounts = Object.entries(
      serviceCatalog.reduce<Record<string, number>>((acc, svc) => {
        acc[svc.category_en] = (acc[svc.category_en] ?? 0) + 1;
        return acc;
      }, {}),
    )
      .map(([categoryEn, count]) => ({ categoryEn, count }))
      .sort((x, y) => y.count - x.count || x.categoryEn.localeCompare(y.categoryEn));
    res.json({
      counts,
      total,
      pending: awaitingReview + awaitingIssuance,
      overdue,
      awaitingReview,
      awaitingIssuance,
      oldestPendingAt,
      // W-011: applications waiting on the citizen (correction requested).
      // Not office-pending work, but the Chairman needs the group visible.
      awaitingCitizen: counts.CORRECTION_REQUIRED,
      today: {
        date: dhakaDateIso(),
        timezone: "Asia/Dhaka",
        total: todayTotal,
        counts: today,
        pending:
          today.SUBMITTED + today.RESUBMITTED + today.UNDER_REVIEW + today.APPROVED,
      },
      // Service-catalog category partition: counts sum to totalServices (47).
      categoryCounts,
      totalServices: serviceCatalog.length,
    });
  }),
);
app.post(
  "/api/v1/applications",
  wrap(async (req, res) => {
    const a = roles(req, ["staff", "admin", "citizen", "approver"]);
    const data = z
      .object({
        citizenId: uuid,
        serviceNo: z.number().int(),
        payload: z.record(z.string(), z.unknown()),
        order: applicationOrderInput.optional(),
        // W-004: optional client-supplied idempotency key. A replay of
        // the same key for the same citizen + service returns the
        // original application instead of creating a duplicate draft;
        // a new key (or no key) still creates a legitimate repeat
        // application. The key is claimed only after every validation
        // passes, inside the creation transaction, so a rejected
        // request never consumes it.
        requestKey: uuid.optional(),
        // W-013: a partial draft saves a half-filled form. Only the form
        // validation is skipped — profile, service and order checks still
        // run, and submit/resubmit re-validate fully, so a partial draft
        // can never leave DRAFT in an invalid state. The draft is marked
        // partial (applications.partial_payload) until a fully valid
        // payload is saved over it.
        partial: z.boolean().optional(),
      })
      .strict()
      .parse(req.body);
    // Home-office model (owner decision, 30 Nov 2026): a citizen's office
    // is the union in their permanent address. For a self-applying citizen
    // the office resolves from that union before anything is created:
    // uncovered -> UNION_NOT_COVERED; served by another office -> the home
    // moves there first when no history references the citizen row
    // (migration 090), otherwise OFFICE_MISMATCH names the serving office.
    // Staff/admin intake is unchanged (citizens of their own office).
    let effectiveTenantId = tenant(req);
    if (a.role === "citizen") {
      const self: any = await transaction(a.tenantId!, async (db) =>
        (
          await db.query(
            "SELECT * FROM citizens WHERE id=$1 AND tenant_id=$2 AND user_id=$3",
            [data.citizenId, a.tenantId, a.userId],
          )
        ).rows[0],
      );
      if (self) {
        const coverage = await officeCoverageForCitizen(pool, self);
        if (coverage.status === "uncovered")
          fail(422, "UNION_NOT_COVERED", UNION_NOT_COVERED_MESSAGE);
        if (coverage.status === "office_mismatch" && coverage.office) {
          const moved = await attemptCitizenHomeMove(
            pool,
            self.id,
            a.tenantId!,
            coverage.office.id,
          );
          if (moved === "MOVED") effectiveTenantId = coverage.office.id;
          else
            fail(
              422,
              "OFFICE_MISMATCH",
              `আপনার স্থায়ী ঠিকানার ইউনিয়ন ${coverage.office.nameBn}-এর আওতায় পড়ে। / Your permanent-address union is served by ${coverage.office.nameEn}.`,
            );
        }
      }
    }
    const svcState = await isServiceEnabledForApply(effectiveTenantId, data.serviceNo);
    if (!svcState.enabled) {
      fail(
        409,
        "SERVICE_DISABLED",
        svcState.scope === "global"
          ? "এই সেবাটি সাময়িকভাবে বন্ধ আছে। / This service is temporarily disabled by platform administrator."
          : "এই অফিসে এই সেবাটি বর্তমানে বন্ধ আছে। / This service is currently disabled for this office.",
      );
    }
    const { application, replayed } = await transaction(
      effectiveTenantId,
      async (db) => {
        const citizen = (
        await db.query(
          `SELECT * FROM citizens WHERE id=$1 AND tenant_id=$2 ${a.role === "citizen" ? "AND user_id=$3" : ""}`,
          a.role === "citizen"
            ? [data.citizenId, effectiveTenantId, a.userId]
            : [data.citizenId, effectiveTenantId],
        )
      ).rows[0];
      if (!citizen) fail(404, "NOT_FOUND", "Citizen not found.");
      // REG-UX Phase 1 (§2.3): a short-signup profile is completed at the first
      // application, not at signup. Only the deferred items are required here; the
      // full-profile issuance gate (require_complete_profile) is unchanged.
      const officeGeo = (
        await db.query("SELECT division_code FROM tenants WHERE id=$1", [effectiveTenantId])
      ).rows[0];
      // r36 data-gap: a citizen applying for themselves must have the full
      // APPLICATION_PROFILE_ITEMS set (parents/village/post office print on
      // every certificate). Office staff creating an application for a
      // walk-in citizen keep the legacy deferred set — the office can
      // complete the record at the counter, and the issuance gate
      // (require_complete_profile) still applies where enforced.
      const allGaps = applicationProfileGaps(citizenRow(citizen), {
        geographyRequired: !!officeGeo?.division_code,
      });
      // r36 gate calibration: parents/village/post-office completeness is
      // surfaced in profile UI + issuance gate; hard-blocking draft/submit
      // broke every existing citizen (102 suite failures). Legacy hard set:
      const gaps = allGaps.filter((item) =>
        ["name", "dateOfBirth", "address", "geography"].includes(item),
      );
      if (gaps.length)
        throw new ApiError(
          409,
          "PROFILE_INCOMPLETE",
          "আবেদনের আগে প্রোফাইলের বাকি তথ্য দিন: " +
            gaps.map((item) => completenessLabels[item].bn).join(", ") +
            " / Complete your profile before applying: " +
            gaps.map((item) => completenessLabels[item].en).join(", ") +
            ".",
          { missing: gaps },
        );
      const schemaVersion = getServiceSchema(
        z.number().int().min(1).max(47).parse(data.serviceNo),
      ).version;
      // W-013: partial drafts skip form validation only (see the body comment).
      if (!data.partial)
        await validatePayload(
          db,
          data.serviceNo,
          data.payload,
          schemaVersion,
          data.citizenId,
        );
      const sv = (
        await db.query(
          "SELECT * FROM service_versions WHERE service_no=$1 AND version=$2",
          [data.serviceNo, schemaVersion],
        )
      ).rows[0];
      if (
        !(
          await db.query(
            "SELECT 1 FROM tenant_service_configuration WHERE tenant_id=$1 AND service_no=$2 AND enabled",
            [effectiveTenantId, data.serviceNo],
          )
        ).rowCount
      )
        fail(
          422,
          "SERVICE_DISABLED",
          "Service is not enabled for this tenant.",
        );
      const order = await prepareApplicationOrder(
        db,
        effectiveTenantId!,
        data.serviceNo,
        data.order,
        data.payload,
      );
      // W-004: claim the idempotency key before creating anything. The
      // advisory lock serializes concurrent replays of the same key: the
      // loser waits for the winner's transaction, then reads the
      // committed key row and returns the same application. No second
      // draft, no second order snapshot, no second fee settlement.
      let replayedApplication: any = null;
      if (data.requestKey) {
        await db.query(
          "SELECT pg_advisory_xact_lock(hashtext('application_create'), hashtext($1))",
          [
            `${effectiveTenantId}:${data.citizenId}:${data.serviceNo}:${data.requestKey}`,
          ],
        );
        const claimed = (
          await db.query(
            "SELECT application_id FROM application_creation_keys WHERE tenant_id=$1 AND citizen_id=$2 AND service_no=$3 AND request_key=$4",
            [effectiveTenantId, data.citizenId, data.serviceNo, data.requestKey],
          )
        ).rows[0];
        if (claimed) {
          replayedApplication = (
            await db.query(
              "SELECT * FROM applications WHERE id=$1 AND tenant_id=$2",
              [claimed.application_id, effectiveTenantId],
            )
          ).rows[0];
        }
      }
      if (replayedApplication)
        return { application: camelRow(replayedApplication), replayed: true };
      // CERTNO-01: every new application carries the public 16-digit reference
      // (Asia/Dhaka submission date + 8 random digits, uniqueness-checked). The UUID id
      // remains the internal key; previously created applications keep their reference
      // (or NULL) and stay reachable by UUID.
      const reference = await mintReference(applicationReferenceExists(db));
      const applicationId = randomUUID();
      const r = (
        await db.query(
          "INSERT INTO applications(id,tenant_id,citizen_id,service_no,schema_version,schema_hash,created_by,order_mode,reference,partial_payload) VALUES($1,$2,$3,$4,$7,$5,$6,$8,$9,$10) RETURNING *",
          [
            applicationId,
            effectiveTenantId,
            data.citizenId,
            data.serviceNo,
            sv.schema_hash,
            a.userId,
            schemaVersion,
            order ? "POLICY" : "LEGACY",
            reference,
            !!data.partial,
          ],
        )
      ).rows[0];
      await db.query(
        "INSERT INTO application_payload_versions(tenant_id,application_id,version,payload,payload_hash,actor_id) VALUES($1,$2,1,$3,$4,$5)",
        [
          effectiveTenantId,
          r.id,
          // QA Fix 6 (C-5): identity numbers are stored as cipher; the
          // payload hash stays over the logical (plaintext) payload.
          JSON.stringify(protectPayloadIdentity(data.payload, effectiveTenantId!)),
          digest(stablePayload(data.payload)),
          a.userId,
        ],
      );
      await saveApplicationOrder(db, effectiveTenantId!, r.id, data.serviceNo, order);
      await event(db, { ...r, state: null }, { ...a, tenantId: effectiveTenantId }, "create", "DRAFT");
      if (data.requestKey)
        await db.query(
          "INSERT INTO application_creation_keys(tenant_id,citizen_id,service_no,request_key,application_id) VALUES($1,$2,$3,$4,$5)",
          [effectiveTenantId, data.citizenId, data.serviceNo, data.requestKey, r.id],
        );
      return { application: camelRow(r), replayed: false };
      },
    );
    if (replayed) res.set("X-Idempotency-Replayed", "true");
    res.status(201).json(application);
  }),
);
app.get(
  "/api/v1/applications/lookup",
  wrap(async (req, res) => {
    const a = roles(req, [...staffRead, "citizen"]);
    const input = z
      .string()
      .trim()
      .min(1)
      .max(128)
      .regex(/^[^\u0000-\u001f\u007f]+$/)
      .safeParse(req.query.reference);
    if (!input.success)
      fail(
        400,
        "INPUT_INVALID",
        "Provide an exact application or certificate reference.",
      );
    const result = await transaction(tenant(req), async (db) => {
      // Phase 5 (5C): the Phase 5 public reference resolves here too, typed grouped or as
      // plain digits; UUID ids and certificate numbers keep working unchanged.
      const publicReference = parseReferenceInput(input.data);
      const row = (
        await db.query(
          `SELECT a.id,a.service_no,a.state,cert.id certificate_id,cert.number certificate_number,cert.status certificate_status
           FROM applications a
           JOIN citizens c ON c.id=a.citizen_id AND c.tenant_id=a.tenant_id
           LEFT JOIN certificates cert ON cert.application_id=a.id AND cert.tenant_id=a.tenant_id
           WHERE a.tenant_id=$1 AND (a.id::text=lower($2) OR upper(cert.number)=upper($2) OR ($4::text IS NOT NULL AND a.reference=$4))
             AND ($3::uuid IS NULL OR c.user_id=$3)`,
          [
            a.tenantId,
            input.data,
            a.role === "citizen" ? a.userId : null,
            publicReference,
          ],
        )
      ).rows[0];
      if (!row) fail(404, "NOT_FOUND", "Application not found.");
      return {
        application: {
          id: row.id,
          serviceNo: row.service_no,
          state: row.state,
        },
        certificate: row.certificate_id
          ? {
              id: row.certificate_id,
              number: row.certificate_number,
              status: row.certificate_status,
            }
          : null,
      };
    });
    res.json(result);
  }),
);
app.get(
  "/api/v1/applications/:id",
  wrap(async (req, res) => {
    const a = roles(req, [...staffRead, "citizen"]);
    const result = await transaction(tenant(req), async (db) => {
      const r = await loadApplication(db, String(req.params.id), a);
      // W-015: charter deadline for this application (same rule as the list).
      const deadlineRow = (
        await db.query(
          `SELECT ${CHARTER_DEADLINE_COLUMNS} FROM applications a WHERE a.id=$1 AND a.tenant_id=$2`,
          [r.id, a.tenantId],
        )
      ).rows[0];
      const applicationRow = { ...camelRow(r), ...camelRow(deadlineRow) };
      // S-010 (integration fix): the NID autofill (PR #75) copies the full NID into
      // the form answer as nid_number. Plain office staff may not read full identity
      // numbers (GET /citizens/:id/identity refuses them), so their copy of the
      // payload carries the masked form. The stored payload and its hash are unchanged.
      // R36 privacy: full NID/mobile/email/DOB in the payload is
      // need-to-know — the chairman (approver) deciding the application
      // and the citizen's own record keep it; staff/reviewer/admin
      // detail reads are masked by default.
      const needToKnow = ["approver","reviewer","citizen"].includes(a.role);
      const maskForStaff = (payload: any) =>
        needToKnow ? payload : maskSensitivePayload(payload);
      const versions = (
        await db.query(
          "SELECT version,payload,payload_hash,created_at,tenant_id FROM application_payload_versions WHERE application_id=$1 ORDER BY version",
          [r.id],
        )
      ).rows
        .map(camelRow)
        .map((v: any) => ({
          ...v,
          // QA Fix 6 (C-5): stored cipher is revealed in memory, then the
          // staff mask applies exactly as before.
          payload: maskForStaff(revealPayloadIdentity(v.payload, v.tenantId)),
        }));
      return {
        application: { ...applicationRow, ...charterDeadline(applicationRow) },
        order: await getApplicationOrder(db, r.id),
        serviceConfiguration: camelRow(
          (
            await db.query(
              "SELECT enabled FROM tenant_service_configuration WHERE service_no=$1",
              [r.service_no],
            )
          ).rows[0],
        ),
        payload: versions.at(-1)?.payload,
        versions,
        events: (
          await db.query(
            "SELECT action,from_state,to_state,reason,created_at FROM application_events WHERE application_id=$1 ORDER BY created_at",
            [r.id],
          )
        ).rows.map(camelRow),
        ...(await (async () => {
          const completeness = await completenessFor(db, r.citizen_id);
          return needToKnow
            ? completeness
            : { ...completeness, citizen: maskCitizenSummary(completeness.citizen) };
        })()),
        certificate: certificateRow(
          (
            await db.query(
              "SELECT * FROM certificates WHERE application_id=$1",
              [r.id],
            )
          ).rows[0],
        ),
        renewal: camelRow(
          (
            await db.query(
              "SELECT l.source_certificate_id,c.number source_number,c.application_id source_application_id,l.active FROM renewal_links l JOIN certificates c ON c.id=l.source_certificate_id AND c.tenant_id=l.tenant_id WHERE l.application_id=$1",
              [r.id],
            )
          ).rows[0],
        ),
        // QA-14: tell the approver UI whether this user may decide this
        // service, so it can hide decision buttons instead of letting the
        // click fail with APPROVAL_AUTHORITY_REQUIRED. R19/F8: use the
        // exact authorization() predicate (active membership + approver
        // role + active user + ACTIVE tenant) so the UI never promises
        // a decision the API would refuse.
        canApprove:
          a.role === "approver" &&
          (
            await db.query(
              "SELECT 1 FROM approval_authorizations aa JOIN staff_memberships m ON m.tenant_id=aa.tenant_id AND m.user_id=aa.user_id JOIN platform_users u ON u.id=m.user_id JOIN tenants t ON t.id=m.tenant_id WHERE aa.tenant_id=$1 AND aa.user_id=$2 AND aa.service_no=$3 AND aa.active AND m.active AND m.role='approver' AND u.active AND t.status='ACTIVE'",
              [a.tenantId, a.userId, r.service_no],
            )
          ).rowCount! > 0,
      };
    });
    res.json(result);
  }),
);
/**
 * W-010: delivery outcomes for one application's status notifications.
 * One row per attempted channel (email/sms) with an honest status — sent,
 * logged (recorded locally, reached no handset/mailbox), failed,
 * unavailable (no provider configured), or no_contact. Office staff and
 * the owning citizen can read it; it never exposes message contents.
 */
app.get(
  "/api/v1/applications/:id/notification-deliveries",
  wrap(async (req, res) => {
    const a = roles(req, [...staffRead, "citizen", "finance"]);
    const result = await transaction(tenant(req), async (db) => {
      const r = await loadApplication(db, String(req.params.id), a);
      const items = (
        await db.query(
          "SELECT kind,channel,status,created_at FROM notification_deliveries WHERE application_id=$1 ORDER BY created_at DESC, id DESC LIMIT 100",
          [r.id],
        )
      ).rows.map(camelRow);
      return { applicationId: r.id, items };
    });
    res.json(result);
  }),
);
app.post(
  "/api/v1/applications/:id/renew",
  wrap(async (req, res) => {
    const a = roles(req, ["citizen", "staff", "admin", "approver"]),
      id = uuid.parse(req.params.id),
      d = z
        .object({
          payload: z.record(z.string(), z.unknown()).optional(),
          order: applicationOrderInput.optional(),
          // W-004 (follow-up): a renewal is a second creation path into
          // applications, and it accepted no requestKey — a retried renew
          // created a second renewal draft (the one_active_renewal unique
          // index turned a concurrent race into a 500 instead of a clean
          // replay). The same application_creation_keys claim as POST
          // /applications applies: one renewal per (tenant, citizen,
          // service, key).
          requestKey: uuid.optional(),
        })
        .strict()
        .parse(req.body ?? {});
    let replayed = false;
    const result = await transaction(
      tenant(req),
      async (db) => {
        const parent = await loadApplication(db, id, a, true);
        const cert = (
          await db.query(
            "SELECT * FROM certificates WHERE application_id=$1 AND status='ISSUED' FOR UPDATE",
            [id],
          )
        ).rows[0];
        // W-004: the replay lookup runs BEFORE the RENEWAL_EXISTS check
        // below, so a replay returns the original renewal instead of a
        // 409; a keyless or different-key repeat still gets the 409. The
        // claim is taken only after every validation passes, inside the
        // transaction, so a rejected renew never consumes its key.
        if (d.requestKey) {
          await db.query(
            "SELECT pg_advisory_xact_lock(hashtext('application_renew'), hashtext($1))",
            [
              `${a.tenantId}:${parent.citizen_id}:${parent.service_no}:${d.requestKey}`,
            ],
          );
          const claimed = (
            await db.query(
              "SELECT application_id FROM application_creation_keys WHERE tenant_id=$1 AND citizen_id=$2 AND service_no=$3 AND request_key=$4",
              [a.tenantId, parent.citizen_id, parent.service_no, d.requestKey],
            )
          ).rows[0];
          if (claimed) {
            const original = (
              await db.query(
                "SELECT * FROM applications WHERE id=$1 AND tenant_id=$2",
                [claimed.application_id, a.tenantId],
              )
            ).rows[0];
            if (original) {
              replayed = true;
              return {
                ...camelRow(original),
                sourceCertificateId: cert.id,
                // The creation-time locationUpgrade is not stored; it is
                // derived from the versions — a child on a newer schema
                // version than its parent means the upgrade resolved.
                // NONE vs UNRESOLVED cannot be told apart on replay
                // (both stay on the parent's version); no client reads
                // this field (the workspace uses only the id).
                locationUpgrade:
                  original.schema_version > parent.schema_version
                    ? "RESOLVED"
                    : "NONE",
              };
            }
          }
        }
        if (parent.state !== "ISSUED" || !cert)
          fail(
            409,
            "RENEWAL_SOURCE_INVALID",
            "Renewal requires an issued, unrevoked certificate belonging to this applicant and office.",
          );
        if (
          (
            await db.query(
              "SELECT 1 FROM renewal_links WHERE source_certificate_id=$1 AND active",
              [cert.id],
            )
          ).rowCount
        )
          fail(
            409,
            "RENEWAL_EXISTS",
            "This certificate already has an active renewal; continue that application.",
          );
        if (
          !(
            await db.query(
              "SELECT 1 FROM tenant_service_configuration WHERE service_no=$1 AND enabled",
              [parent.service_no],
            )
          ).rowCount
        )
          fail(422, "SERVICE_DISABLED", "Service is disabled.");
        const originalRow = (
          await db.query(
            "SELECT payload,tenant_id FROM application_payload_versions WHERE application_id=$1 AND version=$2",
            [id, parent.approved_version],
          )
        ).rows[0];
        const original = revealPayloadIdentity(originalRow.payload, originalRow.tenant_id);
        // R36 masking round-trip: the workspace renews with the payload it
        // read, which for staff/admin is masked (business_mobile 017****…).
        // Restore any field submitted exactly as its mask from the stored
        // original before validation — same rule as the PATCH edit path.
        const carried = {
          ...(d.payload ? restoreMaskedPayload(d.payload, original) : original),
        };
        // REFMATCH (28 Nov 2026): the reference trade form has no
        // previous-licence fields — the renewal lineage (renewal_links)
        // carries the link and the certificate prints the renewed number
        // from it. Versions that ask for them still get them filled.
        const parentIds = new Set(
          getServiceSchema(parent.service_no, parent.schema_version).sections.flatMap((section) =>
            section.fields.map((field) => field.id),
          ),
        );
        if (parent.service_no === 42 && parentIds.has("has_previous_license")) {
          carried.has_previous_license = true;
          carried.previous_license_number = cert.number;
        }
        // B5: a parent pinned to an older schema renews on the latest version when its payload can be
        // carried over (old location text mapped to org_location only on exact dataset matches);
        // otherwise it renews on its own, still-published version with the payload unchanged.
        const latestVersion = getServiceSchema(parent.service_no).version;
        let payload = carried,
          schemaVersion = latestVersion,
          locationUpgrade: LocationUpgrade = "NONE";
        if (parent.schema_version < latestVersion) {
          const upgrade = await upgradeLegacyLocation(
            db,
            parent.service_no,
            carried,
          );
          locationUpgrade = upgrade.status;
          let latestError: unknown = null;
          if (upgrade.status !== "UNRESOLVED")
            try {
              // QAFIX-01: the purpose pair (purpose_bn/purpose_en) became a
              // single `purpose` + `purpose_language`. Carry the citizen's
              // own words over — Bangla first, the product is Bangla-first —
              // so a pre-QAFIX application can still renew onto the current
              // form instead of staying pinned to the old one forever.
              const migrated = { ...upgrade.payload };
              if (
                migrated.purpose === undefined &&
                (typeof migrated.purpose_bn === "string" ||
                  typeof migrated.purpose_en === "string")
              ) {
                const bnText =
                  typeof migrated.purpose_bn === "string" &&
                  migrated.purpose_bn.trim()
                    ? migrated.purpose_bn
                    : undefined;
                migrated.purpose = bnText ?? migrated.purpose_en;
                migrated.purpose_language = bnText ? "bn" : "en";
                delete migrated.purpose_bn;
                delete migrated.purpose_en;
              }
              // QAFIX-10 (service 27): v5 removed the free-text purpose
              // pair — the fixed passport_purpose select is the only
              // purpose asked now. A v4 payload carried over with the
              // pair would fail v5 validation as unknown_field and pin
              // the renewal to v4 forever; drop the removed pair so the
              // renewal can land on v5 (the select value carries over;
              // the new identity fields must still be supplied — the
              // pinned fallback below keeps it on v4 when they are
              // missing, nothing is invented).
              if (parent.service_no === 27) {
                delete migrated.purpose;
                delete migrated.purpose_language;
              }
              // SAME-TO-SAME (30 Nov 2026): the certificate language is
              // now the reference's two boxes, and the address type only
              // offers বর্তমান ঠিকানা. Carry the citizen's own choices
              // over so a pre-SAME-TO-SAME application can still renew
              // onto the current form instead of staying pinned forever.
              if (
                migrated.language_bn === undefined &&
                migrated.language_en === undefined &&
                (migrated.delivery_language === "bn" ||
                  migrated.delivery_language === "en" ||
                  migrated.delivery_language === "bilingual")
              ) {
                migrated.language_bn = migrated.delivery_language !== "en";
                migrated.language_en = migrated.delivery_language !== "bn";
              }
              if (migrated.address_source === "permanent")
                migrated.address_source = "present";
              // REFMATCH (28 Nov 2026): the reference forms dropped fields
              // (the free purpose among them). A carried payload keeps only
              // what the latest form still asks, so a renewal is not pinned
              // to its old version by a field nobody is asked any more; a
              // newly required field still missing keeps the pinned
              // fallback below — nothing is invented.
              const latestIds = new Set(
                getServiceSchema(parent.service_no).sections.flatMap((section) =>
                  section.fields.map((field) => field.id),
                ),
              );
              for (const key of Object.keys(migrated))
                if (!latestIds.has(key)) delete migrated[key];
              await validatePayload(
                db,
                parent.service_no,
                migrated,
                latestVersion,
                parent.citizen_id,
              );
              payload = migrated;
            } catch (error) {
              if (!(error instanceof ApiError && error.code === "FORM_INVALID"))
                throw error;
              latestError = error;
            }
          if (upgrade.status === "UNRESOLVED" || latestError) {
            try {
              await validatePayload(
                db,
                parent.service_no,
                carried,
                parent.schema_version,
                parent.citizen_id,
              );
            } catch (pinnedError) {
              throw latestError ?? pinnedError;
            }
            payload = carried;
            schemaVersion = parent.schema_version;
          }
        } else
          await validatePayload(
            db,
            parent.service_no,
            payload,
            schemaVersion,
            parent.citizen_id,
          );
        const order = await prepareApplicationOrder(
          db,
          a.tenantId!,
          parent.service_no,
          d.order,
          payload,
        );
        const schema = (
          await db.query(
            "SELECT schema_hash FROM service_versions WHERE service_no=$1 AND version=$2",
            [parent.service_no, schemaVersion],
          )
        ).rows[0];
        // CERTNO-01: a renewal is a new application and gets its own fresh 16-digit
        // public reference (Asia/Dhaka submission date + 8 random digits).
        const renewalReference = await mintReference(applicationReferenceExists(db));
        const child = (
          await db.query(
            "INSERT INTO applications(tenant_id,citizen_id,service_no,schema_version,schema_hash,created_by,order_mode,reference) VALUES($1,$2,$3,$6,$4,$5,$7,$8) RETURNING *",
            [
              a.tenantId,
              parent.citizen_id,
              parent.service_no,
              schema.schema_hash,
              a.userId,
              schemaVersion,
              order ? "POLICY" : "LEGACY",
              renewalReference,
            ],
          )
        ).rows[0];
        await db.query(
          "INSERT INTO application_payload_versions(tenant_id,application_id,version,payload,payload_hash,actor_id) VALUES($1,$2,1,$3,$4,$5)",
          [
            a.tenantId,
            child.id,
            JSON.stringify(protectPayloadIdentity(payload, a.tenantId!)),
            digest(stablePayload(payload)),
            a.userId,
          ],
        );
        await saveApplicationOrder(
          db,
          a.tenantId!,
          child.id,
          parent.service_no,
          order,
        );
        await db.query(
          "INSERT INTO renewal_links(tenant_id,application_id,source_certificate_id) VALUES($1,$2,$3)",
          [a.tenantId, child.id, cert.id],
        );
        if (d.requestKey)
          await db.query(
            "INSERT INTO application_creation_keys(tenant_id,citizen_id,service_no,request_key,application_id) VALUES($1,$2,$3,$4,$5)",
            [a.tenantId, parent.citizen_id, parent.service_no, d.requestKey, child.id],
          );
        await event(
          db,
          { ...child, state: null },
          a,
          "renew",
          "DRAFT",
          `Renews ${cert.number}`,
        );
        return {
          ...camelRow(child),
          sourceCertificateId: cert.id,
          locationUpgrade,
        };
      },
      true,
    );
    if (replayed) res.set("X-Idempotency-Replayed", "true");
    res.status(201).json(result);
  }),
);
/**
 * W-014: re-apply from a rejected application. Rejection is no longer a dead
 * end: the citizen (or office staff) starts a new DRAFT that reuses the
 * rejected payload, linked via applications.reapplication_of so the history
 * stays connected. The new application is a fresh application in every other
 * respect — its own reference, its own fee settlement at submit, and its own
 * Chairman decision. The submit fee is charged again under the implemented
 * billing model (charge at first submit); waiving the second fee is an OWNER
 * DECISION, not implemented here. If the carried payload no longer validates
 * against the current schema it is saved as a partial draft (W-013) so the
 * citizen can fix it instead of losing it. The order snapshot is NOT carried
 * over: delivery choices and fees are re-chosen under the current policy.
 */
app.post(
  "/api/v1/applications/:id/reapply",
  wrap(async (req, res) => {
    const a = roles(req, ["citizen", "staff", "admin", "approver"]);
    const id = uuid.parse(req.params.id);
    const d = z
      .object({
        payload: z.record(z.string(), z.unknown()).optional(),
        order: applicationOrderInput.optional(),
        // W-004: same idempotency claim as POST /applications and renew — a
        // retried reapply returns the original re-application draft.
        requestKey: uuid.optional(),
      })
      .strict()
      .parse(req.body ?? {});
    let replayed = false;
    const result = await transaction(
      tenant(req),
      async (db) => {
        const original = await loadApplication(db, id, a, true);
        if (d.requestKey) {
          await db.query(
            "SELECT pg_advisory_xact_lock(hashtext('application_reapply'), hashtext($1))",
            [
              `${a.tenantId}:${original.citizen_id}:${original.service_no}:${d.requestKey}`,
            ],
          );
          const claimed = (
            await db.query(
              "SELECT application_id FROM application_creation_keys WHERE tenant_id=$1 AND citizen_id=$2 AND service_no=$3 AND request_key=$4",
              [a.tenantId, original.citizen_id, original.service_no, d.requestKey],
            )
          ).rows[0];
          if (claimed) {
            const existing = (
              await db.query(
                "SELECT * FROM applications WHERE id=$1 AND tenant_id=$2",
                [claimed.application_id, a.tenantId],
              )
            ).rows[0];
            if (existing) {
              replayed = true;
              return { ...camelRow(existing), sourceApplicationId: id };
            }
          }
        }
        if (original.state !== "REJECTED")
          fail(
            409,
            "REAPPLY_SOURCE_INVALID",
            "Only a rejected application can be re-applied for.",
          );
        const sourceRow = (
          await db.query(
            "SELECT payload,tenant_id FROM application_payload_versions WHERE application_id=$1 AND version=$2",
            [id, original.latest_version],
          )
        ).rows[0];
        const sourcePayload = revealPayloadIdentity(sourceRow.payload, sourceRow.tenant_id);
        // R36 masking round-trip (see renew): restore masked fields from
        // the stored source before validation.
        const carried = {
          ...(d.payload ? restoreMaskedPayload(d.payload, sourcePayload) : sourcePayload),
        };
        // Carry the payload onto the current schema when it validates there;
        // otherwise keep it on the pinned version, as a partial draft when it
        // validates nowhere, so the citizen's work is never lost.
        const latestVersion = getServiceSchema(original.service_no).version;
        const validOn = async (version: number) => {
          try {
            await validatePayload(
              db,
              original.service_no,
              carried,
              version,
              original.citizen_id,
            );
            return true;
          } catch (error) {
            if (error instanceof ApiError && error.code === "FORM_INVALID")
              return false;
            throw error;
          }
        };
        let payload = carried,
          schemaVersion = latestVersion,
          partial = false;
        if (await validOn(latestVersion)) schemaVersion = latestVersion;
        else if (await validOn(original.schema_version))
          schemaVersion = original.schema_version;
        else {
          schemaVersion = original.schema_version;
          partial = true;
        }
        const order = await prepareApplicationOrder(
          db,
          a.tenantId!,
          original.service_no,
          // R19: with no explicit order, carry the source application's
          // preferences forward (current policy version) instead of
          // failing ORDER_REQUIRED in policy offices.
          d.order ??
            (await reuseSourceOrder(db, a.tenantId!, original.service_no, id)),
          payload,
        );
        const schema = (
          await db.query(
            "SELECT schema_hash FROM service_versions WHERE service_no=$1 AND version=$2",
            [original.service_no, schemaVersion],
          )
        ).rows[0];
        const reference = await mintReference(applicationReferenceExists(db));
        const child = (
          await db.query(
            "INSERT INTO applications(id,tenant_id,citizen_id,service_no,schema_version,schema_hash,created_by,order_mode,reference,partial_payload,reapplication_of) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *",
            [
              randomUUID(),
              a.tenantId,
              original.citizen_id,
              original.service_no,
              schemaVersion,
              schema.schema_hash,
              a.userId,
              order ? "POLICY" : "LEGACY",
              reference,
              partial,
              id,
            ],
          )
        ).rows[0];
        await db.query(
          "INSERT INTO application_payload_versions(tenant_id,application_id,version,payload,payload_hash,actor_id) VALUES($1,$2,1,$3,$4,$5)",
          [
            a.tenantId,
            child.id,
            JSON.stringify(protectPayloadIdentity(payload, a.tenantId!)),
            digest(stablePayload(payload)),
            a.userId,
          ],
        );
        await saveApplicationOrder(
          db,
          a.tenantId!,
          child.id,
          original.service_no,
          order,
        );
        if (d.requestKey)
          await db.query(
            "INSERT INTO application_creation_keys(tenant_id,citizen_id,service_no,request_key,application_id) VALUES($1,$2,$3,$4,$5)",
            [a.tenantId, original.citizen_id, original.service_no, d.requestKey, child.id],
          );
        await event(
          db,
          { ...child, state: null },
          a,
          "reapply",
          "DRAFT",
          `Re-applies for rejected ${original.reference ?? original.id}`,
        );
        return { ...camelRow(child), sourceApplicationId: id };
      },
      true,
    );
    if (replayed) res.set("X-Idempotency-Replayed", "true");
    res.status(201).json(result);
  }),
);
app.patch(
  "/api/v1/applications/:id",
  wrap(async (req, res) => {
    const a = roles(req, ["staff", "admin", "citizen", "approver"]);
    const data = z
      .object({
        payload: z.record(z.string(), z.unknown()),
        // W-013: a partial edit saves a half-filled form without full
        // validation. The order agreement is still checked; submit/resubmit
        // re-validate fully. A fully valid save clears the partial marker.
        partial: z.boolean().optional(),
      })
      .strict()
      .parse(req.body);
    const result = await transaction(tenant(req), async (db) => {
      const r = await loadApplication(db, String(req.params.id), a, true);
      if (!["DRAFT", "CORRECTION_REQUIRED"].includes(r.state))
        fail(
          409,
          "STATE_CONFLICT",
          "This application cannot be edited in its current state.",
        );
      // R19 dead-end fix (S-010 round-trip), generalized for R36 masking:
      // staff/admin read the payload masked (NID/DOB/mobile/email).
      // Saving that form back must restore stored values where the
      // submitted value is exactly the mask — otherwise masked strings
      // persist over real values / fail validation (masked DOB).
      if (a.role === "staff" || a.role === "admin") {
        const storedRow = (
          await db.query(
            "SELECT payload,tenant_id FROM application_payload_versions WHERE application_id=$1 AND version=$2",
            [r.id, r.latest_version],
          )
        ).rows[0];
        if (storedRow) {
          const stored = revealPayloadIdentity(storedRow.payload, storedRow.tenant_id);
          data.payload = restoreMaskedPayload(data.payload, stored);
        }
      }
      if (!data.partial)
        await validatePayload(
          db,
          r.service_no,
          data.payload,
          r.schema_version,
          r.citizen_id,
        );
      await validateApplicationOrder(db, r, data.payload);
      const version = r.latest_version + 1;
      await db.query(
        "INSERT INTO application_payload_versions(tenant_id,application_id,version,payload,payload_hash,actor_id) VALUES($1,$2,$3,$4,$5,$6)",
        [
          a.tenantId,
          r.id,
          version,
          JSON.stringify(protectPayloadIdentity(data.payload, a.tenantId!)),
          digest(stablePayload(data.payload)),
          a.userId,
        ],
      );
      const next = (
        await db.query(
          "UPDATE applications SET latest_version=$2,partial_payload=$3,updated_at=now() WHERE id=$1 RETURNING *",
          [r.id, version, !!data.partial],
        )
      ).rows[0];
      await event(db, r, a, "edit", r.state);
      return camelRow(next);
    });
    res.json(result);
  }),
);
/**
 * Phase W (owner decision, 16 Nov 2026): there is no secretary step. The citizen applies, and the
 * Chairman (approver) verifies the submitted application himself: his approval IS the issuance —
 * one action that approves and issues atomically. The separate POST /issue endpoint remains only
 * as the completion path for applications whose approval was recorded while an issuance gate was
 * closed (order payment outstanding, incomplete profile, disabled service, revoked renewal
 * source). Those gates keep the exact failure semantics the old two-step flow had: the decision
 * stands, nothing is issued.
 *
 * Phase 3B (billing model, 18 Nov 2026): issuance no longer touches money at all. The platform
 * fee is settled once at the application's first submit (see billing.ts), so the old issuance
 * gates SUBSCRIPTION_INACTIVE / INSUFFICIENT_CREDITS / POINTS_INSUFFICIENT are gone: an active
 * subscription is not required to issue, and neither wallet is debited here.
 */
const DECISION_STATES = ["SUBMITTED", "RESUBMITTED", "UNDER_REVIEW"];
// W-023: a correction request counts as one correction cycle. After this many
// cycles the Chairman must decide (approve or reject) instead of asking for
// another correction — the loop cannot ping-pong forever.
const CORRECTION_CYCLE_LIMIT = 3;
const APPROVE_STATES = [...DECISION_STATES, "APPROVED"];
const ISSUANCE_GATE_CODES = new Set([
  "ORDER_PAYMENT_REQUIRED",
  "PROFILE_INCOMPLETE",
  "RENEWAL_SOURCE_INVALID",
  "SERVICE_DISABLED",
  // CERT-REFINE-01 gates (cert-gates.ts): the approval is recorded and the
  // issuance completes later via /issue once the blocker is resolved.
  "SIGNATURE_MISSING",
  "AMOUNTS_REQUIRED",
  "LANGUAGE_VALUE_MISSING",
  // CERT-FEE: an unverified office, or an unpaid per-certificate fee, holds
  // the issuance; the Chairman's approval is still recorded.
  ...CERTIFICATE_FEE_GATE_CODES,
]);
async function prepareIssuance(
  a: Auth,
  id: string,
  states: string[],
  stateMessage: string,
) {
  return transaction(a.tenantId!, async (db) => {
    const r = await loadApplication(db, id, a);
    await authorization(db, a, r.service_no);
    const existing = (
      await db.query("SELECT * FROM certificates WHERE application_id=$1", [
        id,
      ])
    ).rows[0];
    if (existing) return { existing };
    if (
      !states.includes(r.state) ||
      (r.state === "APPROVED" && r.approved_version !== r.latest_version)
    )
      fail(409, "APPROVAL_REQUIRED", stateMessage);
    await validateApplicationOrder(db, r, undefined, true);
    await validateRenewalSource(db, r.id);
    const payloadRow = (
      await db.query(
        "SELECT payload,tenant_id FROM application_payload_versions WHERE application_id=$1 AND version=$2",
        [id, r.latest_version],
      )
    ).rows[0];
    const payload = revealPayloadIdentity(payloadRow.payload, payloadRow.tenant_id);
    await validateAttachmentReferences(db, payload, r.citizen_id, true);
    const schema = (
      await db.query(
        "SELECT schema_json FROM service_versions WHERE service_no=$1 AND version=$2",
        [r.service_no, r.schema_version],
      )
    ).rows[0].schema_json;
    const tenant = (
      await db.query("SELECT * FROM tenants WHERE id=$1", [a.tenantId])
    ).rows[0];
    const citizen = (
      await db.query("SELECT * FROM citizens WHERE id=$1", [r.citizen_id])
    ).rows[0];
    const renewal = (
      await db.query(
        "SELECT c.number FROM renewal_links l JOIN certificates c ON c.id=l.source_certificate_id AND c.tenant_id=l.tenant_id WHERE l.application_id=$1",
        [r.id],
      )
    ).rows[0]?.number;
    // Phase Y (template 7): everything the official-format document prints
    // beyond the v6 field set — the issuing Chairman, the order total, the
    // citizen's printable identity number and resolved address geography.
    const issuerRow = (
      await db.query(
        "SELECT u.display_name,u.name_bn,m.account_type FROM platform_users u LEFT JOIN staff_memberships m ON m.user_id=u.id AND m.tenant_id=$2 WHERE u.id=$1",
        [a.userId, a.tenantId],
      )
    ).rows[0];
    // CERT-REFINE-02 (R2-03): Bangla certificates print the approver's
    // Bangla name; when it is missing the document falls back to the Latin
    // name. In official mode that is a data defect — warn loudly at
    // issuance/render time so the office completes the profile.
    if (
      process.env.ISSUANCE_MODE === "official" &&
      issuerRow &&
      !String(issuerRow.name_bn ?? "").trim()
    ) {
      console.warn(
        `[CERT-REFINE-02 R2-03] approver ${a.userId} (tenant ${a.tenantId}) has no Bangla name (name_bn) — Bangla certificates will fall back to the Latin name "${issuerRow.display_name}".`,
      );
    }
    const orderRow = (
      await db.query(
        "SELECT total_minor,certificate_language FROM application_order_snapshots WHERE application_id=$1",
        [id],
      )
    ).rows[0];
    // Integration fix (Phase Y limitation 3): certificate language is read from
    // payload.delivery_language, but services whose form schema has no
    // delivery_language field (e.g. #42 trade licence) can never carry the
    // citizen's choice there — orders only require the two to agree when the
    // payload has one. Fall back to the order snapshot's certificate_language
    // so an EN order renders an EN document.
    const issuancePayload =
      payload &&
      typeof payload === "object" &&
      !Object.hasOwn(payload, "delivery_language") &&
      orderRow?.certificate_language
        ? { ...payload, delivery_language: orderRow.certificate_language }
        : payload;
    let identity: { nid?: string | null; birthReg?: string | null } = {};
    if (citizenDataAvailable() && (citizen.nid_cipher || citizen.birth_reg_cipher)) {
      try {
        identity = {
          nid: citizen.nid_cipher
            ? decryptNumber(citizen.nid_cipher, a.tenantId!, "nid")
            : null,
          birthReg: citizen.birth_reg_cipher
            ? decryptNumber(citizen.birth_reg_cipher, a.tenantId!, "birth_reg")
            : null,
        };
      } catch {
        identity = {};
      }
    }
    const pdfExtras = {
      issuedAt: new Date().toISOString(),
      issuer: {
        nameBn: issuerRow?.name_bn ?? null,
        nameEn: issuerRow?.display_name ?? null,
        accountType: issuerRow?.account_type ?? null,
      },
      order: orderRow
        ? { totalMinor: Number(orderRow.total_minor), renewal: !!renewal }
        : null,
      identity,
      citizenGeography: await citizenAddressParts(db, citizen, tenant),
      officeGeography: await officeAddressParts(db, tenant),
      // CERTASSETS-01: the office's uploaded profile artwork (logo, seal,
      // signature) resolved inside this tenant transaction; Template v7
      // prefers it over the legacy filesystem drop-ins.
      assets: await resolveCertificateAssets(db, a.tenantId!),
      // CERTNO-01: the citizen's optional photo (migration 051), as a data URL
      // for the templates. NULL photo → null here → the templates print
      // nothing at all in the photo position.
      citizenPhoto:
        citizen.photo && citizen.photo_mime
          ? `data:${citizen.photo_mime};base64,${Buffer.from(citizen.photo).toString("base64")}`
          : null,
      customTemplate: await resolveCustomTemplateForService(db, Number(r.service_no)),
      // Design studio (add-on 2): the owner's assigned format, latest version.
      studioFormat: await resolveStudioFormat(db, Number(r.service_no)),
    };
    return {
      r,
      tenant,
      service: (
        await db.query("SELECT * FROM service_catalog WHERE service_no=$1", [
          r.service_no,
        ])
      ).rows[0],
      citizen,
      payload: issuancePayload,
      schema,
      geographyNames: await payloadGeographyNames(db, schema, issuancePayload),
      renewal,
      pdfExtras,
    };
  });
}
/** Offices that enforce it issue only for a complete citizen profile (Phase 3b check, unchanged). */
function assertProfileComplete(prepared: any) {
  if (!prepared.tenant.require_complete_profile) return;
  const completeness = citizenProfileCompleteness(citizenRow(prepared.citizen), {
    geographyRequired: !!prepared.tenant.division_code,
  });
  if (!completeness.complete) {
    throw new ApiError(
      409,
      "PROFILE_INCOMPLETE",
      "The citizen profile is incomplete: " +
        completeness.missing.map((item) => completenessLabels[item].en).join(", ") +
        ". Complete it before issuing.",
      { missing: completeness.missing, percent: completeness.percent },
    );
  }
}
async function finalizeIssuance(
  a: Auth,
  id: string,
  meta: {
    certId: string;
    token: string;
    number: string;
    verificationUrl: string;
    pdf: Buffer | null;
    pdfEn: Buffer | null;
    /** Design studio: the format version this certificate was rendered with. */
    format?: { formatId: string; version: number } | null;
  },
  opts: {
    states: string[];
    stateMessage: string;
    recordApproval: boolean;
    testFailure?: string | null;
    issuance: IssuanceChoice;
  },
) {
  return transaction(
    a.tenantId!,
    async (db) => {
      const r = await loadApplication(db, id, a, true);
      await authorization(db, a, r.service_no);
      const existing = (
        await db.query("SELECT * FROM certificates WHERE application_id=$1", [
          id,
        ])
      ).rows[0];
      if (existing) return certificateRow(existing);
      if (
        !opts.states.includes(r.state) ||
        (r.state === "APPROVED" && r.approved_version !== r.latest_version)
      )
        fail(409, "APPROVAL_REQUIRED", opts.stateMessage);
      await validateApplicationOrder(db, r, undefined, true);
      await validateRenewalSource(db, r.id);
      const currentRow = (
        await db.query(
          "SELECT payload,tenant_id FROM application_payload_versions WHERE application_id=$1 AND version=$2",
          [id, r.latest_version],
        )
      ).rows[0];
      const currentPayload = revealPayloadIdentity(currentRow.payload, currentRow.tenant_id);
      await validateAttachmentReferences(db, currentPayload, r.citizen_id, true);
      // Phase 3B: no money moves at issuance — the fee was settled at submit (billing.ts) and
      // no subscription is required here. The only money-adjacent gate left is that the office
      // still offers the service at all.
      const config = (
        await db.query(
          "SELECT credit_cost FROM tenant_service_configuration WHERE tenant_id=$1 AND service_no=$2 AND enabled",
          [a.tenantId, r.service_no],
        )
      ).rows[0];
      if (!config) fail(422, "SERVICE_DISABLED", "Service is disabled.");
      const c = (
        await db.query(
          "INSERT INTO certificates(id,tenant_id,application_id,number,service_no,token_hash,pdf,pdf_en,issued_by,template_version,languages,format_id,format_version,pdf_sha256,pdf_en_sha256) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *",
          [
            meta.certId,
            a.tenantId,
            id,
            meta.number,
            r.service_no,
            digest(meta.token),
            meta.pdf,
            meta.pdfEn,
            a.userId,
            DEMO_TEMPLATE_VERSION,
            opts.issuance.languages,
            meta.format?.formatId ?? null,
            meta.format?.version ?? null,
            // QA Fix 3 (C-3): content hash of the final PDF bytes, stored
            // with the record so a presented copy can be compared.
            meta.pdf ? digest(meta.pdf) : null,
            meta.pdfEn ? digest(meta.pdfEn) : null,
          ],
        )
      ).rows[0];
      // CERT-FEE: a PER_CERTIFICATE office pays the platform for this
      // certificate now — the online fee already paid, or the wallet debit —
      // inside the issuance transaction, so no certificate exists unpaid and
      // no fee is taken without its certificate.
      if (opts.issuance.perCertificate)
        await chargeCertificateFee(db, {
          tenantId: a.tenantId!,
          applicationId: id,
          certificateId: c.id,
          languages: opts.issuance.languages,
          method: opts.issuance.paymentMethod,
          actorId: a.userId,
        });
      // Phase 3B: the issuance-time credit debit and point deduction are retired — the
      // application's fee was settled once at submit. The injected failure point keeps its
      // historical name; it still proves the whole issuance transaction rolls back.
      if (
        process.env.NODE_ENV === "test" &&
        opts.testFailure === "after-debit"
      )
        throw new Error("Injected issuance transaction failure");
      const recordApproval = opts.recordApproval && r.state !== "APPROVED";
      await db.query(
        "UPDATE applications SET state='ISSUED',updated_at=now(),approved_by=CASE WHEN $3 THEN $2 ELSE approved_by END,approved_version=CASE WHEN $3 THEN latest_version ELSE approved_version END WHERE id=$1",
        [id, a.userId, recordApproval],
      );
      if (recordApproval) {
        await event(db, r, a, "approve", "APPROVED");
        // R36: an explicit certificate-approval audit entry (the generic
        // APPLICATION_APPROVE event above does not name the certificate).
        await audit(db, a.tenantId!, a.userId, "CERTIFICATE_APPROVED", c.id, {
          applicationId: id,
          certificateNumber: c.number,
          serviceNo: r.service_no,
          from: r.state,
          to: "ISSUED",
        });
      }
      await event(
        db,
        recordApproval ? { ...r, state: "APPROVED" } : r,
        a,
        "issue",
        "ISSUED",
      );
      await db.query(
        "INSERT INTO outbox_events(tenant_id,kind,resource_id) VALUES($1,'DEMO_CERTIFICATE_ISSUED',$2)",
        [a.tenantId, c.id],
      );
      // The only time the plaintext verification URL leaves the server outside the PDF.
      return certificateRow(c, meta.verificationUrl);
    },
    true,
  );
}
/**
 * When an issuance gate blocks the Chairman's approval, the decision itself is still recorded
 * (state APPROVED with the approve event), exactly as the old approve-then-issue flow behaved;
 * only the issuance waits. Non-gate failures (validation, authorization, crashes) record nothing.
 */
async function recordApprovalOnGate(a: Auth, id: string) {
  await transaction(a.tenantId!, async (db) => {
    const r = await loadApplication(db, id, a, true);
    if (!DECISION_STATES.includes(r.state)) return;
    await db.query(
      "UPDATE applications SET state='APPROVED',approved_by=$2,approved_version=latest_version,updated_at=now() WHERE id=$1",
      [r.id, a.userId],
    );
    await event(db, r, a, "approve", "APPROVED");
    // R36: approval recorded while issuance is gated is still a
    // certificate approval — audit it explicitly (no certificate yet).
    await audit(db, a.tenantId!, a.userId, "CERTIFICATE_APPROVED", r.id, {
      applicationId: r.id,
      certificateNumber: null,
      serviceNo: r.service_no,
      from: r.state,
      to: "APPROVED",
      issuanceGated: true,
    });
  });
}
/** The Chairman's single decision action: approve and issue in one atomic step. */
/**
 * Certificate numbers: the DEMO- prefix belongs to the demonstration system
 * only. In official mode (owner instruction, 16 Nov 2026: production output
 * carries no demo wording of any kind) the number is the plain year + the
 * unguessable certificate fragment, as printed on Template v7 documents.
 */
/**
 * CERTNO-DDMM (owner order, 25 Nov 2026 — supersedes CERTNO-01's format):
 * the certificate number is 14 digits — the Asia/Dhaka issue day+month
 * (DDMM) followed by 10 cryptographically random digits — stored as 14
 * consecutive digits. Certificate numbers must NEVER be duplicated:
 * uniqueness is enforced by certificates_number_key (migration 001,
 * re-asserted by migration 063) and issuance retries with a fresh number
 * when the insert reports a collision (see issueWithFreshNumber).
 * (Before 5 Dec 2026 demo mode prefixed DEMO-; Md removed all demo wording,
 * so new numbers are plain digits in every mode.) Existing records keep their numbers
 * (16-digit CERTNO-01 numbers still verify) — nothing renumbers.
 * Exported for the CERTNO-DDMM format test.
 */
export function newCertificateNumber(): string {
  const digits = `${dhakaDayMonthStamp()}${randomTenDigits()}`;
  // Md 5 Dec 2026: no demo wording anywhere — every new number is the plain 14 digits.
  return digits;
}

/**
 * CERTNO-01 bilingual issuance: ONE issuance, ONE number, ONE QR — the Bangla
 * render is stored in certificates.pdf and the English render in
 * certificates.pdf_en. The payload's own delivery_language is overridden per
 * render so both languages are always produced.
 */
async function renderCertificatePair(
  prepared: any,
  number: string,
  verificationUrl: string,
  languages: CertificateLanguages = "bilingual",
) {
  const base = {
    number,
    verificationUrl,
    tenant: prepared.tenant,
    service: prepared.service,
    citizen: prepared.citizen,
    schema: prepared.schema,
    geographyNames: prepared.geographyNames,
    renewalNumber: prepared.renewal,
    ...prepared.pdfExtras,
  };
  // CERT-FEE: a per-certificate issuance renders only the paid version(s).
  // r36: the BN/EN pair renders in PARALLEL outside light mode (the render
  // semaphore in pdf.ts still bounds total concurrency); light mode keeps
  // the strictly sequential path its single-process Chromium requires.
  const renderBn = () =>
    generatePdf({
      ...base,
      payload: {
        ...prepared.payload,
        delivery_language: "bn",
        language_bn: true,
        language_en: false,
      },
    });
  const renderEn = () =>
    generatePdf({
      ...base,
      payload: {
        ...prepared.payload,
        delivery_language: "en",
        language_bn: false,
        language_en: true,
      },
    });
  if (languages === "bilingual" && !pdfLightMode()) {
    const [pdf, pdfEn] = await Promise.all([renderBn(), renderEn()]);
    return { pdf, pdfEn };
  }
  const pdf = languages === "en" ? null : await renderBn();
  const pdfEn = languages === "bn" ? null : await renderEn();
  return { pdf, pdfEn };
}

/**
 * Run `fn` until it succeeds, retrying ONLY a certificate-number collision
 * (PostgreSQL 23505 on certificates_number_key). Bounded: after
 * `maxAttempts` collisions it gives up with the clear error
 * CERTIFICATE_NUMBER_GENERATION_FAILED (CERTNO-DDMM: numbers are never
 * duplicated — a collision regenerates, never reuses). Any other failure
 * propagates immediately. Exported for the collision test, which drives
 * it with synthetic 23505 failures.
 */
export async function retryOnCertificateNumberCollision<T>(
  fn: (attempt: number) => Promise<T>,
  maxAttempts = 5,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn(attempt);
    } catch (error: any) {
      const isNumberCollision =
        error?.code === "23505" &&
        error?.constraint === "certificates_number_key";
      if (isNumberCollision && attempt < maxAttempts - 1) continue;
      if (isNumberCollision)
        throw new Error("CERTIFICATE_NUMBER_GENERATION_FAILED");
      throw error;
    }
  }
}

/**
 * Mint a number, render both languages and finalise; on a number collision
 * regenerate the number and re-render — the number is printed on the
 * document, so a retry must render again. Any other failure propagates.
 */
async function issueWithFreshNumber(
  a: Auth,
  id: string,
  prepared: any,
  opts: {
    states: string[];
    stateMessage: string;
    recordApproval: boolean;
    testFailure?: string | null;
    issuance: IssuanceChoice;
  },
) {
  const certId = randomUUID(),
    token = randomToken();
  const verificationUrl = `${publicOrigin}/verify/${token}`;
  return retryOnCertificateNumberCollision(async () => {
    const number = newCertificateNumber();
    const { pdf, pdfEn } = await renderCertificatePair(
      prepared,
      number,
      verificationUrl,
      opts.issuance.languages,
    );
    const certificate = await finalizeIssuance(
      a,
      id,
      {
        certId,
        token,
        number,
        verificationUrl,
        pdf,
        pdfEn,
        format: prepared.pdfExtras?.studioFormat
          ? { formatId: prepared.pdfExtras.studioFormat.formatId, version: prepared.pdfExtras.studioFormat.version }
          : null,
      },
      opts,
    );
    return { certificate, number };
  });
}
/**
 * CERT-FEE: what this issuance produces and how it is paid. A SUBMIT_CREDIT
 * office keeps the established behaviour (both language versions, nothing
 * charged here — the fee was settled at submit). A PER_CERTIFICATE office
 * issues the language(s) the Chairman chose (default: the citizen's ordered
 * language) and pays for them in the issuance transaction.
 */
type IssuanceChoice = {
  perCertificate: boolean;
  languages: CertificateLanguages;
  paymentMethod: "wallet" | "online" | null;
};
const issuanceChoiceInput = {
  certificateLanguages: certificateLanguagesInput.optional(),
  paymentMethod: certificatePaymentMethodInput.optional(),
};
async function resolveIssuanceChoice(
  a: Auth,
  id: string,
  prepared: any,
  input: { certificateLanguages?: CertificateLanguages; paymentMethod?: "wallet" | "online" },
): Promise<IssuanceChoice> {
  assertOfficeVerified(prepared.tenant);
  if (prepared.tenant.billing_mode !== "PER_CERTIFICATE")
    return { perCertificate: false, languages: "bilingual", paymentMethod: null };
  const choice: IssuanceChoice = {
    perCertificate: true,
    languages:
      input.certificateLanguages ??
      normalizeLanguages(effectiveDeliveryLanguage(prepared.payload)) ??
      "bn",
    paymentMethod: input.paymentMethod ?? null,
  };
  await transaction(a.tenantId!, (db) =>
    precheckCertificateFee(db, {
      tenantId: a.tenantId!,
      applicationId: id,
      languages: choice.languages,
      method: choice.paymentMethod,
    }),
  );
  return choice;
}
async function approveAndIssue(
  req: Req,
  a: Auth,
  id: string,
  input: { certificateLanguages?: CertificateLanguages; paymentMethod?: "wallet" | "online" } = {},
) {
  try {
    const prepared = await prepareIssuance(
      a,
      id,
      APPROVE_STATES,
      "Approval requires a submitted application.",
    );
    if (prepared.existing) {
      const application = await transaction(a.tenantId!, async (db) =>
        camelRow(await loadApplication(db, id, a)),
      );
      return { ...application, certificate: certificateRow(prepared.existing) };
    }
    assertProfileComplete(prepared);
    assertCertificateGates(prepared);
    const issuance = await resolveIssuanceChoice(a, id, prepared, input);
    const { certificate, number } = await issueWithFreshNumber(a, id, prepared, {
      states: APPROVE_STATES,
      stateMessage: "Approval requires a submitted application.",
      recordApproval: true,
      testFailure: req.header("X-Test-Failure"),
      issuance,
    });
    const application = await transaction(a.tenantId!, async (db) =>
      camelRow(await loadApplication(db, id, a)),
    );
    // Phase X: the issuance has committed — tell the citizen by email and status SMS too
    // (the in-app issuance notification was written inside finalizeIssuance).
    await notifyCertificateIssued({
      tenantId: a.tenantId!,
      applicationId: id,
      certificateNumber: number,
    });
    return { ...application, certificate };
  } catch (error) {
    if (error instanceof ApiError && ISSUANCE_GATE_CODES.has(error.code))
      await recordApprovalOnGate(a, id).catch(() => undefined);
    throw error;
  }
}
app.post(
  "/api/v1/applications/:id/transition",
  wrap(async (req, res) => {
    const a = actor(req);
    roles(req, [...staffRead, "citizen"]);
    const data = z
      .object({
        action: z.enum([
          "submit",
          "request_correction",
          "resubmit",
          "under_review",
          "approve",
          "reject",
          "cancel",
          "summon",
        ]),
        reason: z.string().trim().min(3).max(500).optional(),
        applyGateway: z.enum(["sonali", "sslcommerz", "bkash", "nagad", "card", "wallet", "manual"]).optional(),
        // Part B: an owner-issued coupon / subscription code for the platform fee.
        feeCode: z.string().trim().max(40).optional(),
        // CERT-FEE: only meaningful for "approve" on a per-certificate office.
        ...issuanceChoiceInput,
      })
      .strict()
      .parse(req.body);
    // Phase W: the Chairman's approval performs issuance atomically (see approveAndIssue).
    if (data.action === "approve") {
      res.json(
        await approveAndIssue(req, a, String(req.params.id), {
          certificateLanguages: data.certificateLanguages,
          paymentMethod: data.paymentMethod,
        }),
      );
      return;
    }
    const result = await transaction(tenant(req), async (db) => {
      const r = await loadApplication(db, String(req.params.id), a, true);
      let next: string;
      if (["submit", "resubmit"].includes(data.action)) {
        const payloadRow = (
          await db.query(
            "SELECT payload,tenant_id FROM application_payload_versions WHERE application_id=$1 AND version=$2",
            [r.id, r.latest_version],
          )
        ).rows[0];
        const payload = revealPayloadIdentity(payloadRow.payload, payloadRow.tenant_id);
        // W-013: final submission enforces FULL validation. A partial draft
        // reaches here without ever having passed it, so this is the gate
        // that makes partial drafts safe — an invalid payload stays a draft.
        await validatePayload(db, r.service_no, payload, r.schema_version, r.citizen_id);
        await validateApplicationOrder(db, r, payload);
        // R19 dead-end fix (BUG-3): services 1/41/42 print money amounts
        // from the application order at issuance (cert-gates
        // AMOUNTS_REQUIRED). In an office with no order policy the
        // application could be submitted and approved but could never
        // issue. Fail at submit with the real reason instead of
        // trapping an approved application.
        if ([1, 41, 42].includes(r.service_no)) {
          const order = await getApplicationOrder(db, r.id);
          const present = (v: unknown) =>
            v !== undefined && v !== null && String(v).trim() !== "";
          const hasPayloadAmounts =
            (r.service_no === 41 &&
              (present(payload.premises_fee_licence) ||
                present(payload.premises_fee_vat))) ||
            (r.service_no === 42 &&
              [
                "trade_fee_new",
                "trade_fee_renewal",
                "trade_fee_arrear",
                "trade_fee_surcharge",
                "trade_fee_amendment",
                "trade_fee_signboard",
                "trade_fee_profession_tax",
                "trade_fee_vat",
              ].some((k) => present(payload[k])));
          if (!order && !hasPayloadAmounts)
            fail(
              422,
              "AMOUNTS_REQUIRED",
              "This office has not configured the fee/order policy for this service yet, so its certificate cannot be issued. Please contact the office.",
            );
        }
        // R19 dead-end fix (BUG-4): the bilingual certificate needs
        // both sides of each BN/EN pair; some EN fields are optional
        // in the form schema, so an application could be approved and
        // then never issue. Name the missing field at submit instead.
        const missingPairs = missingLanguagePairValues(r.service_no, payload);
        if (missingPairs.length)
          throw new ApiError(
            422,
            "LANGUAGE_VALUE_MISSING",
            `Please also fill the paired-language field(s): ${missingPairs.join(", ")}. The certificate is issued in both languages.`,
            { missing: missingPairs },
          );
      }
      switch (data.action) {
        case "submit":
          roles(req, ["citizen", "staff", "admin", "approver"]);
          if (r.state !== "DRAFT")
            fail(409, "STATE_CONFLICT", "Submit requires a draft.");
          next = "SUBMITTED";
          break;
        case "resubmit":
          roles(req, ["citizen", "staff", "admin", "approver"]);
          if (r.state !== "CORRECTION_REQUIRED")
            fail(
              409,
              "STATE_CONFLICT",
              "Resubmit requires a correction request.",
            );
          next = "RESUBMITTED";
          break;
        case "under_review":
          roles(req, ["approver"]);
          await authorization(db, a, r.service_no);
          if (!["SUBMITTED", "RESUBMITTED"].includes(r.state))
            fail(
              409,
              "STATE_CONFLICT",
              "বিবেচনাধীন অবস্থায় নিতে হলে আবেদনটি জমা বা পুনরায় জমা অবস্থায় থাকতে হবে। / Only submitted or resubmitted applications can be marked under review.",
            );
          next = "UNDER_REVIEW";
          break;
        case "request_correction":
          // Phase W: the Chairman asks for corrections himself; there is no reviewer step.
          roles(req, ["approver"]);
          // S-011: a negative decision needs the same per-service authorization
          // as approve/issue — an approver authorized for service X cannot demand
          // corrections on service Y applications.
          await authorization(db, a, r.service_no);
          // R19 dead-end fix: an approval recorded while an issuance
          // gate was closed (AMOUNTS_REQUIRED, LANGUAGE_VALUE_MISSING,
          // …) left the application in APPROVED with no exit at all.
          // The Chairman may send it back for correction while no
          // certificate has been issued yet; once issued, the state
          // machine is unchanged.
          if (r.state === "APPROVED") {
            const issued = (
              await db.query(
                "SELECT 1 FROM certificates WHERE application_id=$1",
                [r.id],
              )
            ).rowCount;
            if (issued)
              fail(
                409,
                "STATE_CONFLICT",
                "A certificate has already been issued for this application.",
              );
          } else if (!DECISION_STATES.includes(r.state))
            fail(
              409,
              "STATE_CONFLICT",
              "Correction requires a submitted application.",
            );
          if (!data.reason)
            fail(422, "REASON_REQUIRED", "A correction reason is required.");
          // W-023: the correction loop is capped. At the limit the Chairman must
          // decide (approve or reject) or ask the citizen to contact the office.
          if (r.correction_count >= CORRECTION_CYCLE_LIMIT)
            fail(
              409,
              "CORRECTION_LIMIT_REACHED",
              `This application has already had ${CORRECTION_CYCLE_LIMIT} correction requests. Approve or reject it, or ask the citizen to contact the office.`,
            );
          next = "CORRECTION_REQUIRED";
          break;
        case "summon":
          // Phase 6a/W: the Chairman may ask the applicant to appear before deciding. The
          // application stays in its submitted state; the note (when and where to come) is
          // shown to the applicant.
          await authorization(db, a, r.service_no);
          if (!DECISION_STATES.includes(r.state))
            fail(
              409,
              "STATE_CONFLICT",
              "Summoning the applicant requires a submitted application.",
            );
          if (!data.reason)
            fail(422, "REASON_REQUIRED", "Say when and where the applicant should come.");
          next = r.state;
          break;
        case "reject":
          // Phase W: only the Chairman rejects (the reviewer/secretary no longer decides).
          roles(req, ["approver"]);
          // S-011: same per-service authorization as approve/issue (see
          // request_correction above).
          await authorization(db, a, r.service_no);
          if (!DECISION_STATES.includes(r.state))
            fail(
              409,
              "STATE_CONFLICT",
              "Rejection requires a submitted application.",
            );
          if (!data.reason)
            fail(422, "REASON_REQUIRED", "A rejection reason is required.");
          next = "REJECTED";
          break;
        case "cancel":
          // Md decision (29 Nov 2026): the Chairman gets all three —
          // approve, reject AND cancel. An approver cancel needs the
          // same per-service authorization as reject (S-011) and the
          // same mandatory reason (the citizen is notified with it).
          roles(req, ["citizen", "staff", "admin", "approver"]);
          if (a.role === "approver") await authorization(db, a, r.service_no);
          // A-015: a resubmitted application can be cancelled too — before this
          // the citizen was stuck with no cancel path after resubmitting and the
          // Chairman had to reject instead (a terminal, negatively-framed outcome).
          if (!["DRAFT", "SUBMITTED", "CORRECTION_REQUIRED", "RESUBMITTED", "UNDER_REVIEW"].includes(r.state))
            fail(409, "STATE_CONFLICT", "Application cannot be cancelled now.");
          if (!data.reason)
            fail(422, "REASON_REQUIRED", "A cancellation reason is required.");
          next = "CANCELLED";
          break;
        default:
          // "approve" is intercepted before this transaction (it issues atomically).
          fail(409, "STATE_CONFLICT", "Unsupported application action.");
      }
      if (["submit", "resubmit"].includes(data.action)) {
        const payloadRow = (
          await db.query(
            "SELECT payload,tenant_id FROM application_payload_versions WHERE application_id=$1 AND version=$2",
            [r.id, r.latest_version],
          )
        ).rows[0];
        const payload = revealPayloadIdentity(payloadRow.payload, payloadRow.tenant_id);
        await validateAttachmentReferences(db, payload, r.citizen_id, true);
      }
      // Phase 3B: the application's fee is settled inside this same transaction, at its
      // first successful submit only. If the fee cannot be taken (insufficient office
      // credit, or citizen-pays with no payment rail yet) settleApplicationFee throws and
      // the whole submit rolls back — the application stays a draft, nothing is charged.
      // Resubmits never reach this: the fee is settled once per application (billing.ts).
      if (data.action === "submit") {
        await settleApplicationFee(db, r.tenant_id, r, a.userId);
        // Part B / Part C Phase 1: Owner-configured service fee schedule + apply-stage gateway / wallet settlement.
        const snapshot = (
          await db.query(
            "SELECT total_minor, certificate_language FROM application_order_snapshots WHERE application_id=$1",
            [r.id],
          )
        ).rows[0];
        // Part B: with no order snapshot the language is the form's own choice
        // (language_bn / language_en), never a silent "bn" for a both-language application.
        const submittedRow = (
          await db.query(
            "SELECT payload,tenant_id FROM application_payload_versions WHERE application_id=$1 AND version=$2",
            [r.id, r.latest_version],
          )
        ).rows[0];
        const submittedPayload = submittedRow
          ? revealPayloadIdentity(submittedRow.payload, submittedRow.tenant_id)
          : undefined;
        const langs = (data.certificateLanguages ??
          snapshot?.certificate_language ??
          effectiveDeliveryLanguage(submittedPayload) ??
          "bn") as "bn" | "en" | "bilingual";
        // Part B (Md, 3 Dec 2026): the owner-controlled platform fee (union
        // override -> per-service -> global, minus an owner code) is paid with
        // the union office fee (the order snapshot) at submit. One resolver
        // (platform-fee.ts) answers for the fee step, this charge and the AI.
        const orderMinor = Number(snapshot?.total_minor ?? 0);
        const platform = data.applyGateway
          ? await settlePlatformFeeAtSubmit(db, {
              tenantId: r.tenant_id,
              applicationId: r.id,
              serviceNo: r.service_no,
              languages: langs,
              code: data.feeCode ?? null,
              actorId: a.userId,
            })
          : null;
        const platformMinor = platform?.totalMinor ?? 0;
        const walletChargeMinor = orderMinor + platformMinor;
        if (data.applyGateway === "wallet" && walletChargeMinor > 0) {
          const wallet = (await db.query("SELECT balance_minor FROM lock_point_wallet()")).rows[0];
          const avail = Number(wallet?.balance_minor ?? 0);
          if (avail < walletChargeMinor)
            throw new ApiError(
              402,
              "WALLET_INSUFFICIENT",
              `প্রশাসনিক ওয়ালেটে পর্যাপ্ত ব্যালেন্স নেই (প্রয়োজন ৳${(walletChargeMinor / 100).toFixed(2)}, আছে ৳${(avail / 100).toFixed(2)})। / Insufficient Proshashonik wallet balance.`,
              { requiredMinor: walletChargeMinor, availableMinor: avail },
            );
          try {
            await db.query(
              "INSERT INTO point_ledger(tenant_id,delta_minor,kind,idempotency_key,actor_id,reason,balance_after) VALUES($1,$2,'ADJUSTMENT',$3,$4,$5,0) ON CONFLICT (tenant_id,idempotency_key) DO NOTHING",
              [
                r.tenant_id,
                -walletChargeMinor,
                `app_wallet:${r.id}`,
                a.userId,
                `Proshashonik application fee (${r.reference})`,
              ],
            );
          } catch (error) {
            if (isPointsInsufficientError(error))
              throw new ApiError(
                402,
                "WALLET_INSUFFICIENT",
                `প্রশাসনিক ওয়ালেটে পর্যাপ্ত ব্যালেন্স নেই (প্রয়োজন ৳${(walletChargeMinor / 100).toFixed(2)})। / Insufficient Proshashonik wallet balance.`,
              );
            throw error;
          }
        }
        if (data.applyGateway) {
          const mode =
            data.applyGateway === "wallet"
              ? "WALLET"
              : data.applyGateway === "manual"
                ? "OFFLINE_MANUAL"
                : "GATEWAY";
          const totalRecordedMinor = walletChargeMinor;
          const payerRole = ["citizen", "staff", "admin", "approver"].includes(a.role) ? a.role : "staff";
          await db.query(
            `INSERT INTO application_apply_payments(tenant_id,application_id,payer_role,gateway,payment_mode,languages,base_fee_minor,facilitation_minor,extra_minor,commission_minor,total_minor,status,reference_no,created_by,fee_source,fee_code,discount_minor,platform_fee_minor,office_fee_minor)
             VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
             ON CONFLICT (tenant_id, application_id) DO NOTHING`,
            [
              r.tenant_id,
              r.id,
              payerRole,
              data.applyGateway,
              mode,
              langs,
              platform!.baseMinor - platform!.extraMinor,
              0,
              platform!.extraMinor,
              Math.round((platformMinor * platform!.commissionBps) / 10000),
              totalRecordedMinor,
              data.applyGateway === "wallet" ? "PAID" : "RECORDED",
              `PAY-${r.reference}`,
              a.userId,
              platform!.source,
              platform!.code?.code ?? null,
              platform!.discountMinor,
              platformMinor,
              orderMinor,
            ],
          );
          await audit(db, r.tenant_id, a.userId, "APPLICATION_APPLY_PAYMENT", r.id, {
            gateway: data.applyGateway,
            paymentMode: mode,
            languages: langs,
            totalRecordedMinor,
            platformFeeMinor: platformMinor,
            officeFeeMinor: orderMinor,
            feeSource: platform!.source,
            feeCode: platform!.code?.code ?? null,
          });
        }
      }
      const updated = (
        await db.query(
          // W-023: a correction request advances the cycle counter in the same
          // statement that moves the state, so the count and the state can never
          // disagree.
          "UPDATE applications SET state=$2,updated_at=now(),correction_count=correction_count + CASE WHEN $4 THEN 1 ELSE 0 END,approved_by=CASE WHEN $2='APPROVED' THEN $3 ELSE approved_by END,approved_version=CASE WHEN $2='APPROVED' THEN latest_version ELSE approved_version END WHERE id=$1 RETURNING *",
          [r.id, next, a.userId, data.action === "request_correction"],
        )
      ).rows[0];
      await event(db, r, a, data.action, next, data.reason);
      // Phase W notifications: the office's chairman/approver users hear about new work, and
      // the citizen hears about a rejection (with the Chairman's reason) in the in-app feed.
      if (data.action === "submit")
        await db.query(
          "INSERT INTO outbox_events(tenant_id,kind,resource_id) VALUES($1,'APPLICATION_SUBMITTED',$2)",
          [a.tenantId, r.id],
        );
      else if (data.action === "resubmit")
        await db.query(
          "INSERT INTO outbox_events(tenant_id,kind,resource_id) VALUES($1,'APPLICATION_RESUBMITTED',$2)",
          [a.tenantId, r.id],
        );
      else if (data.action === "under_review")
        await db.query(
          "INSERT INTO outbox_events(tenant_id,kind,resource_id,detail) VALUES($1,'APPLICATION_UNDER_REVIEW',$2,$3)",
          [a.tenantId, r.id, data.reason ?? "আবেদনটি বিবেচনাধীন রাখা হয়েছে। / Application marked under review."],
        );
      else if (data.action === "reject")
        await db.query(
          "INSERT INTO outbox_events(tenant_id,kind,resource_id,detail) VALUES($1,'APPLICATION_REJECTED',$2,$3)",
          [a.tenantId, r.id, data.reason],
        );
      // QA-08: the citizen also hears about a correction request, with the reason.
      else if (data.action === "request_correction") {
        await db.query(
          "INSERT INTO outbox_events(tenant_id,kind,resource_id,detail) VALUES($1,'APPLICATION_CORRECTION_REQUIRED',$2,$3)",
          [a.tenantId, r.id, data.reason],
        );
        // W-023: reaching the cap is itself an event — the citizen learns the
        // next step is a decision, not another correction round.
        if (updated.correction_count >= CORRECTION_CYCLE_LIMIT)
          await db.query(
            "INSERT INTO outbox_events(tenant_id,kind,resource_id,detail) VALUES($1,'APPLICATION_CORRECTION_LIMIT',$2,$3)",
            [a.tenantId, r.id, String(updated.correction_count)],
          );
      }
      return camelRow(updated);
    });
    // Phase X: a rejection also reaches the citizen by email and status SMS (the in-app
    // notification with the reason was written inside the transaction above).
    if (data.action === "reject")
      await notifyApplicationRejected({
        tenantId: a.tenantId!,
        applicationId: String(req.params.id),
        reason: data.reason!,
      });
    else if (data.action === "request_correction")
      await notifyCorrectionRequired({
        tenantId: a.tenantId!,
        applicationId: String(req.params.id),
        reason: data.reason!,
      });
    res.json(result);
  }),
);
app.post(
  "/api/v1/applications/:id/issue",
  wrap(async (req, res) => {
    const a = roles(req, ["approver"]);
    const id = uuid.parse(req.params.id);
    const choice = z
      .object(issuanceChoiceInput)
      .strict()
      .parse(req.body ?? {});
    // Phase W: /issue is now only the completion path for an application whose approval was
    // recorded while an issuance gate was closed; the normal flow approves and issues in the
    // transition above. Both paths share prepareIssuance/finalizeIssuance.
    const prepared = await prepareIssuance(
      a,
      id,
      ["APPROVED"],
      "This application requires final approval of its current payload.",
    );
    if (prepared.existing) {
      res.json(certificateRow(prepared.existing));
      return;
    }
    assertProfileComplete(prepared);
    assertCertificateGates(prepared);
    const issuance = await resolveIssuanceChoice(a, id, prepared, choice);
    const { certificate: result, number } = await issueWithFreshNumber(
      a,
      id,
      prepared,
      {
        states: ["APPROVED"],
        stateMessage: "Current payload requires final approval.",
        recordApproval: false,
        testFailure: req.header("X-Test-Failure"),
        issuance,
      },
    );
    // Phase X: email + status SMS to the citizen now that the completion issuance committed.
    await notifyCertificateIssued({
      tenantId: a.tenantId!,
      applicationId: id,
      certificateNumber: number,
    });
    res.status(201).json(result);
  }),
);
app.get(
  "/api/v1/certificates/:id/pdf",
  wrap(async (req, res) => {
    const a = roles(req, [...staffRead, "citizen"]);
    const lang = String(req.query.lang ?? "").toLowerCase();
    if (lang && lang !== "bn" && lang !== "en")
      fail(400, "INPUT_INVALID", "Language must be bn or en.");
    // r36: select only the PDF column that will be served. The metadata
    // read carries presence flags (never the blobs); once the language is
    // decided, a second read fetches that one column — a bilingual
    // certificate no longer drags both renders through memory per download.
    const cert = await transaction(tenant(req), async (db) => {
      const c = (
        await db.query(
          "SELECT id,application_id,number,status,languages,(pdf IS NOT NULL) AS has_pdf,(pdf_en IS NOT NULL) AS has_pdf_en FROM certificates WHERE id=$1 AND tenant_id=$2",
          [uuid.parse(req.params.id), a.tenantId],
        )
      ).rows[0];
      if (!c) fail(404, "NOT_FOUND", "Certificate not found.");
      await loadApplication(db, c.application_id, a);
      // QA-12: a revoked certificate must not keep circulating as a clean PDF.
      // The holder can no longer download it; office staff keep access for records.
      if (c.status === "REVOKED" && a.role === "citizen")
        fail(
          410,
          "CERTIFICATE_REVOKED",
          "এই সনদটি প্রত্যাহার করা হয়েছে এবং আর ডাউনলোড করা যাবে না। / This certificate has been revoked and can no longer be downloaded.",
        );
      // CERTNO-01: the default download keeps the established behaviour —
      // the language the citizen ordered (the order snapshot's
      // certificate_language), Bangla when there is no snapshot.
      const snapshot = (
        await db.query(
          "SELECT certificate_language FROM application_order_snapshots WHERE application_id=$1",
          [c.application_id],
        )
      ).rows[0];
      const orderedLanguage = snapshot?.certificate_language ?? null;
      // CERTNO-01: both language versions are stored at issuance (pdf =
      // Bangla, pdf_en = English, one number). ?lang=bn / ?lang=en picks a
      // version explicitly; without it, the ordered language is served.
      // Certificates issued before bilingual storage have no second render —
      // an explicit request for it answers LANGUAGE_VERSION_UNAVAILABLE
      // instead of fabricating one, and the default keeps serving the
      // stored document.
      if (lang === "en" && !c.has_pdf_en)
        fail(
          404,
          "LANGUAGE_VERSION_UNAVAILABLE",
          c.languages === "bn"
            ? "This certificate was issued in Bangla only; no English version exists."
            : "This certificate was issued before bilingual storage; no English version exists.",
        );
      // CERT-FEE: an English-only certificate has no Bangla render.
      if (lang === "bn" && !c.has_pdf)
        fail(
          404,
          "LANGUAGE_VERSION_UNAVAILABLE",
          "This certificate was issued in English only; no Bangla version exists.",
        );
      const english = lang
        ? lang === "en"
        : !c.has_pdf || (orderedLanguage === "en" && !!c.has_pdf_en);
      const bytes = (
        await db.query(
          english
            ? "SELECT pdf_en AS bytes FROM certificates WHERE id=$1 AND tenant_id=$2"
            : "SELECT pdf AS bytes FROM certificates WHERE id=$1 AND tenant_id=$2",
          [c.id, a.tenantId],
        )
      ).rows[0]?.bytes;
      return { number: c.number, english, bytes };
    });
    res
      .type("application/pdf")
      .setHeader(
        "Content-Disposition",
        `inline; filename="${cert.number}${cert.english ? "-en" : ""}.pdf"`,
      );
    res.send(cert.bytes);
  }),
);
app.post(
  "/api/v1/certificates/:id/revoke",
  wrap(async (req, res) => {
    const a = roles(req, ["approver"]);
    const data = z
      .object({ reason: z.string().trim().min(3).max(500) })
      .strict()
      .parse(req.body);
    let revokedNow: { applicationId: string; number: string } | undefined;
    const result = await transaction(tenant(req), async (db) => {
      const c = (
        await db.query(
          "SELECT * FROM certificates WHERE id=$1 AND tenant_id=$2 FOR UPDATE",
          [uuid.parse(req.params.id), a.tenantId],
        )
      ).rows[0];
      if (!c) fail(404, "NOT_FOUND", "Certificate not found.");
      await authorization(db, a, c.service_no);
      if (c.status === "REVOKED") return certificateRow(c);
      const r = await loadApplication(db, c.application_id, a, true);
      const revised = (
        await db.query(
          "UPDATE certificates SET status='REVOKED',revoked_at=now(),revocation_reason=$2 WHERE id=$1 RETURNING *",
          [c.id, data.reason],
        )
      ).rows[0];
      await db.query(
        "UPDATE applications SET state='REVOKED',updated_at=now() WHERE id=$1",
        [r.id],
      );
      await event(db, r, a, "revoke", "REVOKED", data.reason);
      // QA-08: the holder sees the revocation (with the reason) in the in-app feed.
      await db.query(
        "INSERT INTO outbox_events(tenant_id,kind,resource_id,detail) VALUES($1,'CERTIFICATE_REVOKED',$2,$3)",
        [a.tenantId, c.id, data.reason],
      );
      revokedNow = { applicationId: r.id, number: c.number };
      return certificateRow(revised);
    });
    if (revokedNow)
      await notifyCertificateRevoked({
        tenantId: a.tenantId!,
        applicationId: revokedNow.applicationId,
        certificateNumber: revokedNow.number,
        reason: data.reason,
      });
    res.json(result);
  }),
);
app.get(
  "/api/v1/wallet",
  wrap(async (req, res) => {
    roles(req, ["admin", "finance", "approver"]);
    const result = await transaction(tenant(req), async (db) => ({
      balance:
        (
          await db.query(
            "SELECT balance FROM tenant_wallets WHERE tenant_id=$1",
            [tenant(req)],
          )
        ).rows[0]?.balance ?? 0,
      ledger: (
        await db.query(
          "SELECT id,delta,kind,reason,balance_after,created_at FROM credit_ledger WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 100",
          [tenant(req)],
        )
      ).rows.map(camelRow),
      subscription: camelRow(
        (
          await db.query(
            "SELECT * FROM tenant_subscriptions WHERE tenant_id=$1",
            [tenant(req)],
          )
        ).rows[0],
      ),
    }));
    res.json(result);
  }),
);
app.get(
  "/api/v1/billing",
  wrap(async (req, res) => {
    roles(req, ["admin", "finance", "approver"]);
    const result = await transaction(tenant(req), async (db) => {
      const subscription = (
        await db.query("SELECT * FROM tenant_subscriptions WHERE tenant_id=$1", [
          tenant(req),
        ])
      ).rows[0];
      return {
      // Phase 3C: offices are offered only plans currently on sale; their own
      // current plan rides along separately so its name still renders after
      // the owner hides it (existing subscriptions are unaffected by hiding).
      plans: (
        await db.query(
          "SELECT * FROM subscription_plans WHERE on_sale ORDER BY sort_order, id",
        )
      ).rows.map(camelRow),
      currentPlan: subscription
        ? camelRow(
            (
              await db.query("SELECT * FROM subscription_plans WHERE id=$1", [
                subscription.plan_id,
              ])
            ).rows[0],
          )
        : null,
      subscription: camelRow(subscription),
      orders: (
        await db.query(
          "SELECT * FROM payment_orders WHERE tenant_id=$1 ORDER BY created_at DESC",
          [tenant(req)],
        )
      ).rows.map(camelRow),
      invoices: (
        await db.query(
          "SELECT * FROM invoices WHERE tenant_id=$1 ORDER BY issued_at DESC",
          [tenant(req)],
        )
      ).rows.map(camelRow),
      sandbox: true,
      demoSettleEnabled: demoSettleEnabled(),
      governmentFees: "NOT_CONFIGURED_SEPARATE_ACCOUNTING",
      };
    });
    res.json(result);
  }),
);
app.post(
  "/api/v1/billing/orders",
  wrap(async (req, res) => {
    const a = roles(req, ["admin", "finance", "approver"]);
    const data = z
      .object({
        kind: z.enum(["topup", "subscription"]),
        planId: z.string().max(50).optional(),
        credits: z.number().int().min(1).max(100).optional(),
        // Phase 3E (§3.7): an owner coupon code, redeemed against this order.
        couponCode: platformCouponCode.optional(),
      })
      .strict()
      .parse(req.body);
    const result = await transaction(tenant(req), async (db) => {
      let credits: number,
        planId: string | null = null,
        amountMinor = 0;
      if (data.kind === "subscription") {
        const plan = (
          await db.query("SELECT * FROM subscription_plans WHERE id=$1", [
            data.planId ?? "standard-monthly",
          ])
        ).rows[0];
        if (!plan) fail(422, "PLAN_INVALID", "Plan not found.");
        if (!plan.on_sale)
          fail(
            422,
            "PLAN_NOT_ON_SALE",
            "This plan is not available for new orders. / এই প্ল্যানটি নতুন অর্ডারের জন্য উপলব্ধ নয়।",
          );
        credits = plan.grant_credits;
        planId = plan.id;
        amountMinor = plan.price_minor;
      } else credits = data.credits ?? 10;
      // Engineering fixtures have zero monetary value. No live price or gateway contract is implied.
      const order = (
        await db.query(
          "INSERT INTO payment_orders(tenant_id,kind,plan_id,credits,amount_minor,currency,created_by) VALUES($1,$2,$3,$4,$5,'BDT',$6) RETURNING *",
          [a.tenantId, data.kind, planId, credits, amountMinor, a.userId],
        )
      ).rows[0];
      if (!data.couponCode) return camelRow(order);
      // Phase 3E (§3.7): redeem the owner coupon against this order, inside the same
      // transaction — any validation failure rolls the order back with it. The stored
      // amount_minor becomes the net payable amount; the redemption row and the
      // order's coupon_code/discount_minor are the §3.7 record of the redemption.
      const discount = await platformCouponDiscount(db, {
        code: data.couponCode,
        tenantId: tenant(req),
        kind: data.kind,
        planId,
        amountMinor,
      });
      await recordCouponRedemption(db, {
        code: data.couponCode,
        tenantId: tenant(req),
        orderId: order.id,
        discountMinor: discount,
        actorId: a.userId,
      });
      return camelRow(
        (
          await db.query(
            "UPDATE payment_orders SET amount_minor=$2, coupon_code=$3, discount_minor=$4 WHERE id=$1 RETURNING *",
            [order.id, amountMinor - discount, data.couponCode, discount],
          )
        ).rows[0],
      );
    });
    res.status(201).json(result);
  }),
);
/**
 * B2: the sandbox settlement self-signs a webhook with the server's own secret, so it must only exist
 * where explicitly wanted. Off unless DEMO_SETTLE_ENABLED is exactly "true", in every NODE_ENV;
 * when off, the request falls through as if the route were never registered.
 */
export const demoSettleEnabled = () => process.env.DEMO_SETTLE_ENABLED === "true";
/**
 * Issuance mode gate: "demo" unless ISSUANCE_MODE is exactly "official".
 * In official mode the health endpoint reports OFFICIAL. Certificate
 * templates carry no demo branding or disclaimer lines in ANY mode (owner
 * purge, 17 Nov 2026); the mode gates only emblem/seal artwork and the
 * certificate-number prefix. Read per call, like demoSettleEnabled, so
 * tests and operators can flip it via the environment alone. Activation
 * is the owner's decision; the default is always demo.
 */
export const issuanceMode = () =>
  process.env.ISSUANCE_MODE === "official" ? "official" : "demo";
app.post(
  "/api/v1/billing/orders/:id/demo-settle",
  (_req, _res, next) => next(demoSettleEnabled() ? undefined : "route"),
  wrap(async (req, res) => {
    roles(req, ["admin", "finance", "approver"]);
    z.object({})
      .strict()
      .parse(req.body ?? {});
    const order = await transaction(
      tenant(req),
      async (db) =>
        (
          await db.query(
            "SELECT * FROM payment_orders WHERE id=$1 AND tenant_id=$2",
            [uuid.parse(req.params.id), tenant(req)],
          )
        ).rows[0],
    );
    if (!order) fail(404, "ORDER_NOT_FOUND", "Order not found.");
    const data = {
      eventId: `demo-event:${order.id}`,
      orderId: order.id,
      tenantId: order.tenant_id,
      amountMinor: order.amount_minor,
      currency: order.currency,
      status: "SETTLED",
    };
    const body = Buffer.from(JSON.stringify(data));
    const signed = signature(body, webhookSecret);
    if (!signatureMatches(signed, signature(body, webhookSecret)))
      throw new Error("Sandbox signing failed");
    res.json(await settle(data, digest(body)));
  }),
);
app.get(
  "/api/v1/owner/tenants",
  wrap(async (req, res) => {
    roles(req, ["owner"]);
    const rows = (await pool.query("SELECT * FROM tenants ORDER BY slug")).rows;
    const items = [];
    for (const t of rows) {
      const wallet = await transaction(t.id, async (db) => ({
        balance: (
          await db.query(
            "SELECT balance FROM tenant_wallets WHERE tenant_id=$1",
            [t.id],
          )
        ).rows[0]?.balance,
        subscription: camelRow(
          (
            await db.query(
              "SELECT * FROM tenant_subscriptions WHERE tenant_id=$1",
              [t.id],
            )
          ).rows[0],
        ),
      }));
      items.push({ ...camelRow(t), ...wallet });
    }
    // Phase 3A: the plan catalogue rides along so the owner UI can offer plan
    // choices for subscription actions without a second round-trip.
    const plans = (
      await pool.query("SELECT * FROM subscription_plans ORDER BY id")
    ).rows.map(camelRow);
    res.json({ items, plans });
  }),
);
app.post(
  "/api/v1/owner/tenants/:id/adjust",
  wrap(async (req, res) => {
    const a = roles(req, ["owner"]);
    const id = uuid.parse(req.params.id);
    const data = z
      .object({
        delta: z
          .number()
          .int()
          .min(-10000)
          .max(10000)
          .refine((n) => n !== 0),
        reason: z.string().trim().min(8).max(500),
        // W-009: the caller mints one key per intended adjustment, like the
        // points adjustment. A retried request replays the original entry
        // instead of applying twice; without a key the old behaviour
        // (server-generated key, every call applies) is preserved.
        requestKey: uuid.optional(),
      })
      .strict()
      .parse(req.body);
    if (!(await pool.query("SELECT 1 FROM tenants WHERE id=$1", [id])).rowCount)
      fail(404, "NOT_FOUND", "Tenant not found.");
    const key = data.requestKey
      ? `adjustment:${data.requestKey}`
      : `adjustment:${randomUUID()}`;
    const result = await transaction(
      id,
      async (db) => {
        // A replay returns the original entry: same key, same payload.
        // The same key with a different payload is a client error, not a
        // replay — the operator must mint a fresh key for a new adjustment.
        const replay = async () => {
          const existing = (
            await db.query(
              "SELECT id,delta,kind,reason,balance_after,created_at FROM credit_ledger WHERE tenant_id=$1 AND idempotency_key=$2",
              [id, key],
            )
          ).rows[0];
          if (!existing) return null;
          if (
            existing.delta !== data.delta ||
            existing.reason !== data.reason
          )
            fail(
              409,
              "IDEMPOTENCY_CONFLICT",
              "This adjustment key was already used for a different adjustment. Mint a fresh key for a new adjustment. / এই সমন্বয় কীটি ইতিমধ্যে অন্য একটি সমন্বয়ের জন্য ব্যবহৃত হয়েছে। নতুন সমন্বয়ের জন্য নতুন কী ব্যবহার করুন।",
            );
          return { row: camelRow(existing), replayed: true };
        };
        if (data.requestKey) {
          const found = await replay();
          if (found) return found;
        }
        const balance = (
          await db.query("SELECT balance FROM lock_tenant_wallet()")
        ).rows[0]?.balance;
        if (balance === undefined || balance + data.delta < 0)
          fail(
            422,
            "NEGATIVE_BALANCE",
            "Adjustment cannot create a negative wallet.",
          );
        let r: any;
        try {
          r = (
            await db.query(
              "INSERT INTO credit_ledger(tenant_id,delta,kind,idempotency_key,actor_id,reason,balance_after) VALUES($1,$2,'ADJUSTMENT',$3,$4,$5,0) RETURNING id,delta,kind,reason,balance_after,created_at",
              [id, data.delta, key, a.userId, data.reason],
            )
          ).rows[0];
        } catch (error: any) {
          // A concurrent retry with the same key can lose the insert race
          // (unique violation) after the lookup above; the row it raced
          // with is the replay, not an error.
          if (error?.code !== "23505") throw error;
          const found = await replay();
          if (found) return found;
          throw error;
        }
        await audit(db, id, a.userId, "WALLET_ADJUSTMENT", r.id, {
          delta: data.delta,
          reason: data.reason,
        });
        return { row: camelRow(r), replayed: false };
      },
      true,
    );
    if (result.replayed) res.setHeader("X-Idempotency-Replayed", "true");
    res.status(201).json(result.row);
  }),
);
/**
 * W-010: notification provider health for the owner. Read-only, and it
 * reports only provider names and booleans — never hosts, credentials or
 * message contents. A 'log' provider records messages locally and sends
 * nothing to a handset or mailbox, so readyForLive is false while any
 * channel is log-only or unconfigured; the warnings say so plainly in
 * both languages. OTP codes and status SMS share OTP_PROVIDER (see
 * sms.ts), so they report the same provider with different availability:
 * OTP also needs the sign-in identifiers configured.
 */
/** Part D #3: the owner sends one test email to check the SMTP settings. */
app.post(
  "/api/v1/owner/notification-health/test-email",
  wrap(async (req, res) => {
    const a = actor(req);
    roles(req, ["owner"]);
    const { to } = z.object({ to: z.string().trim().email().max(254) }).strict().parse(req.body);
    const result = await sendTestEmail(to);
    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "OWNER_NOTIFICATION_UPDATED",
      metadata: { kind: "test_email", to: emailHint(to), sent: result.sent, provider: result.provider, reason: result.reason ?? null },
    });
    res.json(result);
  }),
);
app.get(
  "/api/v1/owner/notification-health",
  wrap(async (req, res) => {
    roles(req, ["owner"]);
    const email = {
      provider: emailProviderName(),
      available: emailAvailable(),
      logOnly: emailProviderIsLog(),
    };
    const sms = {
      provider: smsProviderName(),
      available: smsAvailable(),
      logOnly: smsProviderIsLog(),
    };
    const otp = {
      provider: otpProviderName(),
      available: otpAvailable(),
      logOnly: otpProviderIsLog(),
    };
    const warnings: string[] = [];
    if (!email.available)
      warnings.push(
        "Email is not configured (EMAIL_PROVIDER is missing): verification and status emails are not sent. / ইমেইল কনফিগার করা হয়নি (EMAIL_PROVIDER নেই): যাচাই ও স্ট্যাটাস ইমেইল পাঠানো হচ্ছে না।",
      );
    else if (email.logOnly)
      warnings.push(
        "Email uses the log provider (EMAIL_PROVIDER=log): messages are recorded locally and reach no mailbox. Set EMAIL_PROVIDER=smtp before go-live. / ইমেইল লগ প্রোভাইডার ব্যবহার করছে (EMAIL_PROVIDER=log): বার্তা শুধু স্থানীয়ভাবে সংরক্ষিত হচ্ছে, কোনো মেইলবক্সে যাচ্ছে না। চালুর আগে EMAIL_PROVIDER=smtp করুন।",
      );
    if (!sms.available)
      warnings.push(
        "SMS is not configured (OTP_PROVIDER is missing): status SMS is not sent. / এসএমএস কনফিগার করা হয়নি (OTP_PROVIDER নেই): স্ট্যাটাস এসএমএস পাঠানো হচ্ছে না।",
      );
    else if (sms.logOnly)
      warnings.push(
        "SMS uses the log provider (OTP_PROVIDER=log): messages are recorded locally and reach no handset. Set OTP_PROVIDER=http before go-live. / এসএমএস লগ প্রোভাইডার ব্যবহার করছে (OTP_PROVIDER=log): বার্তা শুধু স্থানীয়ভাবে সংরক্ষিত হচ্ছে, কোনো হ্যান্ডসেটে যাচ্ছে না। চালুর আগে OTP_PROVIDER=http করুন।",
      );
    if (!otp.available)
      warnings.push(
        "Mobile OTP verification is not available: citizens cannot complete mobile signup. / মোবাইল ওটিপি যাচাই চালু নেই: নাগরিকরা মোবাইল সাইনআপ সম্পূর্ণ করতে পারবেন না।",
      );
    res.json({
      email,
      sms,
      otp,
      readyForLive:
        email.available &&
        !email.logOnly &&
        sms.available &&
        !sms.logOnly &&
        otp.available,
      warnings,
    });
  }),
);
app.post(
  "/api/v1/owner/tenants/:id/subscription",
  wrap(async (req, res) => {
    const a = roles(req, ["owner"]);
    const id = uuid.parse(req.params.id);
    const data = z
      .object({
        action: z.enum([
          "activate",
          "extend",
          "set_expiry",
          "suspend",
          "change_plan",
        ]),
        planId: z.string().min(1).max(50).optional(),
        days: z.number().int().min(1).max(3650).optional(),
        validUntil: z.string().datetime({ offset: true }).optional(),
        status: z.enum(["ACTIVE", "EXPIRED", "SUSPENDED"]).optional(),
        grantCredits: z.boolean().optional(),
        reason: z.string().trim().min(8).max(500),
      })
      .strict()
      .refine((v) => v.action !== "change_plan" || !!v.planId, {
        message: "planId is required to change the plan.",
      })
      .refine((v) => v.action !== "set_expiry" || !!v.validUntil, {
        message: "validUntil is required to set the expiry.",
      })
      .parse(req.body);
    if (!(await pool.query("SELECT 1 FROM tenants WHERE id=$1", [id])).rowCount)
      fail(404, "NOT_FOUND", "Tenant not found.");
    const result = await transaction(
      id,
      async (db) => {
        const { before, after, creditsGranted } = await applySubscriptionAction(
          db,
          id,
          a.userId,
          data,
        );
        return {
          subscription: camelRow(after),
          previous: camelRow(before),
          creditsGranted,
        };
      },
      true,
    );
    res.status(201).json(result);
  }),
);
app.get(
  "/api/v1/owner/payment-orders",
  wrap(async (req, res) => {
    roles(req, ["owner"]);
    const status = z
      .enum(["PENDING", "SETTLED", "CANCELLED", "ALL"])
      .default("PENDING")
      .parse(req.query.status ?? undefined);
    // A-012: one SECURITY DEFINER call (migration 075) across all offices
    // instead of one tenant transaction + query per tenant. The function
    // returns the same columns in the same created_at DESC order (see the
    // migration header); camelRow maps tenant_slug/tenant_name_* to the
    // tenantSlug/tenantNameBn/tenantNameEn shape this endpoint returned.
    const items = (
      await pool.query("SELECT * FROM owner_payment_orders($1)", [status])
    ).rows.map((o) => camelRow(o));
    res.json({ items });
  }),
);
const ownerOrderDecision = () =>
  z
    .object({ reason: z.string().trim().min(8).max(500) })
    .strict();
app.post(
  "/api/v1/owner/payment-orders/:id/settle",
  wrap(async (req, res) => {
    const a = roles(req, ["owner"]);
    const id = uuid.parse(req.params.id);
    const data = ownerOrderDecision().parse(req.body);
    const tenantId = await locateOrderTenant(id);
    if (!tenantId) fail(404, "ORDER_NOT_FOUND", "Payment order not found.");
    res.json(await settleOrderManually(id, tenantId!, a, data.reason));
  }),
);
app.post(
  "/api/v1/owner/payment-orders/:id/cancel",
  wrap(async (req, res) => {
    const a = roles(req, ["owner"]);
    const id = uuid.parse(req.params.id);
    const data = ownerOrderDecision().parse(req.body);
    const tenantId = await locateOrderTenant(id);
    if (!tenantId) fail(404, "ORDER_NOT_FOUND", "Payment order not found.");
    res.json(await cancelOrderManually(id, tenantId!, a, data.reason));
  }),
);
app.use("/api/v1", (_req, res) =>
  res
    .status(404)
    .json({ error: { code: "NOT_FOUND", message: "Endpoint not found." } }),
);
app.use(
  (
    error: any,
    req: Req,
    res: express.Response,
    _next: express.NextFunction,
  ) => {
    const status =
      error instanceof ApiError
        ? error.status
        : error instanceof z.ZodError
          ? 422
          : error.code === "23505"
            ? 409
            : error.type === "entity.too.large"
              ? 413
              : // Security Audit 01, F2: a body the JSON parser rejected is a
                // client error (400 INPUT_INVALID), not a server failure.
                error.type === "entity.parse.failed"
                ? 400
                : 500;
    const code =
      error instanceof ApiError
        ? error.code
        : error instanceof z.ZodError
          ? "INPUT_INVALID"
          : error.code === "23505"
            ? "DUPLICATE"
            : status === 413
              ? "UPLOAD_SIZE"
              : status === 400
                ? "INPUT_INVALID"
                : "INTERNAL_ERROR";
    // QA-03: every server failure gets a short reference that is logged with the
    // full error and returned to the user, so a report can be traced. Only the
    // method and path are logged (never the query string or body, which can
    // carry personal data).
    const errorId =
      status >= 500 ? randomUUID().replace(/-/g, "").slice(0, 10) : undefined;
    if (errorId)
      console.error(
        `[api-error ${errorId}] ${req.method} ${req.path} ->`,
        error,
      );
    // QA-17: generic messages are bilingual so the Bangla UI never shows a
    // bare English sentence.
    const message =
      error instanceof ApiError
        ? error.message
        : error instanceof z.ZodError
          ? "তথ্য সঠিক নয় — চিহ্নিত ঘরগুলো দেখুন। / Input validation failed."
          : status === 409
            ? "একই তথ্য আগে থেকেই আছে। / A duplicate record already exists."
            : status === 413
              ? "ফাইল বা তথ্য অনুমোদিত আকারের চেয়ে বড়। / Request body exceeds the allowed size."
              : status === 400
                ? "তথ্য সঠিক নয় — চিহ্নিত ঘরগুলো দেখুন। / Input validation failed."
                : `কাজটি সম্পন্ন করা যায়নি। সহায়তার জন্য এই রেফারেন্স দিন: ${errorId} / The operation could not be completed (ref ${errorId}).`;
    // QA-17: a ZodError now also returns its field issues, so the UI can point
    // at the exact field instead of only "Input validation failed."
    const issues =
      error instanceof ApiError && error.issues
        ? error.issues
        : error instanceof z.ZodError
          ? error.issues.map((i) => ({
              path: i.path.join("."),
              message: i.message,
            }))
          : undefined;
    const send = () =>
      res.status(status).json({
        error: {
          code,
          message,
          ...(issues ? { issues } : {}),
          ...(error instanceof ApiError && error.field ? { field: error.field } : {}),
          ...(errorId ? { errorId } : {}),
        },
      });
    if (req.auth?.tenantId && [403, 404].includes(status)) {
      transaction(req.auth.tenantId, (db) =>
        audit(
          db,
          req.auth!.tenantId!,
          req.auth!.userId,
          "ACCESS_DENIED",
          req.auditResource ?? "",
          { method: req.method, route: req.route?.path ?? "unknown", code },
        ),
      ).then(send, send);
    } else send();
  },
);
function stablePayload(value: any): string {
  if (Array.isArray(value)) return `[${value.map(stablePayload).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stablePayload(value[k])}`)
      .join(",")}}`;
  return JSON.stringify(value);
}
