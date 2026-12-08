import { getServiceSchema, serviceCatalog, type FieldDefinition, type FormSchema } from "@astra/shared-schemas";
import { certificateFeeSettings } from "./certificate-fees.js";
import { chargeSettings, type ChargeSettings } from "./charge-settings.js";
import { pool, type DB } from "./db.js";
import { platformSupportContact, type SupportContact } from "./support-contact.js";

type Query = Pick<typeof pool, "query">;

export interface AiVerifiedFact {
  id: string;
  topic: string;
  bnText: string;
  enText: string;
  banglishText: string;
  enabled: boolean;
  sortOrder: number;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface IndexedServiceSchema {
  serviceNo: number;
  slug: string;
  nameBn: string;
  nameEn: string;
  category: string;
  schema: FormSchema;
  fields: FieldDefinition[];
  requiredFields: FieldDefinition[];
  optionalFields: FieldDefinition[];
  uploadFields: FieldDefinition[];
}

export interface IndexedFeeSchedule {
  serviceNo: number;
  feeBnMinor: number;
  feeEnMinor: number;
  facilitationMinor: number;
  extraMinor: number;
  commissionBps: number;
  updatedAt: string | null;
}

export interface IndexedGlobalControl {
  serviceNo: number;
  enabled: boolean;
  defaultCharterDays: number | null;
  updatedAt: string | null;
}

export interface IndexedChairmanFee {
  tenantId: string;
  officeSlug: string;
  serviceNo: number;
  feeMinor: number;
  charterDays: number | null;
  source: "chairman" | "policy_bridge";
}

export interface IndexedOffice {
  id: string;
  slug: string;
  nameBn: string;
  nameEn: string;
  division: string;
  district: string;
  upazila: string;
  officeType: string;
  verificationStatus: string;
}

export interface IndexedNotice {
  id: string;
  titleBn: string;
  titleEn: string;
  bodyBn: string;
  bodyEn: string;
  linkUrl: string | null;
  startsAt: string | null;
  endsAt: string | null;
}

export interface AiKnowledgeMeta {
  indexedItems: number;
  counts: {
    schemas: number;
    feeSchedules: number;
    offices: number;
    notices: number;
    verifiedFacts: number;
    chairmanFees: number;
  };
  generatedAt: string;
  version: number;
}

export interface AiGroundingSnapshot {
  version: number;
  generatedAt: string;
  lastInvalidationReason: string;
  schemas: IndexedServiceSchema[];
  schemaByNo: Map<number, IndexedServiceSchema>;
  feeSchedules: Map<number, IndexedFeeSchedule>;
  globalControls: Map<number, IndexedGlobalControl>;
  /** R30: the chairman's effective fee + charter days per VERIFIED office, keyed `${tenantId}:${serviceNo}`. */
  chairmanFees: Map<string, IndexedChairmanFee>;
  globalFeeConfigured: boolean;
  globalFeeBnMinor: number;
  globalFeeEnMinor: number;
  charges: ChargeSettings;
  offices: IndexedOffice[];
  notices: IndexedNotice[];
  verifiedFacts: AiVerifiedFact[];
  verifiedFactsByTopic: Map<string, AiVerifiedFact>;
  supportContact: SupportContact;
  meta: AiKnowledgeMeta;
}

function collectSchemaFields(schema: FormSchema): {
  fields: FieldDefinition[];
  requiredFields: FieldDefinition[];
  optionalFields: FieldDefinition[];
  uploadFields: FieldDefinition[];
} {
  const seen = new Set<string>();
  const fields: FieldDefinition[] = [];
  const walk = (items: readonly FieldDefinition[]) => {
    for (const f of items) {
      if (!seen.has(f.id)) {
        seen.add(f.id);
        fields.push(f);
      }
      if (Array.isArray(f.children)) {
        walk(f.children);
      }
    }
  };
  for (const section of schema.sections) {
    walk(section.fields);
  }
  return {
    fields,
    requiredFields: fields.filter((f) => Boolean(f.constraints?.required)),
    optionalFields: fields.filter((f) => !f.constraints?.required),
    uploadFields: fields.filter((f) => f.type === "attachment"),
  };
}

let cachedSchemas: IndexedServiceSchema[] | null = null;
let cachedSchemaByNo: Map<number, IndexedServiceSchema> | null = null;

export function getIndexedServiceSchemas(): {
  list: IndexedServiceSchema[];
  byNo: Map<number, IndexedServiceSchema>;
} {
  if (!cachedSchemas || !cachedSchemaByNo) {
    const list: IndexedServiceSchema[] = [];
    const byNo = new Map<number, IndexedServiceSchema>();
    for (const item of serviceCatalog) {
      const schema = getServiceSchema(item.service_no);
      const { fields, requiredFields, optionalFields, uploadFields } = collectSchemaFields(schema);
      const entry: IndexedServiceSchema = {
        serviceNo: item.service_no,
        slug: item.name_en.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
        nameBn: item.name_bn,
        nameEn: item.name_en,
        category: item.category_en || "general",
        schema,
        fields,
        requiredFields,
        optionalFields,
        uploadFields,
      };
      list.push(entry);
      byNo.set(item.service_no, entry);
    }
    cachedSchemas = list;
    cachedSchemaByNo = byNo;
  }
  return { list: cachedSchemas, byNo: cachedSchemaByNo };
}

export function factRowToDto(r: any): AiVerifiedFact {
  return {
    id: r.id,
    topic: r.topic,
    bnText: r.bn_text,
    enText: r.en_text,
    banglishText: r.banglish_text ?? "",
    enabled: Boolean(r.enabled),
    sortOrder: Number(r.sort_order ?? 100),
    createdBy: r.created_by ?? null,
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
    updatedAt: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
  };
}

export async function loadVerifiedFacts(
  db: Query = pool,
  opts?: { includeDisabled?: boolean },
): Promise<AiVerifiedFact[]> {
  try {
    const where = opts?.includeDisabled ? "" : "WHERE enabled = true";
    const rows = (
      await db.query(
        `SELECT id, topic, bn_text, en_text, banglish_text, enabled, sort_order, created_by, created_at, updated_at
         FROM ai_verified_facts ${where}
         ORDER BY sort_order ASC, topic ASC`,
      )
    ).rows;
    return rows.map(factRowToDto);
  } catch (err: any) {
    // Allow isolated non-migrated unit checks or rollback states to degrade cleanly.
    if (err?.code === "42P01") return [];
    throw err;
  }
}

let indexVersion = 1;
let lastReason = "startup";
let cachedSnapshot: AiGroundingSnapshot | null = null;
let inflightBuild: Promise<AiGroundingSnapshot> | null = null;

/**
 * H7: Invalidate the live AI grounding index whenever owner-verified facts,
 * fees, controls, notices, offices, or support channels change.
 */
export function invalidateAiGroundingIndex(reason = "mutation"): void {
  indexVersion += 1;
  lastReason = reason;
  cachedSnapshot = null;
}

export function currentAiGroundingVersion(): number {
  return indexVersion;
}

async function buildSnapshot(db: Query): Promise<AiGroundingSnapshot> {
  const buildVer = indexVersion;
  const { list: schemas, byNo: schemaByNo } = getIndexedServiceSchemas();

  const [feeRows, ctrlRows, officeRows, noticeRows, verifiedFacts, charges, globalFee, supportContact, chairmanFeeRows] =
    await Promise.all([
      db
        .query(
          `SELECT service_no, fee_bn_minor, fee_en_minor, facilitation_minor, extra_minor, commission_bps, updated_at
           FROM service_fee_schedules ORDER BY service_no`,
        )
        .catch((e: any) => (e?.code === "42P01" ? { rows: [] } : Promise.reject(e))),
      db
        .query(
          `SELECT service_no, enabled, default_charter_days, updated_at
           FROM service_global_controls ORDER BY service_no`,
        )
        .catch((e: any) => (e?.code === "42P01" ? { rows: [] } : Promise.reject(e))),
      db
        .query(
          `SELECT id, slug, name_bn, name_en, division, district, upazila, office_type, verification_status
           FROM tenants
           WHERE demo = false AND status = 'ACTIVE'
           ORDER BY verification_status = 'VERIFIED' DESC, name_bn ASC
           LIMIT 200`,
        )
        .catch((e: any) => (e?.code === "42P01" ? { rows: [] } : Promise.reject(e))),
      db
        .query(
          `SELECT id, title_bn, title_en, body_bn, body_en, link_url, starts_at, ends_at
           FROM platform_notices
           WHERE published = true AND (starts_at IS NULL OR starts_at <= now()) AND (ends_at IS NULL OR ends_at > now())
           ORDER BY starts_at DESC NULLS LAST, created_at DESC
           LIMIT 20`,
        )
        .catch((e: any) => (e?.code === "42P01" ? { rows: [] } : Promise.reject(e))),
      loadVerifiedFacts(db, { includeDisabled: false }),
      chargeSettings(db as unknown as DB),
      certificateFeeSettings(db as unknown as DB),
      platformSupportContact(db as unknown as DB),
      // R30 (BUG-3): the chairman's effective fee + charter days per
      // VERIFIED office — chairman row first, latest order policy as the
      // migration bridge. Only VERIFIED, ACTIVE, non-demo offices: an
      // unverified or demo office's fees are never AI grounding.
      db
        .query(
          `SELECT t.id AS tenant_id, t.slug AS office_slug, s.service_no,
                  COALESCE(csf.fee_minor, p.statutory_fee_minor + p.processing_fee_minor) AS fee_minor,
                  COALESCE(csf.charter_days, p.charter_days) AS charter_days,
                  CASE WHEN csf.tenant_id IS NOT NULL THEN 'chairman' ELSE 'policy_bridge' END AS source
             FROM tenants t
             JOIN tenant_service_configuration c ON c.tenant_id = t.id AND c.enabled
             JOIN service_catalog s ON s.service_no = c.service_no
             LEFT JOIN chairman_service_fees csf ON csf.tenant_id = t.id AND csf.service_no = s.service_no
             LEFT JOIN LATERAL (SELECT * FROM service_order_policies o WHERE o.tenant_id = t.id AND o.service_no = s.service_no ORDER BY o.version DESC LIMIT 1) p ON true
            WHERE t.demo = false AND t.status = 'ACTIVE' AND t.verification_status = 'VERIFIED'
              AND (csf.tenant_id IS NOT NULL OR p.version IS NOT NULL)
            ORDER BY t.slug, s.service_no`,
        )
        .catch((e: any) => (e?.code === "42P01" ? { rows: [] } : Promise.reject(e))),
    ]);

  const feeSchedules = new Map<number, IndexedFeeSchedule>();
  for (const r of feeRows.rows) {
    feeSchedules.set(Number(r.service_no), {
      serviceNo: Number(r.service_no),
      feeBnMinor: Number(r.fee_bn_minor),
      feeEnMinor: Number(r.fee_en_minor),
      facilitationMinor: Number(r.facilitation_minor),
      extraMinor: Number(r.extra_minor),
      commissionBps: Number(r.commission_bps),
      updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : null,
    });
  }

  const globalControls = new Map<number, IndexedGlobalControl>();
  for (const r of ctrlRows.rows) {
    globalControls.set(Number(r.service_no), {
      serviceNo: Number(r.service_no),
      enabled: Boolean(r.enabled),
      defaultCharterDays: r.default_charter_days == null ? null : Number(r.default_charter_days),
      updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : null,
    });
  }

  const chairmanFees = new Map<string, IndexedChairmanFee>();
  for (const r of chairmanFeeRows.rows) {
    const tenantId = String(r.tenant_id);
    const serviceNo = Number(r.service_no);
    chairmanFees.set(`${tenantId}:${serviceNo}`, {
      tenantId,
      officeSlug: String(r.office_slug),
      serviceNo,
      feeMinor: Number(r.fee_minor),
      charterDays: r.charter_days == null ? null : Number(r.charter_days),
      source: r.source === "chairman" ? "chairman" : "policy_bridge",
    });
  }

  const offices: IndexedOffice[] = officeRows.rows.map((r: any) => ({
    id: r.id,
    slug: r.slug,
    nameBn: r.name_bn,
    nameEn: r.name_en,
    division: r.division ?? "",
    district: r.district ?? "",
    upazila: r.upazila ?? "",
    officeType: r.office_type ?? "union_parishad",
    verificationStatus: r.verification_status ?? "UNVERIFIED",
  }));

  const notices: IndexedNotice[] = noticeRows.rows.map((r: any) => ({
    id: r.id,
    titleBn: r.title_bn,
    titleEn: r.title_en,
    bodyBn: r.body_bn,
    bodyEn: r.body_en,
    linkUrl: r.link_url ?? null,
    startsAt: r.starts_at ? new Date(r.starts_at).toISOString() : null,
    endsAt: r.ends_at ? new Date(r.ends_at).toISOString() : null,
  }));

  const verifiedFactsByTopic = new Map<string, AiVerifiedFact>();
  for (const fact of verifiedFacts) {
    verifiedFactsByTopic.set(fact.topic, fact);
  }

  const generatedAt = new Date().toISOString();
  const counts = {
    schemas: schemas.length,
    feeSchedules: feeSchedules.size,
    offices: offices.length,
    notices: notices.length,
    verifiedFacts: verifiedFacts.length,
    chairmanFees: chairmanFees.size,
  };
  const indexedItems =
    counts.schemas + counts.feeSchedules + counts.offices + counts.notices + counts.verifiedFacts + counts.chairmanFees;

  const snapshot: AiGroundingSnapshot = {
    version: buildVer,
    generatedAt,
    lastInvalidationReason: lastReason,
    schemas,
    schemaByNo,
    feeSchedules,
    globalControls,
    chairmanFees,
    globalFeeConfigured: globalFee.configured,
    globalFeeBnMinor: globalFee.feeBnMinor,
    globalFeeEnMinor: globalFee.feeEnMinor,
    charges,
    offices,
    notices,
    verifiedFacts,
    verifiedFactsByTopic,
    supportContact,
    meta: {
      indexedItems,
      counts,
      generatedAt,
      version: buildVer,
    },
  };

  if (buildVer === indexVersion) {
    cachedSnapshot = snapshot;
  }
  return snapshot;
}

export async function getAiGroundingSnapshot(db: Query = pool): Promise<AiGroundingSnapshot> {
  if (cachedSnapshot && cachedSnapshot.version === indexVersion) {
    return cachedSnapshot;
  }
  if (!inflightBuild) {
    inflightBuild = buildSnapshot(db).finally(() => {
      inflightBuild = null;
    });
  }
  return inflightBuild;
}
