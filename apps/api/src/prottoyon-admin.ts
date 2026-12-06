import express from "express";
import { createHash, randomInt, randomUUID } from "node:crypto";
import { z } from "zod";
import { serviceCatalog } from "@astra/shared-schemas";
import { pool, transaction, audit, declareNewUser, type DB } from "./db.js";
import { camelRow, fail, fieldFail } from "./models.js";
import { hashPassword, isCommonPassword } from "./security.js";
import { createRateLimiter } from "./http-hardening.js";
import { consumeSignupOtp } from "./otp.js";
import {
  identifierDigest,
  identifierHint,
  normalizeIdentifier,
} from "./identifiers.js";
import { placeholderEmail } from "./mailer.js";
import { decodeUpload, imageUploadMimeSchema } from "./attachments.js";
import { logPlatformSecurityEvent } from "./security-audit.js";

/**
 * Prottoyon Admin Flow (Capture #2, 30 Nov 2026):
 * - /register/employeer: 21 administrative account types, cascading office hierarchy, OTP verification.
 * - /register/union: 4-step clickable union onboarding wizard (geo+logo/watermark -> Chairman account ->
 *   47 services + BN/EN fee + charter days -> Bank/bKash/Rocket payout info).
 * - Model lock (A4): a union created via /register/union has ONE administrative account — the UP Chairman
 *   (role = 'approver', up_chairman), authorized across all services to review, approve, reject, and issue.
 */

type Request = express.Request;
const wrap =
  (fn: (req: Request, res: express.Response) => Promise<unknown>) =>
  (req: Request, res: express.Response, next: express.NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);

const codeSchema = z.string().regex(/^[a-z0-9-]{3,30}$/);
const uuidSchema = z.string().uuid();
const digitsOnly = (raw: string) =>
  raw
    .trim()
    .replace(/[০-৯]/g, (d) => String("০১২৩৪৫৬৭৮৯".indexOf(d)))
    .replace(/[\s-]/g, "");

function normalizeNid(raw: string): string | null {
  const digits = digitsOnly(raw);
  return /^(?:\d{10}|\d{13}|\d{17})$/.test(digits) ? digits : null;
}

function nidHint(nid: string): string {
  return `${nid.slice(0, 2)}${"*".repeat(Math.max(4, nid.length - 4))}${nid.slice(-2)}`;
}

function unionSlug(nameEn: string): string {
  const base =
    nameEn
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32) || "union";
  const lead = /^[a-z]/.test(base) ? base : `u-${base}`;
  return `${lead}-${randomUUID().replace(/-/g, "").slice(0, 6)}`;
}

const imageUpload = z
  .object({
    mimeType: imageUploadMimeSchema,
    base64: z.string().max(2_796_204),
  })
  .strict();

const passwordSchema = z
  .string()
  .min(6, "পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে। / Password must be at least 6 characters.")
  .max(18, "পাসওয়ার্ড সর্বোচ্চ ১৮ অক্ষরের হতে হবে। / Password must be at most 18 characters.")
  .refine((v) => !isCommonPassword(v), {
    message: "This password is too common. Choose a less predictable password.",
  });

const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

function generateReferenceId(): string {
  const now = new Date();
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  const stamp =
    `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}` +
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  return `OL${stamp}${randomInt(100, 999)}`;
}

async function storeCertificateAsset(
  db: DB,
  tenantId: string,
  kind: "LOGO" | "SEAL",
  upload: z.infer<typeof imageUpload>,
  uploadedBy: string,
) {
  const bytes = decodeUpload(upload);
  const row = (
    await db.query(
      "INSERT INTO office_certificate_assets(tenant_id,kind,version,mime_type,byte_length,content_sha256,bytes,uploaded_by) VALUES($1,$2,1,$3,$4,$5,$6,$7) RETURNING id",
      [tenantId, kind, upload.mimeType, bytes.length, sha256(bytes), bytes, uploadedBy],
    )
  ).rows[0];
  await db.query(
    "INSERT INTO office_certificate_asset_changes(tenant_id,asset_id,kind,version,action,reason,changed_by) VALUES($1,$2,$3,1,'UPLOADED','Uploaded during /register/union onboarding',$4)",
    [tenantId, row.id, kind, uploadedBy],
  );
}

const employeerLimiter = createRateLimiter({
  limit: process.env.NODE_ENV === "production" ? 20 : 200,
  windowMs: 60 * 60_000,
});
const unionLimiter = createRateLimiter({
  limit: process.env.NODE_ENV === "production" ? 5 : 200,
  windowMs: 60 * 60_000,
});

export const publicProttoyonAdminRouter = express.Router();

/** Capture #2: exact 21 Prottoyon administrative account types for /register/employeer. */
publicProttoyonAdminRouter.get(
  "/public/employeer/account-types",
  wrap(async (_req, res) => {
    const items = (
      await pool.query(
        `SELECT code, name_bn AS "nameBn", name_en AS "nameEn",
                prottoyon_label AS "label", office_types AS "officeTypes",
                role, prottoyon_order AS "order"
           FROM account_types
          WHERE prottoyon_employeer = true
          ORDER BY prottoyon_order ASC, sort_order ASC`,
      )
    ).rows;
    res.json({ items, total: items.length });
  }),
);

/** Capture #2: all 64 districts for /register/union Step 1 (derives division parentCode). */
publicProttoyonAdminRouter.get(
  "/public/geo/districts",
  wrap(async (_req, res) => {
    const items = (
      await pool.query(
        'SELECT code, name_en AS "nameEn", name_bn AS "nameBn", parent_code AS "parentCode" FROM geo_districts ORDER BY name_bn, name_en, code',
      )
    ).rows;
    res.json({ items, total: items.length });
  }),
);

/** Capture #2: local bodies matching ঠিকানার ধরণ + জেলা (+ optional থানা/উপজেলা). */
publicProttoyonAdminRouter.get(
  "/public/employeer/local-bodies",
  wrap(async (req, res) => {
    const q = z
      .object({
        addressType: z.enum(["CITY_CORPORATION", "MUNICIPALITY", "UNION"]),
        districtCode: codeSchema,
        upazilaCode: codeSchema.optional(),
      })
      .strict()
      .parse(req.query);

    if (q.addressType === "UNION") {
      const items = q.upazilaCode
        ? (
            await pool.query(
              'SELECT code, name_bn AS "nameBn", name_en AS "nameEn", parent_code AS "parentCode" FROM geo_unions WHERE parent_code=$1 ORDER BY name_bn, name_en',
              [q.upazilaCode],
            )
          ).rows
        : (
            await pool.query(
              'SELECT n.code, n.name_bn AS "nameBn", n.name_en AS "nameEn", n.parent_code AS "parentCode" FROM geo_unions n JOIN geo_upazilas u ON u.code=n.parent_code WHERE u.parent_code=$1 ORDER BY n.name_bn, n.name_en',
              [q.districtCode],
            )
          ).rows;
      res.json({ items, total: items.length });
      return;
    }

    const items = q.upazilaCode
      ? (
          await pool.query(
            'SELECT code, name_bn AS "nameBn", name_en AS "nameEn", parent_code AS "parentCode" FROM geo_upazilas WHERE code=$1 ORDER BY name_bn',
            [q.upazilaCode],
          )
        ).rows
      : (
          await pool.query(
            'SELECT code, name_bn AS "nameBn", name_en AS "nameEn", parent_code AS "parentCode" FROM geo_upazilas WHERE parent_code=$1 ORDER BY name_bn, name_en',
            [q.districtCode],
          )
        ).rows;
    res.json({ items, total: items.length });
  }),
);

/** Capture #2: onboarded active verified offices matching /register/employeer selection. */
publicProttoyonAdminRouter.get(
  "/public/employeer/offices",
  wrap(async (req, res) => {
    const q = z
      .object({
        addressType: z.enum(["CITY_CORPORATION", "MUNICIPALITY", "UNION"]).optional(),
        divisionCode: codeSchema.optional(),
        districtCode: codeSchema.optional(),
        upazilaCode: codeSchema.optional(),
        localBodyCode: codeSchema.optional(),
      })
      .strict()
      .parse(req.query);

    const conditions = ["status='ACTIVE'", "verification_status='VERIFIED'"];
    const params: unknown[] = [];
    const add = (sql: string, value?: unknown) => {
      if (!value) return;
      params.push(value);
      conditions.push(`${sql}=$${params.length}`);
    };
    add("office_type", q.addressType);
    add("division_code", q.divisionCode);
    add("district_code", q.districtCode);
    if (q.upazilaCode) add("upazila_code", q.upazilaCode);
    if (q.addressType === "UNION" && q.localBodyCode) add("union_code", q.localBodyCode);

    const items = (
      await pool.query(
        `SELECT id, slug, name_bn AS "nameBn", name_en AS "nameEn",
                office_type AS "officeType", division_code AS "divisionCode",
                district_code AS "districtCode", upazila_code AS "upazilaCode",
                union_code AS "unionCode"
           FROM tenants
          WHERE ${conditions.join(" AND ")}
          ORDER BY name_bn, name_en`,
        params,
      )
    ).rows;
    res.json({ items, total: items.length });
  }),
);

const employeerRegisterInput = z
  .object({
    nameBn: z.string().trim().min(2).max(120),
    nameEn: z.string().trim().min(2).max(120),
    nid: z.string().min(10).max(30),
    mobile: z.string().min(10).max(40),
    accountType: z.string().regex(/^[a-z][a-z0-9_]{2,39}$/),
    addressType: z.enum(["CITY_CORPORATION", "MUNICIPALITY", "UNION"]),
    divisionCode: codeSchema,
    districtCode: codeSchema,
    upazilaCode: codeSchema.optional(),
    localBodyCode: codeSchema,
    tenantId: uuidSchema,
    otpToken: z.string().regex(/^[a-f0-9]{64}$/),
    email: z.string().trim().email().max(150).optional(),
    password: passwordSchema,
  })
  .strict();

/** Capture #2 §1: /register/employeer registration + mobile OTP verification. */
publicProttoyonAdminRouter.post(
  "/public/employeer/register",
  employeerLimiter,
  wrap(async (req, res) => {
    const d = employeerRegisterInput.parse(req.body);
    const mobile = normalizeIdentifier("mobile", d.mobile);
    if (!mobile)
      fieldFail(
        422,
        "IDENTIFIER_INVALID",
        "মোবাইল নম্বর অবশ্যই ১১ ডিজিটের (01XXXXXXXXX) হতে হবে। / Enter an 11-digit Bangladeshi mobile number starting with 01.",
        "mobile",
      );
    const nid = normalizeNid(d.nid);
    if (!nid)
      fieldFail(
        422,
        "NID_INVALID",
        "জাতীয় পরিচয়পত্র নম্বর ১০, ১৩ বা ১৭ ডিজিটের হতে হবে। / NID number must be 10, 13, or 17 digits.",
        "nid",
      );

    const email = d.email ? d.email.toLowerCase() : placeholderEmail(randomUUID());

    const created = await transaction(d.tenantId, async (db) => {
      const tenant = (
        await db.query("SELECT id, office_type, status FROM tenants WHERE id=$1", [d.tenantId])
      ).rows[0];
      if (!tenant || tenant.status !== "ACTIVE")
        fail(404, "NOT_FOUND", "নির্বাচিত অফিস পাওয়া যায়নি। / Selected active office not found.");

      const typeRow = (
        await db.query(
          "SELECT code, office_types FROM account_types WHERE code=$1 AND prottoyon_employeer = true",
          [d.accountType],
        )
      ).rows[0];
      if (!typeRow) fail(422, "ACCOUNT_TYPE_UNKNOWN", "সঠিক একাউন্ট ধরন নির্বাচন করুন। / Select a valid account type.");
      if (!typeRow.office_types.includes(tenant.office_type))
        fail(422, "ACCOUNT_TYPE_OFFICE_MISMATCH", "নির্বাচিত অফিসের ধরনের সাথে একাউন্ট ধরন মিলছে না। / This post is not valid for the selected office type.");

      if (d.email && (await db.query("SELECT auth_email_taken($1) AS taken", [email])).rows[0].taken)
        fail(409, "EMAIL_TAKEN", "এই ইমেইলে একটি অ্যাকাউন্ট আগেই আছে। / An account with this email already exists.");

      const mobileDigest = identifierDigest("mobile", mobile);
      if ((await db.query("SELECT 1 FROM account_identifiers WHERE kind='mobile' AND digest=$1", [mobileDigest])).rowCount)
        fail(409, "IDENTIFIER_TAKEN", "এই মোবাইল নম্বর অন্য একাউন্টে ব্যবহৃত হয়েছে। / This mobile number is already registered.");

      await consumeSignupOtp(db, d.otpToken, mobile);

      const userId = randomUUID();
      await declareNewUser(db, userId);
      await db.query(
        "INSERT INTO platform_users(id,email,display_name,name_bn,password_hash,active) VALUES($1,$2,$3,$4,$5,false)",
        [userId, email, d.nameEn, d.nameBn, hashPassword(d.password)],
      );
      await db.query(
        "INSERT INTO account_identifiers(user_id,kind,digest,hint,verified_at) VALUES($1,'mobile',$2,$3,clock_timestamp())",
        [userId, mobileDigest, identifierHint("mobile", mobile)],
      );

      const reqRow = (
        await db.query(
          `INSERT INTO office_account_requests(
             tenant_id, user_id, account_type, applicant_name_bn, applicant_name_en,
             nid_hint, address_type, division_code, district_code, upazila_code, local_body_code
           ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
           RETURNING id, status, created_at`,
          [
            d.tenantId,
            userId,
            d.accountType,
            d.nameBn,
            d.nameEn,
            nidHint(nid),
            d.addressType,
            d.divisionCode,
            d.districtCode,
            d.upazilaCode ?? null,
            d.localBodyCode,
          ],
        )
      ).rows[0];

      await audit(db, d.tenantId, userId, "OFFICE_ACCOUNT_REQUESTED", reqRow.id, {
        accountType: d.accountType,
        addressType: d.addressType,
        via: "prottoyon-employeer",
      });
      return camelRow(reqRow);
    });

    res.status(202).json(created);
  }),
);

const unionServiceConfigSchema = z
  .object({
    serviceNo: z.number().int().min(1).max(47),
    enabled: z.boolean(),
    feeBn: z.number().min(0).max(100_000),
    feeEn: z.number().min(0).max(100_000),
    charterDays: z.number().int().min(0).max(365),
  })
  .strict();

const unionRegisterInput = z
  .object({
    districtCode: codeSchema,
    upazilaCode: codeSchema,
    unionCode: codeSchema,
    logo: imageUpload.optional(),
    watermark: imageUpload.optional(),
    chairman: z
      .object({
        accountType: z.literal("up_chairman"),
        nameBn: z.string().trim().min(2).max(120),
        nameEn: z.string().trim().min(2).max(120),
        mobile: z.string().min(10).max(40),
        email: z.string().trim().email().max(150).optional(),
        nid: z.string().min(10).max(30),
        password: passwordSchema,
        otpToken: z.string().regex(/^[a-f0-9]{64}$/),
        nidPhoto: imageUpload.optional(),
        photo: imageUpload.optional(),
      })
      .strict(),
    services: z.array(unionServiceConfigSchema).min(1).max(47),
    bankInfo: z
      .object({
        payoutMethod: z.enum(["bank", "bkash", "rocket"]).default("bank"),
        recipientName: z.string().trim().max(120).optional(),
        email: z.string().trim().max(150).optional(),
        mobile: z.string().trim().max(40).optional(),
        accountName: z.string().trim().max(150).optional(),
        bankName: z.string().trim().max(150).optional(),
        branchName: z.string().trim().max(150).optional(),
        bankAccountNo: z.string().trim().max(80).optional(),
        routingNo: z.string().trim().max(40).optional(),
        pointsNumber: z.string().trim().max(40).optional(),
        referenceId: z.string().trim().max(64).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

/**
 * Capture #2 §2 + A4 Model Lock:
 * Creates the new Union Parishad office, uploads optional Step 1 logo/watermark,
 * creates ONE administrative account (UP Chairman, role='approver', authorized for all 47 services),
 * saves Step 3 47-service tariffs/charter days, and saves optional Step 4 bank/bKash/Rocket payout details.
 */
publicProttoyonAdminRouter.post(
  "/public/union/register",
  unionLimiter,
  wrap(async (req, res) => {
    const d = unionRegisterInput.parse(req.body);
    const mobile = normalizeIdentifier("mobile", d.chairman.mobile);
    if (!mobile)
      fieldFail(
        422,
        "IDENTIFIER_INVALID",
        "মোবাইল নম্বর অবশ্যই ১১ ডিজিটের (01XXXXXXXXX) হতে হবে। / Enter an 11-digit mobile number starting with 01.",
        "mobile",
      );
    const nid = normalizeNid(d.chairman.nid);
    if (!nid)
      fieldFail(
        422,
        "NID_INVALID",
        "জাতীয় পরিচয়পত্র নম্বর ১০, ১৩ বা ১৭ ডিজিটের হতে হবে। / NID number must be 10, 13, or 17 digits.",
        "nid",
      );

    // Optional uploaded files for Step 2 are validated and decoded so they can be persisted after tenant creation.
    const chairmanNidPhotoBytes = d.chairman.nidPhoto ? decodeUpload(d.chairman.nidPhoto) : null;
    const chairmanPhotoBytes = d.chairman.photo ? decodeUpload(d.chairman.photo) : null;

    const geo = (
      await pool.query(
        `SELECT d.code AS division_code, d.name_en AS division_en,
                di.code AS district_code, di.name_en AS district_en,
                u.code AS upazila_code, u.name_en AS upazila_en,
                n.code AS union_code, n.name_bn AS union_bn, n.name_en AS union_en
           FROM geo_divisions d
           JOIN geo_districts di ON di.parent_code = d.code
           JOIN geo_upazilas u ON u.parent_code = di.code
           JOIN geo_unions n ON n.parent_code = u.code
          WHERE di.code=$1 AND u.code=$2 AND n.code=$3`,
        [d.districtCode, d.upazilaCode, d.unionCode],
      )
    ).rows[0];

    if (!geo)
      fail(400, "GEOGRAPHY_MISMATCH", "নির্বাচিত জেলা, উপজেলা ও ইউনিয়ন সঠিক ক্রমে নেই। / Selected district, upazila and union hierarchy is invalid.");

    const unionNameBn = /ইউনিয়ন/.test(geo.union_bn) ? geo.union_bn : `${geo.union_bn} ইউনিয়ন পরিষদ`;
    const unionNameEn = /union/i.test(geo.union_en) ? geo.union_en : `${geo.union_en} Union Parishad`;
    const chairmanEmail = d.chairman.email ? d.chairman.email.toLowerCase() : placeholderEmail(randomUUID());
    const tenantId = randomUUID();
    const slug = unionSlug(geo.union_en);
    const referenceId = d.bankInfo?.referenceId?.trim() || generateReferenceId();

    const created = await transaction(tenantId, async (db) => {
      if (d.chairman.email && (await db.query("SELECT auth_email_taken($1) AS taken", [chairmanEmail])).rows[0].taken)
        fail(409, "EMAIL_TAKEN", "এই ইমেইলে একটি অ্যাকাউন্ট আগেই আছে। / An account with this email already exists.");

      const mobileDigest = identifierDigest("mobile", mobile);
      if ((await db.query("SELECT 1 FROM account_identifiers WHERE kind='mobile' AND digest=$1", [mobileDigest])).rowCount)
        fail(409, "IDENTIFIER_TAKEN", "এই মোবাইল নম্বর অন্য একাউন্টে ব্যবহৃত হয়েছে। / This mobile number is already registered.");

      await consumeSignupOtp(db, d.chairman.otpToken, mobile);

      const tenantRow = (
        await db.query(
          `INSERT INTO tenants(
             id, slug, name_bn, name_en, division, district, upazila, office_type,
             division_code, district_code, upazila_code, union_code, ward_code,
             demo, verification_status, self_registered, billing_mode, verified_at
           ) VALUES($1,$2,$3,$4,$5,$6,$7,'UNION',$8,$9,$10,$11,NULL,false,'PENDING',true,'PER_CERTIFICATE',NULL)
           RETURNING *`,
          [
            tenantId,
            slug,
            unionNameBn,
            unionNameEn,
            geo.division_en,
            geo.district_en,
            geo.upazila_en,
            geo.division_code,
            geo.district_code,
            geo.upazila_code,
            geo.union_code,
          ],
        )
      ).rows[0];

      const chairmanId = randomUUID();
      await declareNewUser(db, chairmanId);
      await db.query(
        "INSERT INTO platform_users(id,email,display_name,name_bn,password_hash,active) VALUES($1,$2,$3,$4,$5,true)",
        [chairmanId, chairmanEmail, d.chairman.nameEn, d.chairman.nameBn, hashPassword(d.chairman.password)],
      );
      await db.query(
        "INSERT INTO account_identifiers(user_id,kind,digest,hint,verified_at) VALUES($1,'mobile',$2,$3,clock_timestamp())",
        [chairmanId, mobileDigest, identifierHint("mobile", mobile)],
      );

      // A4 MODEL LOCK: exactly ONE administrative account per union — UP Chairman (role='approver').
      await db.query(
        "INSERT INTO staff_memberships(user_id,tenant_id,role,account_type) VALUES($1,$2,'approver','up_chairman')",
        [chairmanId, tenantId],
      );

      await db.query("INSERT INTO tenant_wallets(tenant_id) VALUES($1)", [tenantId]);
      await db.query(
        "INSERT INTO tenant_subscriptions(tenant_id,plan_id,valid_until,status,plan_duration_days,plan_grant_credits,plan_allowance_limit) SELECT $1,id,now(),'EXPIRED',duration_days,grant_credits,monthly_allowance_limit FROM subscription_plans WHERE id='standard-monthly'",
        [tenantId],
      );

      const byServiceNo = new Map(d.services.map((s) => [s.serviceNo, s]));
      for (const svc of serviceCatalog) {
        const cfg = byServiceNo.get(svc.service_no);
        const enabled = cfg ? cfg.enabled : false;
        const feeBnMinor = cfg && cfg.enabled ? Math.round(cfg.feeBn * 100) : 0;
        const feeEnMinor = cfg && cfg.enabled ? Math.round(cfg.feeEn * 100) : 0;
        const charterDays = cfg && cfg.enabled ? cfg.charterDays : 0;
        await db.query(
          `INSERT INTO tenant_service_configuration(
             tenant_id, service_no, enabled, union_fee_bn_minor, union_fee_en_minor, union_charter_days
           ) VALUES($1,$2,$3,$4,$5,$6)`,
          [tenantId, svc.service_no, enabled, feeBnMinor, feeEnMinor, charterDays],
        );
        // Grant the union's sole Chairman approval/reject/issue authority for every service.
        await db.query(
          `INSERT INTO approval_authorizations(tenant_id, user_id, service_no, active, authority_note)
           VALUES($1,$2,$3,true,'Prottoyon union onboarding — UP Chairman sole administrative account authority')`,
          [tenantId, chairmanId, svc.service_no],
        );
      }

      // Money services (#1 holding tax, #41 premises licence, #42 trade licence) require an order policy row
      // on issuance (AMOUNTS_REQUIRED gate); seed an initial zero-total policy with Step 3 charter days so
      // newly created unions immediately support citizen submissions and certificate issuance before gateway setup.
      for (const moneyServiceNo of [1, 41, 42]) {
        const svcCfg = byServiceNo.get(moneyServiceNo);
        if (!svcCfg?.enabled) continue;
        const charter = svcCfg.charterDays >= 1 ? Math.min(365, svcCfg.charterDays) : 3;
        await db.query(
          `INSERT INTO service_order_policies(
             tenant_id, service_no, version, statutory_fee_minor, processing_fee_minor,
             emergency_surcharge_minor, office_collection_fee_minor, digital_copy_fee_minor,
             delivery_modes, urgencies, charter_days, reason, created_by
           ) VALUES($1,$2,1,0,0,0,0,0,ARRAY['digital_copy','office_collection']::text[],ARRAY['normal']::text[],$3,'Initial union onboarding fee policy',$4)`,
          [tenantId, moneyServiceNo, charter, chairmanId],
        );
      }

      if (d.logo) await storeCertificateAsset(db, tenantId, "LOGO", d.logo, chairmanId);
      if (d.watermark) await storeCertificateAsset(db, tenantId, "SEAL", d.watermark, chairmanId);

      for (const item of [
        chairmanNidPhotoBytes && d.chairman.nidPhoto
          ? { kind: "nid_photo", mimeType: d.chairman.nidPhoto.mimeType, bytes: chairmanNidPhotoBytes }
          : null,
        chairmanPhotoBytes && d.chairman.photo
          ? { kind: "chairman_photo", mimeType: d.chairman.photo.mimeType, bytes: chairmanPhotoBytes }
          : null,
      ]) {
        if (!item) continue;
        await db.query(
          `INSERT INTO union_chairman_uploads (tenant_id, user_id, kind, mime_type, byte_length, content_sha256, bytes)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (tenant_id, user_id, kind) DO UPDATE
             SET mime_type = EXCLUDED.mime_type,
                 byte_length = EXCLUDED.byte_length,
                 content_sha256 = EXCLUDED.content_sha256,
                 bytes = EXCLUDED.bytes`,
          [
            tenantId,
            chairmanId,
            item.kind,
            item.mimeType,
            item.bytes.length,
            createHash("sha256").update(item.bytes).digest("hex"),
            item.bytes,
          ],
        );
      }

      if (d.bankInfo) {
        const b = d.bankInfo;
        await db.query(
          `INSERT INTO tenant_union_payout_accounts(
             tenant_id, payout_method, recipient_name, email, mobile, account_name,
             bank_name, branch_name, bank_account_no, routing_no, points_number,
             reference_id, chairman_nid_hint
           ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [
            tenantId,
            b.payoutMethod,
            b.recipientName || null,
            b.email || null,
            b.mobile || null,
            b.accountName || null,
            b.bankName || null,
            b.branchName || null,
            b.bankAccountNo || null,
            b.routingNo || null,
            b.pointsNumber || null,
            referenceId,
            nidHint(nid),
          ],
        );
      }

      await audit(db, tenantId, chairmanId, "TENANT_SELF_REGISTERED", tenantId, {
        via: "prottoyon-union-wizard",
        unionCode: geo.union_code,
        chairmanAccountType: "up_chairman",
      });

      return {
        id: tenantRow.id as string,
        slug: tenantRow.slug as string,
        nameBn: tenantRow.name_bn as string,
        nameEn: tenantRow.name_en as string,
        district: tenantRow.district as string,
        upazila: tenantRow.upazila as string,
        union: geo.union_en as string,
        verificationStatus: tenantRow.verification_status as string,
        billingMode: tenantRow.billing_mode as string,
        chairmanUserId: chairmanId,
        chairmanEmail: d.chairman.email ? chairmanEmail : null,
        chairmanMobile: mobile,
        referenceId,
      };
    });

    await logPlatformSecurityEvent(pool, {
      actorId: created.chairmanUserId,
      actorRole: "approver",
      action: "TENANT_SELF_REGISTERED",
      metadata: { tenantId: created.id, slug: created.slug, via: "prottoyon-union-wizard" },
    }).catch(() => undefined);

    res.status(201).json(created);
  }),
);
