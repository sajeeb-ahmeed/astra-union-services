import type { FieldDefinition, FormSchema, Predicate } from "./types.js";
import {
  date,
  findField,
  opt,
  radio,
  relations,
  relationPlaceholder,
  removeFields,
  renameField,
  replaceSectionFields,
  select,
  setOptions,
  t,
  text,
  yesNo,
} from "./same-to-same-helpers.js";

/**
 * SAME-TO-SAME per-service transforms, services 13–24 (see same-to-same.ts).
 * Truth: PLAN-1-24.md fix actions, corrected by the second pass
 * (PROTTOYON-SECOND-PASS-AND-ACCOUNT-AUDIT-2026-11-30.md) for svc19/svc20.
 * Services 13, 14, 15 and 22 need no schema change (globals only / web-side
 * prefill) and are omitted. The create step (application_context) is not
 * restructured here; services 16/18/21/24 only drop their kept-extra fields
 * from it.
 */

function field(schema: FormSchema, id: string): FieldDefinition {
  const found = findField(schema, id);
  if (!found) throw new Error(`SAME-TO-SAME: service ${schema.serviceNo} has no field ${id}.`);
  return found;
}

/** Either income radio = হ্যাঁ reveals (and requires) the shared branch fields. */
const eitherIncomeRadioYes: Predicate = {
  any: [
    { field: "show_profession", equals: "yes" },
    { field: "show_other_income", equals: "yes" },
  ],
};

// ---- svc16 — বিধবা প্রত্যয়ন: Pattern B, drop the 3 kept extras ---------------

const svc16 = (schema: FormSchema): FormSchema =>
  removeFields(schema, ["deceased_spouse_name", "deceased_spouse_name_en", "spouse_death_date"]);

// ---- svc17 — পেশাগত সনদ ------------------------------------------------------
// Prottoyon order: পেশার নাম BN, পেশার নাম EN, আয়ের পরিমাণ (সংখ্যায়),
// আয়ের পরিমাণ (কথায়), the two radios, then the 5 হ্যাঁ-branch fields.
// The top pair keeps the existing profession_bn/profession_en ids (the
// certificate reads them), so the branch profession pair — different fields
// on the reference — takes branch_profession_en/branch_profession_bn ids;
// the other branch fields mirror svc23/29 ids.

const svc17 = (schema: FormSchema): FormSchema => {
  const topBn = { ...field(schema, "profession_bn"), label: t("পেশার নাম (বাংলায়)", "Occupation name (in Bangla)") };
  const topEn = { ...field(schema, "profession_en"), label: t("পেশার নাম (ইংরেজিতে)", "Occupation name (in English)") };
  return replaceSectionFields(schema, "profession", [
    topBn,
    topEn,
    text("income_info_amount", "আয়ের পরিমাণ (সংখ্যায়)", "Income amount (in figures)", true),
    text("income_info_amount_word", "আয়ের পরিমাণ (কথায়)", "Income amount (in words)", true, { max: 300 }),
    radio("show_profession", "আপনার পেশা দেখাতে চান?", "Do you want to show your occupation?", false, yesNo),
    radio("show_other_income", "অন্য কারো পেশা দেখাতে চান?", "Do you want to show someone else's occupation?", false, yesNo),
    text("branch_profession_en", "পেশা (ইংরেজিতে)", "Occupation (in English)", false, {
      visibleWhen: eitherIncomeRadioYes,
      requiredWhen: eitherIncomeRadioYes,
    }),
    text("branch_profession_bn", "পেশা (বাংলায়)", "Occupation (in Bangla)", false, {
      visibleWhen: eitherIncomeRadioYes,
      requiredWhen: eitherIncomeRadioYes,
    }),
    select("other_person_relation", "সম্পর্ক (কার পেশা?)", "Relationship (whose occupation?)", false, relations, {
      placeholder: relationPlaceholder,
      visibleWhen: eitherIncomeRadioYes,
      requiredWhen: eitherIncomeRadioYes,
    }),
    text("other_person_name", "নাম (ইংরেজিতে)", "Name (in English)", false, {
      visibleWhen: eitherIncomeRadioYes,
      requiredWhen: eitherIncomeRadioYes,
    }),
    text("other_person_name_bn", "নাম (বাংলায়)", "Name (in Bangla)", false, {
      visibleWhen: eitherIncomeRadioYes,
      requiredWhen: eitherIncomeRadioYes,
    }),
  ]);
};

// ---- svc18 — সম্প্রদায় সনদ: Pattern B, drop the kept extra -------------------

const svc18 = (schema: FormSchema): FormSchema => removeFields(schema, ["community_type_id"]);

// ---- svc19 — অভিভাবক সম্মতি সনদ ----------------------------------------------
// Child-pair labels get the missing space; সম্মতির বিষয় becomes the second
// pass's complete 13 options verbatim, in reference order. Existing values
// are kept for the same options (label corrected where Prottoyon's wording
// differs); the 6 genuinely new labels get new slug values.

const svc19 = (schema: FormSchema): FormSchema => {
  let out = renameField(schema, "consent_child_name_bn", "সন্তান এর নাম (বাংলায়)", "Child's name (in Bangla)");
  out = renameField(out, "consent_child_name_en", "সন্তান এর নাম (ইংরেজিতে)", "Child's name (in English)");
  out = setOptions(out, "consent_subject", [
    opt("police", "পুলিশ বাহিনীতে যোগদানে", "Joining the police"),
    opt("army", "সেনা বাহিনীতে যোগদানে", "Joining the army"),
    opt("navy", "নৌ বাহিনীতে যোগদানে", "Joining the navy"),
    opt("air_force", "বিমান বাহিনীতে যোগদানে", "Joining the air force"),
    opt("bgb", "বিজিবি-তে যোগদানে", "Joining the BGB"),
    opt("ansar", "আনসার বাহিনীতে যোগদানে", "Joining the Ansar"),
    opt("job", "চাকরিতে যোগদানে", "Joining a job"),
    opt("job_abroad", "বিদেশে চাকরিতে যোগদানে", "Joining a job abroad"),
    opt("higher_education_abroad", "বিদেশে উচ্চশিক্ষা গ্রহণে", "Pursuing higher education abroad"),
    opt("higher_education_home", "দেশে উচ্চশিক্ষা গ্রহণে", "Pursuing higher education in the country"),
    opt("passport", "পাসপোর্ট গ্রহণে", "Obtaining a passport"),
    opt("marriage", "বিবাহ বন্ধনে আবদ্ধ হতে", "Getting married"),
    opt("other", "অন্যান্য", "Other"),
  ]);
  return out;
};

// ---- svc20 — মুক্তিযোদ্ধা প্রত্যয়ন (second-pass correction wins) -------------
// NO field is required. Fields: গেজেট নম্বর, গেজেটের তারিখ, the relative
// radio, then the হ্যাঁ-branch trio (visible only, never required). The 6
// extra freedom-fighter fields do not exist on the reference — removed.

const svc20 = (schema: FormSchema): FormSchema => {
  const withoutExtras = removeFields(schema, [
    "freedom_fighter_id_number",
    "freedom_fighter_batch_number",
    "freedom_fighter_certificate_number",
    "freedom_fighter_certificate_given_date",
    "freedom_fighter_muktibarta_number",
    "freedom_fighter_indian_gazette",
  ]);
  const gazetteNumber: FieldDefinition = {
    ...field(withoutExtras, "freedom_fighter_gazette_number"),
    label: t("গেজেট নম্বর", "Gazette number"),
  };
  const showRelative: FieldDefinition = {
    ...field(withoutExtras, "show_relative"),
    type: "radio",
    label: t("আপনি কি মুক্তিযোদ্ধার আত্মীয়ের তথ্য দেখাতে চান?", "Do you want to show your freedom fighter relative's information?"),
    options: yesNo,
  };
  const relativeYes: Predicate = { field: "show_relative", equals: "yes" };
  return replaceSectionFields(
    withoutExtras,
    "freedom_fighter",
    [
      gazetteNumber,
      date("freedom_fighter_gazette_date", "গেজেটের তারিখ", "Gazette date"),
      showRelative,
      text("freedom_fighter_name", "মুক্তিযোদ্ধার নাম (ইংরেজিতে)", "Freedom fighter's name (in English)", false, {
        visibleWhen: relativeYes,
      }),
      text("freedom_fighter_name_bn", "মুক্তিযোদ্ধার নাম (বাংলায়)", "Freedom fighter's name (in Bangla)", false, {
        visibleWhen: relativeYes,
      }),
      select("freedom_fighter_relation", "সম্পর্ক (আপনি মুক্তিযোদ্ধার কি হন?)", "Relationship (what are you to the freedom fighter?)", false, relations, {
        placeholder: relationPlaceholder,
        visibleWhen: relativeYes,
      }),
    ],
    t("মুক্তিযোদ্ধা সম্পর্কিত তথ্য", "Freedom fighter's details"),
  );
};

// ---- svc21 — কৃষি প্রত্যয়ন: Pattern B, drop the 2 kept extras ----------------

const svc21 = (schema: FormSchema): FormSchema =>
  removeFields(schema, ["farming_activity", "farming_activity_en"]);

// ---- svc23 — বার্ষিক আয়ের সনদ -------------------------------------------------
// Amount pair relabelled (কথায় now REQUIRED); both toggles become radios;
// হ্যাঁ on either radio reveals all 5 branch fields (profession EN before
// BN, name EN before BN), all required while visible.

const svc23 = (schema: FormSchema): FormSchema => {
  const amount: FieldDefinition = {
    ...field(schema, "income_info_amount"),
    label: t("আয়ের পরিমাণ (সংখ্যায়)", "Income amount (in figures)"),
  };
  const amountWordBase = field(schema, "income_info_amount_word");
  const amountWord: FieldDefinition = {
    ...amountWordBase,
    label: t("আয়ের পরিমাণ (কথায়)", "Income amount (in words)"),
    constraints: { ...amountWordBase.constraints, required: true },
  };
  const showProfession: FieldDefinition = {
    ...field(schema, "show_profession"),
    type: "radio",
    label: t("আপনার পেশা দেখাতে চান?", "Do you want to show your occupation?"),
    options: yesNo,
  };
  const showOtherIncome: FieldDefinition = {
    ...field(schema, "show_other_income"),
    type: "radio",
    label: t("অন্য কারো পেশা দেখাতে চান?", "Do you want to show someone else's occupation?"),
    options: yesNo,
  };
  const branch = (id: string, bn: string, en: string): FieldDefinition => ({
    ...field(schema, id),
    label: t(bn, en),
    visibleWhen: eitherIncomeRadioYes,
    requiredWhen: eitherIncomeRadioYes,
  });
  return replaceSectionFields(schema, "income", [
    amount,
    amountWord,
    showProfession,
    showOtherIncome,
    branch("profession_en", "পেশা (ইংরেজিতে)", "Occupation (in English)"),
    branch("profession_bn", "পেশা (বাংলায়)", "Occupation (in Bangla)"),
    branch("other_person_relation", "সম্পর্ক (কার পেশা?)", "Relationship (whose occupation?)"),
    branch("other_person_name", "নাম (ইংরেজিতে)", "Name (in English)"),
    branch("other_person_name_bn", "নাম (বাংলায়)", "Name (in Bangla)"),
  ]);
};

// ---- svc24 — এতিম সনদ: Pattern B, drop the 10 kept extras --------------------

const svc24 = (schema: FormSchema): FormSchema =>
  removeFields(schema, [
    "orphan_deceased_parent",
    "orphan_father_name_bn",
    "orphan_father_name_en",
    "orphan_father_death_date",
    "orphan_mother_name_bn",
    "orphan_mother_name_en",
    "orphan_mother_death_date",
    "orphan_guardian_name_bn",
    "orphan_guardian_name_en",
    "orphan_guardian_relation",
  ]);

export const transforms: Record<number, (schema: FormSchema) => FormSchema> = {
  16: svc16,
  17: svc17,
  18: svc18,
  19: svc19,
  20: svc20,
  21: svc21,
  23: svc23,
  24: svc24,
};
