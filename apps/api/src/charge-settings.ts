import type { DB } from "./db.js";
import { ApiError } from "./models.js";

/**
 * Add-on 3 (Md's fee decision, 3 Dec 2026): both charges stay and both are
 * 100% owner-managed.
 *
 *  - Office credit charge (billing.ts, paid from the office's credit at submit)
 *  - Citizen platform fee (platform-fee.ts, paid by the citizen at submit)
 *
 * The owner sets, globally: on/off, the amount (office: default credits per
 * application; platform: ৳ per language via PUT /owner/certificate-fees) and
 * each charge's citizen-facing label (Bangla + English, must differ from the
 * other charge's). Per union the owner can override the amount or switch the
 * charge off. Settings live in platform_settings; this module is the single
 * reader so the fee step, the submit and the AI always agree.
 */
export const DEFAULT_LABELS = {
  platform: { bn: "ডিজিটাল সেবা ফি", en: "Digital service fee" },
  office: { bn: "অফিস সেবা ক্রেডিট", en: "Office service credit" },
} as const;
/** R36 two-fee alignment: with no owner global default set the legacy
 * office-credit leg is 0, not an invented 1-credit charge. Explicit
 * owner defaults / union overrides / service prices still apply. */
export const FALLBACK_OFFICE_CREDITS = 1;

const KEYS = {
  platformEnabled: "platform_fee_enabled",
  officeEnabled: "office_credit_enabled",
  officeDefault: "office_credit_default_price",
  platformLabelBn: "fee_label_platform_bn",
  platformLabelEn: "fee_label_platform_en",
  officeLabelBn: "fee_label_office_bn",
  officeLabelEn: "fee_label_office_en",
} as const;

export type ChargeSettings = {
  platform: { enabled: boolean; labelBn: string; labelEn: string };
  office: { enabled: boolean; defaultCredits: number; defaultConfigured: boolean; labelBn: string; labelEn: string };
};

type Query = Pick<DB, "query">;

export async function chargeSettings(db: Query): Promise<ChargeSettings> {
  const rows = (
    await db.query("SELECT key, value FROM platform_settings WHERE key = ANY($1)", [Object.values(KEYS)])
  ).rows as { key: string; value: string }[];
  const get = (k: string) => rows.find((r) => r.key === k)?.value;
  const bool = (k: string) => get(k) !== "false";
  const officeDefault = Number(get(KEYS.officeDefault));
  const configured = Number.isSafeInteger(officeDefault) && officeDefault >= 0;
  return {
    platform: {
      enabled: bool(KEYS.platformEnabled),
      labelBn: get(KEYS.platformLabelBn) || DEFAULT_LABELS.platform.bn,
      labelEn: get(KEYS.platformLabelEn) || DEFAULT_LABELS.platform.en,
    },
    office: {
      enabled: bool(KEYS.officeEnabled),
      defaultCredits: configured ? officeDefault : FALLBACK_OFFICE_CREDITS,
      defaultConfigured: configured,
      labelBn: get(KEYS.officeLabelBn) || DEFAULT_LABELS.office.bn,
      labelEn: get(KEYS.officeLabelEn) || DEFAULT_LABELS.office.en,
    },
  };
}

export type ChargeSettingsPatch = {
  platform?: { enabled?: boolean; labelBn?: string; labelEn?: string };
  office?: { enabled?: boolean; defaultCredits?: number; labelBn?: string; labelEn?: string };
};

const norm = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();

export async function saveChargeSettings(db: Query, patch: ChargeSettingsPatch, userId: string): Promise<ChargeSettings> {
  const current = await chargeSettings(db);
  const next = {
    platform: { ...current.platform, ...(patch.platform ?? {}) },
    office: { ...current.office, ...(patch.office ?? {}) },
  };
  // Md: the two lines must never share a label.
  if (norm(next.platform.labelBn) === norm(next.office.labelBn) || norm(next.platform.labelEn) === norm(next.office.labelEn))
    throw new ApiError(
      422,
      "CHARGE_LABELS_NOT_DISTINCT",
      "দুটি চার্জের নাম আলাদা হতে হবে। / The two charges need different names.",
    );
  const writes: Array<[string, string]> = [];
  if (patch.platform?.enabled !== undefined) writes.push([KEYS.platformEnabled, String(patch.platform.enabled)]);
  if (patch.platform?.labelBn !== undefined) writes.push([KEYS.platformLabelBn, patch.platform.labelBn.trim()]);
  if (patch.platform?.labelEn !== undefined) writes.push([KEYS.platformLabelEn, patch.platform.labelEn.trim()]);
  if (patch.office?.enabled !== undefined) writes.push([KEYS.officeEnabled, String(patch.office.enabled)]);
  if (patch.office?.defaultCredits !== undefined) writes.push([KEYS.officeDefault, String(patch.office.defaultCredits)]);
  if (patch.office?.labelBn !== undefined) writes.push([KEYS.officeLabelBn, patch.office.labelBn.trim()]);
  if (patch.office?.labelEn !== undefined) writes.push([KEYS.officeLabelEn, patch.office.labelEn.trim()]);
  for (const [key, value] of writes)
    await db.query(
      `INSERT INTO platform_settings(key, value, updated_by, updated_at) VALUES($1,$2,$3,now())
       ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_by=EXCLUDED.updated_by, updated_at=now()`,
      [key, value, userId],
    );
  return chargeSettings(db);
}

export type OfficeCreditSource = "global_off" | "union_off" | "union_override" | "service_price" | "global_default";

/**
 * The office credit charge for one application: global off → 0; the union's
 * override (off → 0, or its price) → the service's published price → the
 * owner's global default (0 until set). `version` is the service price version
 * (0 when no per-service price applied).
 */
export async function resolveOfficeCredit(
  db: Query,
  tenantId: string | null,
  serviceNo: number,
): Promise<{ price: number; version: number; source: OfficeCreditSource }> {
  const settings = await chargeSettings(db);
  if (!settings.office.enabled) return { price: 0, version: 0, source: "global_off" };
  if (tenantId) {
    const o = (
      await db.query("SELECT enabled, price_credits FROM owner_union_credit_overrides WHERE tenant_id=$1", [tenantId])
    ).rows[0];
    if (o && !o.enabled) return { price: 0, version: 0, source: "union_off" };
    if (o && o.price_credits !== null) return { price: Number(o.price_credits), version: 0, source: "union_override" };
  }
  const row = (
    await db.query(
      "SELECT version, price_credits FROM service_credit_prices WHERE service_no=$1 ORDER BY version DESC LIMIT 1",
      [serviceNo],
    )
  ).rows[0];
  if (row) return { price: Number(row.price_credits), version: Number(row.version), source: "service_price" };
  return { price: settings.office.defaultCredits, version: 0, source: "global_default" };
}
