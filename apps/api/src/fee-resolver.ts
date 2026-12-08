import { certificateFeeSettings, type CertificateLanguages } from "./certificate-fees.js";
import { type DB } from "./db.js";
import {
  basePlatformFee,
  quotePlatformFee,
  type FeeCodeInfo,
  type PlatformFeeQuote,
  type PlatformFeeSource,
} from "./platform-fee.js";

/**
 * R30 live-QA bugfix (FEE MODEL, Md's decision 2026-12-08) — the ONE place
 * that answers "what does this certificate cost, in full?".
 *
 * Total payable = chairman's service fee + owner's system fee.
 *   * Service / licence fee — the CHAIRMAN of the union sets it, per
 *     service per union (chairman_service_fees, migration 115). If the
 *     chairman has not set one, the latest service_order_policies row is
 *     used ONLY as a migration bridge (Belabo's current ৳0 / 3-day policy
 *     lives there). If neither exists the fee is NOT_PUBLISHED — never a
 *     hardcoded fallback (no 1500, no 1000, no invented number).
 *   * System fee — the OWNER's one value for the system
 *     (platform-fee.ts: union override -> global -> the pre-existing
 *     global default ৳15). The old owner-managed per-service schedule
 *     (service_fee_schedules, "৳10 for all 47") is SUPERSEDED and is
 *     never read on the citizen path; the table is kept for owner
 *     history only.
 *
 * Every public fee surface (fee step, AI fee card, /fees summaries,
 * office detail, public quote) reads through this resolver, so no two
 * surfaces can disagree and no surface may show one leg as if it were
 * the total. The chairman fee is language-independent (one certificate);
 * the system fee is per language (bn / en / bilingual = both).
 *
 * RLS REQUIREMENT: chairman_service_fees and service_order_policies are
 * FORCE RLS with a tenant_scope policy (tenant_id = astra.tenant_id).
 * A caller MUST provide a db handle with that setting for the tenant —
 * in practice transaction(tenantId, ...) — or the chairman/policy reads
 * return no rows and the fee silently reports NOT_PUBLISHED. The fee
 * step, chairman API and office detail already run inside such a
 * transaction; the AI fee card and the public quote wrap the call
 * themselves when a tenant is known. service_fee_schedules and the
 * union overrides have no RLS, so the system leg needs no context.
 *
 * NOTE on the submit charge: the submit still charges the office fee from
 * the application order snapshot (service_order_policies, orders.ts —
 * the signed-in apply flow is out of this PR by the master prompt) plus
 * the system fee from quotePlatformFee. When a chairman sets a fee in
 * chairman_service_fees that differs from the published policy, the fee
 * step (this resolver) and the submit snapshot can disagree until the
 * policy is re-published to match — named as a follow-up, not papered
 * over here.
 */

export type ChairmanFeeSource = "chairman" | "policy_bridge";

export type ChairmanServiceFee =
  | {
      published: true;
      feeMinor: number;
      charterDays: number | null;
      source: ChairmanFeeSource;
    }
  | {
      published: false;
      feeMinor: null;
      charterDays: null;
      source: null;
    };

export type SystemFee = {
  bnMinor: number;
  enMinor: number;
  source: PlatformFeeSource;
  /** False only when the owner has not set the global fee and the pre-existing ৳15 default answers. */
  configured: boolean;
  extraMinor: number;
  commissionBps: number;
};

export type FeeResolution = {
  serviceNo: number;
  tenantId: string | null;
  officeSlug: string | null;
  /** "office" when the fee is resolved for one union; "cross-office" for aggregates / no office. */
  scope: "office" | "cross-office";
  /** False when the chairman has published no fee for this service (chairman table or policy bridge). */
  published: boolean;
  /** Chairman's service fee, in minor units; null when not published. 0 is a real published value (free service). */
  serviceFeeMinor: number | null;
  serviceFeeSource: ChairmanFeeSource | null;
  /** Chairman-published processing days; null when not published (never invented). */
  charterDays: number | null;
  systemFee: SystemFee;
  /** Per-language totals (service + system); null when not published. */
  totals: { bnMinor: number | null; enMinor: number | null; bilingualMinor: number | null };
};

export type TotalFeeQuote = FeeResolution & {
  languages: CertificateLanguages;
  langCount: number;
  /** The owner's system-fee quote for these languages (quotePlatformFee) — the system leg on its own. */
  system: PlatformFeeQuote;
  /** System fee for these languages before any code, in minor units. */
  systemBaseMinor: number;
  discountMinor: number;
  /** service + system − discount for the requested languages; null when the chairman fee is not published.
      (FeeResolution.totals above are the pre-discount per-language schedule totals.) */
  totalMinor: number | null;
  commissionBps: number;
  commissionMinor: number;
  code: FeeCodeInfo | null;
  codeError: PlatformFeeQuote["codeError"];
};

type Query = Pick<DB, "query">;

/**
 * The chairman's fee for one union + service: the chairman's own row
 * first, the latest order policy as a migration bridge, else
 * NOT_PUBLISHED. No tenant-status gate here — public callers pass only
 * VERIFIED offices (summaries SQL, office detail, sole-office default);
 * the chairman's own endpoints read his own row directly.
 */
export async function resolveChairmanServiceFee(
  db: Query,
  tenantId: string | null,
  serviceNo: number,
): Promise<ChairmanServiceFee> {
  if (!tenantId) return { published: false, feeMinor: null, charterDays: null, source: null };
  const own = (
    await db.query(
      "SELECT fee_minor, charter_days FROM chairman_service_fees WHERE tenant_id=$1 AND service_no=$2",
      [tenantId, serviceNo],
    )
  ).rows[0];
  if (own)
    return {
      published: true,
      feeMinor: Number(own.fee_minor),
      charterDays: own.charter_days == null ? null : Number(own.charter_days),
      source: "chairman",
    };
  const policy = (
    await db.query(
      "SELECT statutory_fee_minor, processing_fee_minor, charter_days FROM service_order_policies WHERE tenant_id=$1 AND service_no=$2 ORDER BY version DESC LIMIT 1",
      [tenantId, serviceNo],
    )
  ).rows[0];
  if (!policy) return { published: false, feeMinor: null, charterDays: null, source: null };
  return {
    published: true,
    feeMinor: Number(policy.statutory_fee_minor) + Number(policy.processing_fee_minor),
    charterDays: policy.charter_days == null ? null : Number(policy.charter_days),
    source: "policy_bridge",
  };
}

/** The owner's system fee for one union (or the platform-wide value when tenantId is null). */
export async function resolveSystemFee(
  db: Query,
  tenantId: string | null,
): Promise<SystemFee> {
  const base = await basePlatformFee(db, tenantId);
  const settings = await certificateFeeSettings(db);
  return {
    bnMinor: base.bnMinor,
    enMinor: base.enMinor,
    source: base.source,
    // Configured when the owner set the global fee, or a per-union override answers instead.
    configured: settings.configured || base.source === "union_override",
    extraMinor: base.extraMinor,
    commissionBps: base.commissionBps,
  };
}

/** The platform-wide system fee (no union): the global leg or the pre-existing ৳15 default. */
export async function resolvePlatformSystemFee(db: Query): Promise<SystemFee> {
  return resolveSystemFee(db, null);
}

/** Chairman fee + system fee, with per-language totals. Totals are null when the chairman fee is not published. */
export async function resolveTotalFee(
  db: Query,
  input: { tenantId: string | null; serviceNo: number; officeSlug?: string | null },
): Promise<FeeResolution> {
  const [chairman, system] = await Promise.all([
    resolveChairmanServiceFee(db, input.tenantId, input.serviceNo),
    resolveSystemFee(db, input.tenantId),
  ]);
  const totals = chairman.published
    ? {
        bnMinor: chairman.feeMinor + system.bnMinor,
        enMinor: chairman.feeMinor + system.enMinor,
        bilingualMinor: chairman.feeMinor + system.bnMinor + system.enMinor,
      }
    : { bnMinor: null, enMinor: null, bilingualMinor: null };
  return {
    serviceNo: input.serviceNo,
    tenantId: input.tenantId,
    officeSlug: input.officeSlug ?? null,
    scope: input.tenantId ? "office" : "cross-office",
    published: chairman.published,
    serviceFeeMinor: chairman.feeMinor,
    serviceFeeSource: chairman.source,
    charterDays: chairman.charterDays,
    systemFee: system,
    totals,
  };
}

/**
 * The single VERIFIED office, when there is exactly one — the guest
 * default for fee/days answers (BUG-3: a guest with no office selected
 * gets Belabo's published fee/days instead of a refusal, without an LLM
 * call). The demo filter mirrors the per-office endpoints: demo offices
 * are excluded only in official mode, so test/demo fixtures still count
 * in demo mode. Returns null when zero or several offices qualify — a
 * fee must never be attributed to the wrong union.
 */
export async function resolveSoleVerifiedOffice(
  db: Query,
): Promise<{ id: string; slug: string; nameBn: string; nameEn: string } | null> {
  const demoFilter = process.env.ISSUANCE_MODE === "official" ? " AND demo=false" : "";
  const rows = (
    await db.query(
      `SELECT id, slug, name_bn, name_en FROM tenants WHERE status='ACTIVE' AND verification_status='VERIFIED'${demoFilter} ORDER BY name_en, id`,
    )
  ).rows;
  if (rows.length !== 1) return null;
  const r = rows[0];
  return { id: r.id, slug: r.slug, nameBn: r.name_bn, nameEn: r.name_en };
}

/**
 * A per-language quote of the TOTAL (service + system, minus an owner
 * code discount that applies to the system leg only). The code handling
 * is the system quote's own (quotePlatformFee) — the chairman's service
 * fee is never discounted by a platform code.
 */
export async function quoteTotalFee(
  db: Query,
  input: {
    tenantId: string | null;
    serviceNo: number;
    languages: CertificateLanguages;
    officeSlug?: string | null;
    code?: string | null;
    lockCode?: boolean;
  },
): Promise<TotalFeeQuote> {
  const [chairman, system] = await Promise.all([
    resolveChairmanServiceFee(db, input.tenantId, input.serviceNo),
    quotePlatformFee(db, {
      tenantId: input.tenantId,
      serviceNo: input.serviceNo,
      languages: input.languages,
      code: input.code ?? null,
      lockCode: input.lockCode,
    }),
  ]);
  const settings = await certificateFeeSettings(db);
  const systemFee: SystemFee = {
    bnMinor: system.perLanguage.bnMinor,
    enMinor: system.perLanguage.enMinor,
    source: system.source,
    configured: settings.configured || system.source === "union_override",
    extraMinor: system.extraMinor,
    commissionBps: system.commissionBps,
  };
  const totalMinor = chairman.published ? chairman.feeMinor + system.totalMinor : null;
  return {
    serviceNo: input.serviceNo,
    tenantId: input.tenantId,
    officeSlug: input.officeSlug ?? null,
    scope: input.tenantId ? "office" : "cross-office",
    published: chairman.published,
    serviceFeeMinor: chairman.feeMinor,
    serviceFeeSource: chairman.source,
    charterDays: chairman.charterDays,
    systemFee,
    totals: chairman.published
      ? {
          bnMinor: chairman.feeMinor + system.perLanguage.bnMinor,
          enMinor: chairman.feeMinor + system.perLanguage.enMinor,
          bilingualMinor: chairman.feeMinor + system.perLanguage.bnMinor + system.perLanguage.enMinor,
        }
      : { bnMinor: null, enMinor: null, bilingualMinor: null },
    languages: input.languages,
    langCount: system.langCount,
    system,
    systemBaseMinor: system.baseMinor,
    discountMinor: system.discountMinor,
    totalMinor,
    commissionBps: system.commissionBps,
    commissionMinor: Math.round((system.totalMinor * system.commissionBps) / 10000),
    code: system.code,
    codeError: system.codeError,
  };
}
