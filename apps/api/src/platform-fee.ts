import { type DB } from "./db.js";
import { ApiError } from "./models.js";
import { certificateFeeSettings, type CertificateLanguages } from "./certificate-fees.js";
import { chargeSettings } from "./charge-settings.js";

/**
 * Part B (Md, 3 Dec 2026), fee model superseded 2026-12-08 (R30 live-QA
 * bugfix): this module answers the OWNER's SYSTEM fee only — the fee for
 * applying for a certificate, one value for the system, set from the owner
 * dashboard. The chairman's service fee is a separate leg, resolved by
 * fee-resolver.ts; total payable = service fee + system fee.
 *
 * Price per certificate language (both languages = two certificates):
 *   1. owner's union override  — owner_union_fee_overrides (migration 104)
 *   2. owner's global fee      — platform_settings certificate_fee_{bn,en}_minor
 *   3. otherwise the global default: 15 BDT per language (Md's decision,
 *      kept as the system-fee fallback so citizen submits keep working
 *      until the owner saves the fee explicitly — STOP-point S4; the
 *      source is always labelled "global_default", never hidden)
 * A coupon or subscription code issued by the owner (platform_fee_codes)
 * then takes its discount off that price. Union statutory/office fees
 * (service_order_policies / chairman_service_fees) are a separate line
 * and are not included here.
 *
 * SUPERSEDED 2026-12-08: the owner's per-service fee
 * (service_fee_schedules, migration 097 — "৳10 for all 47") used to sit
 * between the override and the global fee. It is no longer read on the
 * citizen path: the chairman's value is the service-fee source. The
 * table stays for owner history only.
 */
export const DEFAULT_PLATFORM_FEE_MINOR = 1500;

export type PlatformFeeSource = "union_override" | "global" | "global_default" | "disabled";

export type FeeCodeInfo = {
  code: string;
  kind: "COUPON" | "SUBSCRIPTION";
  discountKind: "percent" | "fixed" | "free";
  discountValue: number;
};

export type PlatformFeeQuote = {
  serviceNo: number;
  languages: CertificateLanguages;
  langCount: number;
  source: PlatformFeeSource;
  perLanguage: { bnMinor: number; enMinor: number };
  /** Added once per application (per-service schedule "extra"). */
  extraMinor: number;
  baseMinor: number;
  discountMinor: number;
  totalMinor: number;
  commissionBps: number;
  code: FeeCodeInfo | null;
  /** Set when a code was given but cannot be used (the quote is then undiscounted). */
  codeError: { code: string; reasonBn: string; reasonEn: string } | null;
};

type Query = Pick<DB, "query">;

export function langCountOf(languages: CertificateLanguages) {
  return languages === "bilingual" ? 2 : 1;
}

export function normalizeFeeCode(raw: unknown): string | null {
  const v = String(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "");
  return v ? v : null;
}

/** The per-language price before any code, and where it came from. The system fee is one value per union (or platform-wide) — never per service. */
export async function basePlatformFee(
  db: Query,
  tenantId: string | null,
): Promise<{ source: PlatformFeeSource; bnMinor: number; enMinor: number; extraMinor: number; commissionBps: number }> {
  // Add-on 3: the owner can switch the platform fee off globally or per union.
  const off = { source: "disabled" as const, bnMinor: 0, enMinor: 0, extraMinor: 0, commissionBps: 0 };
  if (!(await chargeSettings(db)).platform.enabled) return off;
  if (tenantId) {
    const o = (
      await db.query("SELECT fee_bn_minor, fee_en_minor, platform_enabled FROM owner_union_fee_overrides WHERE tenant_id=$1", [tenantId])
    ).rows[0];
    if (o && o.platform_enabled === false) return off;
    if (o)
      return {
        source: "union_override",
        bnMinor: Number(o.fee_bn_minor),
        enMinor: Number(o.fee_en_minor),
        extraMinor: 0,
        commissionBps: 0,
      };
  }
  // R30 (2026-12-08): the per-service schedule leg is GONE — the owner-managed
  // service_fee_schedules table is superseded as a fee source (the chairman's
  // value is the service-fee source now; fee-resolver.ts). The system fee is
  // the owner's global value (or a per-union override), never per service.
  const g = await certificateFeeSettings(db);
  if (g.configured) return { source: "global", bnMinor: g.feeBnMinor, enMinor: g.feeEnMinor, extraMinor: 0, commissionBps: 0 };
  return {
    source: "global_default",
    bnMinor: DEFAULT_PLATFORM_FEE_MINOR,
    enMinor: DEFAULT_PLATFORM_FEE_MINOR,
    extraMinor: 0,
    commissionBps: 0,
  };
}

const CODE_ERRORS = {
  NOT_FOUND: ["এই কোডটি সঠিক নয়।", "This code is not valid."],
  INACTIVE: ["এই কোডটি বন্ধ করা হয়েছে।", "This code has been turned off."],
  NOT_STARTED: ["এই কোডটি এখনো চালু হয়নি।", "This code is not active yet."],
  EXPIRED: ["এই কোডের মেয়াদ শেষ।", "This code has expired."],
  WRONG_UNION: ["এই কোডটি অন্য ইউনিয়নের জন্য।", "This code is for a different union."],
  WRONG_SERVICE: ["এই কোডটি এই সেবার জন্য নয়।", "This code is not for this service."],
  USED_UP: ["এই কোডের ব্যবহার সীমা শেষ।", "This code has reached its use limit."],
} as const;

/**
 * Checks a code against its window, union, service and use cap. With
 * `lock`, the code row is locked so two submits cannot both take the last use.
 */
export async function checkFeeCode(
  db: Query,
  rawCode: string,
  ctx: { tenantId: string | null; serviceNo: number; lock?: boolean },
): Promise<{ ok: true; info: FeeCodeInfo } | { ok: false; reason: keyof typeof CODE_ERRORS }> {
  const code = normalizeFeeCode(rawCode);
  if (!code || !/^[A-Z0-9][A-Z0-9-]{2,31}$/.test(code)) return { ok: false, reason: "NOT_FOUND" };
  const row = (
    await db.query(
      `SELECT *, now() AS db_now FROM platform_fee_codes WHERE code=$1${ctx.lock ? " FOR UPDATE" : ""}`,
      [code],
    )
  ).rows[0];
  if (!row) return { ok: false, reason: "NOT_FOUND" };
  if (!row.active) return { ok: false, reason: "INACTIVE" };
  const now = new Date(row.db_now).getTime();
  if (new Date(row.valid_from).getTime() > now) return { ok: false, reason: "NOT_STARTED" };
  if (row.valid_until && new Date(row.valid_until).getTime() <= now) return { ok: false, reason: "EXPIRED" };
  if (row.tenant_id && row.tenant_id !== ctx.tenantId) return { ok: false, reason: "WRONG_UNION" };
  if (row.service_no && Number(row.service_no) !== ctx.serviceNo) return { ok: false, reason: "WRONG_SERVICE" };
  if (row.max_uses) {
    const used = Number(
      (await db.query("SELECT count(*)::int n FROM platform_fee_code_redemptions WHERE code=$1", [code])).rows[0].n,
    );
    if (used >= Number(row.max_uses)) return { ok: false, reason: "USED_UP" };
  }
  return {
    ok: true,
    info: { code, kind: row.kind, discountKind: row.discount_kind, discountValue: Number(row.discount_value) },
  };
}

export function discountFor(info: FeeCodeInfo | null, baseMinor: number) {
  if (!info || baseMinor <= 0) return 0;
  if (info.discountKind === "free") return baseMinor;
  if (info.discountKind === "percent") return Math.min(baseMinor, Math.round((baseMinor * info.discountValue) / 100));
  return Math.min(baseMinor, info.discountValue);
}

export async function quotePlatformFee(
  db: Query,
  input: {
    tenantId: string | null;
    serviceNo: number;
    languages: CertificateLanguages;
    code?: string | null;
    lockCode?: boolean;
  },
): Promise<PlatformFeeQuote> {
  const base = await basePlatformFee(db, input.tenantId);
  const perLang =
    input.languages === "bn"
      ? base.bnMinor
      : input.languages === "en"
        ? base.enMinor
        : base.bnMinor + base.enMinor;
  const baseMinor = perLang + base.extraMinor;
  let code: FeeCodeInfo | null = null;
  let codeError: PlatformFeeQuote["codeError"] = null;
  const wanted = normalizeFeeCode(input.code);
  if (wanted) {
    const checked = await checkFeeCode(db, wanted, {
      tenantId: input.tenantId,
      serviceNo: input.serviceNo,
      lock: input.lockCode,
    });
    if (checked.ok) code = checked.info;
    else {
      const [bn, en] = CODE_ERRORS[checked.reason];
      codeError = { code: wanted, reasonBn: bn, reasonEn: en };
    }
  }
  const discountMinor = discountFor(code, baseMinor);
  return {
    serviceNo: input.serviceNo,
    languages: input.languages,
    langCount: langCountOf(input.languages),
    source: base.source,
    perLanguage: { bnMinor: base.bnMinor, enMinor: base.enMinor },
    extraMinor: base.extraMinor,
    baseMinor,
    discountMinor,
    totalMinor: baseMinor - discountMinor,
    commissionBps: base.commissionBps,
    code,
    codeError,
  };
}

/**
 * Submit-time: quote under lock, refuse an unusable code (so the citizen is
 * never silently charged full price after typing one), and record the
 * redemption in the same transaction as the submit.
 */
export async function settlePlatformFeeAtSubmit(
  db: DB,
  input: {
    tenantId: string;
    applicationId: string;
    serviceNo: number;
    languages: CertificateLanguages;
    code?: string | null;
    actorId: string;
  },
): Promise<PlatformFeeQuote> {
  const quote = await quotePlatformFee(db, { ...input, lockCode: true });
  if (quote.codeError)
    throw new ApiError(
      422,
      "FEE_CODE_INVALID",
      `${quote.codeError.reasonBn} / ${quote.codeError.reasonEn}`,
      { code: quote.codeError.code },
    );
  if (quote.code)
    await db.query(
      `INSERT INTO platform_fee_code_redemptions(code,tenant_id,application_id,service_no,languages,base_minor,discount_minor,redeemed_by)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        quote.code.code,
        input.tenantId,
        input.applicationId,
        input.serviceNo,
        input.languages,
        quote.baseMinor,
        quote.discountMinor,
        input.actorId,
      ],
    );
  return quote;
}
