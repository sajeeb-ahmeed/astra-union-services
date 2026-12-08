import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { getServiceSchema } from "@astra/shared-schemas/web";
import { serviceFormFacts } from "../src/seo/service-seo.js";
import { GEOGRAPHY_DIVISION_FALLBACK } from "../src/GeographyFields.js";

// Same derivation the PublicPortal cards use (documentCountForService
// there): distinct attachment kinds in the service's own schema.
// It lives in the test, not in seo/service-seo.ts — that module is in
// the public entry bundle, and a static getServiceSchema import there
// pulls the 494 KB schemas into the initial JavaScript (400 KB budget).
function documentCountForService(serviceNo: number): number {
  try {
    return serviceFormFacts(getServiceSchema(serviceNo)).documents.length;
  } catch {
    return 0;
  }
}

/**
 * R30 live-QA bugfix (I2, web):
 * - BUG-2c: the document count is derived from each service's own
 *   operational schema (distinct attachment kinds), never the deleted
 *   hardcoded document_count placeholder.
 * - BUG-6d: the division dropdown has a bundled fallback of the 8
 *   divisions from the pinned dataset (data/geo/divisions.json).
 */

test("BUG-2c: derived document counts match the operational schemas", () => {
  // Measured 2026-12-08 from getServiceSchema() + serviceFormFacts():
  // only svc4 (witness repeatable), svc22 (guardian consent letter)
  // and svc42 (business evidence attachment) ask for an attachment.
  // The old placeholder claimed 1 for 45 services — that was fiction.
  assert.equal(documentCountForService(45), 0);
  assert.equal(documentCountForService(1), 0);
  assert.equal(documentCountForService(4), 1);
  assert.equal(documentCountForService(22), 1);
  assert.equal(documentCountForService(42), 1);
  const counts = Array.from({ length: 47 }, (_, i) =>
    documentCountForService(i + 1),
  );
  assert.equal(counts.filter((c) => c === 0).length, 44);
  assert.equal(counts.filter((c) => c === 1).length, 3);
  for (const c of counts) assert.ok(Number.isInteger(c) && c >= 0);
});

test("BUG-6d: division fallback is the pinned 8-division dataset", () => {
  const dataset = JSON.parse(
    fs.readFileSync(
      path.resolve("data/geo/divisions.json"),
      "utf-8",
    ),
  ) as Array<{ code: string; nameEn: string; nameBn: string }>;
  assert.equal(dataset.length, 8);
  assert.deepEqual(
    GEOGRAPHY_DIVISION_FALLBACK.map((d) => d.code),
    dataset.map((d) => d.code),
  );
  assert.deepEqual(GEOGRAPHY_DIVISION_FALLBACK, dataset);
});
