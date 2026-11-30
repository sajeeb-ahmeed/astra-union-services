import assert from "node:assert/strict";
import test from "node:test";
import {
  REFERENCE_RELATIONSHIPS,
  REFMATCH_KEPT_EXTRAS,
  getServiceSchema,
  validateServicePayload,
} from "../src/index.js";
import { flattenFields } from "../src/engine.js";
import { createSyntheticPayload } from "../src/expanded-schemas.js";
import type { FieldDefinition, FormSchema } from "../src/types.js";

/**
 * REFMATCH (owner order, 28 Nov 2026): the form of every service followed
 * the owner's reference capture (Prottoyon admin blank forms).
 * SAME-TO-SAME (30 Nov 2026) superseded these versions with the live
 * citizen-route capture; these tests now pin the REFMATCH versions so
 * applications submitted against them keep their exact contract. The
 * current versions are guarded by same-to-same.test.ts.
 */
const REFMATCH_VERSIONS: Record<number, number> = {"1": 5, "2": 7, "3": 6, "4": 7, "5": 6, "6": 5, "7": 6, "8": 5, "9": 5, "10": 6, "11": 6, "12": 5, "13": 5, "14": 6, "15": 5, "16": 6, "17": 5, "18": 7, "19": 6, "20": 6, "21": 6, "22": 5, "23": 6, "24": 6, "25": 6, "26": 6, "27": 6, "28": 5, "29": 7, "30": 6, "31": 7, "32": 6, "33": 5, "34": 6, "35": 5, "36": 7, "37": 7, "38": 7, "39": 6, "40": 7, "41": 7, "42": 8, "43": 7, "44": 6, "45": 5, "46": 6, "47": 5};
const schema = (no: number) => getServiceSchema(no, REFMATCH_VERSIONS[no]);
const demo = (no: number): Record<string, unknown> =>
  no === 22
    ? {
        address_source: "permanent",
        guardian_consent_letter: {
          attachmentId: "00000000-0000-4000-8000-000000000022",
          mimeType: "application/pdf",
          byteLength: 1024,
        },
        delivery_language: "bilingual",
        confirmation: true,
      }
    : createSyntheticPayload(schema(no));
const validate = (no: number, payload: unknown) =>
  validateServicePayload(no, payload, REFMATCH_VERSIONS[no]);

const fields = (s: FormSchema): FieldDefinition[] => flattenFields(s) as FieldDefinition[];
const descend = (list: readonly FieldDefinition[]): FieldDefinition[] =>
  list.flatMap((f) => [f, ...descend(f.children ?? [])]);
const byId = (s: FormSchema) => new Map(descend(fields(s)).map((f) => [f.id, f]));
const labels = (s: FormSchema) => fields(s).map((f) => f.label.bn);

const CREATE_ONLY = [1, 10, 11, 12, 14, 15, 16, 21, 24, 27, 28, 30, 32, 34, 40, 43, 44, 45];

test("REFMATCH: every service ends with the address type, the certificate language and the confirmation; nothing asks for a purpose", () => {
  for (let no = 1; no <= 47; no++) {
    const s = schema(no);
    const last = s.sections.at(-1)!;
    assert.equal(last.id, "application_context", `service ${no}`);
    const ids = last.fields.map((f) => f.id);
    assert.equal(ids[0], "address_source", `service ${no} starts with the address type`);
    assert.deepEqual(ids.slice(-2), ["delivery_language", "confirmation"], `service ${no}`);
    const map = byId(s);
    assert.deepEqual(
      map.get("address_source")!.options!.map((o) => o.label.bn),
      ["বর্তমান ঠিকানা", "স্থায়ী ঠিকানা"],
    );
    assert.deepEqual(
      map.get("delivery_language")!.options!.map((o) => o.value),
      ["bilingual", "bn", "en"],
    );
    assert.equal(map.has("purpose"), false, `service ${no} asks no purpose`);
    assert.equal(map.has("purpose_language"), false);
    assert.equal(map.has("supporting_documents"), false, `service ${no} asks no free uploads`);
    // The demo payload of every reference form validates.
    assert.deepEqual(validate(no, demo(no)), { valid: true, issues: [] });
  }
});

test("REFMATCH: create-only services ask nothing beyond the create step, except the certificate fields the owner kept", () => {
  for (const no of CREATE_ONLY) {
    const s = schema(no);
    assert.equal(s.sections.length, 1, `service ${no}`);
    const ids = s.sections[0].fields.map((f) => f.id);
    const kept = REFMATCH_KEPT_EXTRAS[no] ?? [];
    assert.deepEqual(ids, ["address_source", ...kept, "delivery_language", "confirmation"], `service ${no}`);
  }
});

test("REFMATCH: the relationship list is the reference's master list, in order, on every relationship select", () => {
  assert.equal(REFERENCE_RELATIONSHIPS.length, 119);
  assert.deepEqual(
    REFERENCE_RELATIONSHIPS.slice(0, 6).map((o) => o.label.bn),
    ["স্বামী", "স্ত্রী", "পুত্র", "কন্যা", "পিতা", "মাতা"],
  );
  assert.equal(REFERENCE_RELATIONSHIPS.at(-1)!.label.bn, "চাচি");
  assert.equal(new Set(REFERENCE_RELATIONSHIPS.map((o) => o.value)).size, 119, "values are unique");
  for (const [no, id] of [
    [2, "relationship"],
    [3, "warish_heir_relation"],
    [4, "warish_heir_relation"],
    [5, "relationship"],
    [7, "dead_info_relation"],
    [8, "relationship"],
    [9, "relationship"],
    [31, "dead_info_relation"],
  ] as const) {
    const field = byId(schema(no)).get(id)!;
    assert.equal(field.options!.length, 119, `service ${no} ${id}`);
  }
});

test("REFMATCH: family certificate (2) — prefilled applicant block, then the member rows in reference order", () => {
  const s = schema(2);
  assert.deepEqual(
    s.sections.map((x) => x.title.bn),
    ["আবেদনকারীর তথ্য", "পরিবারের সদস্যদের তথ্য", "আবেদন প্রক্রিয়া"],
  );
  assert.deepEqual(s.sections[0].fields.map((f) => f.label.bn), [
    "নাম (ইংরেজিতে)",
    "নাম (বাংলায়)",
    "পিতার নাম (ইংরেজিতে)",
    "পিতার নাম (বাংলায়)",
    "মাতার নাম (ইংরেজিতে)",
    "মাতার নাম (বাংলায়)",
    "স্বামীর নাম (ইংরেজিতে)",
    "স্বামীর নাম (বাংলায়)",
    "জন্ম তারিখ",
    "জাতীয় পরিচয়পত্র নং",
  ]);
  const members = byId(s).get("members")!;
  assert.deepEqual(members.children!.map((f) => f.label.bn), [
    "যাচাইয়ের মাধ্যম",
    "জাতীয় পরিচয়পত্র নং",
    "জন্ম তারিখ",
    "সম্পর্ক",
    "নাম (ইংরেজিতে)",
    "নাম (বাংলায়)",
    "পিতা / স্বামীর নাম",
    "মোবাইল নম্বর",
    "মন্তব্য (বাংলায়)",
    "মন্তব্য (ইংরেজিতে)",
  ]);
  assert.deepEqual(
    members.children!.map((f) => !!f.constraints?.required),
    [true, true, true, true, true, true, false, false, false, false],
  );
});

test("REFMATCH: succession (4) — the death-record question gates the date and register number, or the witness letters", () => {
  const s = schema(4);
  const map = byId(s);
  assert.deepEqual(map.get("death_record_known")!.options!.map((o) => o.value), ["no", "yes"]);
  const payload = demo(4);
  const known = { ...payload, death_record_known: "yes" };
  const issues = validate(4, known).issues.map((i) => `${i.path}:${i.code}`);
  assert.ok(issues.includes("warish_info_dod:required"));
  assert.ok(issues.includes("warish_info_register_no:required"));
  assert.equal(
    validate(4, { ...known, warish_info_dod: "2020-01-01", warish_info_register_no: "123" }).valid,
    true,
  );
  assert.equal(map.get("witness_attestations")!.visibleWhen && true, true);
});

test("REFMATCH: option lists match the reference (services 5, 18, 19, 33, 38, 46)", () => {
  const options = (no: number, id: string) => byId(schema(no)).get(id)!.options!.length;
  assert.equal(options(5, "authority_delegation_letter_subject"), 13);
  assert.equal(options(18, "community_type_id"), 12);
  assert.equal(options(19, "consent_subject"), 36);
  assert.equal(options(33, "correction_type"), 6);
  const corrections = byId(schema(33)).get("corrections")!;
  assert.equal(corrections.children![0].options!.length, 40);
  assert.equal(options(38, "application_autistic_type"), 12);
  assert.equal(options(46, "vehicle_type"), 10);
  assert.equal(options(46, "vehicle_colour"), 11);
});

test("REFMATCH: NOC (36), premises (41) and trade (42) share the reference's three tabs", () => {
  for (const no of [36, 41, 42]) {
    const s = schema(no);
    assert.deepEqual(
      s.sections.map((x) => x.title.bn),
      ["প্রতিষ্ঠানের তথ্য", "ঠিকানা (ব্যবসা প্রতিষ্ঠান)", "প্রতিষ্ঠান এবং লাইসেন্সের বিবরণ", "আবেদন প্রক্রিয়া"],
      `service ${no}`,
    );
    assert.equal(s.sections[2].fields.at(-1)!.id, "fiscal_year");
    assert.equal(s.sections[2].fields.at(-1)!.options!.length, 9);
  }
});

test("REFMATCH: required uploads and conditional fields follow the reference (22, 23, 29)", () => {
  const consent = byId(schema(22)).get("guardian_consent_letter")!;
  assert.equal(consent.type, "attachment");
  assert.equal(consent.constraints?.required, true);
  for (const no of [23, 29]) {
    const payload = demo(no);
    assert.equal(validate(no, payload).valid, true);
    const issues = validate(no, { ...payload, show_other_income: "yes" }).issues.map((i) => i.path);
    assert.ok(issues.includes("other_person_name"), `service ${no}`);
    assert.ok(labels(schema(no)).includes("সনদে অন্য কারো আয় হিসেবে দেখাতে চান?"));
  }
});
