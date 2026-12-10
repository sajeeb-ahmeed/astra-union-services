import express from "express";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { pool, transaction, audit, declareNewUser } from "./db.js";
import { camelRow, fail } from "./models.js";
import { digest, hashPassword, isCommonPassword } from "./security.js";
import { protectPayloadIdentity } from "./citizen-data.js";
import { logPlatformSecurityEvent } from "./security-audit.js";
import { mintReference } from "./references.js";
import type { Auth } from "./app.js";
import { currentPolicy, policyInput, policyRow, publishServiceOrderPolicy } from "./orders.js";

/**
 * R19 (Md decisions 29 Nov 2026):
 * - F3/F5: the platform owner manages office users (including the
 *   reviewer role) from the owner dashboard. Owner-only.
 * - F9: union-wise citizen/application backup — owner-only export
 *   (file download) and validated import, both audited on the tenant
 *   stream and the durable platform stream.
 *
 * Backup scope (honest limits, stated in the export file itself):
 * citizens carry profile fields only — photos, identity documents,
 * attachments and the encrypted NID/birth-registration ciphers are NOT
 * included. Applications carry the latest payload; events,
 * certificates, orders and attachments are NOT included. Import never
 * overwrites an existing application: imported applications land as
 * new DRAFTs for office review.
 */
type Req = express.Request & { auth?: Auth };
const wrap =
  (fn: (req: Req, res: express.Response) => Promise<unknown>) =>
  (req: Req, res: express.Response, next: express.NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);
function owner(req: Req): Auth {
  if (!req.auth || req.auth.role !== "owner")
    fail(403, "ROLE_DENIED", "Platform owner access required.");
  return req.auth!;
}
const uuid = z.string().uuid();
const email = z
  .string()
  .email()
  .max(150)
  .transform((s) => s.toLowerCase());
const password = z
  .string()
  .min(6, "Password must be at least 6 characters.")
  .max(18, "Password must be at most 18 characters.")
  .refine((value) => !isCommonPassword(value), {
    message: "This password is too common. Choose a less predictable password.",
  });
const officeRole = z.enum(["admin", "approver", "reviewer", "staff", "finance"]);

export const ownerControlRouter = express.Router();

// --- Office users (owner dashboard) ------------------------------------------

ownerControlRouter.get(
  "/owner/tenants/:id/users",
  wrap(async (req, res) => {
    owner(req);
    const tenantId = uuid.parse(req.params.id);
    const rows = await transaction(tenantId, async (db) =>
      (
        await db.query(
          "SELECT u.id,u.email,u.display_name,m.role,m.active,m.account_type FROM staff_memberships m JOIN platform_users u ON u.id=m.user_id WHERE m.tenant_id=$1 ORDER BY u.display_name",
          [tenantId],
        )
      ).rows.map(camelRow),
    );
    res.json({ items: rows });
  }),
);

ownerControlRouter.post(
  "/owner/tenants/:id/users",
  wrap(async (req, res) => {
    const a = owner(req);
    const tenantId = uuid.parse(req.params.id);
    const d = z
      .object({ email, displayName: z.string().min(2).max(120), password, role: officeRole })
      .strict()
      .parse(req.body);
    const item = await transaction(tenantId, async (db) => {
      const tenant = (await db.query("SELECT id FROM tenants WHERE id=$1", [tenantId])).rows[0];
      if (!tenant) fail(404, "NOT_FOUND", "Office not found.");
      const newUserId = randomUUID();
      await declareNewUser(db, newUserId);
      const u = (
        await db.query(
          "INSERT INTO platform_users(id,email,display_name,password_hash) VALUES($4,$1,$2,$3) RETURNING id,email,display_name",
          [d.email, d.displayName, hashPassword(d.password), newUserId],
        )
      ).rows[0];
      await db.query(
        "INSERT INTO staff_memberships(user_id,tenant_id,role) VALUES($1,$2,$3)",
        [u.id, tenantId, d.role],
      );
      await audit(db, tenantId, a.userId, "MEMBERSHIP_CREATED", u.id, {
        role: d.role,
        via: "owner-dashboard",
      });
      return { ...camelRow(u), userId: u.id, role: d.role, active: true };
    });
    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "OWNER_OFFICE_USER_CREATED",
      metadata: { tenantId, userId: item.userId, role: d.role },
    });
    res.status(201).json(item);
  }),
);

ownerControlRouter.patch(
  "/owner/tenants/:id/users/:userId",
  wrap(async (req, res) => {
    const a = owner(req);
    const tenantId = uuid.parse(req.params.id);
    const userId = uuid.parse(req.params.userId);
    const d = z
      .object({ active: z.boolean().optional(), role: officeRole.optional() })
      .strict()
      .refine((v) => v.active !== undefined || v.role !== undefined, {
        message: "Nothing to change.",
      })
      .parse(req.body);
    const item = await transaction(tenantId, async (db) => {
      const current = (
        await db.query(
          "SELECT role,active FROM staff_memberships WHERE tenant_id=$1 AND user_id=$2 FOR UPDATE",
          [tenantId, userId],
        )
      ).rows[0];
      if (!current) fail(404, "NOT_FOUND", "Office user not found.");
      const nextRole = d.role ?? current.role;
      const nextActive = d.active ?? current.active;
      // Never leave an office without an active admin.
      if (current.role === "admin" && current.active && (nextRole !== "admin" || !nextActive)) {
        const others = (
          await db.query(
            "SELECT count(*)::int n FROM staff_memberships WHERE tenant_id=$1 AND role='admin' AND active AND user_id<>$2",
            [tenantId, userId],
          )
        ).rows[0].n;
        if (!others)
          fail(409, "LAST_ADMIN", "This office would be left without an active admin.");
      }
      const row = (
        await db.query(
          "UPDATE staff_memberships SET role=$3,active=$4 WHERE tenant_id=$1 AND user_id=$2 RETURNING user_id,role,active",
          [tenantId, userId, nextRole, nextActive],
        )
      ).rows[0];
      await audit(db, tenantId, a.userId, "MEMBERSHIP_UPDATED", userId, {
        role: nextRole,
        active: nextActive,
        via: "owner-dashboard",
      });
      return camelRow(row);
    });
    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "OWNER_OFFICE_USER_UPDATED",
      metadata: { tenantId, userId, ...d },
    });
    res.json(item);
  }),
);

// --- Union-wise backup: export / import --------------------------------------

const CITIZEN_EXPORT_COLUMNS = [
  "id", "synthetic_reference", "full_name_bn", "full_name_en", "date_of_birth",
  "address_bn", "address_en", "village_bn", "village_en", "post_office", "post_code",
  "division_code", "district_code", "upazila_code",
  "union_code", "ward_code", "present_same_as_permanent", "present_address_bn",
  "present_address_en", "present_division_code", "present_district_code",
  "present_upazila_code", "present_union_code", "present_ward_code", "gender",
  "father_name_bn", "father_name_en", "mother_name_bn", "mother_name_en",
  "spouse_name_bn", "spouse_name_en", "blood_group", "contact_mobile",
  "no_mobile", "identity_document_kind", "created_at",
  "road_bn", "road_en", "holding_bn", "holding_en", "thana", "house_name", "house_known_as", "present_village_bn", "present_village_en", "present_road_bn", "present_road_en", "present_holding_bn", "present_holding_en", "present_thana", "present_post_office", "present_post_code",
] as const;

const citizenImportRow = z
  .object({
    id: uuid.optional(),
    syntheticReference: z.string().min(1).max(60).optional(),
    fullNameBn: z.string().min(1).max(250),
    fullNameEn: z.string().min(1).max(250),
    dateOfBirth: z.string().min(4).max(30),
    addressBn: z.string().max(1000).optional().default(""),
    addressEn: z.string().max(1000).optional().default(""),
    villageBn: z.string().max(150).nullish(),
    villageEn: z.string().max(150).nullish(),
    postOffice: z.string().max(80).nullish(),
    postCode: z.string().max(20).nullish(),
    divisionCode: z.string().max(30).nullish(),
    districtCode: z.string().max(30).nullish(),
    upazilaCode: z.string().max(30).nullish(),
    unionCode: z.string().max(30).nullish(),
    wardCode: z.string().max(30).nullish(),
    presentSameAsPermanent: z.boolean().optional().default(true),
    presentAddressBn: z.string().max(1000).nullish(),
    presentAddressEn: z.string().max(1000).nullish(),
    presentDivisionCode: z.string().max(30).nullish(),
    presentDistrictCode: z.string().max(30).nullish(),
    presentUpazilaCode: z.string().max(30).nullish(),
    presentUnionCode: z.string().max(30).nullish(),
    presentWardCode: z.string().max(30).nullish(),
    gender: z.string().max(30).nullish(),
    fatherNameBn: z.string().max(250).nullish(),
    fatherNameEn: z.string().max(250).nullish(),
    motherNameBn: z.string().max(250).nullish(),
    motherNameEn: z.string().max(250).nullish(),
    spouseNameBn: z.string().max(250).nullish(),
    spouseNameEn: z.string().max(250).nullish(),
    bloodGroup: z.string().max(10).nullish(),
    contactMobile: z.string().max(30).nullish(),
    noMobile: z.boolean().optional().default(false),
    identityDocumentKind: z.string().max(30).nullish(),
    roadBn: z.string().max(150).nullish(),
    roadEn: z.string().max(150).nullish(),
    holdingBn: z.string().max(50).nullish(),
    holdingEn: z.string().max(50).nullish(),
    thana: z.string().max(80).nullish(),
    houseName: z.string().max(150).nullish(),
    houseKnownAs: z.string().max(150).nullish(),
    presentVillageBn: z.string().max(150).nullish(),
    presentVillageEn: z.string().max(150).nullish(),
    presentRoadBn: z.string().max(150).nullish(),
    presentRoadEn: z.string().max(150).nullish(),
    presentHoldingBn: z.string().max(50).nullish(),
    presentHoldingEn: z.string().max(50).nullish(),
    presentThana: z.string().max(80).nullish(),
    presentPostOffice: z.string().max(120).nullish(),
    presentPostCode: z.string().max(20).nullish(),
  })
  .passthrough();

const applicationImportRow = z
  .object({
    citizenSyntheticReference: z.string().min(1).max(60).optional(),
    citizenId: uuid.optional(),
    serviceNo: z.number().int().min(1).max(47),
    schemaVersion: z.number().int().min(1).optional(),
    payload: z.record(z.string(), z.unknown()).default({}),
  })
  .passthrough();

ownerControlRouter.get(
  "/owner/tenants/:id/backup/export",
  wrap(async (req, res) => {
    const a = owner(req);
    const tenantId = uuid.parse(req.params.id);
    const scope = z.enum(["citizens", "applications", "both"]).catch("both").parse(req.query.scope);
    const data = await transaction(tenantId, async (db) => {
      const tenant = (
        await db.query("SELECT id,slug,name_bn,name_en FROM tenants WHERE id=$1", [tenantId])
      ).rows[0];
      if (!tenant) fail(404, "NOT_FOUND", "Office not found.");
      const citizens =
        scope === "applications"
          ? []
          : (
              await db.query(
                `SELECT ${CITIZEN_EXPORT_COLUMNS.join(",")} FROM citizens WHERE tenant_id=$1 ORDER BY created_at`,
                [tenantId],
              )
            ).rows.map(camelRow);
      const applications =
        scope === "citizens"
          ? []
          : (
              await db.query(
                `SELECT a.id,a.citizen_id,c.synthetic_reference citizen_synthetic_reference,a.service_no,a.schema_version,a.schema_hash,a.state,a.reference,a.order_mode,a.created_at,p.payload
                 FROM applications a JOIN citizens c ON c.id=a.citizen_id AND c.tenant_id=a.tenant_id
                 LEFT JOIN application_payload_versions p ON p.application_id=a.id AND p.tenant_id=a.tenant_id AND p.version=a.latest_version
                 WHERE a.tenant_id=$1 ORDER BY a.created_at`,
                [tenantId],
              )
            ).rows.map(camelRow);
      await audit(db, tenantId, a.userId, "BACKUP_EXPORTED", tenantId, {
        scope,
        citizens: citizens.length,
        applications: applications.length,
      });
      return { tenant: camelRow(tenant), citizens, applications };
    });
    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "OWNER_BACKUP_EXPORTED",
      metadata: {
        tenantId,
        scope,
        citizens: data.citizens.length,
        applications: data.applications.length,
      },
    });
    res
      .setHeader("Content-Disposition", `attachment; filename="digitalunion-backup-${data.tenant?.slug ?? "office"}-${scope}.json"`)
      .json({
        format: "digitalunion-backup/1",
        exportedAt: new Date().toISOString(),
        scope,
        tenant: data.tenant,
        note: "Citizen photos, identity documents, attachments and encrypted NID/birth-registration values are NOT included. Applications carry the latest payload only (no events, certificates or orders).",
        citizens: data.citizens,
        applications: data.applications,
      });
  }),
);

ownerControlRouter.post(
  "/owner/tenants/:id/backup/import",
  wrap(async (req, res) => {
    const a = owner(req);
    const tenantId = uuid.parse(req.params.id);
    const d = z
      .object({
        citizens: z.array(citizenImportRow).max(5000).optional().default([]),
        applications: z.array(applicationImportRow).max(5000).optional().default([]),
      })
      .strict()
      .parse(req.body);
    if (!d.citizens.length && !d.applications.length)
      fail(422, "EMPTY_BACKUP", "The backup file contains no citizens or applications.");
    const result = await transaction(tenantId, async (db) => {
      const tenant = (await db.query("SELECT id FROM tenants WHERE id=$1", [tenantId])).rows[0];
      if (!tenant) fail(404, "NOT_FOUND", "Office not found.");
      let citizensCreated = 0;
      let citizensUpdated = 0;
      const citizenIdByReference = new Map<string, string>();
      for (const c of d.citizens) {
        const dob = new Date(c.dateOfBirth);
        if (Number.isNaN(dob.getTime()))
          fail(422, "INVALID_BACKUP", `Citizen "${c.fullNameEn}" has an invalid date of birth.`);
        const existing = c.syntheticReference
          ? (
              await db.query(
                "SELECT id FROM citizens WHERE tenant_id=$1 AND synthetic_reference=$2",
                [tenantId, c.syntheticReference],
              )
            ).rows[0]
          : null;
        const values = [
          c.fullNameBn, c.fullNameEn, dob.toISOString().slice(0, 10),
          c.addressBn ?? "", c.addressEn ?? "",
          c.villageBn ?? null, c.villageEn ?? null, c.postOffice ?? null, c.postCode ?? null,
          c.divisionCode ?? null, c.districtCode ?? null, c.upazilaCode ?? null,
          c.unionCode ?? null, c.wardCode ?? null,
          c.presentSameAsPermanent ?? true,
          c.presentAddressBn ?? null, c.presentAddressEn ?? null,
          c.presentDivisionCode ?? null, c.presentDistrictCode ?? null,
          c.presentUpazilaCode ?? null, c.presentUnionCode ?? null, c.presentWardCode ?? null,
          c.gender ?? null,
          c.fatherNameBn ?? null, c.fatherNameEn ?? null,
          c.motherNameBn ?? null, c.motherNameEn ?? null,
          c.spouseNameBn ?? null, c.spouseNameEn ?? null,
          c.bloodGroup ?? null, c.contactMobile ?? null, c.noMobile ?? false,
          c.identityDocumentKind ?? null,
          c.roadBn ?? null, c.roadEn ?? null, c.holdingBn ?? null, c.holdingEn ?? null, c.thana ?? null, c.houseName ?? null, c.houseKnownAs ?? null, c.presentVillageBn ?? null, c.presentVillageEn ?? null, c.presentRoadBn ?? null, c.presentRoadEn ?? null, c.presentHoldingBn ?? null, c.presentHoldingEn ?? null, c.presentThana ?? null, c.presentPostOffice ?? null, c.presentPostCode ?? null,
        ];
        if (existing) {
          await db.query(
            `UPDATE citizens SET full_name_bn=$2,full_name_en=$3,date_of_birth=$4,address_bn=$5,address_en=$6,
             village_bn=$7,village_en=$8,post_office=$9,post_code=$10,
             division_code=$11,district_code=$12,upazila_code=$13,union_code=$14,ward_code=$15,
             present_same_as_permanent=$16,present_address_bn=$17,present_address_en=$18,
             present_division_code=$19,present_district_code=$20,present_upazila_code=$21,
             present_union_code=$22,present_ward_code=$23,gender=$24,
             father_name_bn=$25,father_name_en=$26,mother_name_bn=$27,mother_name_en=$28,
             spouse_name_bn=$29,spouse_name_en=$30,blood_group=$31,contact_mobile=$32,
             no_mobile=$33,identity_document_kind=$34,
             road_bn=$35,
             road_en=$36,
             holding_bn=$37,
             holding_en=$38,
             thana=$39,
             house_name=$40,
             house_known_as=$41,
             present_village_bn=$42,
             present_village_en=$43,
             present_road_bn=$44,
             present_road_en=$45,
             present_holding_bn=$46,
             present_holding_en=$47,
             present_thana=$48,
             present_post_office=$49,
             present_post_code=$50
             WHERE tenant_id=$1 AND id=$51`,
            [tenantId, ...values, existing.id],
          );
          citizensUpdated++;
          if (c.syntheticReference) citizenIdByReference.set(c.syntheticReference, existing.id);
        } else {
          const reference =
            c.syntheticReference ??
            (await mintReference(async (candidate) =>
              Boolean(
                (
                  await db.query(
                    "SELECT 1 FROM citizens WHERE tenant_id=$1 AND synthetic_reference=$2",
                    [tenantId, candidate],
                  )
                ).rowCount,
              ),
            ));
          const row = (
            await db.query(
              `INSERT INTO citizens(tenant_id,full_name_bn,full_name_en,date_of_birth,address_bn,address_en,
               village_bn,village_en,post_office,post_code,
               division_code,district_code,upazila_code,union_code,ward_code,present_same_as_permanent,
               present_address_bn,present_address_en,present_division_code,present_district_code,
               present_upazila_code,present_union_code,present_ward_code,gender,
               father_name_bn,father_name_en,mother_name_bn,mother_name_en,
               spouse_name_bn,spouse_name_en,blood_group,contact_mobile,no_mobile,
               identity_document_kind,road_bn,road_en,holding_bn,holding_en,thana,house_name,house_known_as,present_village_bn,present_village_en,present_road_bn,present_road_en,present_holding_bn,present_holding_en,present_thana,present_post_office,present_post_code,synthetic_reference)
               VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35,$36,$37,$38,$39,$40,$41,$42,$43,$44,$45,$46,$47,$48,$49,$50,$51)
               RETURNING id`,
              [tenantId, ...values, reference],
            )
          ).rows[0];
          citizensCreated++;
          citizenIdByReference.set(reference, row.id);
        }
      }
      let applicationsCreated = 0;
      let applicationsSkipped = 0;
      for (const app of d.applications) {
        let citizenId: string | undefined =
          (app.citizenSyntheticReference && citizenIdByReference.get(app.citizenSyntheticReference)) ||
          undefined;
        if (!citizenId && app.citizenSyntheticReference) {
          citizenId = (
            await db.query(
              "SELECT id FROM citizens WHERE tenant_id=$1 AND synthetic_reference=$2",
              [tenantId, app.citizenSyntheticReference],
            )
          ).rows[0]?.id;
        }
        if (!citizenId && app.citizenId) {
          citizenId = (
            await db.query("SELECT id FROM citizens WHERE tenant_id=$1 AND id=$2", [
              tenantId,
              app.citizenId,
            ])
          ).rows[0]?.id;
        }
        if (!citizenId) {
          applicationsSkipped++;
          continue;
        }
        const versionRow = (
          await db.query(
            app.schemaVersion
              ? "SELECT version,schema_hash FROM service_versions WHERE service_no=$1 AND version=$2"
              : "SELECT version,schema_hash FROM service_versions WHERE service_no=$1 ORDER BY version DESC LIMIT 1",
            app.schemaVersion ? [app.serviceNo, app.schemaVersion] : [app.serviceNo],
          )
        ).rows[0];
        if (!versionRow) {
          applicationsSkipped++;
          continue;
        }
        const applicationId = randomUUID();
        await db.query(
          "INSERT INTO applications(id,tenant_id,citizen_id,service_no,schema_version,schema_hash,state,latest_version,created_by) VALUES($1,$2,$3,$4,$5,$6,'DRAFT',1,$7)",
          [applicationId, tenantId, citizenId, app.serviceNo, versionRow.version, versionRow.schema_hash, a.userId],
        );
        await db.query(
          "INSERT INTO application_payload_versions(tenant_id,application_id,version,payload,payload_hash,actor_id) VALUES($1,$2,1,$3,$4,$5)",
          [tenantId, applicationId, JSON.stringify(protectPayloadIdentity(app.payload ?? {}, tenantId)), digest(JSON.stringify(app.payload ?? {})), a.userId],
        );
        await db.query(
          "INSERT INTO application_events(tenant_id,application_id,actor_id,action,to_state,reason) VALUES($1,$2,$3,'create','DRAFT','Imported from owner backup')",
          [tenantId, applicationId, a.userId],
        );
        applicationsCreated++;
      }
      await audit(db, tenantId, a.userId, "BACKUP_IMPORTED", tenantId, {
        citizensCreated,
        citizensUpdated,
        applicationsCreated,
        applicationsSkipped,
      });
      return { citizensCreated, citizensUpdated, applicationsCreated, applicationsSkipped };
    });
    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "OWNER_BACKUP_IMPORTED",
      metadata: { tenantId, ...result },
    });
    res.json(result);
  }),
);

// --- Office detail (control centre) -------------------------------------------

ownerControlRouter.get(
  "/owner/tenants/:id/detail",
  wrap(async (req, res) => {
    owner(req);
    const tenantId = uuid.parse(req.params.id);
    const detail = await transaction(tenantId, async (db) => {
      const tenant = (await db.query("SELECT * FROM tenants WHERE id=$1", [tenantId])).rows[0];
      if (!tenant) fail(404, "NOT_FOUND", "Office not found.");
      const wallet = (
        await db.query("SELECT balance FROM tenant_wallets WHERE tenant_id=$1", [tenantId])
      ).rows[0];
      const subscription = (
        await db.query(
          "SELECT s.plan_id,s.status,s.valid_until,p.name plan_name FROM tenant_subscriptions s LEFT JOIN subscription_plans p ON p.id=s.plan_id WHERE s.tenant_id=$1",
          [tenantId],
        )
      ).rows[0];
      const usersByRole = (
        await db.query(
          "SELECT role,count(*)::int n,count(*) FILTER (WHERE active)::int active FROM staff_memberships WHERE tenant_id=$1 GROUP BY role ORDER BY role",
          [tenantId],
        )
      ).rows;
      const counts = (
        await db.query(
          `SELECT (SELECT count(*)::int FROM citizens WHERE tenant_id=$1) citizens,
                  (SELECT count(*)::int FROM applications WHERE tenant_id=$1) applications,
                  (SELECT count(*)::int FROM certificates WHERE tenant_id=$1) certificates,
                  (SELECT count(*)::int FROM applications WHERE tenant_id=$1 AND state IN ('SUBMITTED','RESUBMITTED','UNDER_REVIEW')) awaiting_decision,
                  (SELECT coalesce(sum(amount_minor),0)::int FROM payment_orders WHERE tenant_id=$1 AND status='SETTLED') settled_minor`,
          [tenantId],
        )
      ).rows[0];
      const assets = (
        await db.query(
          `SELECT DISTINCT ON (kind) kind, action, version, created_at FROM office_certificate_asset_changes
           WHERE tenant_id=$1 ORDER BY kind, version DESC`,
          [tenantId],
        )
      ).rows;
      return {
        tenant: camelRow(tenant),
        balance: wallet?.balance ?? 0,
        subscription: subscription ? camelRow(subscription) : null,
        usersByRole: usersByRole.map(camelRow),
        counts: camelRow(counts),
        certificateAssets: assets.map(camelRow),
      };
    });
    res.json(detail);
  }),
);

ownerControlRouter.get(
  "/owner/tenants/:id/order-policies",
  wrap(async (req, res) => {
    owner(req);
    const tenantId = uuid.parse(req.params.id);
    const items = await transaction(tenantId, async (db) => {
      const tenant = (await db.query("SELECT id FROM tenants WHERE id=$1", [tenantId])).rows[0];
      if (!tenant) fail(404, "NOT_FOUND", "Office not found.");
      return (
        await db.query(
          `SELECT DISTINCT ON (p.service_no) p.service_no,p.version,p.statutory_fee_minor,p.processing_fee_minor,
                  p.emergency_surcharge_minor,p.office_collection_fee_minor,p.digital_copy_fee_minor,
                  p.delivery_modes,p.urgencies,p.charter_days,p.currency,p.created_at,
                  s.name_bn,s.name_en
           FROM service_order_policies p JOIN service_catalog s ON s.service_no=p.service_no
           WHERE p.tenant_id=$1 ORDER BY p.service_no,p.version DESC`,
          [tenantId],
        )
      ).rows.map(camelRow);
    });
    res.json({ items });
  }),
);

const serviceNumber = z.coerce.number().int().min(1).max(47);
ownerControlRouter.get(
  "/owner/tenants/:id/services/:no/order-options",
  wrap(async (req, res) => {
    owner(req);
    const tenantId = uuid.parse(req.params.id);
    const serviceNo = serviceNumber.parse(req.params.no);
    const result = await transaction(tenantId, async (db) => {
      const tenant = (await db.query("SELECT id FROM tenants WHERE id=$1", [tenantId])).rows[0];
      if (!tenant) fail(404, "NOT_FOUND", "Office not found.");
      const policy = await currentPolicy(db, tenantId, serviceNo);
      return {
        configured: Boolean(policy),
        policy: policy ? policyRow(policy) : null,
      };
    });
    res.json(result);
  }),
);

ownerControlRouter.post(
  "/owner/tenants/:id/services/:no/order-policies",
  wrap(async (req, res) => {
    const actorId = owner(req).userId;
    const tenantId = uuid.parse(req.params.id);
    const serviceNo = serviceNumber.parse(req.params.no);
    const input = policyInput.parse(req.body);
    const result = await transaction(tenantId, async (db) => {
      const tenant = (await db.query("SELECT id FROM tenants WHERE id=$1", [tenantId])).rows[0];
      if (!tenant) fail(404, "NOT_FOUND", "Office not found.");
      return publishServiceOrderPolicy(db, {
        tenantId,
        serviceNo,
        actorId,
        input,
      });
    });
    res.status(201).json(result);
  }),
);
