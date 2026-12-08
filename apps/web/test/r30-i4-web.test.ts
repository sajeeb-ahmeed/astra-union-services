import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { getServiceSchema } from "@astra/shared-schemas/web";
import { serviceFormFacts } from "../src/seo/service-seo.js";

/**
 * R30 live-QA bugfix (I4, BUG-12 form-view defects):
 * - Defect 1: repeatable groups (svc2 family members, svc3/4 heirs)
 *   were invisible in the "কী তথ্য দিতে হবে" checklist.
 * - Defect 3: dedup by EN label collapsed distinct fields sharing an
 *   EN label into one row.
 * - Defect 4: conditional branch fields were listed unconditionally.
 * PayloadDetails (Defects 5-7) lives in ServiceFlow.tsx, which imports
 * CSS and cannot be unit-imported under tsx, so those mechanisms are
 * pinned by source assertions below; the browser suite exercises the
 * rendered review step.
 */

test("BUG-12 Defect 1: repeatable groups and their children appear in the checklist", () => {
  const svc2 = serviceFormFacts(getServiceSchema(2));
  const svc2En = svc2.fields.map((f) => f.en);
  assert.ok(svc2En.includes("Family members"), "svc2 group label must appear");
  assert.ok(svc2En.includes("Relationship"), "svc2 member child labels must appear");

  const svc3 = serviceFormFacts(getServiceSchema(3));
  assert.ok(
    svc3.fields.some((f) => f.en === "Heirs"),
    "svc3 heirs group must appear",
  );

  // svc4's witness repeatable keeps its single group document entry —
  // the attachment child must not double-count documents (BUG-2c).
  const svc4 = serviceFormFacts(getServiceSchema(4));
  assert.equal(svc4.documents.length, 1);
  assert.ok(svc4.fields.some((f) => f.en.startsWith("Successors")));
});

test("BUG-12 Defect 3: fields sharing an EN label do not collapse", () => {
  const svc2 = serviceFormFacts(getServiceSchema(2));
  const nameEn = svc2.fields.filter((f) => f.en === "Name (in English)");
  // Household name_en + member name_en are distinct fields.
  assert.equal(nameEn.length, 2);
  const dob = svc2.fields.filter((f) => f.en === "Date of birth");
  assert.equal(dob.length, 2);
});

test("BUG-12 Defect 4: conditional branch fields are marked if-applicable", () => {
  const svc39 = serviceFormFacts(getServiceSchema(39));
  const branch = svc39.fields.filter((f) => f.conditional);
  assert.ok(branch.length >= 4, "svc39 branch fields must be conditional");
  for (const field of branch) {
    assert.match(field.en, /\(if applicable\)$/);
    assert.match(field.bn, /\(প্রযোজ্য হলে\)$/);
  }
  // Unconditional fields carry no suffix.
  assert.ok(
    svc39.fields.some(
      (f) => !f.conditional && f.en === "Same person's name (in English)",
    ),
  );
  // Children of a conditional group inherit the marking (svc4 witness).
  const svc4 = serviceFormFacts(getServiceSchema(4));
  assert.ok(
    svc4.fields.some(
      (f) => f.conditional && f.en.startsWith("Attestation type"),
    ),
    "svc4 witness child must inherit conditional marking",
  );
});

test("BUG-11/12: svc42 checklist includes the বাড়ি fields, documents unchanged", () => {
  const svc42 = serviceFormFacts(getServiceSchema(42));
  assert.ok(svc42.fields.some((f) => f.bn === "আপনার বাড়ি"));
  assert.ok(svc42.fields.some((f) => f.bn === "বাড়ি কি নামে পরিচিত"));
  assert.equal(svc42.documents.length, 1);
});

test("BUG-12 Defects 5-7: PayloadDetails source pins (missing row, stale select, geography timeout/cache)", () => {
  const source = fs.readFileSync(
    path.resolve("apps/web/src/ServiceFlow.tsx"),
    "utf8",
  );
  // Defect 5: missing values render দেওয়া হয়নি instead of vanishing.
  assert.match(source, /missingDetailText/);
  assert.match(source, /দেওয়া হয়নি/);
  assert.doesNotMatch(source, /\.filter\(\(row\) => row\.text !== null\)/);
  // Defect 6: stale select values never leak the raw stored string.
  assert.match(source, /Unknown value \(not in the current list\)/);
  assert.doesNotMatch(source, /option \? choose\(option\.label\) : String\(value\)/);
  // Defect 7: geography read view has a timeout fallback + resolved cache.
  assert.match(source, /GEOGRAPHY_DETAIL_TIMEOUT_MS/);
  assert.match(source, /geographyDetailCache/);
});
