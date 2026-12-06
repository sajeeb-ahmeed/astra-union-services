/**
 * QA Fix 2 (C-2, 6 Dec 2026): the AI must never present the migration-098
 * seed default (7 days in service_global_controls) as published fact.
 * Days come only from published office content (per-union config or the
 * office's own charter days); otherwise the card carries null and the
 * prose says the office has not published a time.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { computeFeeTotalsFromRow } from "../src/ai-context.js";
import { daysSentence } from "../src/ai-reply.js";

const platform = { bnMinor: 0, enMinor: 0, bilingualMinor: 0 };

test("seed default alone never becomes published days", () => {
  // Legacy row shape: only the platform default is present.
  const calc = computeFeeTotalsFromRow(
    { default_charter_days: 7 } as any,
    platform,
  );
  assert.equal(calc.charterDays, null);
});

test("per-union published days win over any default", () => {
  const calc = computeFeeTotalsFromRow(
    { union_charter_days: 3, default_charter_days: 7 } as any,
    platform,
  );
  assert.equal(calc.charterDays, 3);
});

test("office-published charter days win over any default", () => {
  const calc = computeFeeTotalsFromRow(
    { charter_days: 5, default_charter_days: 7 } as any,
    platform,
  );
  assert.equal(calc.charterDays, 5);
});

test("no published days anywhere -> null, prose says not published", () => {
  const calc = computeFeeTotalsFromRow({}, platform);
  assert.equal(calc.charterDays, null);
  const bn = daysSentence(calc.charterDays, "নাগরিকত্ব সনদ", "bn");
  assert.match(bn, /প্রকাশ করেনি/);
  assert.doesNotMatch(bn, /কর্মদিবস/);
  const en = daysSentence(calc.charterDays, "Citizenship certificate", "en");
  assert.match(en, /hasn't published/);
});

test("published days are quoted as the office's set time", () => {
  const bn = daysSentence(3, "নাগরিকত্ব সনদ", "bn");
  assert.match(bn, /৩ কর্মদিবস/);
});
