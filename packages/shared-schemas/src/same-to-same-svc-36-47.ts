import type { FormSchema, FormSection } from "./types.js";
import {
  addFields,
  attachment,
  date,
  email,
  licenceAddressFields,
  mobile,
  number,
  observed,
  opt,
  relationPlaceholder,
  relations,
  removeFields,
  renameField,
  replaceSections,
  section,
  select,
  setOptions,
  setStepped,
  setType,
  t,
  text,
} from "./same-to-same-helpers.js";

/**
 * SAME-TO-SAME per-service transforms, services 36–47 (see same-to-same.ts).
 * Field lists follow the SECOND PASS of the 30 Nov 2026 Prottoyon
 * citizen-route live capture
 * (~/workspace/astra-logs/same-to-same-audit/PROTTOYON-SECOND-PASS-AND-ACCOUNT-AUDIT-2026-11-30.md),
 * which wins over PLAN-25-47.md wherever they differ. Field ids are kept
 * wherever the reference field means the same thing as an existing field.
 * The incoming schema has already passed the global transform: the create
 * step (application_context) is retained as the LAST section throughout.
 */

/** The create step of the incoming schema (retained last, per the globals). */
function createStepOf(schema: FormSchema): FormSection {
  const step = schema.sections.find((s) => s.id === "application_context");
  if (!step) throw new Error(`SAME-TO-SAME: service ${schema.serviceNo} has no create step.`);
  return step;
}

// ---- svc36 অনাপত্তি সনদ (No Objection Certificate) — 3 tabs + create step ----

function svc36(schema: FormSchema): FormSchema {
  const tab1 = section("general_info", "১. সাধারণ তথ্য", "1. General information", [
    text("noc_org_name_bn", "প্রতিষ্ঠানের নাম (বাংলায়)", "Institution name (in Bangla)", true),
    text("noc_org_name", "প্রতিষ্ঠানের নাম (ইংরেজিতে)", "Institution name (in English)", true),
    text("noc_proprietor_bn", "আবেদনকারীর নাম (বাংলায়)", "Applicant's name (in Bangla)", true),
    text("noc_proprietor", "আবেদনকারীর নাম (ইংরেজিতে)", "Applicant's name (in English)", true),
    mobile("business_mobile", "আবেদনকারীর মোবাইল নম্বর", "Applicant's mobile number", true),
    text("nid_number", "আবেদনকারীর জাতীয় পরিচয়পত্র নম্বর", "Applicant's national ID number", true),
    email("business_email", "আবেদনকারীর ই-মেইল", "Applicant's email"),
  ]);
  const tab2 = section("schedule", "২. প্রতিষ্ঠানের তফসিল", "2. Institution schedule", [
    text("mouza_name_bn", "মৌজার নাম (বাংলায়)", "Mouza name (in Bangla)", true),
    text("mouza_name_en", "মৌজার নাম (ইংরেজিতে)", "Mouza name (in English)", true),
    text("mouza_no", "মৌজা নং (ইংরেজিতে)", "Mouza number (in English)", true),
    text("khatian_no", "খতিয়ান নং (ইংরেজিতে)", "Khatian number (in English)", true),
    text("dag_no", "দাগ নং (ইংরেজিতে)", "Dag number (in English)", true),
    text("land_amount", "জমির পরিমাণ (শতাংশ)", "Land area (decimals)"),
  ]);
  const tab3 = section("address_info", "৩. প্রতিষ্ঠানের ঠিকানার তথ্য", "3. Institution address information", licenceAddressFields());
  return setStepped(replaceSections(schema, [tab1, tab2, tab3, createStepOf(schema)]));
}

// ---- svc37 ভোটার এলাকা স্থানান্তর প্রত্যয়ন (Voter Area Transfer) ----

function svc37(schema: FormSchema): FormSchema {
  return setOptions(schema, "application_voter_area_transfer_reason", [
    opt("marriage", "বিবাহ", "Marriage"),
    opt("job", "চাকরি", "Job"),
    opt("other", "অন্যান্য", "Other"),
  ]);
}

// ---- svc38 প্রতিবন্ধী সনদ (Disability Certificate) ----

function svc38(schema: FormSchema): FormSchema {
  let out = renameField(schema, "application_autistic_type", "প্রতিবন্ধীর ধরণ", "Type of disability");
  out = setOptions(out, "application_autistic_type", [
    opt("physical", "শারীরিক", "Physical"),
    opt("visual", "দৃষ্টি", "Visual"),
    opt("hearing", "শ্রবণ", "Hearing"),
    opt("speech", "বাক", "Speech"),
    opt("intellectual", "বুদ্ধি", "Intellectual"),
    opt("mental", "মানসিক", "Mental"),
    opt("multiple", "বহুমাত্রিক", "Multiple"),
    opt("other", "অন্যান্য", "Other"),
  ]);
  return out;
}

// ---- svc39 একই ব্যক্তির প্রত্যয়ন (Same Person Attestation) ----

const relationPersonYes = { field: "relation_person", equals: "yes" } as const;

function svc39(schema: FormSchema): FormSchema {
  let out = renameField(schema, "spi_name_bn", "একই ব্যক্তির নাম (বাংলায়)", "Same person's name (in Bangla)");
  out = renameField(out, "spi_name_en", "একই ব্যক্তির নাম (ইংরেজিতে)", "Same person's name (in English)");
  out = setType(out, "relation_person", "radio");
  out = addFields(
    out,
    "application_context",
    [
      select("spi_relation", "সম্পর্ক (কার নাম?)", "Relationship (whose name?)", false, relations, {
        visibleWhen: relationPersonYes,
        requiredWhen: relationPersonYes,
        placeholder: relationPlaceholder,
      }),
      text("spi_other_name", "নাম (ইংরেজিতে)", "Name (in English)", false, {
        visibleWhen: relationPersonYes,
        requiredWhen: relationPersonYes,
      }),
      text("spi_other_name_bn", "নাম (বাংলায়)", "Name (in Bangla)", false, {
        visibleWhen: relationPersonYes,
        requiredWhen: relationPersonYes,
      }),
      text("spi_verify_no", "যাচাইকরণ নম্বর", "Verification number", false, {
        visibleWhen: relationPersonYes,
      }),
    ],
    "relation_person",
  );
  return out;
}

// ---- svc40 উপজাতি সনদ (Indigenous Community Certificate) ----

function svc40(schema: FormSchema): FormSchema {
  return removeFields(schema, ["community_name", "community_name_en"]);
}

// ---- svc41 প্রিমিসেস লাইসেন্স (Premises Licence) — 2 groups + create step ----

function svc41(schema: FormSchema): FormSchema {
  const group1 = section("business_info", "প্রতিষ্ঠানের তথ্য", "Institution information", [
    text("primises_license_org_name_bn", "প্রতিষ্ঠানের নাম (বাংলায়)", "Institution name (in Bangla)", true),
    text("primises_license_org_name", "প্রতিষ্ঠানের নাম (ইংরেজিতে)", "Institution name (in English)", true),
    // Owner decision (30 Nov 2026): প্রতিষ্ঠানের ধরণ is a free-text input,
    // optional — the reference select's option list was never retained,
    // and the owner chose text over inventing options.
    text("business_nature", "প্রতিষ্ঠানের ধরণ", "Type of institution"),
    text("primises_license_proprietor_bn", "মালিকের নাম (বাংলায়)", "Owner's name (in Bangla)", true),
    text("primises_license_proprietor", "মালিকের নাম (ইংরেজিতে)", "Owner's name (in English)", true),
    mobile("business_mobile", "মালিকের মোবাইল নম্বর", "Owner's mobile number", true),
  ]);
  const group2 = section("address_info", "প্রতিষ্ঠানের ঠিকানার তথ্য", "Institution address information", licenceAddressFields());
  return replaceSections(schema, [group1, group2, createStepOf(schema)]);
}

// ---- svc42 ট্রেড লাইসেন্স (Trade Licence) — 3 tabs + create step ----
// Citizen-route version (v9). SUPERSEDED by Version B below (owner
// decision 30 Nov 2026: the screenshot form is final) — retained as a
// published version for pinned applications.

function svc42(schema: FormSchema): FormSchema {
  const tab1 = section("general_info", "১. সাধারণ তথ্য", "1. General information", [
    text("business_name_bn", "প্রতিষ্ঠানের নাম (বাংলায়)", "Institution name (in Bangla)", true),
    text("business_name_en", "প্রতিষ্ঠানের নাম (ইংরেজিতে)", "Institution name (in English)", true),
    text("proprietor_name_bn", "আবেদনকারীর নাম (বাংলায়)", "Applicant's name (in Bangla)", true),
    text("proprietor_name_en", "আবেদনকারীর নাম (ইংরেজিতে)", "Applicant's name (in English)", true),
    mobile("business_mobile", "আবেদনকারীর মোবাইল নম্বর", "Applicant's mobile number", true),
    text("nid_number", "আবেদনকারীর জাতীয় পরিচয়পত্র নম্বর", "Applicant's national ID number", true),
    email("business_email", "আবেদনকারীর ই-মেইল", "Applicant's email"),
  ]);
  const tab2 = section("business_info", "২. প্রতিষ্ঠানের তথ্য", "2. Institution information", [
    // PENDING-OPTIONS: ব্যবসার ধরণ option list was opened in the second
    // pass but not retained — fill in after one more capture; do not invent.
    select("business_nature", "ব্যবসার ধরণ", "Type of business", true, []),
    text("trade_license_number", "ট্রেড লাইসেন্স নম্বর", "Trade licence number"),
    number("trade_license_capital", "মূলধন (টাকা)", "Capital (taka)", true),
    number("employee_count", "কর্মচারীর সংখ্যা", "Number of employees"),
    date("start_date", "ব্যবসা শুরুর তারিখ", "Business start date"),
  ]);
  const tab3 = section("address_info", "৩. প্রতিষ্ঠানের ঠিকানার তথ্য", "3. Institution address information", licenceAddressFields());
  return setStepped(replaceSections(schema, [tab1, tab2, tab3, createStepOf(schema)]));
}

// ---- svc42 ট্রেড লাইসেন্স (Trade Licence) VERSION B — owner's screenshots ----
// Owner decision (30 Nov 2026): the screenshot version (Version B) is
// final, superseding the citizen-route v9 above. Field list, order,
// labels, required marks and option lists follow the owner's 30 Nov
// screenshots of the Prottoyon trade-licence form (3 tabs) +
// GAP-REPORT.md svc42 ([LIVE] + [CAT], which agree). Applied on top of
// v9 as v10 (buildSvc42VersionBVersion in same-to-same.ts); v9 stays
// published for pinned applications.
//
// Named deviations from the screenshots (no silent drops):
//  - কর অঞ্চল এর ওয়ার্ড: owner decision (30 Nov) — TEXT input, optional,
//    instead of the reference select (its option list was never recorded).
//  - থানা / ডাকঘর / ওয়ার্ড নং: reference selects whose option lists were
//    never recorded — kept as the text/number fields the citizen-route
//    build already used (no invented options).
//  - স্বত্বাধিকারীর তথ্য summary block: the form system has no display-only
//    block, so it is rendered as read-only fields prefilled from the
//    citizen profile (NID via the audited reveal, id nid_number). The
//    "কোন তথ্য ভুল থাকলে পরিবর্তন করতে ক্লিক করুন" correction link has no
//    field equivalent and is NOT built (citizens edit their profile).
//  - The renewal/verify form (অনুমোদিত ট্রেড লাইসেন্স নম্বর) is a separate
//    Prottoyon flow — not built here (named gap).

function tradeVersionBAddressFields() {
  return [
    text("trade_license_org_zone_bn", "কর অঞ্চল (বাংলায়)", "Tax zone (in Bangla)"),
    text("trade_license_org_zone", "কর অঞ্চল (ইংরেজিতে)", "Tax zone (in English)"),
    text("trade_license_org_zone_ward", "কর অঞ্চল এর ওয়ার্ড", "Tax zone ward"),
    text("business_village_bn", "প্রতিষ্ঠানের গ্রাম/হোল্ডিং/এলাকা (বাংলায়)", "Institution village/holding/area (in Bangla)", true),
    text("business_village_en", "প্রতিষ্ঠানের গ্রাম/হোল্ডিং/এলাকা (ইংরেজিতে)", "Institution village/holding/area (in English)", true),
    number("trade_license_capital", "মূলধন সংখ্যায় (ইংরেজিতে)", "Capital in figures (in English)", true),
    select("business_address_type", "ঠিকানার ধরণ", "Address type", true, [
      opt("city_corporation", "সিটি কর্পোরেশন", "City corporation"),
      opt("municipality", "পৌরসভা", "Municipality"),
      opt("union", "ইউনিয়ন", "Union"),
    ]),
    {
      id: "org_location",
      type: "geography" as const,
      label: t("বিভাগ / জেলা / থানা-উপজেলা / ইউনিয়ন / ওয়ার্ড", "Division / district / thana-upazila / union / ward"),
      // Owner order (30 Nov 2026, post-comparison): ওয়ার্ড নং is a select in
      // the cascade (ইউনিয়ন/ওয়ার্ড), not a separate number field.
      constraints: { required: true, geographyDepth: "ward" as const },
      evidence: observed,
    },
    text("business_thana", "থানা", "Police station", false, { max: 80 }),
    text("post_office_id", "ডাকঘর", "Post office", true, { max: 80 }),
  ];
}

export function svc42VersionB(schema: FormSchema): FormSchema {
  const tab1 = section("general_info", "১. সাধারণ তথ্য", "1. General information", [
    text("proprietor_name_bn", "স্বত্বাধিকারী/প্রোপ্রাইটর নাম (বাংলায়)", "Proprietor's name (in Bangla)", true),
    text("proprietor_name_en", "স্বত্বাধিকারী/প্রোপ্রাইটর নাম (ইংরেজিতে)", "Proprietor's name (in English)", true),
    text("proprietor_mother_name_bn", "মাতার নাম (বাংলায়)", "Mother's name (in Bangla)", true),
    text("proprietor_mother_name", "মাতার নাম (ইংরেজিতে)", "Mother's name (in English)", true),
    text("proprietor_father_name_bn", "পিতার নাম (বাংলায়)", "Father's name (in Bangla)", true),
    text("proprietor_father_name", "পিতার নাম (ইংরেজিতে)", "Father's name (in English)", true),
    text("proprietor_spouse_name_bn", "স্বামী/স্ত্রীর নাম (বাংলায়)", "Spouse's name (in Bangla)"),
    text("proprietor_spouse_name", "স্বামী/স্ত্রীর নাম (ইংরেজিতে)", "Spouse's name (in English)"),
    email("business_email", "ইমেইল", "Email"),
    mobile("business_mobile", "মোবাইল নম্বর", "Mobile number"),
    // স্বত্বাধিকারীর তথ্য summary block (read-only, profile-prefilled).
    text("summary_name_bn", "নাম (বাংলায়)", "Name (in Bangla)", false, { readOnly: true }),
    text("summary_name_en", "নাম (ইংরেজিতে)", "Name (in English)", false, { readOnly: true }),
    text("nid_number", "জাতীয় পরিচয়পত্র / জন্ম নিবন্ধন নং", "National ID / birth registration number", false, { readOnly: true, max: 30 }),
    text("summary_present_address_bn", "বর্তমান ঠিকানা (বাংলায়)", "Present address (in Bangla)", false, { readOnly: true, max: 500 }),
    text("summary_present_address_en", "বর্তমান ঠিকানা (ইংরেজিতে)", "Present address (in English)", false, { readOnly: true, max: 500 }),
    text("summary_permanent_address_bn", "স্থায়ী ঠিকানা (বাংলায়)", "Permanent address (in Bangla)", false, { readOnly: true, max: 500 }),
    text("summary_permanent_address_en", "স্থায়ী ঠিকানা (ইংরেজিতে)", "Permanent address (in English)", false, { readOnly: true, max: 500 }),
  ]);
  const tab2 = section("business_info", "২. প্রতিষ্ঠানের তথ্য", "2. Institution information", [
    text("business_name_bn", "প্রতিষ্ঠানের নাম (বাংলায়)", "Institution name (in Bangla)", true),
    text("business_name_en", "প্রতিষ্ঠানের নাম (ইংরেজিতে)", "Institution name (in English)", true),
    text("business_type_bn", "প্রতিষ্ঠানের ধরণ (বাংলায়)", "Type of institution (in Bangla)", true),
    text("business_type_en", "প্রতিষ্ঠানের ধরণ (ইংরেজিতে)", "Type of institution (in English)", true),
    select("business_nature", "প্রতিষ্ঠানের প্রকৃতি", "Nature of institution", true, [
      opt("individual", "একক", "Individual"),
      opt("joint", "যৌথ", "Joint"),
      opt("company", "কোম্পানি", "Company"),
      opt("limited_company", "লিমিটেড কোম্পানি", "Limited Company"),
      opt("other", "অন্যান্য", "Others"),
    ], { placeholder: t("প্রতিষ্ঠানের প্রকৃতি নির্বাচন করুন", "Select the nature of institution") }),
    select("trade_license_type", "ট্রেড লাইসেন্স এর ধরণ", "Type of trade licence", true, [
      opt("new", "নতুন", "New"),
      opt("renewal", "নবায়ন", "Renewal"),
      opt("amendment", "সংশোধন", "Amendment"),
    ], { placeholder: t("ট্রেড লাইসেন্স এর ধরণ নির্বাচন করুন", "Select the type of trade licence") }),
    date("start_date", "ব্যবসা শুরুর তারিখ (ইংরেজিতে)", "Business start date (in English)", true),
    text("trade_license_tin_no", "TIN নম্বর (ইংরেজিতে)", "TIN number (in English)", false, { max: 30 }),
    text("trade_license_bin_no", "BIN নম্বর (ইংরেজিতে)", "BIN number (in English)", false, { max: 30 }),
    attachment("business_evidence_attachment", "প্রতিষ্ঠানের প্রমাণাদির সংযুক্তি", "Attachment of institution evidence", false),
  ]);
  const tab3 = section("address_info", "৩. প্রতিষ্ঠানের ঠিকানার তথ্য", "3. Institution address information", tradeVersionBAddressFields());
  return setStepped(replaceSections(schema, [tab1, tab2, tab3, createStepOf(schema)]));
}

// ---- svc42 বাড়ি fields (BUG-11, owner product decision 8 Dec 2026) ----
// Md ordered two fields on the Trade Licence form: "আপনার বাড়ি" and
// "বাড়ি কি নামে পরিচিত". DELIBERATE DEVIATION from Prottoyon: the
// Prottoyon capture has neither field (its svc42 asks প্রতিষ্ঠানের
// গ্রাম/হোল্ডিং/এলাকা), so this does NOT restore parity — it overrides
// the same-to-same freeze for these two fields only, per Md's decision.
// Spec assumed from Md's labels only (ids/type/optional/tab/EN labels
// need Md's confirmation before merge): optional text inputs in Tab 3
// (address_info) after প্রতিষ্ঠানের গ্রাম/হোল্ডিং/এলাকা, maxLength 150
// like the neighbouring address text fields. Applied on top of v11 as
// v12 (buildSvc42HouseFieldsVersion in same-to-same.ts); v11 stays
// published for pinned applications. কর অর্থবছর / সম্পত্তির বিবরণ are
// NOT removed here — operational v11 never asked them (fiscal_year was
// removed in Version B; সম্পত্তির বিবরণ belongs to svc1).

export const SVC42_HOUSE_FIELD_IDS: readonly string[] = [
  "house_name",
  "house_known_as",
];

export function svc42HouseFields(schema: FormSchema): FormSchema {
  return addFields(
    schema,
    "address_info",
    [
      text("house_name", "আপনার বাড়ি", "Your house"),
      text("house_known_as", "বাড়ি কি নামে পরিচিত", "What is the house known as"),
    ],
    "business_village_en",
  );
}

// ---- svc43 ভোটার তালিকায় নাম অন্তর্ভুক্তির প্রত্যয়ন (Voter List Inclusion) ----

function svc43(schema: FormSchema): FormSchema {
  return removeFields(schema, ["omission_details", "omission_details_en"]);
}

// ---- svc44 পুনঃবিবাহ না করার প্রত্যয়ন (Non-Remarriage Attestation) ----

function svc44(schema: FormSchema): FormSchema {
  return removeFields(schema, [
    "previous_spouse_name",
    "previous_spouse_name_en",
    "marriage_end_type",
    "spouse_death_date",
    "divorce_date",
  ]);
}

// ---- svc45 স্থায়ী বাসিন্দা প্রত্যয়ন (Permanent Resident Certificate) ----

function svc45(schema: FormSchema): FormSchema {
  return removeFields(schema, ["residence_since"]);
}

// ---- svc46 যানবাহন লাইসেন্স (Vehicle Licence) — 2 tabs + create step ----

function svc46(schema: FormSchema): FormSchema {
  const tab1 = section("general_info", "১. সাধারণ তথ্য", "1. General information", [
    text("transport_license_proprietor_bn", "আবেদনকারীর নাম (বাংলায়)", "Applicant's name (in Bangla)", true),
    text("transport_license_proprietor", "আবেদনকারীর নাম (ইংরেজিতে)", "Applicant's name (in English)", true),
    mobile("transport_license_mobile", "আবেদনকারীর মোবাইল নম্বর", "Applicant's mobile number", true),
    text("nid_number", "আবেদনকারীর জাতীয় পরিচয়পত্র নম্বর", "Applicant's national ID number", true),
    email("transport_license_email", "আবেদনকারীর ই-মেইল", "Applicant's email"),
  ]);
  const tab2 = section("vehicle_info", "২. যানবাহনের তথ্য", "2. Vehicle information", [
    // Owner decision (30 Nov 2026): যানবাহনের ধরণ is a free-text input,
    // required — the reference select's option list was never retained,
    // and the owner chose text over inventing options.
    text("vehicle_type", "যানবাহনের ধরণ", "Vehicle type", true),
    text("vehicle_number", "যানবাহনের নম্বর", "Vehicle number", true),
    text("vehicle_model", "যানবাহনের মডেল", "Vehicle model"),
    text("vehicle_engine_no", "ইঞ্জিন নম্বর", "Engine number"),
    text("vehicle_chassis_no", "চেসিস নম্বর", "Chassis number"),
    date("vehicle_registration_date", "রেজিস্ট্রেশনের তারিখ", "Registration date"),
  ]);
  return setStepped(replaceSections(schema, [tab1, tab2, createStepOf(schema)]));
}

// svc47 বিবিধ সনদ: globals only — no per-service transform.

export const transforms: Record<number, (schema: FormSchema) => FormSchema> = {
  36: svc36,
  37: svc37,
  38: svc38,
  39: svc39,
  40: svc40,
  41: svc41,
  42: svc42,
  43: svc43,
  44: svc44,
  45: svc45,
  46: svc46,
};
