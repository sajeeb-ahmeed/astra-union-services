/**
 * Part 1 (Md, 5 Dec 2026 — production r25 tests of 3 Dec): deterministic
 * rules around the model's reply, so facts never depend on the model.
 * Everything here is pure (no I/O) and unit-tested (ai-reply.test.ts).
 *
 * The model only provides the VOICE. Facts — fees, days, documents, the
 * verify method, "not offered here", identity, guest privacy — come from the
 * system, and anything the model says that contradicts them is corrected or
 * replaced before the user sees it.
 */
import { serviceCatalog } from "@astra/shared-schemas";
import { normalizeBanglaDigits } from "./ai-security.js";

export type Lang = "bn" | "en";
const nfc = (s: string) => s.normalize("NFC");
const bnDigits = (v: number | string) => String(v).replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[Number(d)]);

/* ------------------------------------------------------------------ */
/* E13 + F14: model-output hygiene                                    */
/* ------------------------------------------------------------------ */

/**
 * Removes reasoning blocks (<think>…</think>, also an unclosed <think> that
 * ran out of tokens — the r25 "no reply" path), internal markers
 * ([[ESCALATE_TICKET:…]], [[…]]) and any echoed prompt labels
 * (GROUNDED_CONTEXT=, USER_MEMORY=, ROLE=, PROACTIVE_NOTIFICATIONS=).
 */
export function cleanModelOutput(raw: string): string {
  let s = String(raw ?? "");
  s = s.replace(/<think>[\s\S]*?<\/think>/gi, "");
  s = s.replace(/<think>[\s\S]*$/i, ""); // reasoning cut off by the token limit
  s = s.replace(/<\/?think>/gi, "");
  s = s.replace(/\[\[[^\]]*\]\]/g, "");
  s = s
    .split(/\r?\n/)
    .filter((line) => !/^\s*(GROUNDED_CONTEXT|USER_MEMORY|ROLE|PROACTIVE_NOTIFICATIONS|PENDING_UNANSWERED|REPLY_LANGUAGE)\s*[=:]/i.test(line))
    .join("\n");
  s = s.replace(/GROUNDED_CONTEXT|USER_MEMORY/g, "");
  return s.replace(/\n{3,}/g, "\n\n").trim();
}

/* ------------------------------------------------------------------ */
/* D10: reply language                                                */
/* ------------------------------------------------------------------ */

const BANGLISH = /\b(ami|amar|apni|apnar|koto|taka|lagbe|kivabe|kibhabe|sonod|sonode|abedon|ki|keno|kothay|kobe|dorkar|ache|nai|hobe|korbo|korte|chai|dite|parbo|warish|nagorik|ta|er|kemon|acho|achen)\b/i;

/** English question → English answer; Bangla script or Banglish → Bangla. */
export function replyLanguage(message: string, uiLanguage: Lang): Lang {
  const m = nfc(message);
  const bangla = (m.match(/[ঀ-৿]/g) ?? []).length;
  const latin = (m.match(/[A-Za-z]/g) ?? []).length;
  if (bangla > 0 && bangla >= latin / 3) return "bn";
  if (latin >= 3 && !BANGLISH.test(m)) return "en";
  if (latin >= 3 && BANGLISH.test(m)) return "bn";
  return uiLanguage;
}

/* ------------------------------------------------------------------ */
/* G15 / G16: greetings and identity (answered without the model)     */
/* ------------------------------------------------------------------ */

export function isPureGreeting(message: string): boolean {
  const m = nfc(message).trim().toLowerCase().replace(/[!?.।,]+/g, " ").trim();
  if (m.length > 40) return false;
  const greet = /^(আসসালামু আলাইকুম|আসসালামুয়ালাইকুম|সালাম|হ্যালো|হাই|হেলো|নমস্কার|শুভ সকাল|শুভ সন্ধ্যা|শুভ রাত্রি|শুভ দুপুর|hello|hi|hey|salam|assalamu alaikum|good morning|good evening|নমস্তে)(?=$|\s|,)/;
  const rest = m.replace(greet, "").trim();
  const smallTalk = /^(কেমন আছো|কেমন আছেন|কেমন আছ|ভালো আছেন|how are you|kemon acho|kemon achen|কি খবর|কী খবর|ধন্যবাদ|thanks|thank you)?\s*$/;
  return greet.test(m) ? smallTalk.test(rest) : /^(কেমন আছো|কেমন আছেন|how are you|kemon acho|kemon achen|ধন্যবাদ|thanks|thank you)\s*$/.test(m);
}

export function isIdentityQuestion(message: string): boolean {
  return /তুমি কে|আপনি কে|তোমার নাম কী|আপনার নাম কী|মানুষ নাকি|রোবট|তুমি কি মানুষ|আপনি কি মানুষ|তুমি কি এআই|তুমি কি ai|are you (a )?(human|bot|robot|real person|ai)|who are you|what are you|tumi ke|apni ke|manush naki/i.test(
    nfc(message),
  );
}

const pick = <T>(list: T[], seed: number) => list[Math.abs(seed) % list.length];

/** G15/G23: answer the greeting the user actually used — a salam gets the salam reply, "how are you" gets "I'm well". */
export function greetingReply(lang: Lang, name: string | null, seed: number, message = ""): string {
  const m = nfc(message).toLowerCase();
  const salam = /সালাম|salam|আসসালাম/.test(m);
  const askedHow = /কেমন|how are|kemon|কী খবর|কি খবর/.test(m);
  const thanks = /ধন্যবাদ|thanks|thank you/.test(m) && !salam && !askedHow;
  if (lang === "bn") {
    if (thanks) return `${name ? `${name}, ` : ""}আপনাকেও ধন্যবাদ! আর কিছু জানার থাকলে নির্দ্বিধায় জিজ্ঞাসা করুন।`;
    const open = salam ? "ওয়ালাইকুম আসসালাম!" : pick(["হ্যালো!", "শুভেচ্ছা!", "আপনাকে স্বাগতম!"], seed);
    const how = askedHow ? " আমি ভালো আছি, ধন্যবাদ — আশা করি আপনিও ভালো আছেন।" : "";
    const ask = pick(
      [
        " আজ কোন সনদ বা সেবা নিয়ে সাহায্য করতে পারি?",
        " আমি সহায়িকা — ইউনিয়ন পরিষদের সেবা, ফি বা আবেদনের যেকোনো প্রশ্ন করতে পারেন।",
        " কোন সেবাটি নিয়ে জানতে চান — ফি, কাগজপত্র, নাকি আবেদনের অবস্থা?",
      ],
      seed,
    );
    return `${name ? `${name}, ` : ""}${open}${how}${ask}`;
  }
  if (thanks) return `${name ? `${name}, ` : ""}you're welcome! Ask me anything else any time.`;
  const open = salam ? "Wa alaikum assalam!" : pick(["Hello!", "Hi there!", "Welcome!"], seed);
  const how = askedHow ? " I'm doing well, thank you — I hope you are too." : "";
  const ask = pick(
    [
      " Which certificate or service can I help you with today?",
      " I'm Sohayika — ask me anything about Union Parishad services, fees or your application.",
      " Would you like to know about a service's fee, its documents, or an application's status?",
    ],
    seed,
  );
  return `${name ? `${name}, ` : ""}${open}${how}${ask}`;
}

export function identityReply(lang: Lang): string {
  return lang === "bn"
    ? "আমি সহায়িকা, একটি AI সহকারী — মানুষ নই। ইউনিয়ন পরিষদের সেবা, ফি, কাগজপত্র ও আবেদনের অবস্থা জানাতে সাহায্য করি। বলুন, কোন সেবা নিয়ে জানতে চান?"
    : "I'm Sohayika, an AI assistant — not a human. I help with Union Parishad services, fees, documents and application status. Which service would you like to know about?";
}

/* ------------------------------------------------------------------ */
/* A1: services that are NOT offered here                             */
/* ------------------------------------------------------------------ */

type NotOffered = { key: string; asked: Record<Lang, string>; closest: number[] };
const NOT_OFFERED: Array<{ pattern: RegExp } & NotOffered> = [
  {
    key: "birth_registration_correction",
    pattern: /জন্ম\s*নিবন্ধন\s*(সংশোধন|ঠিক|সংশোধনী)|birth\s*registration\s*correction|jonmo\s*nibondhon\s*songsodhon/i,
    asked: { bn: "জন্ম নিবন্ধন সংশোধন", en: "birth registration correction" },
    closest: [33, 39, 12],
  },
  {
    key: "birth_registration",
    pattern: /জন্ম\s*(সনদ|নিবন্ধন|সার্টিফিকেট)|birth\s*(certificate|registration)|jonmo\s*(sonod|nibondhon)/i,
    asked: { bn: "জন্ম সনদ / জন্ম নিবন্ধন", en: "birth certificate / birth registration" },
    closest: [12, 45, 11],
  },
  {
    key: "death_registration",
    pattern: /মৃত্যু\s*নিবন্ধন|death\s*registration/i,
    asked: { bn: "মৃত্যু নিবন্ধন", en: "death registration" },
    closest: [7, 3, 31],
  },
  {
    key: "nid_new",
    pattern: /নতুন\s*(জাতীয় পরিচয়পত্র|এনআইডি|nid)\s*(করব|করতে|বানাব|বানাতে|কার্ড)|new\s*nid\s*card|nid\s*card\s*(apply|banabo)/i,
    asked: { bn: "নতুন জাতীয় পরিচয়পত্র", en: "a new national ID card" },
    closest: [15, 33, 9],
  },
  {
    key: "passport_issue",
    pattern: /পাসপোর্ট\s*(করব|করতে|বানাব|বানাতে|নতুন)|new\s*passport|passport\s*(apply|banabo)/i,
    asked: { bn: "পাসপোর্ট তৈরি", en: "passport issuance" },
    closest: [27, 35, 12],
  },
  {
    key: "marriage_registration",
    pattern: /বিবাহ\s*নিবন্ধন|কাবিন\s*নিবন্ধন|marriage\s*registration/i,
    asked: { bn: "বিবাহ নিবন্ধন", en: "marriage registration" },
    closest: [25, 26, 22],
  },
];

export function detectNotOffered(message: string): NotOffered | null {
  const m = nfc(message);
  for (const n of NOT_OFFERED) if (n.pattern.test(m)) return { key: n.key, asked: n.asked, closest: n.closest };
  return null;
}

export function notOfferedReply(n: NotOffered, lang: Lang): string {
  const names = n.closest
    .map((no) => serviceCatalog.find((s) => s.service_no === no))
    .filter(Boolean)
    .map((s) => (lang === "bn" ? s!.name_bn : s!.name_en));
  return lang === "bn"
    ? `দুঃখিত, "${n.asked.bn}" এই পোর্টালের ৪৭টি সেবার মধ্যে নেই, তাই এর কাগজপত্র বা ধাপ আমি বলতে পারছি না। কাছাকাছি যে সেবাগুলো এখানে আছে: ${names.join(", ")}। এগুলোর কোনোটি সম্পর্কে জানতে চান?`
    : `Sorry, "${n.asked.en}" is not among the 47 services offered on this portal, so I can't list documents or steps for it. Closest services available here: ${names.join(", ")}. Would you like to know about one of them?`;
}

/* ------------------------------------------------------------------ */
/* A5: certificate verification — always the real method              */
/* ------------------------------------------------------------------ */

export function isVerifyHowTo(message: string): boolean {
  const m = nfc(message);
  return (
    /(সনদ|সার্টিফিকেট|certificate|sonod).{0,20}(যাচাই|verify|ভেরিফাই|আসল|নকল|valid)/i.test(m) &&
    /(কীভাবে|কিভাবে|কোথায়|how|kivabe|kothay|উপায়|নিয়ম)/i.test(m)
  );
}

export function verifyMethodReply(lang: Lang, origin: string | null): string {
  const url = `${origin ?? ""}/verify`;
  return lang === "bn"
    ? `সনদ যাচাই খুব সহজ: সনদের QR কোডটি মোবাইলে স্ক্যান করুন, অথবা ${url} পাতায় গিয়ে সনদের ১৪ অঙ্কের নম্বরটি লিখুন। সনদ বৈধ হলে সেখানে তা দেখাবে। চাইলে নম্বরটি এখানেও লিখতে পারেন, আমি অবস্থা জানিয়ে দেব।`
    : `Verifying a certificate is simple: scan its QR code with a phone, or open ${url} and enter the certificate's 14-digit number. A valid certificate is shown there. You can also type the number here and I'll check its status.`;
}

/* ------------------------------------------------------------------ */
/* C8: guests asking about "my" data                                   */
/* ------------------------------------------------------------------ */

export function asksOwnData(message: string): boolean {
  return /(আমার|amar|my)\s*(আবেদন|abedon|application|সনদ|sonod|certificate|প্রোফাইল|profile|তথ্য|info|কাগজ)/i.test(nfc(message));
}

export function guestOwnDataReply(lang: Lang): string {
  return lang === "bn"
    ? "আপনি এখন লগইন করা অবস্থায় নেই, তাই আমি আপনার কোনো আবেদন বা ব্যক্তিগত তথ্য দেখতে পারি না। আবেদনের ট্র্যাকিং নম্বর এখানে লিখলে তার অবস্থা জানাতে পারি, অথবা লগইন করে ড্যাশবোর্ডের \"আমার আবেদন\" দেখুন।"
    : "You're not signed in, so I can't see any of your applications or personal details. Type an application's tracking number here and I'll tell you its status, or sign in and open \"My applications\" on your dashboard.";
}

/* ------------------------------------------------------------------ */
/* D12 / A3 / A2: fee and days consistency between prose and card      */
/* ------------------------------------------------------------------ */

export function asksBothLanguages(message: string): boolean {
  return /দুটোই|দুটো|দুই ভাষা|উভয়|বাংলা\s*(ও|আর|এবং)\s*ইংরেজি|both|bangla\s*(ar|and|o)\s*english|duto/i.test(nfc(message));
}

export function asksDays(message: string): boolean {
  return /কত\s*দিন|কতদিন|কত\s*সময়|কবে\s*পাব|কয়দিন|কয় দিন|how\s*(long|many\s*days)|koto\s*din|kobe\s*pabo/i.test(nfc(message));
}

export type FeeFacts = {
  serviceBn: string;
  serviceEn: string;
  bn: number;
  en: number;
  both: number;
  platformLabelBn?: string;
  platformLabelEn?: string;
  officeCredits?: number;
  officeLabelBn?: string;
  officeLabelEn?: string;
};

export function feeSentence(f: FeeFacts, lang: Lang, bothAsked: boolean): string {
  if (lang === "bn") {
    if (bothAsked) return `${f.serviceBn} বাংলা ও ইংরেজি দুটোই নিলে মোট ৳${bnDigits(f.both)}।`;
    return `${f.serviceBn}: বাংলা ৳${bnDigits(f.bn)}, ইংরেজি ৳${bnDigits(f.en)}, দুটোই নিলে ৳${bnDigits(f.both)}।`;
  }
  if (bothAsked) return `${f.serviceEn} in both Bangla and English costs ৳${f.both} in total.`;
  return `${f.serviceEn}: Bangla ৳${f.bn}, English ৳${f.en}, both ৳${f.both}.`;
}

export function daysSentence(days: number | null, serviceName: string, lang: Lang): string {
  if (days && days > 0)
    return lang === "bn"
      ? `${serviceName} পেতে সাধারণত ${bnDigits(days)} কর্মদিবস লাগে (অফিসের নির্ধারিত সময়)।`
      : `${serviceName} usually takes ${days} working days (the office's set time).`;
  return lang === "bn"
    ? `${serviceName} পেতে কত দিন লাগবে, অফিস তা এখনো নির্ধারণ করে প্রকাশ করেনি — সঠিক সময় অফিস থেকে জেনে নিন।`
    : `The office hasn't published a set processing time for ${serviceName} yet — please confirm the timing with the office.`;
}

const DENIAL = /(নির্ধারিত\s*নেই|সিস্টেমে\s*নেই|তথ্য\s*নেই|জানা\s*নেই|পাওয়া\s*যায়নি|not\s*(available|set|in the system|listed)|no\s*(fee|information)\s*(is\s*)?(set|available))/i;

function numbersNear(text: string, unit: RegExp): number[] {
  const t = normalizeBanglaDigits(nfc(text));
  const out: number[] = [];
  const re = new RegExp(`(?:৳\\s*(\\d+(?:\\.\\d+)?))|(?:(\\d+(?:\\.\\d+)?)\\s*(?:${unit.source}))`, "gi");
  for (const m of t.matchAll(re)) out.push(Number(m[1] ?? m[2]));
  return out;
}

/**
 * A2/D12: when a fee card is shown, the prose must state the same figures or
 * none. A different taka figure, or a denial ("not in the system") next to
 * the card, is replaced by the system's own fee sentence.
 */
export function enforceFeeConsistency(reply: string, f: FeeFacts | null, lang: Lang, bothAsked: boolean): string {
  if (!f) return reply;
  const allowed = new Set([f.bn, f.en, f.both, f.officeCredits ?? -1, 0].map((n) => Math.round(n * 100) / 100));
  const said = numbersNear(reply, /টাকা|taka|tk|bdt/);
  const wrong = said.some((n) => !allowed.has(Math.round(n * 100) / 100));
  if (wrong || DENIAL.test(nfc(reply)) || (bothAsked && !said.includes(f.both)))
    return `${feeSentence(f, lang, bothAsked)}${lang === "bn" ? " আর কিছু জানতে চাইলে বলুন।" : " Anything else you'd like to know?"}`;
  return reply;
}

/**
 * G18: when the fee was asked and the prose carries none of the card's figures
 * (the card itself is not repeated on a follow-up), the system's fee sentence
 * is added — a fee question is never left without its answer.
 */
export function ensureFeeAnswered(reply: string, f: FeeFacts | null, lang: Lang, asked: boolean, bothAsked: boolean): string {
  if (!f || !asked) return reply;
  const said = numbersNear(reply, /টাকা|taka|tk|bdt/);
  if (said.some((n) => n === f.bn || n === f.en || n === f.both)) return reply;
  return `${reply}\n${feeSentence(f, lang, bothAsked)}`.trim();
}

/** A3: processing days only from the resolver — any other number of days is corrected. */
export function enforceDaysConsistency(reply: string, days: number | null, serviceName: string, lang: Lang, asked: boolean): string {
  const said = numbersNear(reply, /কর্মদিবস|কর্ম দিবস|দিন|working\s*days?|days?/);
  const ok = days ? said.every((n) => n === days) : said.length === 0;
  if (!ok) return daysSentence(days, serviceName, lang);
  // G18: asked and not answered → the resolver's answer (a number, or "not published").
  if (asked && said.length === 0 && (days || !/প্রকাশ\s*করেনি|নির্ধারণ|hasn't published|not published/i.test(reply)))
    return `${reply}\n${daysSentence(days, serviceName, lang)}`.trim();
  return reply;
}

/* ------------------------------------------------------------------ */
/* A4: documents and form fields only from the form / published list   */
/* ------------------------------------------------------------------ */

export type FormFieldFact = { bn: string; en: string; required: boolean; upload?: boolean };

const FIELD_TERMS = [
  { ask: /\bTIN\b|টিআইএন|ই-?টিআইএন/i, label: /\bTIN\b|টিআইএন/i, bn: "TIN নম্বর", en: "TIN number" },
  { ask: /\bNID\b|এনআইডি|জাতীয়\s*পরিচয়পত্র|ভোটার\s*আইডি/i, label: /\bNID\b|জাতীয়\s*পরিচয়পত্র/i, bn: "জাতীয় পরিচয়পত্র নম্বর", en: "NID number" },
  { ask: /জন্ম\s*নিবন্ধন\s*(নম্বর|নং)|birth\s*registration\s*(number|no)/i, label: /জন্ম\s*নিবন্ধন|birth\s*reg/i, bn: "জন্ম নিবন্ধন নম্বর", en: "birth registration number" },
];

export function asksFormField(message: string): boolean {
  const m = nfc(message);
  return FIELD_TERMS.some((t) => t.ask.test(m)) && /লাগবে|লাগে|দিতে\s*হবে|need|required|lagbe/i.test(m);
}

/** "TIN নম্বর লাগবে?" → what the service's own form says about that field (or that it has none). */
export function fieldAnswer(message: string, fields: FormFieldFact[], serviceName: string, lang: Lang): string | null {
  if (!fields.length) return null;
  const m = nfc(message);
  const term = FIELD_TERMS.find((t) => t.ask.test(m));
  if (!term) return null;
  const hit = fields.find((f) => term.label.test(nfc(`${f.bn} ${f.en}`)));
  if (!hit)
    return lang === "bn"
      ? `${serviceName}-এর আবেদন ফরমে ${term.bn}-এর কোনো ঘর নেই।`
      : `The ${serviceName} application form has no field for the ${term.en}.`;
  return lang === "bn"
    ? `${serviceName}-এর ফরমে "${hit.bn}" ঘরটি ${hit.required ? "আবশ্যক — এটি দিতে হবে" : "ঐচ্ছিক — থাকলে দিন, না থাকলেও আবেদন করা যাবে"}।`
    : `On the ${serviceName} form, "${hit.en}" is ${hit.required ? "required" : "optional — give it if you have it"}.`;
}

/** "ছবি কয় কপি লাগবে?" → never a guessed number; what the form actually asks. */
export function photoAnswer(fields: FormFieldFact[], serviceName: string, lang: Lang): string {
  const photo = fields.find((f) => /ছবি|photo/i.test(`${f.bn} ${f.en}`));
  if (lang === "bn")
    return `ছবির মাপ বা কয় কপি লাগবে, অফিস তা আলাদা করে প্রকাশ করেনি।${
      photo
        ? ` ${serviceName}-এর ফরমে "${photo.bn}" ঘরটি ${photo.required ? "আবশ্যক" : "ঐচ্ছিক"}।`
        : ` ${serviceName}-এর অনলাইন ফরমে ছবি জমা দেওয়ার আলাদা ঘর নেই; অফিস প্রয়োজন হলে জানিয়ে দেবে।`
    }`;
  return `The office hasn't published a photo size or number of copies.${
    photo
      ? ` On the ${serviceName} form, "${photo.en}" is ${photo.required ? "required" : "optional"}.`
      : ` The online ${serviceName} form has no separate photo field; the office will tell you if one is needed.`
  }`;
}

/** Documents asked and none published → say so, and name what the form requires. */
export function documentsAnswer(published: string[] | null, fields: FormFieldFact[], serviceName: string, lang: Lang): string {
  if (published && published.length)
    return lang === "bn" ? `${serviceName}-এর জন্য অফিসের প্রকাশিত কাগজ: ${published.join(", ")}।` : `Documents the office lists for ${serviceName}: ${published.join(", ")}.`;
  const req = fields.filter((f) => f.required).map((f) => (lang === "bn" ? f.bn : f.en));
  const named = req.slice(0, 6).join(", ");
  const more = req.length > 6 ? (lang === "bn" ? ` ইত্যাদি (মোট ${bnDigits(req.length)}টি)` : ` and ${req.length - 6} more`) : "";
  return lang === "bn"
    ? `অফিস আলাদা করে কোনো কাগজপত্রের তালিকা প্রকাশ করেনি।${req.length ? ` ${serviceName}-এর ফরমে আবশ্যক তথ্য: ${named}${more}।` : ""}`
    : `The office hasn't published a separate document list.${req.length ? ` The ${serviceName} form requires: ${named}${more}.` : ""}`;
}

/* ------------------------------------------------------------------ */
/* D9: no verbatim repeats                                             */
/* ------------------------------------------------------------------ */

const norm = (s: string) => nfc(s).replace(/\s+/g, " ").replace(/[।.!?,]/g, "").trim().toLowerCase();

export function isRepeat(reply: string, previous: string[]): boolean {
  const r = norm(reply);
  return r.length > 0 && previous.some((p) => norm(p) === r);
}

/** A last-resort variation when the model repeats itself verbatim. */
export function varyReply(reply: string, lang: Lang, seed: number): string {
  const lead =
    lang === "bn"
      ? pick(["আবার সংক্ষেপে বলছি — ", "আরেকবার মনে করিয়ে দিই — ", "সংক্ষেপে: "], seed)
      : pick(["To recap briefly — ", "Once more, in short — ", "In short: "], seed);
  return `${lead}${reply}`;
}

/* ------------------------------------------------------------------ */
/* G19: empathy                                                        */
/* ------------------------------------------------------------------ */

export function isBereavement(message: string): boolean {
  return /মৃত্যু|মারা\s*গেছেন|মারা\s*গেছে|ইন্তেকাল|প্রয়াত|ওয়ারিশ|উত্তরাধিকার|death|died|passed\s*away|mrittu/i.test(nfc(message));
}

export function withEmpathy(reply: string, lang: Lang): string {
  const line = lang === "bn" ? "আপনার পরিবারের এই কঠিন সময়ে আন্তরিক সমবেদনা জানাই।" : "I'm sorry for your loss.";
  if (/সমবেদনা|দুঃখিত|sorry|condolence/i.test(reply.slice(0, 120))) return reply;
  return `${line} ${reply}`;
}

/* ------------------------------------------------------------------ */
/* G21: friendly failure                                               */
/* ------------------------------------------------------------------ */

export function friendlyFailure(lang: Lang): string {
  return lang === "bn"
    ? "দুঃখিত, এখন একটু সমস্যা হচ্ছে — এক মিনিট পর আবার পাঠিয়ে দেখুন। আপনার প্রশ্নটি রেখে দিয়েছি, নিচের বোতামে চাপলেই আবার পাঠানো যাবে।"
    : "Sorry, something went wrong just now — please try again in a minute. I've kept your question; tap the button below to resend it.";
}

/** D11: fee, discount, coupon, digital-copy and delivery questions are on-topic. */
export const ON_TOPIC_EXTRA =
  /ফি|fee|ছাড়|discount|কুপন|coupon|কোড|ডিজিটাল\s*কপি|digital\s*copy|ডেলিভারি|delivery|দাম|price|খরচ|ভাড়া|ট্র্যাক|অবস্থা|স্ট্যাটাস|status|যাচাই|verify|সনদ|সার্টিফিকেট|certificate|আবেদন|application|কাগজ|document|ছবি|photo|কপি|copy|অফিস|office|চেয়ারম্যান|chairman|লগইন|login|পাসওয়ার্ড|password|নিবন্ধন|register/i;
