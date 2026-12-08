import assert from "node:assert/strict";
import test from "node:test";
import {
  getDemoPayload,
  getServiceSchema,
  validateForm,
  validateServicePayload,
} from "../src/index.js";
import { flattenFields } from "../src/engine.js";
import type { FieldDefinition, FormSchema } from "../src/types.js";

/**
 * SAME-TO-SAME (owner order, 30 Nov 2026): the current form of every
 * service is 100% identical to Prottoyon's live citizen-route forms —
 * same fields, labels, dropdowns, options, required/optional, tabs and
 * prefill behaviour. Truth: the 30 Nov live capture + second pass.
 * Service 42 follows Version B (the owner's screenshots, same day),
 * which superseded the citizen-route form. The three selects whose
 * option lists the capture never retained (41/42/46) became text
 * inputs by owner decision — no invented options anywhere.
 */
const fields = (s: FormSchema): FieldDefinition[] => flattenFields(s) as FieldDefinition[];
const descend = (list: readonly FieldDefinition[]): FieldDefinition[] =>
  list.flatMap((f) => [f, ...descend(f.children ?? [])]);
const byId = (s: FormSchema) => new Map(descend(fields(s)).map((f) => [f.id, f]));

test("SAME-TO-SAME: every form ends with the create step — বর্তমান ঠিকানা only, language as two boxes, no confirmation, no delivery_language", () => {
  for (let no = 1; no <= 47; no++) {
    const s = getServiceSchema(no);
    const last = s.sections.at(-1)!;
    assert.equal(last.id, "application_context", `service ${no}`);
    const ids = last.fields.map((f) => f.id);
    assert.equal(ids[0], "address_source", `service ${no}`);
    assert.deepEqual(ids.slice(-2), ["language_bn", "language_en"], `service ${no}`);
    const map = byId(s);
    assert.deepEqual(
      map.get("address_source")!.options!.map((o) => o.label.bn),
      ["বর্তমান ঠিকানা"],
      `service ${no}`,
    );
    assert.equal(map.has("delivery_language"), false, `service ${no}`);
    assert.equal(map.has("confirmation"), false, `service ${no}`);
    for (const id of ["language_bn", "language_en"]) {
      const field = map.get(id)!;
      assert.equal(field.type, "checkbox", `service ${no} ${id}`);
      assert.equal(field.constraints?.required, true, `service ${no} ${id}`);
      assert.ok(field.constraints?.anyOfTrue?.length, `service ${no} ${id}`);
    }
    assert.deepEqual(validateServicePayload(no, getDemoPayload(no)), {
      valid: true,
      issues: [],
    });
  }
});

test("SAME-TO-SAME: the three uncaptured dropdowns are owner-decided text fields (no invented options)", () => {
  // Owner decisions (30 Nov 2026): svc41 প্রতিষ্ঠানের ধরণ → text, optional;
  // svc46 যানবাহনের ধরণ → text, required. (svc42's ব্যবসার ধরণ select was
  // superseded by Version B — see the svc42 test below.)
  const type41 = byId(getServiceSchema(41)).get("business_nature")!;
  assert.equal(type41.type, "text");
  assert.equal(type41.constraints?.required, false);
  const type46 = byId(getServiceSchema(46)).get("vehicle_type")!;
  assert.equal(type46.type, "text");
  assert.equal(type46.constraints?.required, true);
  // All three services are submittable now: demo payloads exist and validate.
  for (const no of [41, 42, 46])
    assert.deepEqual(validateServicePayload(no, getDemoPayload(no)), { valid: true, issues: [] });
});

test("SAME-TO-SAME: licence forms are stepped tabs (36/42 three tabs, 46 two), 41 is two groups", () => {
  for (const no of [36, 42, 46]) assert.equal(getServiceSchema(no).stepped, true, `service ${no}`);
  assert.deepEqual(
    getServiceSchema(36).sections.map((s) => s.title.bn),
    ["১. সাধারণ তথ্য", "২. প্রতিষ্ঠানের তফসিল", "৩. প্রতিষ্ঠানের ঠিকানার তথ্য", "আবেদন প্রক্রিয়া"],
  );
  assert.deepEqual(
    getServiceSchema(42).sections.map((s) => s.title.bn),
    ["১. সাধারণ তথ্য", "২. প্রতিষ্ঠানের তথ্য", "৩. প্রতিষ্ঠানের ঠিকানার তথ্য", "আবেদন প্রক্রিয়া"],
  );
  assert.deepEqual(
    getServiceSchema(46).sections.map((s) => s.title.bn),
    ["১. সাধারণ তথ্য", "২. যানবাহনের তথ্য", "আবেদন প্রক্রিয়া"],
  );
  assert.notEqual(getServiceSchema(41).stepped, true);
  assert.deepEqual(
    getServiceSchema(41).sections.map((s) => s.title.bn),
    ["প্রতিষ্ঠানের তথ্য", "প্রতিষ্ঠানের ঠিকানার তথ্য", "আবেদন প্রক্রিয়া"],
  );
});

test("SAME-TO-SAME: service 42 follows Version B (owner's screenshots, v11 কর অঞ্চল in Tab 2) + BUG-11 বাড়ি fields (v12, owner deviation) — citizen-route v9, Version B v10 and v11 retained", () => {
  const s = getServiceSchema(42);
  assert.equal(s.version, 12);
  const tab1 = s.sections[0].fields.map((f) => f.id);
  assert.deepEqual(tab1, [
    "proprietor_name_bn",
    "proprietor_name_en",
    "proprietor_mother_name_bn",
    "proprietor_mother_name",
    "proprietor_father_name_bn",
    "proprietor_father_name",
    "proprietor_spouse_name_bn",
    "proprietor_spouse_name",
    "business_email",
    "business_mobile",
    "summary_name_bn",
    "summary_name_en",
    "nid_number",
    "summary_present_address_bn",
    "summary_present_address_en",
    "summary_permanent_address_bn",
    "summary_permanent_address_en",
  ]);
  const tab2 = s.sections[1].fields.map((f) => f.id);
  assert.deepEqual(tab2, [
    "business_name_bn",
    "business_name_en",
    "business_type_bn",
    "business_type_en",
    "business_nature",
    "trade_license_type",
    "start_date",
    "trade_license_tin_no",
    "trade_license_bin_no",
    "business_evidence_attachment",
    // Placement correction (owner decision, 30 Nov 2026): the কর অঞ্চল
    // trio sits in Tab 2 after প্রমাণাদির সংযুক্তি, as in the screenshots.
    "trade_license_org_zone_bn",
    "trade_license_org_zone",
    "trade_license_org_zone_ward",
  ]);
  const tab3 = s.sections[2].fields.map((f) => f.id);
  assert.deepEqual(tab3, [
    "business_village_bn",
    "business_village_en",
    // BUG-11 (owner product decision, 8 Dec 2026): বাড়ি fields in Tab 3
    // after প্রতিষ্ঠানের গ্রাম/হোল্ডিং/এলাকা — deliberate deviation from
    // Prottoyon, which has neither field.
    "house_name",
    "house_known_as",
    "trade_license_capital",
    "business_address_type",
    "org_location",
    "business_thana",
    "post_office_id",
  ]);
  // Post-comparison (30 Nov 2026): ওয়ার্ড নং is the cascade's ward select
  // (depth ward), not a separate number field.
  assert.equal(byId(s).get("org_location")!.constraints?.geographyDepth, "ward");
  const map = byId(s);
  for (const gone of ["business_form", "fiscal_year", "business_ownership", "premises_licence_no", "business_unit_count", "trade_license_number", "employee_count", "business_village", "business_road", "business_holding", "business_post_code", "business_ward_no"])
    assert.equal(map.has(gone), false, gone);
  // Screenshot required marks: start date required, mobile optional.
  assert.equal(map.get("start_date")!.constraints?.required, true);
  assert.equal(map.get("business_mobile")!.constraints?.required, false);
  // প্রকৃতি options verbatim from the screenshot dropdown.
  assert.deepEqual(
    map.get("business_nature")!.options!.map((o) => o.label.bn),
    ["একক", "যৌথ", "কোম্পানি", "লিমিটেড কোম্পানি", "অন্যান্য"],
  );
  // ট্রেড লাইসেন্স এর ধরণ options verbatim from the screenshot dropdown.
  assert.deepEqual(
    map.get("trade_license_type")!.options!.map((o) => o.label.bn),
    ["নতুন", "নবায়ন", "সংশোধন"],
  );
  // কর অঞ্চল এর ওয়ার্ড: owner-decided text input, optional (no invented options).
  const zoneWard = map.get("trade_license_org_zone_ward")!;
  assert.equal(zoneWard.type, "text");
  assert.equal(zoneWard.constraints?.required, false);
  // BUG-11 বাড়ি fields: Md's BN labels verbatim, optional text (assumed
  // spec from labels only — ids/EN labels/optional/tab need Md's
  // confirmation), owner-decision evidence, never a Prottoyon claim.
  const houseName = map.get("house_name")!;
  assert.equal(houseName.type, "text");
  assert.equal(houseName.label.bn, "আপনার বাড়ি");
  assert.equal(houseName.label.en, "Your house");
  assert.equal(houseName.constraints?.required, false);
  assert.match(houseName.evidence?.source ?? "", /BUG-11/);
  const houseKnownAs = map.get("house_known_as")!;
  assert.equal(houseKnownAs.type, "text");
  assert.equal(houseKnownAs.label.bn, "বাড়ি কি নামে পরিচিত");
  assert.equal(houseKnownAs.label.en, "What is the house known as");
  assert.equal(houseKnownAs.constraints?.required, false);
  assert.match(houseKnownAs.evidence?.source ?? "", /BUG-11/);
  // Summary block fields are read-only.
  for (const id of ["summary_name_bn", "summary_name_en", "nid_number", "summary_present_address_bn", "summary_present_address_en", "summary_permanent_address_bn", "summary_permanent_address_en"])
    assert.equal(map.get(id)!.readOnly, true, id);
  // v9 (citizen-route) stays published for pinned applications.
  const v9 = getServiceSchema(42, 9);
  assert.deepEqual(v9.sections[1].fields.map((f) => f.id), [
    "business_nature",
    "trade_license_number",
    "trade_license_capital",
    "employee_count",
    "start_date",
  ]);
  // v10 (Version B, কর অঞ্চল trio in Tab 3) stays published for pinned
  // applications; v11 only moves the trio into Tab 2.
  const v10 = getServiceSchema(42, 10);
  assert.deepEqual(v10.sections[2].fields.map((f) => f.id).slice(0, 3), [
    "trade_license_org_zone_bn",
    "trade_license_org_zone",
    "trade_license_org_zone_ward",
  ]);
  assert.equal(
    v10.sections[1].fields.some((f) => f.id === "trade_license_org_zone_bn"),
    false,
  );
  // v11 (Version B + কর অঞ্চল in Tab 2, no বাড়ি fields) stays published
  // for pinned applications; v12 only adds the two বাড়ি fields to Tab 3.
  const v11 = getServiceSchema(42, 11);
  assert.deepEqual(v11.sections[2].fields.map((f) => f.id), [
    "business_village_bn",
    "business_village_en",
    "trade_license_capital",
    "business_address_type",
    "org_location",
    "business_thana",
    "post_office_id",
  ]);
  assert.equal(byId(v11).has("house_name"), false);
  assert.equal(byId(v11).has("house_known_as"), false);
});

test("SAME-TO-SAME: service 20 asks nothing as required (second-pass correction)", () => {
  const s = getServiceSchema(20);
  // The create step (address type + language boxes) stays required on
  // every form; the service's own fields ask nothing as required.
  for (const section of s.sections.filter((x) => x.id !== "application_context"))
    for (const field of descend(section.fields))
      assert.notEqual(field.constraints?.required, true, field.id);
  const map = byId(s);
  for (const gone of [
    "freedom_fighter_id_number",
    "freedom_fighter_batch_number",
    "freedom_fighter_certificate_number",
    "freedom_fighter_certificate_given_date",
    "freedom_fighter_muktibarta_number",
    "freedom_fighter_indian_gazette",
  ])
    assert.equal(map.has(gone), false, gone);
  assert.equal(map.get("show_relative")!.type, "radio");
});

test("SAME-TO-SAME: services 25/26 are five fields, no repeatable (second-pass correction)", () => {
  for (const no of [25, 26]) {
    const s = getServiceSchema(no);
    assert.equal(s.sections[0].title.bn, "বিবাহের বিবরণ");
    assert.deepEqual(
      s.sections[0].fields.map((f) => f.id),
      [
        "marriage_info_spouse_name_bn",
        "marriage_info_spouse_name",
        "marriage_info_date",
        "kabinnama_number",
        "marriage_registrar_name",
      ],
    );
    assert.equal(byId(s).get("marriage_info_date")!.constraints?.required, true);
  }
});

test("SAME-TO-SAME: option lists replaced verbatim (19 consent 13, 33 corrections 21, 37 reason 3, 38 disability 8)", () => {
  assert.equal(byId(getServiceSchema(19)).get("consent_subject")!.options!.length, 13);
  const corrections = byId(getServiceSchema(33)).get("corrections")!;
  assert.equal(corrections.children![0].options!.length, 21);
  assert.deepEqual(
    byId(getServiceSchema(37)).get("application_voter_area_transfer_reason")!.options!.map((o) => o.label.bn),
    ["বিবাহ", "চাকরি", "অন্যান্য"],
  );
  assert.deepEqual(
    byId(getServiceSchema(38)).get("application_autistic_type")!.options!.map((o) => o.label.bn),
    ["শারীরিক", "দৃষ্টি", "শ্রবণ", "বাক", "বুদ্ধি", "মানসিক", "বহুমাত্রিক", "অন্যান্য"],
  );
});

test("SAME-TO-SAME: heir rows carry the branch-driven number, disabled birth-reg option and read-only NID/DOB", () => {
  for (const no of [3, 4, 7, 31]) {
    const heirs = byId(getServiceSchema(no)).get("heirs")!;
    const children = new Map((heirs.children ?? []).map((f) => [f.id, f]));
    const verifyType = children.get("warish_heir_verify_type")!;
    assert.equal(
      verifyType.options!.find((o) => o.value === "birth_reg")?.disabled,
      true,
      `service ${no}`,
    );
    assert.equal(children.get("warish_heir_nid")!.readOnly, true, `service ${no}`);
    assert.equal(children.get("warish_heir_dob")!.readOnly, true, `service ${no}`);
    assert.ok(children.get("warish_heir_nid")!.labelVariants?.length, `service ${no}`);
  }
});

test("SAME-TO-SAME: service 2 applicant block is read-only and the spouse pair says স্ত্রীর", () => {
  const s = getServiceSchema(2);
  const map = byId(s);
  for (const id of [
    "household_name_en",
    "household_name_bn",
    "household_father_name_en",
    "household_father_name_bn",
    "household_mother_name_en",
    "household_mother_name_bn",
    "date_of_birth",
    "nid_number",
  ])
    assert.equal(map.get(id)!.readOnly, true, id);
  assert.equal(map.get("household_husband_name_bn")!.label.bn, "স্ত্রীর নাম (বাংলায়)");
});

// POST-COMPARISON fixes (owner order, 30 Nov 2026 —
// COMPARISON-PROTTOYON-VS-OURS-CURRENT.md): field orders, the সহোদর
// spelling, licence geography at ward depth, and the branch-required
// behaviour the comparison dump could not see (requiredWhen).
test("SAME-TO-SAME post-comparison: capture field orders on 4/7/31", () => {
  const ids4 = getServiceSchema(4).sections[0]!.fields.map((f) => f.id);
  assert.deepEqual(ids4.slice(8), [
    "death_record_known",
    "warish_info_dod",
    "warish_info_register_no",
    "warish_info_verify_type",
    "warish_info_verify_no",
    "warish_attachment_religion_id",
    "witness_attestations",
  ]);
  for (const no of [7, 31]) {
    const ids = getServiceSchema(no).sections[0]!.fields.map((f) => f.id);
    assert.deepEqual(ids.slice(6), [
      "dead_info_dod",
      "dead_info_reason",
      "dead_info_place",
      "dead_info_relation",
    ], `service ${no}`);
  }
});

test("SAME-TO-SAME post-comparison: List W carries সহোদর ভাই verbatim", () => {
  for (const no of [2, 3, 4, 7, 8, 9, 31]) {
    const rel = [...byId(getServiceSchema(no)).values()].find(
      (f) => f.options?.some((o) => o.value === "full_brother"),
    )!;
    assert.equal(
      rel.options!.find((o) => o.value === "full_brother")!.label.bn,
      "সহোদর ভাই",
      `service ${no}`,
    );
  }
});

test("SAME-TO-SAME post-comparison: licence geography at ward depth, no ward number field", () => {
  for (const no of [36, 41, 42]) {
    const map = byId(getServiceSchema(no));
    assert.equal(map.get("org_location")!.constraints?.geographyDepth, "ward", `service ${no}`);
    assert.equal(map.has("business_ward_no"), false, `service ${no}`);
    assert.equal(validateForm(getServiceSchema(no), getDemoPayload(no)).valid, true, `service ${no}`);
  }
});

test("SAME-TO-SAME post-comparison: branch-required follows the capture (requiredWhen)", () => {
  // Repeatable rows: জাতীয় পরিচয়পত্র নং required under the NID branch,
  // যাচাইকরণ নং optional under অন্যান্য (services 2/8/9 member rows).
  for (const no of [2, 8, 9]) {
    const payload = getDemoPayload(no) as Record<string, unknown>;
    const row = (payload.members as Record<string, unknown>[])[0]!;
    const nidEmpty = validateForm(getServiceSchema(no), {
      ...payload,
      members: [{ ...row, member_verify_type: "nid", member_verify_no: "" }],
    });
    assert.equal(nidEmpty.valid, false, `service ${no} nid branch`);
    const otherEmpty = validateForm(getServiceSchema(no), {
      ...payload,
      members: [{ ...row, member_verify_type: "other", member_verify_no: "" }],
    });
    assert.equal(
      otherEmpty.issues.some((i) => i.path.includes("member_verify_no")),
      false,
      `service ${no} other branch`,
    );
  }
  // Heir rows (3/4/7/31): NID required under the NID branch.
  for (const no of [3, 4, 7, 31]) {
    const payload = getDemoPayload(no) as Record<string, unknown>;
    const row = (payload.heirs as Record<string, unknown>[])[0]!;
    const r = validateForm(getServiceSchema(no), {
      ...payload,
      heirs: [{ ...row, warish_heir_verify_type: "nid", warish_heir_nid: "" }],
    });
    assert.equal(
      r.issues.some((i) => i.path.includes("warish_heir_nid") && i.code === "required"),
      true,
      `service ${no}`,
    );
  }
  // Branch fields (4/17/23/29/39): required when the branch opens.
  const p4 = getDemoPayload(4) as Record<string, unknown>;
  assert.equal(
    validateForm(getServiceSchema(4), { ...p4, death_record_known: "yes", warish_info_dod: "", warish_info_register_no: "" }).valid,
    false,
  );
  for (const no of [17, 23, 29]) {
    const p = getDemoPayload(no) as Record<string, unknown>;
    const r = validateForm(getServiceSchema(no), {
      ...p,
      show_profession: "yes",
      branch_profession_en: "",
      branch_profession_bn: "",
      profession_en: "",
      profession_bn: "",
      other_person_relation: "",
      other_person_name: "",
      other_person_name_bn: "",
    });
    assert.equal(r.valid, false, `service ${no}`);
  }
  const p39 = getDemoPayload(39) as Record<string, unknown>;
  assert.equal(
    validateForm(getServiceSchema(39), { ...p39, relation_person: "yes", spi_relation: "", spi_other_name: "", spi_other_name_bn: "" }).valid,
    false,
  );
});

test("SAME-TO-SAME post-comparison: service 5 deceased label is মৃত ব্যক্তির নাম verbatim", () => {
  const map = byId(getServiceSchema(5));
  assert.equal(
    map.get("authority_delegation_letter_name_bn")!.labelVariants![0]!.label.bn,
    "মৃত ব্যক্তির নাম (বাংলায়)",
  );
  assert.equal(
    map.get("authority_delegation_letter_name_en")!.labelVariants![0]!.label.bn,
    "মৃত ব্যক্তির নাম (ইংরেজিতে)",
  );
});
