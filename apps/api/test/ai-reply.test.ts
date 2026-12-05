import test from "node:test";
import assert from "node:assert/strict";
import {
  asksBothLanguages,
  asksDays,
  asksOwnData,
  cleanModelOutput,
  detectNotOffered,
  enforceDaysConsistency,
  enforceFeeConsistency,
  greetingReply,
  identityReply,
  isBereavement,
  isIdentityQuestion,
  isPureGreeting,
  isRepeat,
  isVerifyHowTo,
  notOfferedReply,
  replyLanguage,
  verifyMethodReply,
  withEmpathy,
} from "../src/ai-reply.js";

/** Part 1 (Md, 5 Dec 2026): the deterministic reply rules, item by item. */
const fee = { serviceBn: "মৃত্যু প্রত্যয়ন", serviceEn: "Death Certificate", bn: 15, en: 15, both: 30 };

test("E13/F14: reasoning blocks (closed or cut off) and internal markers never reach the user", () => {
  assert.equal(cleanModelOutput("<think>let me reason</think>ফি ১৫ টাকা।"), "ফি ১৫ টাকা।");
  assert.equal(cleanModelOutput("<think>the budget ran out mid-reasoning and nothing else came"), "");
  assert.equal(cleanModelOutput("উত্তর।\n[[ESCALATE_TICKET:certificate|বিষয়]]"), "উত্তর।");
  assert.equal(cleanModelOutput('GROUNDED_CONTEXT={"a":1}\nভালো।'), "ভালো।");
});

test("D10: English question → English; Bangla or Banglish → Bangla", () => {
  assert.equal(replyLanguage("How much is the trade licence fee?", "bn"), "en");
  assert.equal(replyLanguage("warish sonoder fee koto taka?", "en"), "bn");
  assert.equal(replyLanguage("ট্রেড লাইসেন্সের ফি কত?", "en"), "bn");
});

test("G15/G16: greetings and identity questions are recognised and answered honestly", () => {
  assert.equal(isPureGreeting("হাই, কেমন আছো?"), true);
  assert.equal(isPureGreeting("আসসালামু আলাইকুম"), true);
  assert.equal(isPureGreeting("হাই, ট্রেড লাইসেন্সের ফি কত?"), false);
  assert.equal(isIdentityQuestion("তুমি কে?"), true);
  assert.equal(isIdentityQuestion("মানুষ নাকি রোবট?"), true);
  assert.match(identityReply("bn"), /AI সহকারী — মানুষ নই/);
  // A "hi" is not answered with a salam reply; "how are you" gets "I'm well".
  for (let seed = 0; seed < 3; seed++) {
    const hi = greetingReply("bn", null, seed, "হাই, কেমন আছো?");
    assert.ok(!/আসসালাম/.test(hi) && /ভালো আছি/.test(hi), hi);
    assert.match(greetingReply("bn", null, seed, "আসসালামু আলাইকুম"), /^ওয়ালাইকুম আসসালাম!/);
  }
});

test("A1: services not offered here are named as such, with real closest services", () => {
  const birth = detectNotOffered("জন্ম সনদ পেতে কী কী কাগজ লাগে?");
  assert.equal(birth?.key, "birth_registration");
  assert.match(notOfferedReply(birth!, "bn"), /৪৭টি সেবার মধ্যে নেই/);
  assert.match(notOfferedReply(birth!, "bn"), /নাগরিকত্ব সনদ/);
  assert.equal(detectNotOffered("জন্ম নিবন্ধন সংশোধন করতে চাই")?.key, "birth_registration_correction");
  assert.equal(detectNotOffered("মৃত্যু প্রত্যয়ন পেতে কী লাগবে?"), null, "service 7 IS offered");
});

test("A5/C8: verify method is real; guests asking about their data get the login/tracking answer", () => {
  assert.equal(isVerifyHowTo("সনদ যাচাই কীভাবে করবো?"), true);
  assert.match(verifyMethodReply("bn", "https://example.test"), /QR কোড.*https:\/\/example\.test\/verify.*১৪ অঙ্কের/);
  assert.equal(asksOwnData("আমার আবেদন দেখো"), true);
});

test("A2/D12: prose that contradicts the fee card is replaced by the card's figures", () => {
  assert.match(enforceFeeConsistency("ফি ১০০ টাকা লাগবে।", fee, "bn", false), /বাংলা ৳১৫, ইংরেজি ৳১৫, দুটোই নিলে ৳৩০/);
  assert.match(enforceFeeConsistency("এই সেবার ফি সিস্টেমে নেই।", fee, "bn", false), /৳৩০/);
  assert.equal(enforceFeeConsistency("ফি ১৫ টাকা।", fee, "bn", false), "ফি ১৫ টাকা।");
  assert.equal(asksBothLanguages("দুটোই নিলে কত?"), true);
  assert.match(enforceFeeConsistency("১৫ টাকা।", fee, "bn", true), /দুটোই নিলে মোট ৳৩০/);
});

test("A3: days only from the resolver — an invented number is corrected; none published → no number", () => {
  assert.equal(asksDays("কত দিন লাগবে?"), true);
  assert.match(enforceDaysConsistency("সাধারণত ৭ কর্মদিবস লাগে।", 3, "মৃত্যু প্রত্যয়ন", "bn", true), /৩ কর্মদিবস/);
  const none = enforceDaysConsistency("৭ দিন লাগবে।", null, "মৃত্যু প্রত্যয়ন", "bn", true);
  assert.match(none, /প্রকাশ করেনি/);
  assert.ok(!/\d|[০-৯]/.test(none));
});

test("D9/G19: verbatim repeats are detected; bereavement gets one empathetic line", () => {
  assert.equal(isRepeat("ফি ১৫ টাকা।", ["ফি  ১৫ টাকা"]), true);
  assert.equal(isBereavement("মৃত্যু প্রত্যয়ন পেতে কী লাগবে?"), true);
  assert.match(withEmpathy("কাগজ লাগবে।", "bn"), /^আপনার পরিবারের এই কঠিন সময়ে আন্তরিক সমবেদনা জানাই।/);
});
