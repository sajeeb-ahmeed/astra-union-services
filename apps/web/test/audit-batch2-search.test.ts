// Audit batch 2 (2026-12-08): D-BUG-2 — homepage/directory search must
// understand Banglish (Roman-script Bangla) service names.
import test from "node:test";
import assert from "node:assert/strict";
import serviceCatalog, { serviceSearchText } from "../src/service-catalog.js";

function search(q: string) {
  const needle = q.trim().toLowerCase().normalize("NFC");
  return serviceCatalog.filter((s) => serviceSearchText(s).includes(needle));
}

test("banglish search finds citizenship certificate", () => {
  assert.ok(search("nagorikotto").some((s) => s.service_no === 12));
  assert.ok(search("nagorik sonod").some((s) => s.service_no === 12));
});

test("banglish search finds warish / trade licence / obibahito", () => {
  assert.ok(search("warish").some((s) => s.service_no === 3));
  assert.ok(search("oyarish").some((s) => s.service_no === 3));
  assert.ok(search("trade licence").some((s) => s.service_no === 42));
  assert.ok(search("obibahito").some((s) => s.service_no === 22));
});

test("bn/en search unchanged", () => {
  assert.ok(search("নাগরিকত্ব").some((s) => s.service_no === 12));
  assert.ok(search("citizenship").some((s) => s.service_no === 12));
  assert.equal(search("zzzz-no-match").length, 0);
});
