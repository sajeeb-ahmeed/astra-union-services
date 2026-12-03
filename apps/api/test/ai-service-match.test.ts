/**
 * Part A #1 (SPARK-verified on live r24): the assistant attached service 31's
 * fee card to "আমার আবেদনের অবস্থা কীভাবে দেখব?" because "অবস্থা" is a
 * substring of "অবিবাহিত অবস্থায় মৃত্যু সনদ". Cards may attach only when ONE
 * service is named with high confidence; a partial match asks which service;
 * a general question gets text only.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { matchServicesWithConfidence } from "../src/ai-context.js";

const expect = (q: string, confidence: string, services: number[]) => {
  const r = matchServicesWithConfidence(q);
  const got = (r.primary ? [r.primary] : r.candidates).map((s) => s.service_no);
  assert.equal(r.confidence, confidence, `${q} → ${r.confidence} ${got}`);
  assert.deepEqual(got, services, q);
};

test("AI-MATCH-01: general questions match no service (SPARK r24 regression)", () => {
  expect("আমার আবেদনের অবস্থা কীভাবে দেখব?", "none", []);
  expect("ফি কত?", "none", []);
  expect("আবেদন করতে কী কাগজ লাগে", "none", []);
  expect("কাছের ইউনিয়ন অফিসের ঠিকানা ও সময় বলুন", "none", []);
});

test("AI-MATCH-02: a fully named service is high confidence, in Bangla, Banglish or English", () => {
  expect("ওয়ারিশ সনদের ফি কত আর কী কাগজ লাগে?", "high", [3]);
  expect("আমার নাম শফিক, warish sonoder fee koto taka Bangla ar English e?", "high", [3]);
  expect("উত্তরাধিকার সনদ", "high", [4]);
  expect("মৃত্যু সনদের ফি কত", "high", [7]);
  expect("অবিবাহিত সনদ", "high", [22]);
  expect("অবিবাহিত অবস্থায় মৃত্যু সনদ", "high", [31]);
  expect("ট্রেড লাইসেন্স", "high", [42]);
  expect("Trade license fee", "high", [42]);
  expect("character certificate", "high", [35]);
  expect("holding tax koto", "high", [1]);
});

test("AI-MATCH-03: an explicit service number is high confidence (Bangla or Latin digits)", () => {
  expect("সেবা ৩১", "high", [31]);
  expect("৩১ নং সেবা", "high", [31]);
  expect("service 12 fee", "high", [12]);
});

test("AI-MATCH-04: a word several services share is medium — the assistant asks which", () => {
  expect("লাইসেন্স করতে কত টাকা", "medium", [41, 42, 46]);
  expect("আয়ের সনদ", "medium", [23, 29]);
  const voter = matchServicesWithConfidence("ভোটার");
  assert.equal(voter.confidence, "medium");
  assert.ok(voter.candidates.length > 1 && voter.candidates.every((s) => [9, 15, 37, 43].includes(s.service_no)));
});
