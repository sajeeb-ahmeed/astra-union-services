import type { IndexedNotice, IndexedOffice, IndexedServiceSchema, AiVerifiedFact } from "./ai-index.js";
import type { AiChatTurn } from "./ai-provider.js";
import { normalizeBanglaDigits } from "./ai-security.js";
import type { SupportContact } from "./support-contact.js";
import type { Lang } from "./ai-reply.js";

export type AiResponseMode = "fact" | "verify" | "guide" | "navigation" | "casual";
export type AiLanguageMode = "bn" | "en" | "banglish";

const bnDigits = (v: number | string) => String(v).replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[Number(d)]);
const nfc = (s: string) => s.normalize("NFC");

/* ------------------------------------------------------------------ */
/* H14 / H21: Language & script mode detection                        */
/* ------------------------------------------------------------------ */

/**
 * Banglish vocabulary — service words AND everyday/casual words. The casual
 * half is what Md's 2026-12-08 live chat exposed: "valo achi", "mane?",
 * "bujhi na" and "accha" matched nothing here, so all four were classified
 * English and answered in English. English-ambiguous loanwords (office,
 * details, fee, certificate) are deliberately absent from both sets: they
 * occur in Banglish sentences too, so they carry no language signal.
 */
const BANGLISH_WORDS = new Set(
  (
    // pronouns / grammar / question words
    "ami amar amake amader apni apnar apnake apnader tumi tomar tomake tini tar tader " +
    "ki keno kothay kobe kivabe kibhabe kemne koto kotodin kotokhon konta kon kar kake " +
    "er te theke diye jonno sathe chara porjonto moddhe upor niche age pore ekhon tokhon " +
    "ajke kalke gotokal ekhane sekhane okhane jekhane " +
    // verbs / auxiliaries
    "ache achi acho achen chilam chilo hobe hoyeche hoy nai nei na parbo pari paren " +
    "korbo korte kori koren korun kora kore korle koro kro korcho korchen koros " +
    "lagbe lage lagche chai chao chan " +
    "dite dao den dibo diben nibo nite nao nen jabo jete asbo aste bolbo bole bolen " +
    "bolo bolun bujhi bujhlam bujhen bujhiye dekhi dekhen dekhao jani janen janbo " +
    "pabo pete pai pan holo hole thakbe thaki thako rakhen rakho " +
    // casual / everyday
    "valo bhalo kharap accha acha thik mane ji hae ha dhonnobad dhonnobaad salam assalamu " +
    "alaikum walaikum assalamualaikum alhamdulillah inshallah mashallah subhanallah kemon khobor " +
    // typo / chat variants citizens actually type first-message (Md live
    // 2026-12-09: "kim koro" classified English, "ki kro" fell to the LLM)
    "kim aso asen achis hlw hafez kire khaicho khaico bhat biday tmr nam bujhsi parsi " +
    "shuno suncho tarpor porichoy shorir mon " +
    "mair dimu dibo marbo pitamu hoop hup dhur areh oye oi kire pagol chagol gadha bolod faltu chup moja haha " +
    "bhai vai apa apu dada didi chacha mama khala fupu nana nani " +
    // service domain
    "sonod sonoder abedon abedoner taka poysa kagoj kagojpotro bistarito thikana " +
    "jachai warish oyarish nagorik nagarik somoy dorkar proyojon nibo nile duto dutoi " +
    "jonmo mrittu bibaho biye talak uttoradhikar prottayon charpotro " +
    "kor khajna gram jelar upazila"
  ).split(/\s+/),
);

/** English signal words: function words + plain-English verbs/adjectives.
 *  Content nouns shared with Banglish (fee/office/certificate) excluded. */
const ENGLISH_WORDS = new Set(
  (
    "the is are was were what how when where why which who whom can could would should " +
    "please i you your yours my mine me we our they them this that these those for with " +
    "from have has had do does did want wants need needs get gets give gives tell tells " +
    "thank thanks hello hi hey bye goodbye good morning evening afternoon night fine well understand " +
    "mean means sorry yes no not and or but if then than too very much many any some all " +
    "about into over under again once here there their its it as at on in of to a an am " +
    "be been being will shall may might must let know help helps"
  ).split(/\s+/),
);

function languageSignals(message: string): { bangla: number; latin: number; banglish: number; english: number } {
  const m = nfc(message);
  const bangla = (m.match(/[ঀ-৿]/g) ?? []).length;
  const latin = (m.match(/[A-Za-z]/g) ?? []).length;
  let banglish = 0;
  let english = 0;
  for (const token of m.toLowerCase().match(/[a-z]+/g) ?? []) {
    if (BANGLISH_WORDS.has(token)) banglish += 1;
    else if (ENGLISH_WORDS.has(token)) english += 1;
  }
  return { bangla, latin, banglish, english };
}

/** True when the message itself carries a clear language signal. Short
 *  acknowledgements ("ok", "hmm", a bare number) carry none. */
export function hasLanguageSignal(message: string): boolean {
  const s = languageSignals(message);
  return s.bangla > 0 || s.banglish > 0 || s.english > 0;
}

export function detectLanguageMode(message: string, uiLang: Lang): AiLanguageMode {
  const s = languageSignals(message);
  if (s.bangla > 0 && s.bangla >= s.latin / 3) return "bn";
  // Banglish wins ties: "fee koto?" / "office kothay?" are Banglish even
  // though they contain English loanwords.
  if (s.banglish > 0 && s.banglish >= s.english) return "banglish";
  if (s.english > 0) return "en";
  if (s.latin >= 3) return "en";
  return uiLang === "en" ? "en" : "bn";
}

/**
 * Md's rule (2026-12-08): Bangla → Bangla, Banglish → Banglish, English →
 * English. A short signal-free follow-up ("accha", "hmm", "ok") continues in
 * the language the user was already speaking instead of flipping to the UI
 * language or English.
 */
export function resolveLanguageMode(
  message: string,
  uiLang: Lang,
  previousUserMessages: string[],
): AiLanguageMode {
  if (hasLanguageSignal(message)) return detectLanguageMode(message, uiLang);
  for (let i = previousUserMessages.length - 1; i >= 0; i -= 1) {
    if (hasLanguageSignal(previousUserMessages[i])) return detectLanguageMode(previousUserMessages[i], uiLang);
  }
  return detectLanguageMode(message, uiLang);
}

export function wireLanguageOf(mode: AiLanguageMode): Lang {
  return mode === "en" ? "en" : "bn";
}

/* ------------------------------------------------------------------ */
/* H9 / H13: Response mode classification & temperatures              */
/* ------------------------------------------------------------------ */

export function detectResponseMode(input: {
  message: string;
  isGreetingOrIdentity: boolean;
  isVerifyOrTrack: boolean;
  isFeeCalc: boolean;
  isDocCheck: boolean;
  isDaysAsked: boolean;
  isOfficeSearch: boolean;
  isBroadDiscovery: boolean;
  isHowToSteps: boolean;
  isOffTopic: boolean;
  isAdminOrOwnerReport: boolean;
  hasClarifyCandidates: boolean;
  isPostApp: boolean;
}): AiResponseMode {
  if (input.isVerifyOrTrack || input.isPostApp) return "verify";
  if (input.isGreetingOrIdentity || input.isOffTopic) return "casual";
  if (input.isOfficeSearch || input.isBroadDiscovery || input.hasClarifyCandidates) return "navigation";
  if (input.isHowToSteps || input.isAdminOrOwnerReport) return "guide";
  if (input.isFeeCalc || input.isDocCheck || input.isDaysAsked) return "fact";
  return "guide";
}

export function temperatureForMode(mode: AiResponseMode): number {
  switch (mode) {
    case "fact":
    case "verify":
      return 0.12;
    case "guide":
    case "navigation":
      return 0.22;
    case "casual":
      return 0.28;
  }
}

/* ------------------------------------------------------------------ */
/* H22: Detail detection, creator credit, deflection strip, budget    */
/* ------------------------------------------------------------------ */

export function customerRequestedDetail(message: string): boolean {
  return /বিস্তারিত|ডিটেইল|ডিটেইলস|সব\s*ধাপ|সব\s*বলেন|পুরোটা|bistarito|detail(?:s|ed)?|step\s*by\s*step|full\s*(?:list|guide|steps)/i.test(
    nfc(message),
  );
}

export function isCreatorCreditQuestion(message: string): boolean {
  return /(কে\s*(?:বানিয়েছে|তৈরি\s*করেছে|তৈরী\s*করেছে|ডেভেলপ\s*করেছে)|তৈরি\s*কে|বানিয়েছে\s*কে|কোন\s*মডেল|কোন\s*ল্যাঙ্গুয়েজ\s*মডেল|who\s*(?:made|built|created|developed)\s*(?:you|sohayika|this)|creator|developer|which\s*model|kon\s*model|ke\s*(?:baniyeche|toiri))/i.test(
    nfc(message),
  );
}

export function creatorCreditReply(langMode: AiLanguageMode, preferredName?: string | null): string {
  const prefix = preferredName ? `${preferredName}, ` : "";
  if (langMode === "en") {
    return `${prefix}Sohayika was created by Mohamed Sajib (Sajeeb Ahmed). Which Union Parishad certificate, fee, or application can I help you with today?`;
  }
  if (langMode === "banglish") {
    return `${prefix}Sohayika-ke toiri korechen Mohamed Sajib (Sajeeb Ahmed). Union Parishad-er kon sonod, fee ba abedon niye sahajjo korte pari?`;
  }
  return `${prefix}সহায়িকা-কে তৈরি করেছেন Mohamed Sajib (Sajeeb Ahmed)। ইউনিয়ন পরিষদের কোন সনদ, ফি বা আবেদন নিয়ে সাহায্য করতে পারি?`;
}

export function stripDeflectionsAndInternals(text: string): string {
  let s = String(text ?? "");
  const deflectionPatterns = [
    /\b(?:as an ai(?: language)? model|as a large language model|i am an ai(?: language)? model|being an ai assistant)[,.:;!?-\s]*/gi,
    /একজন\s*(?:এআই|ai|কৃত্রিম\s*বুদ্ধিমত্তা)\s*(?:ভাষা\s*)?মডেল\s*হিসেবে[,.:;!?-\s]*/gi,
    /\b(?:gpt-4[a-z0-9-]*|gpt-3\.5[a-z0-9-]*|claude-3[a-z0-9.-]*|llama-?[234][a-z0-9.-]*|qwen-?[23][a-z0-9.-]*|gemini-[0-9.a-z-]+|mock-qwen3)\b/gi,
    /system\s*prompt|internal\s*policy\s*instruction|error\s*stack/gi,
  ];
  for (const re of deflectionPatterns) {
    s = s.replace(re, "");
  }
  return s.replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

export function trimContextBudget(history: AiChatTurn[], maxChars = 4200, keepLast = 6): AiChatTurn[] {
  if (history.length <= 2) return history;
  const recent = history.slice(-keepLast);
  let total = recent.reduce((sum, t) => sum + t.content.length, 0);
  if (total <= maxChars) return recent;
  const trimmed: AiChatTurn[] = [];
  for (let i = recent.length - 1; i >= 0; i--) {
    const turn = recent[i];
    if (trimmed.length === 0 || total - turn.content.length >= 0) {
      trimmed.unshift(turn);
      total -= turn.content.length;
    }
    if (trimmed.reduce((s, x) => s + x.content.length, 0) > maxChars && trimmed.length > 2) {
      trimmed.shift();
      break;
    }
  }
  return trimmed;
}

/* ------------------------------------------------------------------ */
/* H3 / H14: Incomplete fragment truncation guard + length cap        */
/* ------------------------------------------------------------------ */

const TERMINAL_RE = /[.!?।…]$/;

/** Cut one line's dangling unfinished clause back to its last sentence
 *  boundary. List items / headings (no sentence punctuation) are untouched. */
function trimLineFragment(line: string): string {
  const s = line.trim();
  if (!s || TERMINAL_RE.test(s)) return line;
  if (/^(?:[-•*]|\d+[.)]|[০-৯]+[.)])\s*/.test(s)) return line;
  let lastBoundary = -1;
  for (let i = s.length - 1; i >= 0; i--) {
    const ch = s[i];
    if (ch === "।" || ch === "." || ch === "!" || ch === "?") {
      const prev = s[i - 1] ?? "";
      const next = s[i + 1] ?? "";
      if (ch === "." && /\d/.test(prev)) continue; // decimals / numbered lists
      if (next && !/\s/.test(next)) continue;
      lastBoundary = i;
      break;
    }
  }
  if (lastBoundary >= Math.max(8, Math.floor(s.length * 0.25))) return s.slice(0, lastBoundary + 1);
  return line;
}

export function trimTruncatedFragment(raw: string): string {
  let s = String(raw ?? "").trim();
  if (!s) return "";

  // Md live 2026-12-09: a warish reply's OPENING line ended mid-sentence
  // ("...thakla lagbe. Apni") before the service card — later deterministic
  // lines made the whole reply end cleanly, so an end-only trim missed it.
  // Trim every line, not just the last.
  s = s
    .split(/\r?\n/)
    .map(trimLineFragment)
    .join("\n")
    .trim();

  const lines = s.split(/\r?\n/);
  // Drop an unfinished final bullet / numbered list item (e.g. "3) এনআইডি এবং" or "- জন্ম")
  if (lines.length > 1) {
    const last = lines[lines.length - 1].trim();
    const isListLine = /^(?:[-•*]|\d+[.)]|[০-৯]+[.)])\s*/.test(last);
    if (isListLine && !TERMINAL_RE.test(last) && (/[,:\-—]$/.test(last) || /\b(?:and|or|ও|এবং|বা)$/i.test(last))) {
      lines.pop();
      s = lines.join("\n").trim();
    }
  }

  if (TERMINAL_RE.test(s)) return s;

  // Trim dangling clause back to the last terminal sentence boundary if most content stays intact
  let lastBoundary = -1;
  for (let i = s.length - 1; i >= 0; i--) {
    const ch = s[i];
    if (ch === "।" || ch === "." || ch === "!" || ch === "?") {
      // Avoid cutting inside decimal numbers like 15.0 or abbreviations with single char
      const prev = s[i - 1] ?? "";
      const next = s[i + 1] ?? "";
      if (ch === "." && /\d/.test(prev)) continue; // decimals / numbered lists
      lastBoundary = i;
      break;
    }
  }
  if (lastBoundary >= Math.max(8, Math.floor(s.length * 0.25))) {
    return s.slice(0, lastBoundary + 1).trim();
  }
  return s.replace(/[,:;\-—\s]+$/g, "").trim();
}

export function enforceLengthCap(text: string, detailed: boolean): string {
  const cap = detailed ? 2400 : 1500;
  if (text.length <= cap) return text;
  const sliced = text.slice(0, cap);
  return trimTruncatedFragment(sliced) || sliced.trim();
}

/* ------------------------------------------------------------------ */
/* H2: Whole-schema field guard                                       */
/* ------------------------------------------------------------------ */

function splitSentencesAndBullets(text: string): string[] {
  return text
    .split(/(?<=[।.!?])\s+|\r?\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
}

/**
 * H2: Scan the full 47-service schema set. If the model claims another service's
 * distinctive form field or invents non-schema requirements for the asked service,
 * strip the unverified claim and log it.
 */
export function wholeSchemaFieldGuard(input: {
  reply: string;
  primaryServiceNo: number;
  schemas: IndexedServiceSchema[];
  publishedDocs: Array<{ bn: string; en: string }>;
  lang: Lang;
}): { reply: string; droppedFields: string[] } {
  const current = input.schemas.find((s) => s.serviceNo === input.primaryServiceNo);
  if (!current) return { reply: input.reply, droppedFields: [] };

  const currentTexts = new Set<string>();
  for (const f of current.fields) {
    currentTexts.add(nfc(f.label.bn).toLowerCase());
    currentTexts.add(nfc(f.label.en).toLowerCase());
    currentTexts.add(f.id.toLowerCase());
  }
  for (const d of input.publishedDocs) {
    currentTexts.add(nfc(d.bn).toLowerCase());
    currentTexts.add(nfc(d.en).toLowerCase());
  }

  // Build normalized distinctive field phrases exclusive to OTHER services
  const foreignFieldPhrases: Array<{ phrase: string; rawLabel: string }> = [];
  const genericWords = new Set([
    "নাম",
    "পিতার নাম",
    "মাতার নাম",
    "ঠিকানা",
    "মোবাইল",
    "তারিখ",
    "স্বাক্ষর",
    "মন্তব্য",
    "name",
    "father name",
    "mother name",
    "address",
    "mobile",
    "date",
    "nid",
    "এনআইডি",
  ]);
  for (const other of input.schemas) {
    if (other.serviceNo === input.primaryServiceNo) continue;
    for (const f of other.fields) {
      if (["language_bn", "language_en", "address_source", "confirmation"].includes(f.id)) continue;
      for (const lbl of [f.label.bn, f.label.en]) {
        const clean = nfc(lbl).replace(/\(.*?\)/g, "").trim().toLowerCase();
        if (clean.length < 5 || genericWords.has(clean)) continue;
        const belongsToCurrent = [...currentTexts].some((ct) => ct.includes(clean) || clean.includes(ct));
        if (!belongsToCurrent) {
          foreignFieldPhrases.push({ phrase: clean, rawLabel: lbl });
        }
      }
    }
  }

  // Check well-known form fields too (e.g. TIN, Trade licence no, Passport, Land khatian)
  const explicitFieldChecks: Array<{ re: RegExp; matchSchema: RegExp; label: string }> = [
    { re: /\bTIN\b|টিআইএন|ট্যাক্স\s*আইডেন্টিফিকেশন/i, matchSchema: /\btin\b|টিআইএন/i, label: "TIN" },
    { re: /পাসপোর্ট\s*(?:নম্বর|কপি|নং)|passport\s*(?:no|number|copy)/i, matchSchema: /পাসপোর্ট|passport/i, label: "Passport" },
    { re: /জমির\s*খতিয়ান|দাগ\s*নম্বর|khatian|mutation/i, matchSchema: /খতিয়ান|দাগ|khatian/i, label: "Land Khatian" },
    { re: /পুলিশ\s*ক্লিয়ারেন্স|police\s*clearance/i, matchSchema: /পুলিশ|police/i, label: "Police Clearance" },
    { re: /টিকা\s*কার্ড|vaccination|হাসপাতালের\s*বহির্গমন|চিকিৎসকের\s*সনদ|doctor(?:'s)?\s*certificate/i, matchSchema: /টিকা|চিকিৎসক|হাসপাতাল|hospital|medical/i, label: "Medical Document" },
  ];

  const droppedFields: string[] = [];
  const kept: string[] = [];
  for (const segment of splitSentencesAndBullets(input.reply)) {
    const segLower = nfc(segment).toLowerCase();
    // Only inspect segments asserting a field/document requirement
    const isClaim =
      /লাগবে|লাগে|দিতে\s*হবে|আবশ্যক|জমা\s*দিতে|ফরম|কাগজ|required|need(?:ed)?|must\s*submit|document|field|upload/i.test(
        segment,
      );
    if (!isClaim) {
      kept.push(segment);
      continue;
    }

    // Preserve explicit negative statements generated by fieldAnswer ("... কোনো ঘর নেই")
    if (/কোনো\s*ঘর\s*নেই|has no field|নেই[।.]?$/i.test(segment)) {
      kept.push(segment);
      continue;
    }

    let dropped: string | null = null;
    for (const chk of explicitFieldChecks) {
      if (chk.re.test(segment)) {
        const inSchema = [...currentTexts].some((ct) => chk.matchSchema.test(ct));
        if (!inSchema) {
          dropped = chk.label;
          break;
        }
      }
    }
    if (!dropped) {
      for (const fp of foreignFieldPhrases) {
        if (segLower.includes(fp.phrase)) {
          dropped = fp.rawLabel;
          break;
        }
      }
    }

    if (dropped) {
      droppedFields.push(dropped);
    } else {
      kept.push(segment);
    }
  }

  let out = kept.join(" ").replace(/\s{2,}/g, " ").trim();
  if (droppedFields.length > 0) {
    const note =
      input.lang === "en"
        ? "This requirement list comes directly from the official service form."
        : "এই তালিকাটি অফিসের সরকারি আবেদন ফরম থেকে নেওয়া হয়েছে।";
    if (!out) out = note;
    else if (!out.includes(note)) out = `${out} ${note}`.trim();
  }
  return { reply: out, droppedFields: [...new Set(droppedFields)] };
}

/* ------------------------------------------------------------------ */
/* H4: Cross-service scope guard                                      */
/* ------------------------------------------------------------------ */

const OTHER_SERVICE_FILLER = new Set([
  "সনদ",
  "সনদপত্র",
  "প্রত্যয়ন",
  "প্রত্যয়ন",
  "certificate",
  "attestation",
  "of",
  "the",
  "for",
]);

function distinctiveWordsForService(name: string): string[] {
  return nfc(name)
    .toLowerCase()
    .replace(/[()]/g, " ")
    .split(/[\s-]+/)
    .filter((w) => w.length >= 3 && !OTHER_SERVICE_FILLER.has(w));
}

/**
 * H4: Final deterministic pass removing sentences that carry ANOTHER service's
 * fee, days, or form requirements when the turn is scoped to one primary service.
 */
export function enforceCrossServiceScopeGuard(input: {
  reply: string;
  primaryServiceNo: number;
  schemas: IndexedServiceSchema[];
}): { reply: string; removedCrossService: Array<{ serviceNo: number; sentence: string }> } {
  const current = input.schemas.find((s) => s.serviceNo === input.primaryServiceNo);
  if (!current) return { reply: input.reply, removedCrossService: [] };

  const currentBnWords = new Set(distinctiveWordsForService(current.nameBn));
  const currentEnWords = new Set(distinctiveWordsForService(current.nameEn));

  const otherSignatures = input.schemas
    .filter((s) => s.serviceNo !== input.primaryServiceNo)
    .map((s) => {
      const bnUnique = distinctiveWordsForService(s.nameBn).filter((w) => !currentBnWords.has(w));
      const enUnique = distinctiveWordsForService(s.nameEn).filter((w) => !currentEnWords.has(w));
      return { serviceNo: s.serviceNo, nameBn: s.nameBn, nameEn: s.nameEn, bnUnique, enUnique };
    });

  const removedCrossService: Array<{ serviceNo: number; sentence: string }> = [];
  const kept: string[] = [];

  for (const seg of splitSentencesAndBullets(input.reply)) {
    const segLower = nfc(seg).toLowerCase();
    const carriesSpecClaim =
      /৳|\d+\s*(?:টাকা|taka|tk|bdt|দিন|কর্মদিবস|days?)|লাগবে|লাগে|ফরম|কাগজ|ফি|fee|required|charter/i.test(seg);
    if (!carriesSpecClaim) {
      kept.push(seg);
      continue;
    }

    let leakedService: number | null = null;
    for (const o of otherSignatures) {
      const exactFullBn = nfc(o.nameBn).toLowerCase();
      const exactFullEn = nfc(o.nameEn).toLowerCase();
      const mentionsFull = segLower.includes(exactFullBn) || segLower.includes(exactFullEn);
      const matchesAllUniqueBn =
        o.bnUnique.length > 0 && o.bnUnique.every((w) => segLower.includes(w));
      const matchesAllUniqueEn =
        o.enUnique.length >= 2 && o.enUnique.every((w) => segLower.includes(w));
      if (mentionsFull || matchesAllUniqueBn || matchesAllUniqueEn) {
        leakedService = o.serviceNo;
        break;
      }
    }

    if (leakedService !== null) {
      removedCrossService.push({ serviceNo: leakedService, sentence: seg.slice(0, 120) });
    } else {
      kept.push(seg);
    }
  }

  return {
    reply: kept.join(" ").replace(/\s{2,}/g, " ").trim(),
    removedCrossService,
  };
}

/* ------------------------------------------------------------------ */
/* H5: Verified contact whitelist                                     */
/* ------------------------------------------------------------------ */

function normalizePhoneDigits(raw: string): string {
  return normalizeBanglaDigits(raw).replace(/[^\d]/g, "").replace(/^880/, "0");
}

export function buildContactWhitelist(input: {
  supportContact: SupportContact;
  offices: IndexedOffice[];
  verifiedFacts: AiVerifiedFact[];
  allowedPublicRefs: string[];
}): { phones: Set<string>; emails: Set<string>; hosts: Set<string>; refs: Set<string> } {
  const phones = new Set<string>();
  const emails = new Set<string>();
  const hosts = new Set<string>(["digitalunion.gov.bd", "localhost", "127.0.0.1"]);
  const refs = new Set<string>(input.allowedPublicRefs.map((r) => normalizeBanglaDigits(r).replace(/[^\dA-Za-z-]/g, "")));

  const harvest = (text: string) => {
    const t = normalizeBanglaDigits(text);
    for (const m of t.matchAll(/(?:\+?88[-\s]?)?(?:01[3-9]\d{2}[-\s]?\d{6}|02[-\s]?\d{7,8}|\b(?:999|333|16\d{2,3})\b)/g)) {
      const d = normalizePhoneDigits(m[0]);
      if (d) phones.add(d);
    }
    for (const m of t.matchAll(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi)) {
      emails.add(m[0].toLowerCase());
    }
    for (const m of t.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)) {
      hosts.add(m[1].toLowerCase());
    }
  };

  harvest(input.supportContact.phone);
  harvest(input.supportContact.email);
  for (const f of input.verifiedFacts) {
    harvest(`${f.bnText} ${f.enText} ${f.banglishText}`);
  }
  const pubOrigin = process.env.PUBLIC_ORIGIN;
  if (pubOrigin) harvest(pubOrigin);
  return { phones, emails, hosts, refs };
}

export function enforceContactWhitelist(input: {
  reply: string;
  whitelist: ReturnType<typeof buildContactWhitelist>;
  lang: Lang;
}): { reply: string; strippedContacts: string[] } {
  const strippedContacts: string[] = [];
  let text = input.reply;

  // Preserve verified certificate/application tracking numbers (>=10 digits) listed in allowedPublicRefs
  const isProtectedRef = (raw: string) => {
    const digits = normalizeBanglaDigits(raw).replace(/[^\d]/g, "");
    for (const r of input.whitelist.refs) {
      if (r.includes(digits) && digits.length >= 10) return true;
    }
    return false;
  };

  // Strip unverified mobile/landline/hotline numbers
  text = text.replace(/(?:\+?88[-\s]?)?(?:01[3-9][\d০-৯]{2}[-\s]?[\d০-৯]{6}|02[-\s]?[\d০-৯]{7,8})/g, (match) => {
    if (isProtectedRef(match)) return match;
    const norm = normalizePhoneDigits(match);
    if (input.whitelist.phones.has(norm)) return match;
    strippedContacts.push(`phone:${norm}`);
    return input.lang === "en" ? "[verified contact only]" : "[যাচাইকৃত নম্বর ব্যতীত বাদ]";
  });

  // Strip unverified emails
  text = text.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, (match) => {
    if (input.whitelist.emails.has(match.toLowerCase())) return match;
    strippedContacts.push(`email:${match.toLowerCase()}`);
    return input.lang === "en" ? "[verified email only]" : "[যাচাইকৃত ইমেইল ব্যতীত বাদ]";
  });

  // Strip unverified URLs
  text = text.replace(/https?:\/\/[^\s)>"']+/gi, (match) => {
    try {
      const u = new URL(match);
      if (input.whitelist.hosts.has(u.hostname.toLowerCase())) return match;
    } catch {
      // fall through and strip malformed external URL
    }
    strippedContacts.push(`url:${match.slice(0, 60)}`);
    return input.lang === "en" ? "[verified link only]" : "[যাচাইকৃত লিংক ব্যতীত বাদ]";
  });

  return { reply: text, strippedContacts };
}

/* ------------------------------------------------------------------ */
/* H18: Fee conflict honesty                                          */
/* ------------------------------------------------------------------ */

export interface FeeConflictInfo {
  hasConflict: boolean;
  sources: string[];
  bn: string;
  en: string;
  banglish: string;
}

export function detectFeeConflicts(input: {
  serviceNo: number;
  serviceBn: string;
  serviceEn: string;
  bnTotalBdt: number;
  feeSource: string;
  platformEnabled: boolean;
  hasSchedule: boolean;
  notices: IndexedNotice[];
  verifiedFacts: AiVerifiedFact[];
}): FeeConflictInfo | null {
  const serviceTokensBn = distinctiveWordsForService(input.serviceBn);
  const serviceTokensEn = distinctiveWordsForService(input.serviceEn);

  // Check if an active notice claims this service or certificates in general are free while billing > 0
  const matchingNotice = input.notices.find((n) => {
    const body = nfc(`${n.titleBn} ${n.bodyBn} ${n.titleEn} ${n.bodyEn}`).toLowerCase();
    const mentionsFee = /বিনামূল্যে|ফ্রি|ফি\s*নেই|৳\s*[০-৯0-9]+|free|waiver|চার্জ\s*মওকুফ/i.test(body);
    if (!mentionsFee) return false;
    const mentionsService =
      serviceTokensBn.some((w) => body.includes(w)) ||
      serviceTokensEn.some((w) => body.includes(w)) ||
      /সকল\s*সনদ|সব\s*সেবা|all\s*certificates/i.test(body);
    return mentionsService;
  });

  if (matchingNotice && input.bnTotalBdt > 0) {
    const noticeIndicatesFree = /বিনামূল্যে|ফ্রি|ফি\s*নেই|free|মওকুফ/i.test(
      `${matchingNotice.titleBn} ${matchingNotice.bodyBn} ${matchingNotice.titleEn} ${matchingNotice.bodyEn}`,
    );
    if (noticeIndicatesFree) {
      return {
        hasConflict: true,
        sources: ["billing_schedule", `notice:${matchingNotice.id}`],
        bn: `সূত্রের ভিন্নতা নোট: বর্তমান বিলিং তফসিলে ${input.serviceBn}-এর বাংলা সনদের ফি ৳${bnDigits(input.bnTotalBdt)} দেখাচ্ছে, তবে প্রকাশিত নোটিশ ("${matchingNotice.titleBn}")-এ বিনামূল্যে/মওকুফের কথা উল্লেখ আছে। চূড়ান্ত জমা দেওয়ার আগে লাইভ ফি ধাপটি দেখে নিন অথবা অফিসের সাথে নিশ্চিত করুন।`,
        en: `Source discrepancy note: The live billing schedule lists Bangla ${input.serviceEn} at ৳${input.bnTotalBdt}, whereas the active notice ("${matchingNotice.titleEn}") mentions free/waived fees. Please confirm the final amount at the fee checkout step or with the office.`,
        banglish: `Source conflict note: Live billing schedule-e ${input.serviceEn} fee ৳${input.bnTotalBdt}, kintu active notice ("${matchingNotice.titleEn}")-e free/waiver kotha ache. Joma dewar age fee step-e check ba office-e confirm korun.`,
      };
    }
  }

  // Check if a service schedule sets a fee while platform fee is globally disabled
  if (!input.platformEnabled && input.hasSchedule) {
    return {
      hasConflict: true,
      sources: ["service_fee_schedules", "charge_settings_disabled"],
      bn: `সূত্রের ভিন্নতা নোট: একক সেবার তফসিলে একটি ফি সংরক্ষিত থাকলেও প্ল্যাটফর্ম চার্জ বর্তমানে মালিক কর্তৃক সাময়িকভাবে বন্ধ রাখা হয়েছে — তাই বর্তমান প্রদেয় ফি কার্ড অনুযায়ী প্রযোজ্য।`,
      en: `Source discrepancy note: Although a fee schedule entry exists, the platform charge is currently turned off by the owner, so the active billing calculator card total applies.`,
      banglish: `Source conflict note: Service schedule-e fee thakleo platform fee bortomane owner bondho rekhechen — tai billing calculator-er card total projojjo.`,
    };
  }

  return null;
}

/* ------------------------------------------------------------------ */
/* H17 / H19 / H20: Deterministic detectors & varied discovery        */
/* ------------------------------------------------------------------ */

export function isFeeJustificationQuestion(message: string): boolean {
  const m = nfc(message);
  return /(?:ফি|টাকা|চার্জ|খরচ|fee|charge).{0,24}(?:কেন|কী\s*কারণে|ফ্রি\s*না\s*কেন|ফ্রি\s*নয়|keno|why)|(?:why\s*(?:is|do\s*i\s*pay)\s*(?:a\s*)?fee|not\s*free)/i.test(
    m,
  );
}

export function isOfficeHoursOrContactQuestion(message: string): boolean {
  const m = nfc(message);
  return /(?:অফিস|কার্যালয়|office).{0,25}(?:সময়|খোলা|বন্ধ|কয়টা|কবে|ঠিকানা|হটলাইন|ফোন|যোগাযোগ|হোয়াটসঅ্যাপ|hours?|time|open|address|phone|hotline|contact|whatsapp)|হটলাইন|সাপোর্ট\s*(?:নম্বর|ইমেইল|যোগাযোগ)|support\s*(?:contact|phone|email)|hotline/i.test(
    m,
  );
}

export function isBroadServiceDiscovery(message: string): boolean {
  const m = nfc(message);
  return /(?:কী\s*কী|কি\s*কি|কোন\s*কোন|সবগুলো|মোট\s*কয়টি|তালিকা|ki\s*ki|what|which)\s*(?:সেবা|সনদ|সার্টিফিকেট|service|services|certificates|sonod)|(?:একটা|কোনো)\s*সনদ\s*লাগবে|need\s*a\s*certificate/i.test(
    m,
  );
}

export function isPostApplicationContext(message: string): boolean {
  const m = nfc(message);
  return /(?:আমার\s*আবেদন|আবেদনের\s*(?:অবস্থা|স্ট্যাটাস|সংশোধন)|নবায়ন|পুনঃমুদ্রণ|পেমেন্ট\s*স্ট্যাটাস|my\s*application|renewal|reissue|correction|amar\s*abedon)/i.test(
    m,
  );
}

/**
 * H19: Select up to 3 relevant services balanced across categories (never 3 from one family),
 * varied per session seed so repeated discovery questions return fresh options.
 */
export function pickVariedBalancedServices(
  schemas: IndexedServiceSchema[],
  seed: number,
  limit = 3,
): IndexedServiceSchema[] {
  const byCategory = new Map<string, IndexedServiceSchema[]>();
  for (const s of schemas) {
    const arr = byCategory.get(s.category) ?? [];
    arr.push(s);
    byCategory.set(s.category, arr);
  }
  const categories = [...byCategory.keys()];
  const picks: IndexedServiceSchema[] = [];
  if (categories.length === 0) return picks;

  const startCat = Math.abs(seed) % categories.length;
  for (let offset = 0; offset < categories.length && picks.length < limit; offset++) {
    const cat = categories[(startCat + offset) % categories.length];
    const items = byCategory.get(cat)!;
    const item = items[Math.abs(seed + offset) % items.length];
    if (item && !picks.some((p) => p.serviceNo === item.serviceNo)) {
      picks.push(item);
    }
  }
  return picks;
}

/**
 * H13: Clarifying responses may ask at most ONE question.
 */
export function enforceOneQuestionRule(reply: string): string {
  const idx = reply.indexOf("?");
  if (idx < 0) return reply;
  const second = reply.indexOf("?", idx + 1);
  if (second < 0) return reply;
  return reply.slice(0, idx + 1).trim();
}
