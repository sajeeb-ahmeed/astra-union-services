import { serviceCatalog } from "@astra/shared-schemas";
import type { AiUserMemoryState } from "./ai-crypto.js";
import { maskPersonName, normalizeBanglaDigits } from "./ai-security.js";
import { resolveSoleVerifiedOffice, resolveTotalFee } from "./fee-resolver.js";
import { chargeSettings } from "./charge-settings.js";
import { pool, transaction } from "./db.js";
import type { Auth } from "./app.js";

export interface AiSourceBadge {
  kind: string;
  labelBn: string;
  labelEn: string;
}

export type AiReplyCard =
  | {
      type: "verify";
      valid: boolean;
      lookupNumber: string;
      kind: "certificate" | "application";
      status: string;
      serviceNo?: number;
      serviceBn?: string;
      serviceEn?: string;
      officeBn?: string;
      officeEn?: string;
      issuedAt?: string | null;
      createdAt?: string | null;
      maskedApplicant?: string | null;
      demo?: boolean;
    }
  | {
      type: "fee";
      serviceNo: number;
      serviceBn: string;
      serviceEn: string;
      officeBn?: string;
      officeEn?: string;
      /** R30: totals are null when the chairman has published no fee (never a platform-only total passed off as the total). */
      bnTotalBdt: number | null;
      enTotalBdt: number | null;
      bilingualTotalBdt: number | null;
      statutoryBdt: number | null;
      processingBdt: number | null;
      emergencySurchargeBdt: number;
      digitalCopyFeeBdt: number;
      officeCollectionFeeBdt: number;
      /** Null when no office, union or owner setting gives a day count (never invented). */
      charterDays: number | null;
      platformBnBdt: number;
      platformEnBdt: number;
      platformBilingualBdt: number;
      /** Chairman service fee (statutory + processing); null when not published. */
      officeFeeBdt: number | null;
      /** False when the chairman has published no fee for this service — totals are null then. */
      published: boolean;
      /** Chairman service fee in minor units; null when not published. */
      serviceFeeMinor: number | null;
      /** "chairman" | "policy_bridge" | null — where the service fee came from. */
      serviceFeeSource: string | null;
      /** Owner system-fee source ("union_override" | "global" | "global_default" | "disabled"). */
      systemFeeSource: string;
      /** "office" when resolved for one union; "cross-office" when no office could be determined. */
      scope: "office" | "cross-office";
      officeSlug: string | null;
      feeSource: string;
      /** Add-on 3: the owner's labels and the office credit charge, from the same resolvers. */
      platformLabelBn: string;
      platformLabelEn: string;
      platformEnabled: boolean;
    }
  | {
      type: "steps";
      serviceNo?: number;
      titleBn: string;
      titleEn: string;
      stepsBn: string[];
      stepsEn: string[];
      requiredDocs: Array<{ bn: string; en: string; uploaded?: boolean; scanState?: string }>;
      requiredDocsCount?: number;
      eligible?: boolean;
      action?: {
        labelBn: string;
        labelEn: string;
        path: string;
        workspacePage?: string;
        serviceNo?: number;
      };
    }
  | {
      type: "offices";
      query: string;
      offices: Array<{
        slug: string;
        nameBn: string;
        nameEn: string;
        division: string;
        district: string;
        upazila: string;
        officeType: string;
        hoursBn: string;
        hoursEn: string;
      }>;
      action: { labelBn: string; labelEn: string; path: string };
    }
  | {
      type: "report";
      scope: "admin" | "owner";
      titleBn: string;
      titleEn: string;
      metrics: Array<{ labelBn: string; labelEn: string; value: string }>;
      generatedAt: string;
    };

export interface AiStatusNotification {
  reference: string | null;
  serviceNo: number;
  serviceBn: string;
  serviceEn: string;
  state: string;
  updatedAt: string;
}

const BANGLISH_MAP: Record<string, string[]> = {
  // ওয়ারিশ (3) and উত্তরাধিকার (4) are different services: never map one to both.
  warish: ["ওয়ারিশ", "heirs"],
  oyarish: ["ওয়ারিশ", "heirs"],
  uttoradhikar: ["উত্তরাধিকার", "succession"],
  tax: ["ট্যাক্স", "কর"],
  license: ["লাইসেন্স", "license"],
  licence: ["লাইসেন্স", "license"],
  voter: ["ভোটার", "voter"],
  nagorik: ["নাগরিকত্ব", "citizenship", "নাগরিক"],
  nagarik: ["নাগরিকত্ব", "citizenship", "নাগরিক"],
  mrittu: ["মৃত্যু", "death"],
  mritu: ["মৃত্যু", "death"],
  jonmo: ["জন্ম", "birth"],
  charitra: ["চারিত্রিক", "character"],
  charitrik: ["চারিত্রিক", "character"],
  trade: ["ট্রেড", "লাইসেন্স", "ব্যবসা", "trade"],
  bebsha: ["ট্রেড", "ব্যবসা", "trade"],
  ay: ["আয়", "বার্ষিক", "income"],
  income: ["আয়", "বার্ষিক", "income"],
  bhumi: ["ভূমি", "জমি", "land"],
  jomi: ["ভূমি", "জমি", "land"],
  holding: ["হোল্ডিং", "বাড়ি", "কর", "holding"],
  obibahito: ["অবিবাহিত", "unmarried"],
  bibaho: ["বিবাহ", "marriage"],
  bibahito: ["বিবাহিত", "married"],
  bekar: ["বেকার", "unemployed", "কর্মহীন"],
  protibondhi: ["প্রতিবন্ধী", "disability"],
  ekoi: ["একই", "নাম", "same"],
  bidesh: ["বিদেশ", "পাসপোর্ট", "ভিসা"],
  nid: ["জাতীয় পরিচয়পত্র", "এনআইডি", "national id"],
  // H21 spelling variants & singular/plural forms
  certificates: ["certificate", "সনদ"],
  licenses: ["licence", "license", "লাইসেন্স"],
  licences: ["licence", "license", "লাইসেন্স"],
};

const OFFICE_HOURS_BN = "রবি–বৃহঃ সকাল ৯:০০ – বিকাল ৫:০০ (সরকারি ছুটির দিন ব্যতীত)";
const OFFICE_HOURS_EN = "Sun–Thu, 9:00 AM – 5:00 PM (excluding govt. holidays)";

function singularToken(w: string): string {
  if (w.endsWith("ies") && w.length >= 6) return `${w.slice(0, -3)}y`;
  if (/^[a-z]{5,}s$/i.test(w) && !w.endsWith("ss")) return w.slice(0, -1);
  return w;
}

export function expandBanglishTokens(text: string): string[] {
  const normalized = normalizeBanglaDigits(text.normalize("NFC")).toLowerCase();
  const baseWords = normalized
    .replace(/[^\p{L}\p{M}\p{N}\s-]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  const tokens = new Set(baseWords);
  for (const w of baseWords) {
    const sing = singularToken(w);
    tokens.add(sing);
    const mapped = BANGLISH_MAP[w] ?? BANGLISH_MAP[sing];
    if (mapped) {
      for (const m of mapped) tokens.add(m.normalize("NFC").toLowerCase());
    }
  }
  return [...tokens];
}

const GENERIC_SERVICE_WORDS = new Set([
  "সনদ",
  "সনদপত্র",
  "প্রত্যয়ন",
  "প্রত্যয়ন",
  "আবেদন",
  "সেবা",
  "নাম",
  "বাংলা",
  "একটা",
  "একটি",
  "থাকবে",
  "ভালো",
  "করতে",
  "certificate",
  "service",
  "sonod",
  "abedon",
]);

/**
 * Words in a service NAME that do not identify the service (every service
 * is a "সনদ"/"প্রত্যয়ন"/"certificate"). Distinctive words are what is left.
 */
const NAME_FILLER_WORDS = new Set(
  ["সনদ", "সনদপত্র", "প্রত্যয়ন", "certificate", "attestation", "of", "the", "while"].map((w) =>
    w.normalize("NFC"),
  ),
);

const GENERIC_QUERY_WORDS = new Set([...GENERIC_SERVICE_WORDS].map((w) => w.normalize("NFC")));

function nameWords(name: string): string[] {
  return name
    .normalize("NFC")
    .toLowerCase()
    .replace(/[()]/g, " ")
    .split(/[\s-]+/)
    .filter((w) => w.length >= 2 && !NAME_FILLER_WORDS.has(w));
}

/**
 * A query word matches a service-name word when they are equal, or when one
 * is the other plus a short Bangla inflection (সনদের ← সনদ, তালিকায় ←
 * তালিকা, আয়ের ← আয়). Substrings in the middle of a word never match — that
 * is what attached service 31 ("অবিবাহিত অবস্থায় মৃত্যু") to "আমার আবেদনের
 * অবস্থা কীভাবে দেখব?".
 */
function wordMatches(queryWord: string, serviceWord: string): boolean {
  if (queryWord === serviceWord) return true;
  const [short, long] =
    queryWord.length <= serviceWord.length ? [queryWord, serviceWord] : [serviceWord, queryWord];
  return short.length >= 3 && long.startsWith(short) && long.length - short.length <= 3;
}

export type ServiceMatchConfidence = "high" | "medium" | "none";

export interface ServiceMatchResult {
  /** high: one named service (by number, or every distinctive name word). */
  confidence: ServiceMatchConfidence;
  /** The service the question is about — set only when confidence is high. */
  primary: (typeof serviceCatalog)[number] | null;
  /** Medium: the services the question could mean (for a clarifying question). */
  candidates: Array<(typeof serviceCatalog)[number]>;
}

const SERVICE_NAME_WORDS = new Map(
  serviceCatalog.map((svc) => [
    svc.service_no,
    { bn: nameWords(svc.name_bn), en: nameWords(svc.name_en) },
  ]),
);

/**
 * Part A #1 (SPARK, live r24): a fee card and steps attach only when the
 * question names ONE service with high confidence — its number ("সেবা ৩১",
 * "service 31", "৩১ নং") or all of its distinctive name words in either
 * language. A partial match (e.g. "ভোটার", "লাইসেন্স") is medium: the
 * assistant asks which service is meant instead of guessing. Anything
 * weaker is a general question and gets text only.
 */
export function matchServicesWithConfidence(queryText: string): ServiceMatchResult {
  const normalized = normalizeBanglaDigits(queryText.normalize("NFC"));
  const explicitNoMatch = normalized.match(
    /(?:সেবা|service|no\.?|নং|#)\s*[-:]?\s*(\d{1,2})\b|\b(\d{1,2})\s*(?:নং|নম্বর)\s*(?:সেবা|service)?/i,
  );
  const explicitNo = explicitNoMatch ? Number(explicitNoMatch[1] ?? explicitNoMatch[2]) : null;
  const explicit = explicitNo ? serviceCatalog.find((s) => s.service_no === explicitNo) : undefined;
  if (explicit) return { confidence: "high", primary: explicit, candidates: [explicit] };

  const tokens = expandBanglishTokens(normalized).filter((t) => !GENERIC_QUERY_WORDS.has(t));
  const scored = serviceCatalog
    .map((svc) => {
      const words = SERVICE_NAME_WORDS.get(svc.service_no)!;
      const coverage = (list: string[]) => {
        if (list.length === 0) return { matched: 0, ratio: 0 };
        const matched = list.filter((w) => tokens.some((t) => wordMatches(t, w))).length;
        return { matched, ratio: matched / list.length };
      };
      const bn = coverage(words.bn);
      const en = coverage(words.en);
      const best = bn.ratio >= en.ratio ? bn : en;
      return { svc, matched: best.matched, ratio: best.ratio };
    })
    .filter((s) => s.matched > 0)
    // More matched name words first, then the larger share of the name.
    .sort((a, b) => b.matched - a.matched || b.ratio - a.ratio || a.svc.service_no - b.svc.service_no);

  const top = scored[0];
  if (!top) return { confidence: "none", primary: null, candidates: [] };
  // Decisive only when the best service's whole distinctive name was asked
  // for and no other service matched the same words just as fully.
  const tie = scored.some((s) => s !== top && s.matched === top.matched && s.ratio === top.ratio);
  if (top.ratio === 1 && !tie) return { confidence: "high", primary: top.svc, candidates: [top.svc] };
  // Medium: at least half of some service's name, or a word several
  // services share (ভোটার, লাইসেন্স) — offer those services to choose from.
  const plausible = scored
    .filter((s) => s.ratio >= 0.5 || (s.matched === top.matched && top.ratio >= 0.25))
    .slice(0, 4)
    .map((s) => s.svc);
  if (top.ratio >= 0.5 || plausible.length > 1)
    return { confidence: "medium", primary: null, candidates: plausible };
  return { confidence: "none", primary: null, candidates: [] };
}

/** Services the question could be about, best first (any confidence above none). */
export function findMatchingServices(queryText: string, limit = 4) {
  const r = matchServicesWithConfidence(queryText);
  return (r.primary ? [r.primary] : r.candidates).slice(0, limit);
}

export function detectUserIntents(
  text: string,
  matchedServices: ReturnType<typeof findMatchingServices>,
  candidates: string[],
  role: string,
) {
  const nfc = text.normalize("NFC");
  const lower = nfc.toLowerCase();

  const isVerifyOrTrack =
    candidates.length > 0 ||
    /যাচাই|verify|স্ট্যাটাস|অবস্থা|ট্র্যাক|track|সনদ\s*নম্বর|আবেদন\s*নম্বর|valid\s*kina|check\s*(?:cert|status|abedon|sonod)/i.test(
      nfc,
    );
  const isFeeCalc =
    /ফি\s*কত|কত\s*টাকা|টাকা\s*লাগবে|খরচ|ফিসের?\s*হিসাব|fee|cost|charge|taka\s*lagbe|koto\s*taka|bangla.*english\s*fee|bilingual/i.test(
      nfc,
    );
  const isHowToSteps =
    /কীভাবে|কিভাবে|আবেদন\s*করব|ধাপ|নিয়ম|প্রক্রিয়া|kivabe|how\s*to\s*apply|steps|process|guide/i.test(nfc);
  const isDocCheck =
    /কাগজ|কাগজপত্র|নথি|ডকুমেন্ট|অ্যাটাচমেন্ট|আপলোড|kagoj|document|attachment|upload|nid\s*lagbe/i.test(nfc) ||
    // Part 1 A4: "পেতে কী লাগবে?", "কী কী লাগে", "what do I need" are document questions too.
    /(?:কী|কি)\s*(?:কী|কি)?\s*(?:লাগবে|লাগে)|ki\s*(?:ki\s*)?lag(?:be|e)|what\s+(?:do\s+i\s+|is\s+)?need|requirements?/i.test(nfc);
  const isOfficeSearch =
    /কাছের\s*(?:অফিস|ইউনিয়ন)|অফিসের?\s*(?:ঠিকানা|সময়)|কোথায়\s*অফিস|ঠিকানা|খোলা\s*থাকে|office\s*(?:address|hours|time|find)|nearest\s*office|kacher\s*(?:office|union)|thikana|somoy/i.test(
      nfc,
    );
  const isAdminReport =
    ["admin", "approver", "reviewer", "staff", "finance"].includes(role) &&
    /পেন্ডিং|অপেক্ষমাণ|দৈনিক\s*রিপোর্ট|আজকের\s*(?:রিপোর্ট|আবেদন|হিসাব)|অফিস\s*রিপোর্ট|সারসংক্ষেপ|pending|daily\s*report|summary|today/i.test(
      nfc,
    );
  const isOwnerReport =
    role === "owner" &&
    /ওনার\s*রিপোর্ট|মোট\s*(?:আবেদন|আয়|টাকা)|রাজস্ব|রিপোর্ট|কত\s*টাকা|কত\s*আবেদন|revenue|owner\s*report|analytics|statistics|taka/i.test(
      nfc,
    );

  const hasDomainSignal =
    matchedServices.length > 0 ||
    isVerifyOrTrack ||
    isFeeCalc ||
    isHowToSteps ||
    isDocCheck ||
    isOfficeSearch ||
    isAdminReport ||
    isOwnerReport ||
    /ইউনিয়ন|সেবা|সনদ|আবেদন|নাগরিক|চেয়ারম্যান|প্রত্যয়ন|হেল্পডেস্ক|টিকেট|অটো-?ফিল|ভয়েস|ফরম|সনদপত্র|union|service|certificate|application|ticket|autofill|helpdesk|prottoyon/i.test(
      lower,
    );

  const isGreeting =
    /^(?:আসসালামু|সালাম|হ্যালো|হাই|hello|hi|hey|salam|nomoshkar|নমস্কার|ধন্যবাদ|thanks|thank you|কেমন আছেন|kemon achen|ভালো আছি)[\s!?.।,]*$/i.test(
      nfc.trim(),
    ) || (nfc.trim().length <= 28 && /^(?:হ্যালো|hello|hi|সালাম|ধন্যবাদ)/i.test(nfc.trim()));

  const hasExplicitOffTopicCue =
    /ক্রিকেট|ফুটবল|খেলায়|খেলা|আবহাওয়া|সিনেমা|চলচ্চিত্র|গান|কবিতা|গল্প|রান্না|রেসিপি|জোকস|cricket|football|weather|movie|song|recipe|joke/i.test(
      nfc,
    ) && !/সনদ|আবেদন|অফিস|ফি|সেবা|certificate|union/i.test(nfc);

  const isOffTopic = (hasExplicitOffTopicCue || !hasDomainSignal) && !isGreeting && nfc.trim().length > 6;

  return {
    isVerifyOrTrack,
    isFeeCalc,
    isHowToSteps,
    isDocCheck,
    isOfficeSearch,
    isAdminReport,
    isOwnerReport,
    isOffTopic,
  };
}

export function computeFeeTotalsFromRow(
  row: {
    statutory_fee_minor?: number;
    processing_fee_minor?: number;
    emergency_surcharge_minor?: number;
    office_collection_fee_minor?: number;
    digital_copy_fee_minor?: number;
    union_fee_bn_minor?: number;
    union_fee_en_minor?: number;
    charter_days?: number;
    union_charter_days?: number;
  } | null,
  /** Part B: the platform fee the submit charges (platform-fee.ts), per language choice. */
  platform: { bnMinor: number; enMinor: number; bilingualMinor: number },
) {
  const minorToBdt = (m: number) => Math.round((m || 0) / 100);
  const statutory = row?.statutory_fee_minor ?? 0;
  const processing = row?.processing_fee_minor ?? 0;
  // Part A #2: the card shows only what is actually charged — the union office
  // fee from its order policy (statutory + processing) plus the owner-set
  // platform fee. (The union_fee_* tariff columns of migration 094 are not
  // charged anywhere, so they are no longer shown as a fee.)
  const baseCommon = statutory + processing;
  const bnFeeMinor = baseCommon + platform.bnMinor;
  const enFeeMinor = baseCommon + platform.enMinor;
  const bilingualMinor = baseCommon + platform.bilingualMinor;
  return {
    platformBnBdt: minorToBdt(platform.bnMinor),
    platformEnBdt: minorToBdt(platform.enMinor),
    platformBilingualBdt: minorToBdt(platform.bilingualMinor),
    officeFeeBdt: minorToBdt(baseCommon),
    bnTotalBdt: minorToBdt(bnFeeMinor),
    enTotalBdt: minorToBdt(enFeeMinor),
    bilingualTotalBdt: minorToBdt(bilingualMinor),
    statutoryBdt: minorToBdt(statutory),
    processingBdt: minorToBdt(processing),
    emergencySurchargeBdt: minorToBdt(row?.emergency_surcharge_minor ?? 0),
    digitalCopyFeeBdt: minorToBdt(row?.digital_copy_fee_minor ?? 0),
    officeCollectionFeeBdt: minorToBdt(row?.office_collection_fee_minor ?? 0),
    // QA Fix 2 (C-2): days come only from published office content —
    // per-union config → office charter days → none. The platform
    // default (service_global_controls.default_charter_days, seeded 7
    // by migration 098) is NEVER presented as published fact; the
    // prose layer says "not published" when this is null.
    charterDays:
      row?.union_charter_days && row.union_charter_days > 0
        ? row.union_charter_days
        : row?.charter_days && row.charter_days > 0
          ? row.charter_days
          : null,
  };
}

export async function resolveNumberLookups(
  candidates: string[],
  auth: Auth | undefined,
): Promise<{
  cards: Extract<AiReplyCard, { type: "verify" }>[];
  matchedNumbers: string[];
  hadLookupAttempt: boolean;
}> {
  const cards: Extract<AiReplyCard, { type: "verify" }>[] = [];
  const matchedNumbers: string[] = [];
  if (candidates.length === 0) {
    return { cards, matchedNumbers, hadLookupAttempt: false };
  }

  for (const cand of candidates.slice(0, 2)) {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cand);
    const digitsOnly = cand.replace(/[^\d]/g, "");

    if (digitsOnly.length >= 10 && digitsOnly.length <= 20 && !cand.startsWith("UP-") && !cand.startsWith("APP-")) {
      const r = (await pool.query("SELECT * FROM public_verify_by_number($1)", [digitsOnly])).rows[0];
      if (r && (!process.env.ISSUANCE_MODE || process.env.ISSUANCE_MODE !== "official" || !r.demo)) {
        let maskedApplicant: string | null = null;
        if (auth?.tenantId && auth.role === "citizen") {
          const ownMatch = await transaction(auth.tenantId, async (db) => {
            const row = (
              await db.query(
                `SELECT c2.full_name_bn
                 FROM certificates cert
                 JOIN applications a ON a.tenant_id = cert.tenant_id AND a.id = cert.application_id
                 JOIN citizens c2 ON c2.tenant_id = a.tenant_id AND c2.id = a.citizen_id
                 WHERE cert.number = $1 AND c2.user_id = $2 LIMIT 1`,
                [digitsOnly, auth.userId],
              )
            ).rows[0];
            return row?.full_name_bn ? maskPersonName(row.full_name_bn) : null;
          }).catch(() => null);
          maskedApplicant = ownMatch;
        }
        cards.push({
          type: "verify",
          valid: r.status === "ISSUED" || r.status === "VALID",
          lookupNumber: digitsOnly,
          kind: "certificate",
          status: r.status,
          serviceNo: r.service_no,
          serviceBn: r.service_bn,
          serviceEn: r.service_en,
          officeBn: r.office_bn,
          officeEn: r.office_en,
          issuedAt: r.issued_at ? new Date(r.issued_at).toISOString() : null,
          maskedApplicant,
          demo: Boolean(r.demo),
        });
        matchedNumbers.push(digitsOnly);
        continue;
      }
    }

    const trackRow = isUuid
      ? (await pool.query("SELECT * FROM public_track($1)", [cand])).rows[0]
      : (await pool.query("SELECT * FROM public_track_by_reference($1)", [cand])).rows[0];
    if (trackRow && (!process.env.ISSUANCE_MODE || process.env.ISSUANCE_MODE !== "official" || !trackRow.demo)) {
      cards.push({
        type: "verify",
        valid: true,
        lookupNumber: cand,
        kind: "application",
        status: trackRow.status,
        serviceNo: trackRow.service_no,
        serviceBn: trackRow.service_bn,
        serviceEn: trackRow.service_en,
        officeBn: trackRow.office_bn,
        officeEn: trackRow.office_en,
        createdAt: trackRow.created_at ? new Date(trackRow.created_at).toISOString() : null,
        maskedApplicant: null,
        demo: Boolean(trackRow.demo),
      });
      matchedNumbers.push(cand);
    }
  }

  return { cards, matchedNumbers, hadLookupAttempt: true };
}

export async function collectCitizenNotificationsAndDocs(
  auth: Auth | undefined,
): Promise<{
  notifications: AiStatusNotification[];
  uploadedDocs: Array<{ kind: string; scanState: string; mimeType: string; byteLength: number }>;
  ownAppsSummary: Array<{ reference: string; serviceNo: number; state: string; updatedAt: string }>;
  citizenFirstName?: string;
}> {
  if (!auth?.tenantId || auth.role !== "citizen") {
    return { notifications: [], uploadedDocs: [], ownAppsSummary: [] };
  }

  return transaction(auth.tenantId, async (db) => {
    const citizenRow = (
      await db.query(
        `SELECT id, full_name_bn FROM citizens WHERE tenant_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 1`,
        [auth.tenantId, auth.userId],
      )
    ).rows[0];
    if (!citizenRow) {
      return { notifications: [], uploadedDocs: [], ownAppsSummary: [] };
    }

    const apps = (
      await db.query(
        `SELECT a.reference, a.service_no, a.state, a.updated_at, s.name_bn, s.name_en
         FROM applications a
         JOIN service_catalog s ON s.service_no = a.service_no
         WHERE a.citizen_id = $1
         ORDER BY a.updated_at DESC
         LIMIT 6`,
        [citizenRow.id],
      )
    ).rows;

    const notifications: AiStatusNotification[] = apps
      .filter((r) => ["APPROVED", "ISSUED", "REJECTED", "CORRECTION_REQUIRED"].includes(r.state))
      .slice(0, 3)
      .map((r) => ({
        reference: r.reference ?? null,
        serviceNo: r.service_no,
        serviceBn: r.name_bn,
        serviceEn: r.name_en,
        state: r.state,
        updatedAt: new Date(r.updated_at).toISOString(),
      }));

    // Metadata ONLY (never read attachments.bytes!)
    const uploadedDocs = (
      await db.query(
        `SELECT cd.kind, att.scan_state, att.mime_type, att.byte_length
         FROM citizen_documents cd
         JOIN attachments att ON att.tenant_id = cd.tenant_id AND att.id = cd.attachment_id
         WHERE cd.citizen_id = $1
         ORDER BY cd.updated_at DESC`,
        [citizenRow.id],
      )
    ).rows.map((r) => ({
      kind: String(r.kind),
      scanState: String(r.scan_state),
      mimeType: String(r.mime_type),
      byteLength: Number(r.byte_length),
    }));

    return {
      notifications,
      uploadedDocs,
      ownAppsSummary: apps.map((r) => ({
        reference: r.reference ?? "",
        serviceNo: r.service_no,
        state: r.state,
        updatedAt: new Date(r.updated_at).toISOString(),
      })),
      citizenFirstName: String(citizenRow.full_name_bn || "").split(/\s+/)[0] || undefined,
    };
  });
}

export async function buildFeeCardForService(
  serviceNo: number,
  auth: Auth | undefined,
): Promise<Extract<AiReplyCard, { type: "fee" }> | null> {
  const svc = serviceCatalog.find((s) => s.service_no === serviceNo);
  if (!svc) return null;
  const infoRows = (
    await pool.query("SELECT * FROM public_service_office_info($1)", [serviceNo])
  ).rows.filter((r) => !process.env.ISSUANCE_MODE || process.env.ISSUANCE_MODE !== "official" || !r.demo);

  // R30 (2026-12-08): the fee card reads the ONE resolver — chairman
  // service fee + owner system fee = total. A guest has no union, so the
  // card answers from the single VERIFIED office when there is exactly
  // one (Belabo in production); with zero or several, no office's fee is
  // attributed to the guest and the card says not published.
  let tenantId: string | null = auth?.tenantId ?? null;
  let officeSlug: string | null = null;
  let selected: any = null;
  let unionConfigRow: { union_fee_bn_minor?: number; union_fee_en_minor?: number; union_charter_days?: number } | null = null;
  if (auth?.tenantId) {
    const slugRow = (await pool.query("SELECT slug, name_bn, name_en FROM tenants WHERE id = $1", [auth.tenantId])).rows[0];
    if (slugRow) {
      officeSlug = slugRow.slug;
      selected = infoRows.find((r) => r.slug === slugRow.slug) ?? { name_bn: slugRow.name_bn, name_en: slugRow.name_en };
    }
    unionConfigRow =
      (
        await pool.query(
          `SELECT union_fee_bn_minor, union_fee_en_minor, union_charter_days
           FROM tenant_service_configuration WHERE tenant_id = $1 AND service_no = $2`,
          [auth.tenantId, serviceNo],
        )
      ).rows[0] ?? null;
  } else {
    const sole = await resolveSoleVerifiedOffice(pool);
    if (sole) {
      tenantId = sole.id;
      officeSlug = sole.slug;
      selected = infoRows.find((r) => r.slug === sole.slug) ?? { name_bn: sole.nameBn, name_en: sole.nameEn };
    }
  }

  const resolution = tenantId
    ? // RLS: chairman_service_fees and service_order_policies are FORCE
      // RLS with a tenant_scope policy (tenant_id = astra.tenant_id).
      // The raw pool carries no tenant context, so the bridge reads as
      // "no row" and the fee would wrongly report NOT_PUBLISHED. Resolve
      // inside the tenant's transaction whenever a tenant is known.
      await transaction(tenantId, (db) => resolveTotalFee(db, { tenantId, serviceNo, officeSlug }))
    : await resolveTotalFee(pool, { tenantId, serviceNo, officeSlug });
  const charges = await chargeSettings(pool);
  const calc = computeFeeTotalsFromRow(
    {
      ...(selected ?? {}),
      // The resolver's service fee is the office fee now (chairman row,
      // else the policy bridge); the per-union config days still win for
      // the day count, exactly as the C-2 rule ordered them.
      statutory_fee_minor: resolution.serviceFeeMinor ?? 0,
      processing_fee_minor: 0,
      charter_days: resolution.charterDays,
      ...(unionConfigRow ?? {}),
    },
    {
      bnMinor: resolution.systemFee.bnMinor,
      enMinor: resolution.systemFee.enMinor,
      bilingualMinor: resolution.systemFee.bnMinor + resolution.systemFee.enMinor,
    },
  );
  // Unpublished chairman fee: no total may be shown at all — not even the
  // system fee on its own. The service-fee-derived figures are null; the
  // system-fee figures stay, labelled by their source.
  const published = resolution.published;
  return {
    type: "fee",
    serviceNo,
    serviceBn: svc.name_bn,
    serviceEn: svc.name_en,
    officeBn: selected?.name_bn,
    officeEn: selected?.name_en,
    ...calc,
    bnTotalBdt: published ? calc.bnTotalBdt : null,
    enTotalBdt: published ? calc.enTotalBdt : null,
    bilingualTotalBdt: published ? calc.bilingualTotalBdt : null,
    statutoryBdt: published ? calc.statutoryBdt : null,
    processingBdt: published ? calc.processingBdt : null,
    officeFeeBdt: published ? calc.officeFeeBdt : null,
    published,
    serviceFeeMinor: resolution.serviceFeeMinor,
    serviceFeeSource: resolution.serviceFeeSource,
    systemFeeSource: resolution.systemFee.source,
    scope: resolution.scope,
    officeSlug,
    feeSource: resolution.systemFee.source,
    platformLabelBn: charges.platform.labelBn,
    platformLabelEn: charges.platform.labelEn,
    platformEnabled: resolution.systemFee.source !== "disabled",
    // R36 two-fee model: the legacy office-credit leg is not a citizen
    // fee line and is no longer shown on the AI fee card.
  };
}

export async function checkServiceEligibility(
  serviceNo: number,
  auth?: Auth,
): Promise<{
  eligible: boolean;
  reasonBn?: string;
  reasonEn?: string;
}> {
  try {
    const g = (
      await pool.query("SELECT enabled FROM service_global_controls WHERE service_no = $1", [serviceNo])
    ).rows[0];
    if (g && g.enabled === false) {
      return {
        eligible: false,
        reasonBn: "এই সেবাটি বর্তমানে প্ল্যাটফর্মে সাময়িকভাবে বন্ধ রয়েছে, তাই এখন আবেদন করা যাচ্ছে না।",
        reasonEn: "This service is currently disabled platform-wide and cannot be applied for right now.",
      };
    }
    if (auth?.tenantId) {
      const cfg = await transaction(auth.tenantId, async (db) =>
        (
          await db.query(
            "SELECT enabled FROM tenant_service_configuration WHERE tenant_id = $1 AND service_no = $2",
            [auth.tenantId, serviceNo],
          )
        ).rows[0],
      );
      if (cfg && cfg.enabled === false) {
        return {
          eligible: false,
          reasonBn: "আপনার নির্ধারিত ইউনিয়ন/পৌরসভা অফিসে এই সেবাটি বর্তমানে সক্রিয় নেই, তাই অনলাইন আবেদন সুপারিশ করা যাচ্ছে না।",
          reasonEn: "This service is not currently enabled at your union/municipality office, so applying here is unavailable.",
        };
      }
    }
  } catch (e: any) {
    if (e?.code !== "42P01") throw e;
  }
  return { eligible: true };
}

export async function buildStepsAndDocsCard(
  serviceNo: number,
  uploadedDocs: Array<{ kind: string; scanState: string }>,
  isSignedIn: boolean,
  auth?: Auth,
): Promise<Extract<AiReplyCard, { type: "steps" }> | null> {
  const svc = serviceCatalog.find((s) => s.service_no === serviceNo);
  if (!svc) return null;
  const infoRows = (
    await pool.query("SELECT slug, required_documents FROM public_service_office_info($1)", [serviceNo])
  ).rows;
  let info = infoRows[0];
  if (auth?.tenantId) {
    const slugRow = (await pool.query("SELECT slug FROM tenants WHERE id = $1", [auth.tenantId])).rows[0];
    if (slugRow) {
      info = infoRows.find((r) => r.slug === slugRow.slug) ?? info;
    }
  }
  // Part 1 A4: only the office's published list — never a generic "NID + photo" fallback.
  // An empty list means the office published none; the widget and the reply say exactly that.
  const rawDocs: Array<{ bn?: string; en?: string }> = Array.isArray(info?.required_documents)
    ? info.required_documents
    : [];

  const nidDoc = uploadedDocs.find((d) => d.kind === "nid");
  const birthDoc = uploadedDocs.find((d) => d.kind === "birth_reg");

  const requiredDocs = rawDocs.slice(0, 6).map((d) => {
    const labelBn = d.bn || d.en || "প্রয়োজনীয় কাগজপত্র";
    const labelEn = d.en || d.bn || "Supporting document";
    let uploaded: boolean | undefined;
    let scanState: string | undefined;
    if (/nid|জাতীয় পরিচয়পত্র|এনআইডি/i.test(`${labelBn} ${labelEn}`) && nidDoc) {
      uploaded = true;
      scanState = nidDoc.scanState;
    } else if (/জন্ম|birth/i.test(`${labelBn} ${labelEn}`) && birthDoc) {
      uploaded = true;
      scanState = birthDoc.scanState;
    }
    return { bn: labelBn, en: labelEn, uploaded, scanState };
  });

  return {
    type: "steps",
    serviceNo,
    titleBn: `${svc.name_bn} (সেবা ${serviceNo}) — আবেদনের ধাপ`,
    titleEn: `${svc.name_en} (Service ${serviceNo}) — How to Apply`,
    stepsBn: [
      isSignedIn ? "ড্যাশবোর্ডের 'আবেদন যোগ করুন' বা নিচের বাটনে গিয়ে সেবাটি নির্বাচন করুন।" : "নাগরিক অ্যাকাউন্টে লগইন বা OTP-এর মাধ্যমে নতুন নিবন্ধন করুন।",
      "প্রোফাইল ও NID স্ক্যান থেকে 'AI অটো-ফিল' চালিয়ে তথ্যগুলো যাচাই করুন।",
      "প্রয়োজনীয় কাগজপত্র পরিষ্কার ছবিতে আপলোড করে ফি পরিশোধসহ জমা দিন।",
      "ট্র্যাকিং নম্বর দিয়ে স্ট্যাটাস দেখুন ও অনুমোদনের পর সনদ ডাউনলোড করুন।",
    ],
    stepsEn: [
      isSignedIn ? "Open 'Add application' or click the shortcut below to select this service." : "Sign in to your citizen account or complete OTP registration.",
      "Use 'AI Auto-fill' from your profile and NID scan, then review every field carefully.",
      "Upload legible supporting documents, select language & delivery, and submit.",
      "Track progress with your tracking reference and download once issued.",
    ],
    requiredDocs,
    requiredDocsCount: requiredDocs.length,
    eligible: true,
    action: {
      labelBn: isSignedIn ? "আবেদন ফরম খুলুন" : "সেবার বিবরণ ও আবেদন দেখুন",
      labelEn: isSignedIn ? "Open Application Form" : "View Service & Apply",
      path: isSignedIn ? `#/services` : `/services`,
      workspacePage: isSignedIn ? "services" : undefined,
      serviceNo,
    },
  };
}

export async function findMatchingOfficesCard(queryText: string): Promise<Extract<AiReplyCard, { type: "offices" }>> {
  const officialMode = process.env.ISSUANCE_MODE === "official";
  const tokens = expandBanglishTokens(queryText).filter(
    (t) =>
      ![
        "office",
        "union",
        "অফিস",
        "ইউনিয়ন",
        "কোথায়",
        "ঠিকানা",
        "সময়",
        "কাছের",
        "কোন",
        "kacher",
        "thikana",
        "somoy",
        "address",
        "hours",
      ].includes(t),
  );

  const officialFilter = officialMode ? " AND demo = false" : "";
  const patterns = tokens.map((t) => `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
  let matched =
    patterns.length > 0
      ? (
          await pool.query(
            `SELECT slug, name_bn, name_en, division, district, upazila, office_type
             FROM tenants
             WHERE status = 'ACTIVE' AND verification_status = 'VERIFIED'${officialFilter}
               AND (name_bn ILIKE ANY($1) OR name_en ILIKE ANY($1) OR division ILIKE ANY($1)
                    OR district ILIKE ANY($1) OR upazila ILIKE ANY($1) OR slug ILIKE ANY($1))
             ORDER BY name_en ASC, created_at DESC
             LIMIT 4`,
            [patterns],
          )
        ).rows
      : [];
  if (matched.length === 0) {
    matched = (
      await pool.query(
        `SELECT slug, name_bn, name_en, division, district, upazila, office_type
         FROM tenants
         WHERE status = 'ACTIVE' AND verification_status = 'VERIFIED'${officialFilter}
         ORDER BY created_at DESC, name_en ASC
         LIMIT 4`,
      )
    ).rows;
  }

  const chosen = matched;
  return {
    type: "offices",
    query: queryText.trim().slice(0, 80),
    offices: chosen.map((o) => ({
      slug: o.slug,
      nameBn: o.name_bn,
      nameEn: o.name_en,
      division: o.division,
      district: o.district,
      upazila: o.upazila,
      officeType: o.office_type,
      hoursBn: OFFICE_HOURS_BN,
      hoursEn: OFFICE_HOURS_EN,
    })),
    action: {
      labelBn: "সব ইউনিয়ন অফিস তালিকা দেখুন",
      labelEn: "Browse Union Offices",
      path: "/offices",
    },
  };
}

export async function buildAdminReportCard(tenantId: string): Promise<Extract<AiReplyCard, { type: "report" }>> {
  return transaction(tenantId, async (db) => {
    const appAgg = (
      await db.query(
        `SELECT
           count(*)::int AS total,
           count(*) FILTER (WHERE state IN ('SUBMITTED','UNDER_REVIEW','RESUBMITTED','APPROVED'))::int AS pending_count,
           count(*) FILTER (WHERE state = 'CORRECTION_REQUIRED')::int AS correction_count,
           count(*) FILTER (WHERE state IN ('APPROVED','ISSUED'))::int AS done_count,
           count(*) FILTER (WHERE (created_at AT TIME ZONE 'Asia/Dhaka')::date = (now() AT TIME ZONE 'Asia/Dhaka')::date)::int AS today_count
         FROM applications
         WHERE tenant_id = $1`,
        [tenantId],
      )
    ).rows[0];

    const ticketRow = (
      await db.query(
        `SELECT count(*) FILTER (WHERE status IN ('OPEN','IN_PROGRESS'))::int AS open_tickets
         FROM tenant_list_helpdesk_tickets($1)`,
        [tenantId],
      )
    ).rows[0];

    const tenantRow = (
      await db.query(`SELECT name_bn, name_en FROM tenants WHERE id = $1`, [tenantId])
    ).rows[0];

    return {
      type: "report",
      scope: "admin",
      titleBn: `${tenantRow?.name_bn ?? "ইউনিয়ন অফিস"} — দৈনিক ও পেন্ডিং সারসংক্ষেপ`,
      titleEn: `${tenantRow?.name_en ?? "Union Office"} — Daily & Pending Summary`,
      metrics: [
        { labelBn: "অপেক্ষমাণ (Pending)", labelEn: "Pending (review + issuance)", value: String(appAgg.pending_count ?? 0) },
        { labelBn: "আজকের নতুন আবেদন", labelEn: "Today's applications", value: String(appAgg.today_count ?? 0) },
        { labelBn: "সংশোধন প্রয়োজন", labelEn: "Correction needed", value: String(appAgg.correction_count ?? 0) },
        { labelBn: "অনুমোদিত / ইস্যুকৃত", labelEn: "Approved / Issued", value: String(appAgg.done_count ?? 0) },
        { labelBn: "খোলা হেল্পডেস্ক টিকেট", labelEn: "Open tickets", value: String(ticketRow?.open_tickets ?? 0) },
      ],
      generatedAt: new Date().toISOString(),
    };
  });
}

export async function buildOwnerReportCard(): Promise<Extract<AiReplyCard, { type: "report" }>> {
  const stats = (await pool.query("SELECT owner_statistics(NULL, NULL, NULL) AS s")).rows[0]?.s ?? {};
  const revRow = (
    await pool.query(
      `SELECT COALESCE(sum(amount_minor), 0)::bigint AS total_minor,
              COALESCE(sum(amount_minor) FILTER (WHERE created_at >= now() - interval '30 days'), 0)::bigint AS month_minor
       FROM owner_payment_orders('SETTLED')`,
    )
  ).rows[0];
  const officeRow = (
    await pool.query(
      `SELECT count(*) FILTER (WHERE status = 'ACTIVE')::int AS active_offices,
              count(*) FILTER (WHERE verification_status = 'PENDING')::int AS pending_offices
       FROM tenants`,
    )
  ).rows[0];
  const aiRow = (
    await pool.query(
      `SELECT count(*) FILTER (WHERE created_at >= now() - interval '24 hours')::int AS ai_24h,
              count(*) FILTER (WHERE security_flag IS NOT NULL)::int AS security_flags
       FROM ai_interaction_audit_logs`,
    )
  ).rows[0];

  const totalTaka = Math.round(Number(revRow?.total_minor ?? 0) / 100);
  const monthTaka = Math.round(Number(revRow?.month_minor ?? 0) / 100);

  return {
    type: "report",
    scope: "owner",
    titleBn: "প্ল্যাটফর্ম ওনার রিপোর্ট — আবেদন ও আয় সারসংক্ষেপ",
    titleEn: "Platform Owner Report — Applications & Revenue",
    metrics: [
      { labelBn: "মোট আবেদন", labelEn: "Total applications", value: String(stats.totals?.applications ?? 0) },
      { labelBn: "অপেক্ষমাণ আবেদন", labelEn: "Pending applications", value: String(stats.pending ?? stats.totals?.pending ?? 0) },
      { labelBn: "আজকের আবেদন (ঢাকা)", labelEn: "Today's applications (Dhaka)", value: String(stats.today?.total ?? 0) },
      { labelBn: "ইস্যুকৃত সনদ", labelEn: "Issued certificates", value: String(stats.totals?.certificates ?? 0) },
      { labelBn: "মোট সেটেল্ড আয়", labelEn: "Total settled revenue", value: `৳${totalTaka.toLocaleString("en-US")}` },
      { labelBn: "গত ৩০ দিনের আয়", labelEn: "Last 30 days revenue", value: `৳${monthTaka.toLocaleString("en-US")}` },
      { labelBn: "সক্রিয় ইউনিয়ন অফিস", labelEn: "Active offices", value: `${officeRow?.active_offices ?? 0} (Pending: ${officeRow?.pending_offices ?? 0})` },
      { labelBn: "২৪ ঘণ্টায় AI প্রশ্ন", labelEn: "24h AI interactions", value: `${aiRow?.ai_24h ?? 0} (Alerts: ${aiRow?.security_flags ?? 0})` },
    ],
    generatedAt: new Date().toISOString(),
  };
}

export function extractMemoryUpdate(
  current: AiUserMemoryState,
  userMessage: string,
  matchedServices: ReturnType<typeof findMatchingServices>,
  language: "bn" | "en",
): AiUserMemoryState {
  const nfc = userMessage.normalize("NFC");
  let preferredName = current.preferredName;

  const bnName = nfc.match(/(?:আমার নাম|আমি)\s+([\p{L}\p{M}]{2,24}(?:\s+[\p{L}\p{M}]{2,24})?)/u);
  const enName = nfc.match(/(?:my name is|i am|call me)\s+([A-Za-z]{2,24}(?:\s+[A-Za-z]{2,24})?)/i);
  const candidateName = (bnName?.[1] || enName?.[1] || "").trim();
  if (
    candidateName &&
    !/^(?:owner|admin|ওনার|মালিক|অ্যাডমিন|চেয়ারম্যান|নাগরিক|একজন|জানতে|সাহায্য)$/i.test(candidateName)
  ) {
    preferredName = candidateName.slice(0, 60);
  }

  let preferredChannel = current.preferredChannel;
  if (/ডিজিটাল|অনলাইন|pdf|digital/i.test(nfc)) preferredChannel = "digital";
  else if (/কাউন্টার|অফিস থেকে|প্রিন্ট|office\s*collection/i.test(nfc)) preferredChannel = "office";

  const recentServices = [...current.recentServices];
  for (const s of matchedServices.slice(0, 2)) {
    const tag = `সেবা ${s.service_no}: ${s.name_bn}`;
    if (!recentServices.includes(tag)) {
      recentServices.unshift(tag);
    }
  }

  const lastProblemSummary =
    matchedServices.length > 0 || nfc.length >= 16
      ? nfc.replace(/\d{6,}/g, "***").slice(0, 140)
      : current.lastProblemSummary;

  return {
    preferredName,
    preferredLanguage: language,
    preferredChannel,
    lastUnionName: current.lastUnionName,
    recentServices: recentServices.slice(0, 6),
    lastProblemSummary,
    notes: current.notes,
    updatedAt: new Date().toISOString(),
  };
}
