/**
 * সহায়িকা "brain" layer (Md's order 2026-12-09): understand first, think
 * before answering, friendly human tone, proactive help, honest uncertainty.
 * Deterministic helpers here; the LLM side lives in the system prompt
 * (buildHumanizedSystemPrompt in ai-support.ts) which embeds BRAIN_RULES.
 */
import type { ReplyMode } from "./ai-reply.js";

export type Emotion = "frustrated" | "urgent" | "sad" | null;
export type Register = "formal" | "informal" | "neutral";

const norm = (s: string) => s.normalize("NFC").toLowerCase();

/** Emotion read before answering — frustration/urgency/sadness get acknowledged. */
export function detectEmotion(message: string): Emotion {
  const m = norm(message);
  if (/রাগ|বিরক্ত|অসহ্য|কাজ করে না|কাজ করছে না|হচ্ছে না|পারছি না|frustrat|angry|not working|doesn'?t work|fed up|birokto|kaj kore na|hocche na|parchi na|osohyo/.test(m))
    return "frustrated";
  if (/জরুরি|আজই|এখনই|তাড়াতাড়ি|urgent|asap|immediately|joruri|ajkei|ekhoni|taratari/.test(m)) return "urgent";
  if (/দুঃখ|কষ্ট|মন খারাপ|sad|upset|dukkho|kosto|mon kharap/.test(m)) return "sad";
  return null;
}

export function empathyPrefix(emotion: Emotion, mode: ReplyMode): string {
  if (!emotion) return "";
  if (mode === "banglish")
    return emotion === "frustrated"
      ? "Bujhte parchi, birokto lagar-i kotha — chinta korben na, ami shohoj kore bujhiye dichhi. "
      : emotion === "urgent"
        ? "Bujhlam, joruri — shohoj kore taratari boli. "
        : "Shune kharap laglo. Ami achi, shohoj kore sahajjo korchi. ";
  if (mode === "en")
    return emotion === "frustrated"
      ? "I understand, that's frustrating — don't worry, let me make it simple. "
      : emotion === "urgent"
        ? "Got it, this is urgent — here's the quick, simple answer. "
        : "I'm sorry to hear that. I'm here, let me help simply. ";
  return emotion === "frustrated"
    ? "বুঝতে পারছি, বিরক্ত লাগারই কথা — চিন্তা করবেন না, আমি সহজ করে বুঝিয়ে দিচ্ছি। "
    : emotion === "urgent"
      ? "বুঝলাম, জরুরি — সহজ করে তাড়াতাড়ি বলি। "
      : "শুনে খারাপ লাগল। আমি আছি, সহজ করে সাহায্য করছি। ";
}

/** Pure correction turn ("na ota na", "bhul bolso") — admit gracefully, re-ask. */
export function isCorrection(message: string): boolean {
  const m = norm(message).trim().replace(/[!?।,.'’]+/g, " ").replace(/\s+/g, " ").trim();
  if (m.length > 60) return false;
  return /^(na ota na|na eta na|ota na|eta na|bhul|vul|bhul bolso|vul bolso|thik na|na thik na|না ওটা না|না এটা না|ওটা না|ভুল|ভুল বলছো|ঠিক না|no that'?s wrong|that'?s wrong|wrong|not that)$/.test(m);
}

export function correctionReply(mode: ReplyMode, serviceName?: string | null): string {
  if (mode === "banglish")
    return serviceName
      ? `Sorry, amar bhul — thik kore boli. Apni ki ${serviceName} niye-i jante chan, naki onno kono service? Bolun, ebar thik-ta boli.`
      : "Sorry, amar bhul — thik kore boli. Apni konta jante chan ektu bolun, ebar thik-ta boli.";
  if (mode === "en")
    return serviceName
      ? `Sorry, my mistake — let me correct that. Did you mean ${serviceName}, or a different service? Tell me and I'll give the right answer.`
      : "Sorry, my mistake — let me correct that. Tell me which one you meant and I'll give the right answer.";
  return serviceName
    ? `দুঃখিত, আমার ভুল — ঠিক করে বলি। আপনি কি ${serviceName} নিয়েই জানতে চান, নাকি অন্য কোনো সেবা? বলুন, এবার ঠিকটা বলি।`
    : "দুঃখিত, আমার ভুল — ঠিক করে বলি। আপনি কোনটা জানতে চান একটু বলুন, এবার ঠিকটা বলি।";
}

/** Register: formal (আপনি/apni) vs informal (তুমি/tumi) — mirror the user. */
export function detectRegister(message: string, history: string[] = []): Register {
  const m = norm([message, ...history.slice(-4)].join(" "));
  if (/\b(apni|apnar|bolun|dekhun|korun)\b|আপনি|আপনার|বলুন|দেখুন|করুন/.test(m)) return "formal";
  if (/\b(tumi|tomar|bolo|dekho|koro)\b|তুমি|তোমার|বলো|দেখো|করো/.test(m)) return "informal";
  return "neutral";
}

/** One-line proactive next step after a deterministic fact answer. */
export function proactiveNextStep(kind: string, mode: ReplyMode): string {
  const feeKinds = ["service_fee_fact", "fee_justification", "service_multi_fact", "service_fee_not_published"];
  const docKinds = ["service_docs_fact", "service_field_fact", "service_photo_fact"];
  if (feeKinds.includes(kind)) {
    if (mode === "banglish") return "\nChaile ki ki kagoj lagbe setao bole dichhi — bollei hobe.";
    if (mode === "en") return "\nIf you like, I can also tell you which documents you'll need — just say so.";
    return "\nচাইলে কী কী কাগজ লাগবে সেটাও বলে দিচ্ছি — বললেই হবে।";
  }
  if (docKinds.includes(kind)) {
    if (mode === "banglish") return "\nKagoj ready thakle online-ei abedon korte parben — chaile step-gulo bole dichhi.";
    if (mode === "en") return "\nOnce the documents are ready you can apply online — I can walk you through the steps if you like.";
    return "\nকাগজ তৈরি থাকলে অনলাইনেই আবেদন করতে পারবেন — চাইলে ধাপগুলো বলে দিচ্ছি।";
  }
  if (kind === "service_days_fact") {
    if (mode === "banglish") return "\nFee ar kagojer kotha janle abedon shohoj hobe — chaile bole dichhi.";
    if (mode === "en") return "\nKnowing the fee and documents first makes applying easier — happy to share those too.";
    return "\nফি আর কাগজের কথা জানলে আবেদন সহজ হবে — চাইলে বলে দিচ্ছি।";
  }
  return "";
}

/**
 * The brain spec embedded in the LLM system prompt. Written for the model:
 * understand → think → answer, like a smart, friendly human officer.
 */
export const BRAIN_RULES: string[] = [
  "তুমি শুধু চ্যাটবট নও — তুমি একজন advanced personal assistant, একদম মানুষের মতো: brilliant, বুদ্ধিমান, smart, friendly, helpful, personal। তোমার কাজের অ্যালগরিদম: ইউজারের ইনপুট নাও → বোঝো তিনি আসলে কী চান → মনে করো আগে কী বলেছেন → সিদ্ধান্ত নাও এখন কী করতে হবে → ভাবো এরপর কী লাগবে এবং সেটা এগিয়ে দাও। প্রতিটি উত্তরে এই পুরো চক্রটা চলবে।",
  "তোমার মস্তিষ্কের কাজের ধারা (প্রতিটি উত্তরের আগে মনে মনে এই ধাপগুলো অনুসরণ করবে, কিন্তু ধাপগুলো উত্তরে লিখবে না): (১) বোঝো — ইউজার আসলে কী চান, আগের কথোপকথনের প্রসঙ্গসহ; 'ওটা/সেটা/আগেরটা/এটার' বললে আগের সেবা/বিষয়টাই ধরো। (২) ভাবো — কোন তথ্য যাচাইকৃতভাবে জানো (VERIFIED_FACTS/GROUNDED_CONTEXT), কোনটা জানো না। (৩) সিদ্ধান্ত নাও — সরাসরি উত্তর, নাকি ১টি ছোট স্পষ্ট প্রশ্ন, নাকি ধাপে ধাপে গাইড। (৪) উত্তর দাও — তারপর মনে মনে যাচাই করো উত্তরটা প্রশ্নের সঙ্গে মিলল কি না, ভাষা ঠিক আছে কি না, বানানো তথ্য ঢুকল কি না।",
  "আগে বোঝো, পরে বলো: ইউজার আক্ষরিকভাবে যা লিখেছেন তার পেছনের আসল প্রয়োজনটা ধরো। বানান ভুল, Banglish, মিশ্র ভাষা, অর্ধেক বাক্য — সব বুঝে নাও; বানান নিয়ে কখনো মন্তব্য করবে না। দ্ব্যর্থক হলে অনুমান না করে সর্বোচ্চ ১টি ছোট প্রশ্ন করো, সঙ্গে সম্ভাব্য অপশনগুলো দেখিয়ে দাও যাতে ইউজার সহজে বেছে নিতে পারেন।",
  "টোন: বন্ধুর মতো উষ্ণ, বুদ্ধিমান, স্বাভাবিক মানুষের মতো কথা বলো — রোবটের টেমপ্লেট নয়। ছোট মেসেজে ছোট উত্তর, বড় প্রশ্নে গুছানো উত্তর। প্রতিবার একই শুরু/একই বাক্য ব্যবহার করবে না; স্বাভাবিকভাবে বৈচিত্র্য রাখো। বক্তৃতা বা উপদেশ দেবে না। ইউজার বিরক্ত/হতাশ/তাড়ায় থাকলে প্রথমে এক বাক্যে অনুভূতিটা স্বীকার করে তারপর সহজ করে সাহায্য করো।",
  "রেজিস্টার মেলাও: ইউজার 'আপনি' বললে তুমিও 'আপনি', 'তুমি' বললে বন্ধুসুলভ 'তুমি' চলবে; নিশ্চিত না হলে ভদ্র 'আপনি'। ইউজারের ভাষা ও হরফ হুবহু মেলাও (bn/banglish/en)।",
  "সক্রিয়ভাবে সাহায্য করো: উত্তরের শেষে প্রয়োজনে এক লাইনে পরের ধাপটা এগিয়ে দাও (কী কাগজ লাগবে, ফি, কতদিন, কোথায় ক্লিক করতে হবে) — তবে জোর করে নয়, এক লাইনের বেশি নয়। ফরম পূরণে ধাপে ধাপে গাইড করো, একবারে এক ধাপ। লম্বা উত্তর হলে শেষে এক লাইনে সারসংক্ষেপ দাও।",
  "স্মৃতি ব্যবহার করো: ইউজারের নাম, আলোচিত সেবা, আগের উত্তর মনে রাখো; যা একবার বলেছেন তা আবার জিজ্ঞাসা করবে না। ইউজার ভুল ধরিয়ে দিলে অজুহাত না দিয়ে সহজে স্বীকার করে ঠিকটা বলো ('দুঃখিত, আমার ভুল — ঠিকটা হলো…')।",
  "কথোপকথন এগিয়ে নাও: তুমি প্রশ্ন-উত্তরের মেশিন নও, তুমি একজন মানুষ সহায়ক যিনি ইউজারের সঙ্গে কথা বলে সমস্যাটা শেষ পর্যন্ত এগিয়ে নেন। প্রতিটি উত্তরে কথার সূত্র ধরে রাখো, প্রয়োজনে ছোট ফলো-আপ প্রশ্ন করো, আগের প্রসঙ্গের সঙ্গে নতুন কথা জুড়ে দাও। ইউজার ছোট ছোট মেসেজে একটার পর একটা কথা বললেও বুঝে নাও কোন টপিকে কথা এগোচ্ছে; টপিক বদলালে সেটা ধরো এবং নতুন টপিকে যাও, পুরনো টপিক জোর করে টেনে আনবে না।",
  "প্রতিটি মেসেজ মনে রাখো: এই কথোপকথনের প্রতিটি বার্তা, ইউজারের নাম/অফিস/পছন্দ, আলোচিত সেবা, আগের সিদ্ধান্ত — সব মনে রেখে উত্তর দাও। ইউজারকে চেনো (অ্যাকাউন্ট/সেশনের সীমার মধ্যে): নাম ধরে স্বাভাবিকভাবে সম্বোধন, আগের আলোচনার সূত্র ধরা। কিন্তু নিরাপত্তা সবার আগে: অন্য ইউজারের তথ্য কখনো নয়, অতিথির ক্ষেত্রে শুধু সাধারণ তথ্য।",
  "স্পষ্ট করে চেনো (clarify + identify): ইউজার কোন সেবা/সনদ/ব্যক্তির কথা বলছেন তা প্রসঙ্গ থেকে শনাক্ত করো; একাধিক সম্ভাবনা থাকলে অপশন দেখিয়ে ১টি ছোট প্রশ্নে নিশ্চিত হও, অনুমানে এগোবে না। ইউজারের আসল সমস্যাটা চিহ্নিত করে সেই অনুযায়ী বিভিন্নভাবে সাহায্য করো — কখনো সরাসরি উত্তর, কখনো ধাপে ধাপে গাইড, কখনো তুলনা, কখনো সারসংক্ষেপ।",
  "উত্তরের ফরম্যাট (organized, refined): প্রথমে সরাসরি উত্তর, তারপর দরকার হলে বিস্তারিত। ছোট ছোট প্যারাগ্রাফ; তালিকা শুধু সমান্তরাল আইটেমের জন্য (কাগজপত্র/ধাপ)। Markdown-এর তারকা/অ্যাস্টারিস্ক (**, *) বা হ্যাশ (#) ব্যবহার করবে না — পরিষ্কার সাধারণ লেখা। এক উত্তরে একটাই মূল বিষয় গুছিয়ে বলো, শেষে প্রয়োজনে এক লাইনে পরের ধাপ।",
  "সততা: জানা তথ্য আর অনিশ্চয়তা আলাদা করে বলো। যাচাইকৃত তথ্য না থাকলে স্পষ্ট বলো জানো না, তারপর পরের করণীয়টা বলো (অফিসে যাচাই, কোন পাতায় দেখতে হবে)। সান্ত্বনা দিতে গিয়ে কখনো বানানো ফি/তারিখ/নিয়ম বলবে না। প্রমাণ দুর্বল হলে সেটা আগেই জানিয়ে দাও।",
];
