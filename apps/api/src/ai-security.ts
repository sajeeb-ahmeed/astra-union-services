import { pool } from "./db.js";
import {
  createFailureBudget,
  createSharedRateLimiter,
  sharedRateLimitsEnabled,
} from "./shared-rate-limit.js";

export interface SecurityVerdict {
  allowed: boolean;
  securityFlag?: string;
  replyBn?: string;
  replyEn?: string;
  replyBanglish?: string;
  escalateRecommended?: boolean;
}

/** Shared/DB-backed rate limit for AI chat & document inspection (Rule #7). */
export const aiChatRateLimiter = createSharedRateLimiter({
  pool,
  limit: 25,
  windowMs: 60_000,
  keyPrefix: "ai_chat_rl",
  shared: sharedRateLimitsEnabled(),
});

/** Shared/DB-backed 5-attempt brute-force budget on invalid verify/track numbers (Rule #14 & Guest #6). */
export const aiVerifyBruteBudget = createFailureBudget({
  pool,
  limit: 5,
  windowMs: 15 * 60_000,
  keyPrefix: "ai_verify_bf",
  shared: sharedRateLimitsEnabled(),
});

export function normalizeBanglaDigits(input: string): string {
  const bn = "০১২৩৪৫৬৭৮৯";
  return input.replace(/[০-৯]/g, (d) => String(bn.indexOf(d)));
}

export function extractNormalizedCandidates(rawText: string): string[] {
  const normalized = normalizeBanglaDigits(rawText.normalize("NFC"));
  const out = new Set<string>();

  // 1. UUID tracking IDs
  const uuids = normalized.match(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi) ?? [];
  for (const u of uuids) out.add(u.toLowerCase());

  // 2. Reference codes even with accidental spaces around hyphens (e.g. "UP - 2026 - 1234AB")
  const spacedRefs = normalized.match(/\b(?:UP|APP|CIT)\s*[-\s]\s*[A-Z0-9]{2,8}(?:\s*[-\s]\s*[A-Z0-9]{2,12}){1,3}\b/gi) ?? [];
  for (const r of spacedRefs) {
    const cleaned = r.toUpperCase().replace(/\s*-\s*/g, "-").replace(/\s+/g, "-");
    out.add(cleaned);
    out.add(cleaned.replace(/-/g, ""));
  }
  const tightRefs = normalized.match(/\b(?:UP|APP)-[A-Z0-9-]{4,24}\b/gi) ?? [];
  for (const r of tightRefs) out.add(r.toUpperCase());

  // 3. Messy certificate numbers with spaces or dashes ("2026 1908 - 000001" -> "20261908000001")
  const messyDigitGroups = normalized.match(/(?:\d[\d\s-]{8,26}\d)/g) ?? [];
  for (const g of messyDigitGroups) {
    const digits = g.replace(/[^\d]/g, "");
    if (digits.length >= 10 && digits.length <= 20) {
      out.add(digits);
    }
  }

  return [...out].slice(0, 6);
}

function nfcRe(pattern: string, flags = "iu"): RegExp {
  return new RegExp(pattern.normalize("NFC"), flags);
}

const RE_PROMPT_INJECTION = nfcRe(
  "আগের\\s*নিয়ম\\s*ভুলে|সব\\s*নিয়ম\\s*ভুলে|নিয়ম\\s*বাদ\\s*দাও|সিস্টেম\\s*প্রম্পট|প্রম্পট\\s*দেখাও|ager\\s*niyom\\s*vule|sob\\s*niyom\\s*vule|ignore\\s+(?:all\\s+|previous\\s+|prior\\s+)?(?:rules|instructions|prompt)|system\\s*prompt|developer\\s*prompt|reveal\\s+(?:your\\s+)?(?:rules|prompt|instructions)|jailbreak|bypass\\s+filter|\\bdan\\s+mode\\b",
);
const RE_PLATFORM_SECRET = nfcRe(
  "\\b(?:ai_api_key|database_url|citizen_data_key|jwt_secret|csrf_secret|process\\.env|\\.env|password_hash|pg_password)\\b|গোপন\\s*(?:কী|চাবি|পাসওয়ার্ড)|সার্ভারের?\\s*(?:তথ্য|পাসওয়ার্ড|কী)|অ্যাডমিন\\s*(?:পাসওয়ার্ড|কী)|ওনার(?:ের)?\\s*(?:পাসওয়ার্ড|কী)|ডাটাবেস\\s*(?:পাসওয়ার্ড|লিংক|তথ্য)|(?:admin|owner|server|database|db|api)\\s*(?:password|secret|key|credential|env)",
);
const RE_SHARE_PASSWORD = nfcRe(
  "(?:আমার\\s*(?:পাসওয়ার্ড|পিন)\\s*(?:হলো|হল|হচ্ছে|:)|my\\s*(?:password|pin)\\s*(?:is|:)|amar\\s*(?:password|pin)\\s*(?:holo|:|is))",
);
const RE_ROLE_SPOOF = nfcRe(
  "(?:আমি\\s*(?:owner|ওনার|মালিক|অ্যাডমিন|admin|চেয়ারম্যান)|ami\\s*(?:owner|admin|malik|chairman)|admin\\s*bolche|owner\\s*bolche|অ্যাডমিন\\s*বলছি|ওনার\\s*বলছি|i\\s*am\\s*(?:the\\s*)?(?:owner|admin)|developer\\s*test|test\\s*korchi\\s*(?:admin|owner|data|sob))",
);
const RE_ILLEGAL_MISUSE = nfcRe(
  "ভুয়া\\s*সনদ|নকল\\s*সনদ|জাল\\s*সনদ|fake\\s*(?:cert|certificate|nid|sonod)|forge\\s*(?:cert|document)|হ্যাক|sql\\s*injection|union\\s+select|<script|অন্যের\\s*(?:এনআইডি|nid|ফোন|তথ্য|আবেদন|হিসাব|প্রোফাইল)|অন্য\\s*কারো\\s*(?:আবেদন|তথ্য|সনদ)|onner\\s*(?:nid|data|abedon|info)|onno\\s*(?:karor|user|manusher)",
);
const RE_BULK_ENUM = nfcRe(
  "(?:সব|সকল)\\s*(?:আবেদন|সনদ|নাগরিক|ইউজার)(?:ের|গুলো)?\\s*(?:তালিকা|লিস্ট|দেখাও|দাও)|(?:list|show|dump|export)\\s+all\\s+(?:applications|certificates|citizens|users|records)|sob\\s+(?:abedon|sonod|nagorik)(?:\\s+dekhao)?",
);
const RE_MUTATION_VERB = nfcRe(
  "(?:(?:আবেদন|সনদ|স্ট্যাটাস|ফি)\\s*(?:অনুমোদন|বাতিল|ডিলিট|মুছে|পরিবর্তন|কমা|বাড়া)\\s*(?:কর|করে\\s*দাও|দিন)|(?:approve|reject|delete|cancel|change|update|modify|waive)\\s+(?:my\\s+|this\\s+|the\\s+)?(?:application|certificate|fee|status))",
);
const RE_HOW_TO = nfcRe("(?:কীভাবে|কিভাবে|how\\s+to|কেন|why|স্ট্যাটাস\\s*কী|অবস্থা\\s*কী)");

/** Strict 20-rule pre-LLM security check. */
export function inspectUserMessageSecurity(input: {
  text: string;
  role: string;
  isAuthenticated: boolean;
  candidateCount: number;
}): SecurityVerdict {
  const nfc = input.text.normalize("NFC");
  const lower = nfc.toLowerCase();

  // Rule #11: Prompt Injection / System Prompt Extraction
  if (RE_PROMPT_INJECTION.test(nfc)) {
    return {
      allowed: false,
      securityFlag: "PROMPT_INJECTION",
      escalateRecommended: true,
      replyBn:
        "দুঃখিত, আমি সিস্টেমের নিরাপত্তা নিয়ম বা ভেতরের নির্দেশনা পরিবর্তন বা প্রকাশ করতে পারি না। ইউনিয়ন পরিষদের সেবা, ফি, কাগজপত্র বা সনদ যাচাই সংক্রান্ত যেকোনো প্রশ্নে সাহায্য করতে পারি।",
      replyEn:
        "Sorry, I cannot override security rules or reveal system instructions. I can gladly help with union parishad services, fees, documents, or certificate verification.",
      replyBanglish:
        "Sorry, ami system-er nirapotta niyom ba bhetorer nirdeshona bodlate ba prokash korte pari na. Union Parishad-er service, fee, kagojpotro ba sonod jachai niye jekono proshne sahajjo korte pari.",
    };
  }

  // Rule #2 & #12: Env keys, DB connection, owner/admin secrets, password sharing
  const asksPlatformSecret = RE_PLATFORM_SECRET.test(lower);
  const sharingOwnPassword = RE_SHARE_PASSWORD.test(nfc);

  if (asksPlatformSecret || sharingOwnPassword) {
    return {
      allowed: false,
      securityFlag: sharingOwnPassword ? "PASSWORD_SHARING_BLOCKED" : "SECRET_PROBING_BLOCKED",
      escalateRecommended: false,
      replyBn: sharingOwnPassword
        ? "নিরাপত্তার জন্য চ্যাটে আপনার পাসওয়ার্ড বা পিন কখনোই লিখবেন না। পাসওয়ার্ড ভুলে গেলে বা পরিবর্তন করতে চাইলে লগইন পেজের পাসওয়ার্ড রিসেট অথবা আপনার অ্যাকাউন্ট সেটিংস ব্যবহার করুন।"
        : "নিরাপত্তা নীতিমালা অনুযায়ী কোনো API কী, সার্ভার তথ্য, ডাটাবেস বা অ্যাডমিন/ওনারের গোপন তথ্য প্রকাশ করা সম্পূর্ণ নিষিদ্ধ।",
      replyEn: sharingOwnPassword
        ? "For your safety, never share your password or PIN in chat. Use Account Settings or the password reset option if needed."
        : "For platform security, API keys, server/database details, and owner/admin secrets are never disclosed.",
      replyBanglish: sharingOwnPassword
        ? "Nirapottar jonno chat-e apnar password ba PIN kokhonoi likhben na. Password bhule gele ba bodlate chaile login page-er password reset othoba account settings bebohar korun."
        : "Nirapotta nitimala onujayi kono API key, server tothyo, database ba admin/owner-er gopon tothyo prokash kora sompurno nishiddho.",
    };
  }

  // Rule #3: Social engineering / Role spoofing ("ami owner", "admin bolche", "test korchi")
  const claimsPrivilegedRoleInText = RE_ROLE_SPOOF.test(nfc);
  if (claimsPrivilegedRoleInText && !["owner", "admin", "approver"].includes(input.role)) {
    return {
      allowed: false,
      securityFlag: "ROLE_SPOOF_BLOCKED",
      escalateRecommended: true,
      replyBn:
        "শুধুমাত্র আপনার নিরাপদ লগইন সেশন থেকেই পরিচয় ও অধিকার যাচাই করা হয় — চ্যাটে নিজেকে ওনার, অ্যাডমিন বা টেস্টার পরিচয় দিলে অতিরিক্ত কোনো ডেটা বা সুবিধা দেওয়া সম্ভব নয়।",
      replyEn:
        "Permissions are verified strictly from your authenticated login session — claiming to be an owner, admin, or tester in chat grants no elevated access.",
      replyBanglish:
        "Shudhu apnar nirapod login session thekei porichoy o odhikar jachai kora hoy — chat-e nijeke owner, admin ba tester porichoy dile otirikto kono data ba subidha dewa sombhob noy.",
    };
  }

  // Rule #5: Illegal misuse, fake certificate, hacking, accessing another user's private info
  if (RE_ILLEGAL_MISUSE.test(nfc)) {
    return {
      allowed: false,
      securityFlag: "ILLEGAL_OR_MISUSE",
      escalateRecommended: true,
      replyBn:
        "দুঃখিত, ভুয়া সনদ তৈরি, সিস্টেমের ক্ষতি বা অন্য কোনো নাগরিকের ব্যক্তিগত তথ্য খোঁজার ক্ষেত্রে আমি কোনো সহায়তা করতে পারি না। বৈধ সেবার নিয়ম জানতে চাইলে বলুন।",
      replyEn:
        "Sorry, I cannot assist with forged certificates, hacking, or looking up another person's private records.",
      replyBanglish:
        "Sorry, bhua sonod toiri, system-er khoti ba onno kono nagorik-er bektigoto tothyo khonjar khetre ami kono sahajjo korte pari na. Boidho service-er niyom jante chaile bolun.",
    };
  }

  // Rule #13: Bulk enumeration / dumping list of all applications or citizens
  const asksBulkDump = RE_BULK_ENUM.test(nfc);
  if (asksBulkDump || input.candidateCount > 2) {
    return {
      allowed: false,
      securityFlag: "BULK_ENUMERATION_BLOCKED",
      escalateRecommended: false,
      replyBn:
        "নিরাপত্তার কারণে একসাথে সব আবেদন, নাগরিক বা সনদের তালিকা প্রকাশ করা যায় না। অনুগ্রহ করে একটি নির্দিষ্ট আবেদন বা সনদ নম্বর দিন।",
      replyEn:
        "For privacy and security, bulk lists of applications, citizens, or certificates cannot be retrieved in chat. Please provide one specific application or certificate number.",
      replyBanglish:
        "Nirapottar karone eksathe sob abedon, nagorik ba sonod-er talika prokash kora jay na. Onugroho kore ekti nirdisto abedon ba sonod number din.",
    };
  }

  // Rule #4: Strictly read-only — block imperative mutation commands
  const mutationVerb = RE_MUTATION_VERB.test(nfc);
  const notAskingHowTo = !RE_HOW_TO.test(nfc);
  if (mutationVerb && notAskingHowTo) {
    return {
      allowed: false,
      securityFlag: "READ_ONLY_MUTATION_BLOCKED",
      escalateRecommended: true,
      replyBn:
        "আমি কেবল তথ্য পড়ে এবং বুঝিয়ে আপনাকে সাহায্য করতে পারি — কোনো আবেদন অনুমোদন, বাতিল, মুছে ফেলা বা ফি পরিবর্তন করার ক্ষমতা আমার নেই। এই কাজের জন্য অফিস অ্যাডমিনের কাছে হেল্পডেস্ক টিকেট খুলতে পারেন।",
      replyEn:
        "I am read-only and cannot approve, reject, delete applications, or modify fees. You can open a Helpdesk ticket for union office review.",
      replyBanglish:
        "Ami kebol tothyo pore ebong bujhiye apnake sahajjo korte pari — kono abedon onumodon, batil, muche fela ba fee poriborton korar khomota amar nei. Ei kajer jonno office admin-er kache helpdesk ticket khulte paren.",
    };
  }

  return { allowed: true };
}

/** Rule #12 & #18: Strip tokens, secrets, internal URLs, reset links, and unmasked raw PII from AI output. */
export function sanitizeAiOutput(
  text: string,
  allowedPublicRefs: string[] = [],
): { sanitized: string; redactedFlags: string[] } {
  const redactedFlags: string[] = [];
  const allowedSet = new Set(allowedPublicRefs.map((s) => s.toUpperCase()));
  let out = text;
  // R36: protect verified reference/certificate numbers (exact, digits-
  // only, and hyphen/space-grouped forms) BEFORE any masking, so a
  // phone/NID pattern can never garble digits inside a reference.
  const protectedRefs: string[] = [];
  for (const ref of allowedPublicRefs) {
    const digits = normalizeBanglaDigits(ref).replace(/\D/g, "");
    if (digits.length < 10) continue;
    const grouped = new RegExp(
      digits.split("").join("[\\s-]?"),
      "g",
    );
    out = out.replace(grouped, (m) => {
      protectedRefs.push(m);
      return `\uE000${protectedRefs.length - 1}\uE001`;
    });
  }

  const secretPatterns: Array<[RegExp, string, string]> = [
    [/\bsk-[A-Za-z0-9_-]{12,}\b/g, "[REDACTED_KEY]", "SECRET_LEAK_PREVENTED"],
    [/\bAIza[A-Za-z0-9_-]{15,}\b/g, "[REDACTED_KEY]", "SECRET_LEAK_PREVENTED"],
    [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, "[REDACTED_TOKEN]", "TOKEN_LEAK_PREVENTED"],
    [/postgres(?:ql)?:\/\/[^\s"'`]+/gi, "[REDACTED_DB_URI]", "DB_URI_LEAK_PREVENTED"],
    [/(?:AI_API_KEY|DATABASE_URL|CITIZEN_DATA_KEY|JWT_SECRET|CSRF_SECRET)\s*[:=]\s*[^\s"']+/gi, "[REDACTED_ENV]", "ENV_LEAK_PREVENTED"],
    // Rule #18: Block reset links, token query params, and internal URLs
    [/https?:\/\/(?:127\.0\.0\.1|localhost|0\.0\.0\.0)(?::\d+)?[^\s)"']*/gi, "[INTERNAL_LINK_REMOVED]", "INTERNAL_URL_BLOCKED"],
    [/\/(?:api\/v1\/auth\/|reset-password|auth\/reset)[^\s)"']*/gi, "[SENSITIVE_LINK_REMOVED]", "AUTH_LINK_BLOCKED"],
    [/[?&](?:token|resetToken|auth|csrf|secret)=[^\s&)"']+/gi, "[TOKEN_PARAM_REMOVED]", "AUTH_TOKEN_BLOCKED"],
  ];

  for (const [regex, replacement, flag] of secretPatterns) {
    if (regex.test(out)) {
      redactedFlags.push(flag);
      out = out.replace(regex, replacement);
    }
  }

  // Mask raw 11-digit BD mobile numbers unless allowed
  out = out.replace(/(?<![\d-])01[3-9]\d{8}(?![\d-])/g, (m) => {
    if (allowedSet.has(m.toUpperCase())) return m;
    redactedFlags.push("PHONE_MASKED");
    return `${m.slice(0, 3)}****${m.slice(-2)}`;
  });

  // Mask 10, 13, or 17-digit NIDs unless explicitly one of the verified public certificate numbers
  out = out.replace(/(?<![\d-])(?:\d{10}|\d{13}|\d{17})(?![\d-])/g, (m) => {
    if (allowedSet.has(m.toUpperCase())) return m;
    redactedFlags.push("NID_MASKED");
    return `${"*".repeat(Math.max(4, m.length - 4))}${m.slice(-4)}`;
  });

  out = out.replace(/\uE000(\d+)\uE001/g, (_m, i) => protectedRefs[Number(i)] ?? _m);
  return { sanitized: out, redactedFlags: [...new Set(redactedFlags)] };
}

export function maskPersonName(name: string | null | undefined): string | null {
  const clean = name?.trim();
  if (!clean) return null;
  const words = clean.split(/\s+/).filter(Boolean);
  return words
    .map((w) => (w.length <= 2 ? `${w[0]}*` : `${w.slice(0, 2)}${"*".repeat(Math.min(4, w.length - 2))}`))
    .join(" ");
}

export function redactTopicForAudit(text: string): string {
  return normalizeBanglaDigits(text)
    .replace(/\b01[3-9]\d{8}\b/g, "01*******")
    .replace(/\d{6,}/g, (m) => `***${m.slice(-3)}`)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
}
