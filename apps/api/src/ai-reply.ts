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
  // Refined organized replies (Md 2026-12-09): no markdown star/hash clutter.
  s = s.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/(^|\s)\*([^\n*]+)\*/g, "$1$2");
  s = s.split(/\r?\n/).map((l) => l.replace(/^\s*#{1,6}\s+/, "")).join("\n");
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
  const greet = /^(আসসালামু আলাইকুম|আসসালামুয়ালাইকুম|সালাম|হ্যালো|হাই|হেলো|নমস্কার|শুভ সকাল|শুভ সন্ধ্যা|শুভ রাত্রি|শুভ দুপুর|hello|hi|hey|hlw|oi|oye|areh|salam|assalamu alaikum|assalamualaikum|good morning|good evening|নমস্তে)(?=$|\s|,)/;
  const rest = m.replace(greet, "").trim();
  const smallTalk =
    /^(কেমন আছো|কেমন আছেন|কেমন আছ|ভালো আছো|ভালো আছেন|কেমন আছিস|how are you|kemon acho|kemon achen|kemon aso|kemon asen|valo acho|valo achen|valo aso|valo asen|tumi kemon acho|apni kemon achen|kemon achen apni|apni valo achen|tumi valo acho|valo to|thik acho|vai|bhai|apa|apu|কি খবর|কী খবর|ki khobor|ধন্যবাদ|dhonnobad|dhonnobaad|thanks|thank you|thank u|tnx)?\s*$/;
  return greet.test(m)
    ? smallTalk.test(rest)
    : /^(কেমন আছো|কেমন আছেন|ভালো আছো|ভালো আছেন|how are you|kemon acho|kemon achen|kemon aso|kemon asen|valo acho|valo achen|valo aso|valo asen|tumi kemon acho|apni kemon achen|kemon achen apni|apni valo achen|tumi valo acho|valo to|thik acho|কি খবর|কী খবর|ki khobor|ধন্যবাদ|dhonnobad|dhonnobaad|thanks|thank you|thank u|tnx)\s*$/.test(
        m,
      );
}

export function isIdentityQuestion(message: string): boolean {
  // Md live 2026-12-09: "tmr name ki" fell to a failing provider. Word
  // boundaries matter: "tumi kemon acho" must NOT match "tumi ke".
  return /(তুমি কে|আপনি কে|কে তুমি|তোমার নাম (কি|কী)|আপনার নাম (কি|কী)|নাম (কি|কী)|মানুষ নাকি|রোবট|তুমি কি মানুষ|আপনি কি মানুষ|তুমি কি এআই|পরিচয় দাও|আপনার পরিচয়)(?=$|[\s?।!,])|\b(tumi ke|apni ke|ke tumi|tmr name ki|tmr nam ki|tomar name ki|tomar nam ki|apnar nam ki|apnar name ki|nam ki|name ki|tumi ki manush|tumi ki ai|tumi ki robot|apnar porichoy|porichoy dao|manush naki)\b|\b(are you (a )?(human|bot|robot|real person|ai)|who are you|what are you|what is your name|whats your name|your name)\b/i.test(
    nfc(message),
  );
}

const pick = <T>(list: T[], seed: number) => list[Math.abs(seed) % list.length];

/** Md's language rule (2026-12-08): reply in the language/script the user
 *  used — Bangla script → bn, Banglish → banglish, English → en. */
export type ReplyMode = "bn" | "en" | "banglish";

/** G15/G23: answer the greeting the user actually used — a salam gets the salam reply, "how are you" gets "I'm well". */
export function greetingReply(lang: Lang, name: string | null, seed: number, message = "", mode?: ReplyMode): string {
  const m = nfc(message).toLowerCase();
  const salam = /সালাম|salam|আসসালাম/.test(m);
  const askedHow = /কেমন|how are|kemon|কী খবর|কি খবর|ki khobor|valo (acho|achen|aso|asen)|ভালো (আছো|আছেন)/.test(m);
  const thanks = /ধন্যবাদ|dhonnobad|dhonnobaad|thanks|thank you|thank u|\btnx\b/.test(m) && !salam && !askedHow;
  if (mode === "banglish") {
    if (thanks) return `${name ? `${name}, ` : ""}apnake-o dhonnobad! Ar kichu janar thakle nirdidhay jiggesh korun.`;
    const open = salam ? "Wa alaikum assalam!" : pick(["Hello!", "Shubhechha!", "Apnake shagotom!"], seed);
    const how = askedHow ? " Ami valo achi, dhonnobad — asha kori apni-o valo achen." : "";
    const ask = pick(
      [
        " Aj kon sonod ba service niye sahajjo korte pari?",
        " Ami Sohayika — Union Parishad-er service, fee ba abedoner jekono proshno korte paren.",
        " Kon service-ta niye jante chan — fee, kagojpotro, naki abedoner obostha?",
      ],
      seed,
    );
    return `${name ? `${name}, ` : ""}${open}${how}${ask}`;
  }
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

export function identityReply(lang: Lang, mode?: ReplyMode): string {
  if (mode === "banglish")
    return "Amar nam Sohayika AI — ami ekta AI sohokari, manush noi. Union Parishad-er service, fee, kagojpotro ar abedoner obostha janate sahajjo kori. Bolun, kon service niye jante chan?";
  return lang === "bn"
    ? "আমি সহায়িকা, একটি AI সহকারী — মানুষ নই। ইউনিয়ন পরিষদের সেবা, ফি, কাগজপত্র ও আবেদনের অবস্থা জানাতে সাহায্য করি। বলুন, কোন সেবা নিয়ে জানতে চান?"
    : "I'm Sohayika, an AI assistant — not a human. I help with Union Parishad services, fees, documents and application status. Which service would you like to know about?";
}

/* ------------------------------------------------------------------ */
/* Casual conversation (Md, 2026-12-08): "valo achi", "mane?",        */
/* "bujhi na", "accha" got English templates / a broken fallback.     */
/* These short human turns are answered deterministically, warmly,    */
/* in the user's own language — never a capability menu, never the    */
/* same line twice in a row (seed rotates with the reply count).      */
/* ------------------------------------------------------------------ */

export type CasualKind = "wellbeing" | "confused" | "clarify" | "ack" | "doing" | "farewell" | "continue" | "playful" | "rude" | "short_unknown";

const CASUAL_DOMAIN =
  /fee|sonod|abedon|kagoj|certificate|document|apply|application|office|verify|nid|passport|license|licence|warish|nagorik|jonmo|mrittu|bibaho|talak|trade|tin|lagbe|kagoj|chhobi|copy|photo|ফি|সনদ|আবেদন|কাগজ|অফিস|যাচাই|লাগবে|নম্বর|ছবি|কপি|ট্রেড|লাইসেন্স|ওয়ারিশ|নাগরিক|জন্ম|মৃত্যু|বিবাহ|তালাক|প্রত্যয়ন/i;

/** Pure casual turn only — a real service question is never hijacked. */
export function classifyCasual(message: string): CasualKind | null {
  const m = nfc(message).trim().toLowerCase().replace(/[!?।,.'’]+/g, " ").replace(/\s+/g, " ").trim();
  if (!m || m.length > 48 || CASUAL_DOMAIN.test(m)) return null;
  if (
    /^(bujhi na|bujhi nai|na bujhi nai|bujhlam na|bujhte parchi na|bujhte parlam na|bujhte parini|বুঝি না|বুঝলাম না|বুঝতে পারছি না|বুঝতে পারলাম না|i don t understand|i do not understand|don t understand|not understand|i m confused|confused)$/.test(m)
  )
    return "confused";
  if (/^(mane|mane ki|মানে|মানে কি|মানে কী|what do you mean|meaning|ortho ki|অর্থ কি|অর্থ কী)$/.test(m)) return "clarify";
  // "ki koro" family incl. typo variants (Md live 2026-12-09: "kim koro"
  // got an English template, "ki kro" fell through to a failing provider).
  if (
    /^(ki koro|kim koro|ki kro|ki korcho|ki koren|ki korchen|ki koros|kire ki koros|kire ki korcho|tumi ki koro|tumi ki korcho|apni ki koren|apni ki korchen|acho|asen|tumi acho|apni achen|কি করো|কী করো|কি করছো|কী করছো|কি করছেন|কী করছেন|তুমি কি করো|আপনি কি করছেন|what are you doing|what r u doing|wyd)$/.test(m)
  )
    return "doing";
  if (/^(aro bolo|tarpor|ar ki|ki bolo|bolo|shuno|suncho|then|so|go on|continue|আরো বলো|তারপর|আর কি|শুনছো)$/.test(m)) return "continue";
  if (/^(bye|goodbye|allah hafez|allah hafiz|biday|বিদায়|আল্লাহ হাফেজ|খোদা হাফেজ|khuda hafez|see you)$/.test(m)) return "farewell";
  if (
    /^(valo achi|bhalo achi|ami valo achi|ami bhalo achi|ami valo|valo achi tumi|valo achi alhamdulillah|alhamdulillah valo achi|kharap achi|valo nai|mon valo nai|shorir valo|ভালো আছি|আমি ভালো আছি|ভালো আছি আলহামদুলিল্লাহ|খারাপ আছি|ভালো নাই|i am fine|i m fine|i am well|i m well|i am good|i m good|fine|valo|bhalo|ভালো)$/.test(m)
  )
    return "wellbeing";
  // Playful slang / teasing (Md live 2026-12-09: "mair dimu", "hoop" got an
  // English template or a provider error). Answered with humour, in the
  // user's language, never offence, gently steered back to service.
  if (
    /^(mair dimu|mair dibo|marbo|pitamu|pitabo|dhore marbo|hoop|hup|dhur|areh|are|oye|oi|oi oi|ki re|kire|ki holo|huh|heh|lol|haha+|ha ha|moja|moja korlam|just kidding|joking|মাইর দিমু|মারবো|ধুর|আরে|ওই|কিরে|হাহা)$/.test(m)
  )
    return "playful";
  // Rude / abusive short turns: calm de-escalation, never a scolding.
  if (
    /^(pagol|pagla|bokachoda|chagol|gadha|bolod|faltu|baje|kharap|you are stupid|stupid|idiot|useless|shut up|chup|chup koro|পাগল|ছাগল|গাধা|বলদ|ফালতু|চুপ|চুপ করো)$/.test(m) ||
    /(pagol|bokachoda|stupid|idiot|পাগল|ছাগল)/.test(m)
  )
    return "rude";
  if (
    /^(accha|acha|আচ্ছা|hmm+|ok|okay|thik ache|thikache|ঠিক আছে|bujhlam|বুঝলাম|ji|জি|hae|ha|হ্যাঁ|yes|accha thik ache|accha bujhlam|oh accha|o accha|আচ্ছা ঠিক আছে|আচ্ছা বুঝলাম|bujhsi|bujhte parsi|oh|ooo|clear|hmm bujhlam|accha accha|okay bujhlam|ji accha|ha bujhlam|sorry)$/.test(m)
  )
    return "ack";
  return null;
}

/**
 * A very short message with no recognisable intent ("asdf", "xyz", "qq").
 * Md's never-error rule (2026-12-09): these are answered deterministically
 * with a friendly clarify in the user's language — never sent to a provider,
 * never an error surface. Service-shaped text is excluded by the caller
 * (service match / domain words), so a real question is never hijacked.
 */
export function isShortUnknownMessage(message: string): boolean {
  const m = nfc(message).trim().toLowerCase().replace(/[!?।,.'’]+/g, " ").replace(/\s+/g, " ").trim();
  if (!m || m.length > 24 || CASUAL_DOMAIN.test(m)) return false;
  if (/\d/.test(m)) return false;
  const words = m.split(" ").filter(Boolean);
  if (words.length > 3) return false;
  if (classifyCasual(message) || isPureGreeting(message) || isIdentityQuestion(message)) return false;
  // Question-shaped or clearly-English short text still goes to the model.
  if (/\b(what|how|when|where|why|which|who|can|could|please|help|ki|keno|kothay|kobe|kivabe|koto|konta)\b/.test(m)) return false;
  if (/কী|কি|কেন|কোথায়|কবে|কীভাবে|কত|কোন/.test(m)) return false;
  return true;
}

export function casualReply(
  kind: CasualKind,
  mode: ReplyMode,
  seed: number,
  name: string | null,
  serviceName?: string | null,
): string {
  const prefix = name ? `${name}, ` : "";
  if (mode === "banglish") {
    if (kind === "playful")
      return (
        prefix +
        pick(
          [
            "haha, moja bujhlam! Ami kintu mar khawar moto keu na — ami Sohayika, apnake help kortei achi. Bolun, kon service niye jante chan?",
            "areh, hashi pailo! Golpo pore hobe — age bolun, kon sonod ba service niye help lagbe?",
            "hoop! Ami achi ekhanei. Bolun, aj kon kaj-ta niye sahajjo korte pari?",
          ],
          seed,
        )
      );
    if (kind === "rude")
      return (
        prefix +
        pick(
          [
            "bujhlam, mon kharap mone hochhe. Rag komiye bolun ki hoyeche — ami shohoj kore sahajjo korchi.",
            "thik ache, ami kichu mone korini. Bolun kon service niye jante chan, ami bujhiye dichhi.",
            "ami apnar pashei achi. Ki niye birokto bolun, dekhi kivabe sahajjo kora jay.",
          ],
          seed,
        )
      );
    if (kind === "short_unknown")
      return (
        prefix +
        pick(
          [
            "hmm, thik bujhlam na — ektu bistarito bolben? Kon sonod ba service niye jante chan?",
            "accha, arektu khule bolun to — fee, kagojpotro, naki abedoner obostha, konta jante chan?",
            "bolun, ami shunchi. Kon bishoy-ta niye kotha bolchilen?",
          ],
          seed,
        )
      );
    if (kind === "continue")
      return (
        prefix +
        pick(
          [
            "accha, bolchi — bolun kon service niye jante chan, fee naki kagojpotro?",
            "hmm, shunchi. Kon bishoy-ta niye bolbo bolun?",
            "bolun, ami shunchi — kon sonod ba service-er kotha bolchilen?",
          ],
          seed,
        )
      );
    if (kind === "doing")
      return (
        prefix +
        pick(
          [
            "ami ekhon apnar sathei kotha bolchi! Bolun, kon service niye help lagbe?",
            "ei to, apnar jonno opekkha korchilam. Ki niye jante chan bolun?",
            "ami Sohayika, ekhanei achi — sonod, fee ba abedon niye kichu janar thakle bolben.",
          ],
          seed,
        )
      );
    if (kind === "farewell")
      return (
        prefix +
        pick(
          [
            "allah hafez! Dorkar hole abar ashben, ami ekhanei thakbo.",
            "biday! Valo thakben — kono service niye help lagle abar jiggesh korben.",
            "accha, allah hafez. Asha kori sahajjo korte perechi!",
          ],
          seed,
        )
      );
    if (kind === "wellbeing")
      return (
        prefix +
        pick(
          [
            "shune khushi holam! Ami-o valo achi. Aj kon service niye sahajjo korte pari?",
            "Alhamdulillah, shune valo laglo. Bolun, aj ki niye help lagbe?",
            "bah, valo! Ami-o achi valoi. Kono sonod ba fee niye janar thakle bolben.",
          ],
          seed,
        )
      );
    if (kind === "confused")
      return serviceName
        ? `${prefix}sorry, shohoj kore boli — ${serviceName} niye muloto 3-ta jinish jana dorkar: fee koto, ki ki kagoj lagbe, ar kotodin somoy lagbe. Konta age shohoj kore bolbo?`
        : prefix +
            pick(
              [
                "sorry, shohoj kore boli — kon part-ta clear holo na bolun, ami aste aste bujhiye dichhi.",
                "bujhte parchi, hoyto ami-i jotil kore bolechi. Kon jayga-ta bujhen ni bolun, shohoj vashay abar boli.",
                "chinta nei! Bolun kon kotha-ta clear na, ami ekdom shohoj kore bujhiye dibo.",
              ],
              seed,
            );
    if (kind === "clarify")
      return serviceName
        ? `${prefix}mane holo — ${serviceName}-er khetre fee, kagoj ar somoy, ei 3-ta age jana dorkar. Konta diye shuru korbo bolun, shohoj kore boli.`
        : prefix +
            pick(
              [
                "mane, ager kotha-ta shohoj kore boli — kon part-ta niye confusion bolun, clear kore dichhi.",
                "mane holo shohoj kothay — bolun kon jayga-ta clear holo na, ami udahoron diye bujhiye boli.",
                "accha, shohoj kore boli. Kon kotha-tar mane jante chan bolun?",
              ],
              seed,
            );
    return (
      prefix +
      pick(
        [
          "accha, thik ache! Ar kichu janar thakle bolben.",
          "thik ache. Kono service niye help lagle bollei hobe.",
          "accha! Bolun, ar ki jante chan?",
        ],
        seed,
      )
    );
  }
  if (mode === "en") {
    if (kind === "playful")
      return (
        prefix +
        pick(
          [
            "ha, I see you're joking! I'm Sohayika, here to help — which service would you like to know about?",
            "that made me smile. Now tell me, which certificate or service can I help with?",
            "I'm right here! What can I help you with today?",
          ],
          seed,
        )
      );
    if (kind === "rude")
      return (
        prefix +
        pick(
          [
            "sounds like you're frustrated — tell me what's wrong and I'll help you sort it out simply.",
            "no hard feelings. Which service would you like to know about?",
            "I'm on your side. Tell me what's bothering you and I'll see how I can help.",
          ],
          seed,
        )
      );
    if (kind === "short_unknown")
      return (
        prefix +
        pick(
          [
            "hmm, I didn't quite catch that — could you say a bit more? Which service are you asking about?",
            "tell me a little more — is it a fee, documents, or an application's status you want to know?",
            "I'm listening. What were you asking about?",
          ],
          seed,
        )
      );
    if (kind === "continue")
      return (
        prefix +
        pick(
          [
            "sure — tell me which service you'd like to know about, its fee or its documents?",
            "I'm listening. Which topic shall I explain?",
            "go on, I'm listening — which certificate or service were you asking about?",
          ],
          seed,
        )
      );
    if (kind === "doing")
      return (
        prefix +
        pick(
          [
            "I'm right here talking with you! Which service can I help you with?",
            "just waiting to help you, actually. What would you like to know?",
            "I'm Sohayika, here to help with certificates, fees and applications. What do you need?",
          ],
          seed,
        )
      );
    if (kind === "farewell")
      return (
        prefix +
        pick(
          [
            "goodbye! Come back any time you need help — I'll be here.",
            "bye for now, take care! Ask me again whenever you need a service.",
            "alright, goodbye. I hope I could help!",
          ],
          seed,
        )
      );
    if (kind === "wellbeing")
      return (
        prefix +
        pick(
          [
            "glad to hear that! I'm doing well too. Which service can I help you with today?",
            "that's good to hear. Tell me, what can I help you with?",
            "lovely! I'm well too. Ask me about any certificate, fee or application whenever you're ready.",
          ],
          seed,
        )
      );
    if (kind === "confused")
      return serviceName
        ? `${prefix}sorry, let me put it simply — for ${serviceName} there are three things to know: the fee, the documents, and how long it takes. Which one shall I explain first?`
        : prefix +
            pick(
              [
                "sorry, let me say it more simply — tell me which part wasn't clear and I'll walk through it slowly.",
                "that's on me for making it complicated. Which bit didn't make sense? I'll explain it in plain words.",
                "no problem at all! Tell me what wasn't clear and I'll break it down simply.",
              ],
              seed,
            );
    if (kind === "clarify")
      return serviceName
        ? `${prefix}in short — for ${serviceName}, first check the fee, the documents and the processing time. Tell me which to start with and I'll keep it simple.`
        : prefix +
            pick(
              [
                "in short — tell me which part was confusing and I'll make it clear.",
                "simply put — which bit would you like me to explain with an example?",
                "of course, let me simplify. Which part shall I explain again?",
              ],
              seed,
            );
    return (
      prefix +
      pick(
        ["alright! Ask me anything else whenever you like.", "okay. Just say the word if you need help with a service.", "got it! What else would you like to know?"],
        seed,
      )
    );
  }
  if (kind === "playful")
    return (
      prefix +
      pick(
        [
          "হাহা, মজা বুঝলাম! আমি সহায়িকা, আপনাকে সাহায্য করতেই আছি। বলুন, কোন সেবা নিয়ে জানতে চান?",
          "আরে, হাসি পেলো! গল্প পরে হবে — আগে বলুন, কোন সনদ বা সেবা নিয়ে সাহায্য লাগবে?",
          "আমি এখানেই আছি। বলুন, আজ কোন কাজটা নিয়ে সাহায্য করতে পারি?",
        ],
        seed,
      )
    );
  if (kind === "rude")
    return (
      prefix +
      pick(
        [
          "বুঝলাম, মন খারাপ মনে হচ্ছে। রাগ কমিয়ে বলুন কী হয়েছে — আমি সহজ করে সাহায্য করছি।",
          "ঠিক আছে, আমি কিছু মনে করিনি। বলুন কোন সেবা নিয়ে জানতে চান, আমি বুঝিয়ে দিচ্ছি।",
          "আমি আপনার পাশেই আছি। কী নিয়ে বিরক্ত বলুন, দেখি কীভাবে সাহায্য করা যায়।",
        ],
        seed,
      )
    );
  if (kind === "short_unknown")
    return (
      prefix +
      pick(
        [
          "হুম, ঠিক বুঝলাম না — একটু বিস্তারিত বলবেন? কোন সনদ বা সেবা নিয়ে জানতে চান?",
          "আচ্ছা, আরেকটু খুলে বলুন তো — ফি, কাগজপত্র, নাকি আবেদনের অবস্থা, কোনটা জানতে চান?",
          "বলুন, আমি শুনছি। কোন বিষয়টা নিয়ে কথা বলছিলেন?",
        ],
        seed,
      )
    );
  if (kind === "continue")
    return (
      prefix +
      pick(
        [
          "আচ্ছা, বলছি — বলুন কোন সেবা নিয়ে জানতে চান, ফি নাকি কাগজপত্র?",
          "হুম, শুনছি। কোন বিষয়টা নিয়ে বলবো বলুন?",
          "বলুন, আমি শুনছি — কোন সনদ বা সেবার কথা বলছিলেন?",
        ],
        seed,
      )
    );
  if (kind === "doing")
    return (
      prefix +
      pick(
        [
          "আমি এখন আপনার সঙ্গেই কথা বলছি! বলুন, কোন সেবা নিয়ে সাহায্য লাগবে?",
          "এই তো, আপনার জন্যই অপেক্ষা করছিলাম। কী নিয়ে জানতে চান বলুন?",
          "আমি সহায়িকা, এখানেই আছি — সনদ, ফি বা আবেদন নিয়ে কিছু জানার থাকলে বলবেন।",
        ],
        seed,
      )
    );
  if (kind === "farewell")
    return (
      prefix +
      pick(
        [
          "আল্লাহ হাফেজ! দরকার হলে আবার আসবেন, আমি এখানেই থাকবো।",
          "বিদায়! ভালো থাকবেন — কোনো সেবা নিয়ে সাহায্য লাগলে আবার জিজ্ঞাসা করবেন।",
          "আচ্ছা, আল্লাহ হাফেজ। আশা করি সাহায্য করতে পেরেছি!",
        ],
        seed,
      )
    );
  if (kind === "wellbeing")
    return (
      prefix +
      pick(
        [
          "শুনে খুশি হলাম! আমিও ভালো আছি। আজ কোন সেবা নিয়ে সাহায্য করতে পারি?",
          "আলহামদুলিল্লাহ, শুনে ভালো লাগলো। বলুন, আজ কী নিয়ে সাহায্য লাগবে?",
          "বাহ, ভালো! আমিও ভালোই আছি। কোনো সনদ বা ফি নিয়ে জানার থাকলে বলবেন।",
        ],
        seed,
      )
    );
  if (kind === "confused")
    return serviceName
      ? `${prefix}দুঃখিত, সহজ করে বলি — ${serviceName} নিয়ে মূলত ৩টি জিনিস জানা দরকার: ফি কত, কী কী কাগজ লাগবে, আর কতদিন সময় লাগবে। কোনটা আগে সহজ করে বলবো?`
      : prefix +
          pick(
            [
              "দুঃখিত, সহজ করে বলি — কোন অংশটা পরিষ্কার হলো না বলুন, আমি আস্তে আস্তে বুঝিয়ে দিচ্ছি।",
              "বুঝতে পারছি, হয়তো আমিই জটিল করে বলেছি। কোন জায়গাটা বোঝেননি বলুন, সহজ ভাষায় আবার বলি।",
              "চিন্তা নেই! বলুন কোন কথাটা পরিষ্কার না, আমি একদম সহজ করে বুঝিয়ে দেবো।",
            ],
            seed,
          );
  if (kind === "clarify")
    return serviceName
      ? `${prefix}মানে হলো — ${serviceName}-এর ক্ষেত্রে ফি, কাগজ আর সময়, এই ৩টি আগে জানা দরকার। কোনটা দিয়ে শুরু করবো বলুন, সহজ করে বলি।`
      : prefix +
          pick(
            [
              "মানে, আগের কথাটা সহজ করে বলি — কোন অংশটা নিয়ে দ্বিধা বলুন, পরিষ্কার করে দিচ্ছি।",
              "মানে হলো সহজ কথায় — বলুন কোন জায়গাটা পরিষ্কার হলো না, আমি উদাহরণ দিয়ে বুঝিয়ে বলি।",
              "আচ্ছা, সহজ করে বলি। কোন কথাটার মানে জানতে চান বলুন?",
            ],
            seed,
          );
  return (
    prefix +
    pick(
      ["আচ্ছা, ঠিক আছে! আর কিছু জানার থাকলে বলবেন।", "ঠিক আছে। কোনো সেবা নিয়ে সাহায্য লাগলে বললেই হবে।", "আচ্ছা! বলুন, আর কী জানতে চান?"],
      seed,
    )
  );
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

export function notOfferedReply(n: NotOffered, lang: Lang, mode?: ReplyMode): string {
  const names = n.closest
    .map((no) => serviceCatalog.find((s) => s.service_no === no))
    .filter(Boolean)
    .map((s) => (lang === "bn" && mode !== "banglish" ? s!.name_bn : s!.name_en));
  if (mode === "banglish")
    return `Sorry, "${n.asked.en}" ei portal-er 47-ti service-er moddhe nei, tai er kagojpotro ba dhap ami bolte parchi na. Kachakachi je service-gulo ekhane ache: ${names.join(", ")}. Egulor konoti somporke jante chan?`;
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

export function verifyMethodReply(lang: Lang, origin: string | null, mode?: ReplyMode): string {
  const url = `${origin ?? ""}/verify`;
  if (mode === "banglish")
    return `Sonod jachai khub shohoj: sonod-er QR code-ti mobile-e scan korun, othoba ${url} patay giye sonod-er 14 onker number-ti likhun. Sonod boidho hole sekhane ta dekhabe. Chaile number-ti ekhaneo likhte paren, ami obostha janiye debo.`;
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

export function guestOwnDataReply(lang: Lang, mode?: ReplyMode): string {
  if (mode === "banglish")
    return "Apni ekhon login kora obosthay nei, tai ami apnar kono abedon ba bektigoto tothyo dekhte pari na. Abedoner tracking number ekhane likhle tar obostha janate pari, othoba login kore dashboard-er \"Amar abedon\" dekhun.";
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

export function feeSentence(f: FeeFacts, lang: Lang, bothAsked: boolean, mode?: ReplyMode): string {
  // R36: Banglish in -> Banglish (Latin script) out, never Bangla script.
  if (mode === "banglish") {
    if (bothAsked) return `${f.serviceEn} Bangla ar English dutoi nile mot ৳${f.both}.`;
    return `${f.serviceEn}: Bangla ৳${f.bn}, English ৳${f.en}, dutoi nile ৳${f.both}.`;
  }
  if (lang === "bn") {
    if (bothAsked) return `${f.serviceBn} বাংলা ও ইংরেজি দুটোই নিলে মোট ৳${bnDigits(f.both)}।`;
    return `${f.serviceBn}: বাংলা ৳${bnDigits(f.bn)}, ইংরেজি ৳${bnDigits(f.en)}, দুটোই নিলে ৳${bnDigits(f.both)}।`;
  }
  if (bothAsked) return `${f.serviceEn} in both Bangla and English costs ৳${f.both} in total.`;
  return `${f.serviceEn}: Bangla ৳${f.bn}, English ৳${f.en}, both ৳${f.both}.`;
}

export function daysSentence(days: number | null, serviceName: string, lang: Lang, mode?: ReplyMode): string {
  if (mode === "banglish") return days && days > 0 ? `${serviceName} pete sadharonoto ${days} kormodibos lage (office-er nirdharito somoy).` : `${serviceName} pete koto din lagbe, office ta ekhono prokash koreni — sothik somoy office theke jene nin.`;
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
export function enforceFeeConsistency(reply: string, f: FeeFacts | null, lang: Lang, bothAsked: boolean, mode?: ReplyMode): string {
  if (!f) return reply;
  const allowed = new Set([f.bn, f.en, f.both, f.officeCredits ?? -1, 0].map((n) => Math.round(n * 100) / 100));
  const said = numbersNear(reply, /টাকা|taka|tk|bdt/);
  const wrong = said.some((n) => !allowed.has(Math.round(n * 100) / 100));
  if (wrong || DENIAL.test(nfc(reply)) || (bothAsked && !said.includes(f.both)))
    return `${feeSentence(f, lang, bothAsked, mode)}${mode === "banglish" ? " Ar kichu jante chaile bolun." : lang === "bn" ? " আর কিছু জানতে চাইলে বলুন।" : " Anything else you'd like to know?"}`;
  return reply;
}

/**
 * G18: when the fee was asked and the prose carries none of the card's figures
 * (the card itself is not repeated on a follow-up), the system's fee sentence
 * is added — a fee question is never left without its answer.
 */
export function ensureFeeAnswered(reply: string, f: FeeFacts | null, lang: Lang, asked: boolean, bothAsked: boolean, mode?: ReplyMode): string {
  if (!f || !asked) return reply;
  const said = numbersNear(reply, /টাকা|taka|tk|bdt/);
  if (said.some((n) => n === f.bn || n === f.en || n === f.both)) return reply;
  return `${reply}\n${feeSentence(f, lang, bothAsked, mode)}`.trim();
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
export function fieldAnswer(message: string, fields: FormFieldFact[], serviceName: string, lang: Lang, mode?: ReplyMode): string | null {
  if (!fields.length) return null;
  const m = nfc(message);
  const term = FIELD_TERMS.find((t) => t.ask.test(m));
  if (!term) return null;
  const hit = fields.find((f) => term.label.test(nfc(`${f.bn} ${f.en}`)));
  if (!hit)
    return mode === "banglish"
      ? `${serviceName}-er abedon form-e ${term.en}-er kono ghor nei.`
      : lang === "bn"
      ? `${serviceName}-এর আবেদন ফরমে ${term.bn}-এর কোনো ঘর নেই।`
      : `The ${serviceName} application form has no field for the ${term.en}.`;
  if (mode === "banglish")
    return `${serviceName}-er form-e "${hit.en}" ghor-ti ${hit.required ? "aboshshok — eta dite hobe" : "oichhik — thakle din, na thakleo abedon kora jabe"}.`;
  return lang === "bn"
    ? `${serviceName}-এর ফরমে "${hit.bn}" ঘরটি ${hit.required ? "আবশ্যক — এটি দিতে হবে" : "ঐচ্ছিক — থাকলে দিন, না থাকলেও আবেদন করা যাবে"}।`
    : `On the ${serviceName} form, "${hit.en}" is ${hit.required ? "required" : "optional — give it if you have it"}.`;
}

/** "ছবি কয় কপি লাগবে?" → never a guessed number; what the form actually asks. */
export function photoAnswer(fields: FormFieldFact[], serviceName: string, lang: Lang, mode?: ReplyMode): string {
  if (mode === "banglish") { const p = fields.find((f) => /ছবি|photo/i.test(`${f.bn} ${f.en}`)); return `Chhobir map ba koy copy lagbe, office ta alada kore prokash koreni.${p ? ` ${serviceName}-er form-e "${p.en}" ghor-ti ${p.required ? "aboshshok" : "oichhik"}.` : ` ${serviceName}-er online form-e chhobi joma deyar alada ghor nei; office proyojon hole janiye debe.`}`; }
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
export function documentsAnswer(published: string[] | null, fields: FormFieldFact[], serviceName: string, lang: Lang, mode?: ReplyMode): string {
  if (mode === "banglish") {
    if (published && published.length) return `${serviceName}-er jonno office-er prokashito kagoj: ${published.join(", ")}.`;
    const reqB = fields.filter((f) => f.required).map((f) => f.en);
    return `Office alada kore kono kagojpotrer talika prokash koreni.${reqB.length ? ` ${serviceName}-er form-e aboshshok tothyo: ${reqB.slice(0, 6).join(", ")}${reqB.length > 6 ? ` ebong aro ${reqB.length - 6}-ti` : ""}.` : ""}`;
  }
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
export function varyReply(reply: string, lang: Lang, seed: number, mode?: ReplyMode): string {
  const lead =
    mode === "banglish"
      ? pick(["abar shongkhepe bolchi — ", "arekbar mone koriye dii — ", "shongkhepe: "], seed)
      : lang === "bn"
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

/**
 * Md's never-error rule (2026-12-09): the user NEVER sees a provider-error
 * surface ("sorry, ekhon ektu somossa hochhe / connection fail"). When every
 * provider is down, Sohayika answers like a human assistant who honestly
 * doesn't know yet — no invented facts, a helpful next step, and the service
 * list / office route offered. The failure itself is logged server-side and
 * alerted to the owner; it is never the user's problem to read about.
 */
export function humanFallbackReply(lang: Lang, mode?: ReplyMode, seed = 0, serviceName?: string | null): string {
  if (mode === "banglish")
    return serviceName
      ? pick(
          [
            `eta niye ami ekhoni sure kore bolte parchi na — vul tothyo dite chai na. Tobe ${serviceName}-er fee, kagojpotro ar somoy, ei tothyo-gulo office-er prokashito talika theke jachai kore neya jay. Apni chaile ami service list-ta dekhiye dii, othoba office-e jogajoger upay bolchi.`,
            `sotti bolte, ${serviceName} niye ei muhurte amar kache nischit tothyo nei. Onuman kore bolle vul hote pare. Bolun, ami ki service list dekhiye dibo, naki office-er thikana ar somoy janiye dibo?`,
          ],
          seed,
        )
      : pick(
          [
            "eta niye ami ekhoni sure kore bolte parchi na — vul tothyo dite chai na. Tobe Union Parishad-er 47-ti service-er fee, kagojpotro ar abedoner obostha niye ami sahajjo korte pari. Kon service-ta niye jante chan bolun?",
            "sotti bolte, ei bishoy-ta niye amar kache nischit tothyo nei. Apni chaile ami service list-ta dekhiye dii — sekhan theke beche nile fee ar kagojpotro shohoj kore bujhiye dibo.",
            "hmm, eta amar jana tothyer baire. Tobe sonod, fee ba abedon niye jekono proshno korle ami sothik tothyo diye sahajjo korte pari. Bolun, konta diye shuru korbo?",
          ],
          seed,
        );
  if (mode === "en" || lang === "en")
    return serviceName
      ? pick(
          [
            `I can't say that for sure right now, and I don't want to give you wrong information. The fee, documents and timing for ${serviceName} can be checked against the office's published list — shall I show you the service list, or the office contact details?`,
            `honestly, I don't have confirmed information on that for ${serviceName} at the moment. Guessing could mislead you. Would you like the service list, or the office address and hours?`,
          ],
          seed,
        )
      : pick(
          [
            "I can't say that for sure right now, and I don't want to give you wrong information. I can help with the fees, documents and application status of the 47 Union Parishad services though — which service would you like to know about?",
            "honestly, I don't have confirmed information on that. Shall I show you the service list? Pick one and I'll explain its fee and documents simply.",
            "that's outside what I know for certain. Ask me about any certificate, fee or application and I'll give you verified information. Where shall we start?",
          ],
          seed,
        );
  return serviceName
    ? pick(
        [
          `এটা নিয়ে আমি এখনই নিশ্চিত করে বলতে পারছি না — ভুল তথ্য দিতে চাই না। তবে ${serviceName}-এর ফি, কাগজপত্র আর সময় অফিসের প্রকাশিত তালিকা থেকে যাচাই করে নেওয়া যায়। আপনি চাইলে আমি সেবার তালিকাটা দেখিয়ে দিই, অথবা অফিসে যোগাযোগের উপায় বলছি।`,
          `সত্যি বলতে, ${serviceName} নিয়ে এই মুহূর্তে আমার কাছে নিশ্চিত তথ্য নেই। অনুমান করে বললে ভুল হতে পারে। বলুন, আমি কি সেবার তালিকা দেখিয়ে দেবো, নাকি অফিসের ঠিকানা আর সময় জানিয়ে দেবো?`,
        ],
        seed,
      )
    : pick(
        [
          "এটা নিয়ে আমি এখনই নিশ্চিত করে বলতে পারছি না — ভুল তথ্য দিতে চাই না। তবে ইউনিয়ন পরিষদের ৪৭টি সেবার ফি, কাগজপত্র আর আবেদনের অবস্থা নিয়ে আমি সাহায্য করতে পারি। কোন সেবাটা নিয়ে জানতে চান বলুন?",
          "সত্যি বলতে, এই বিষয়টা নিয়ে আমার কাছে নিশ্চিত তথ্য নেই। আপনি চাইলে আমি সেবার তালিকাটা দেখিয়ে দিই — সেখান থেকে বেছে নিলে ফি আর কাগজপত্র সহজ করে বুঝিয়ে দেবো।",
          "হুম, এটা আমার জানা তথ্যের বাইরে। তবে সনদ, ফি বা আবেদন নিয়ে যেকোনো প্রশ্ন করলে আমি সঠিক তথ্য দিয়ে সাহায্য করতে পারি। বলুন, কোনটা দিয়ে শুরু করবো?",
        ],
        seed,
      );
}

/** Back-compat name; the wording is the human fallback above, never an error. */
export function friendlyFailure(lang: Lang, mode?: ReplyMode): string {
  return humanFallbackReply(lang, mode);
}

/** D11: fee, discount, coupon, digital-copy and delivery questions are on-topic. */
export const ON_TOPIC_EXTRA =
  /ফি|fee|ছাড়|discount|কুপন|coupon|কোড|ডিজিটাল\s*কপি|digital\s*copy|ডেলিভারি|delivery|দাম|price|খরচ|ভাড়া|ট্র্যাক|অবস্থা|স্ট্যাটাস|status|যাচাই|verify|সনদ|সার্টিফিকেট|certificate|আবেদন|application|কাগজ|document|ছবি|photo|কপি|copy|অফিস|office|চেয়ারম্যান|chairman|লগইন|login|পাসওয়ার্ড|password|নিবন্ধন|register/i;
