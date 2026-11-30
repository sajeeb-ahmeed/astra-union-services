import type { FormSchema, Predicate } from "./types.js";
import {
  date,
  heirRowSameToSame,
  opt,
  radio,
  relations,
  relationPlaceholder,
  removeFields,
  renameField,
  reorderFields,
  repeatable,
  replaceSectionFields,
  replaceSections,
  section,
  select,
  setOptions,
  setRequired,
  t,
  text,
  yesNo,
} from "./same-to-same-helpers.js";

/**
 * SAME-TO-SAME per-service transforms, services 25–35 (see same-to-same.ts).
 * Fix actions from PLAN-25-47.md, with the second-pass corrections winning:
 * svc25/26 have NO repeatable block (5 fields only, group বিবাহের বিবরণ) and
 * svc33's তথ্য সংশোধন এর ধরণ list is the second-pass 21 options verbatim.
 * svc34 needs globals only and svc35's show_marital_status removal is
 * pending verification — both are omitted here.
 */

// svc25 বিবাহিত প্রত্যয়ন + svc26 যৌতুক বিহীন বিবাহ প্রত্যয়ন — identical.
// Second pass (wins over PLAN-25-47's repeatable block): group বিবাহের বিবরণ,
// exactly 5 fields. The three spouse-ID fields are removed, the spouse-name
// labels become স্বামী/স্ত্রীর নাম (BN first, as captured), বিবাহের তারিখ is
// required, and কাবিননামা নম্বর + বিবাহ রেজিস্ট্রার (কাজী) এর নাম are added.
function marriage(schema: FormSchema): FormSchema {
  return replaceSectionFields(
    schema,
    "marriage",
    [
      text("marriage_info_spouse_name_bn", "স্বামী/স্ত্রীর নাম (বাংলায়)", "Spouse's name (in Bangla)", true),
      text("marriage_info_spouse_name", "স্বামী/স্ত্রীর নাম (ইংরেজিতে)", "Spouse's name (in English)", true),
      date("marriage_info_date", "বিবাহের তারিখ", "Date of marriage", true),
      text("kabinnama_number", "কাবিননামা নম্বর", "Kabinnama number", false, { max: 50 }),
      text("marriage_registrar_name", "বিবাহ রেজিস্ট্রার (কাজী) এর নাম", "Marriage registrar's (Kazi's) name"),
    ],
    t("বিবাহের বিবরণ", "Marriage details"),
  );
}

// svc29 মাসিক আয়ের সনদ — amount labels + number→text, both toggles become
// radio হ্যাঁ/না with the Prottoyon labels, and the branch is restructured
// like svc23: হ্যাঁ on either toggle reveals all 5 fields (পেশা EN before BN,
// সম্পর্ক (কার পেশা?), নাম EN, নাম BN), required when visible.
function monthlyIncome(schema: FormSchema): FormSchema {
  const branch: Predicate = {
    any: [
      { field: "show_profession", equals: "yes" },
      { field: "show_other_income", equals: "yes" },
    ],
  };
  const branchExtra = { visibleWhen: branch, requiredWhen: branch };
  return replaceSectionFields(schema, "income", [
    text("income_info_amount", "আয়ের পরিমাণ (সংখ্যায়)", "Income amount (in figures)", true),
    text("income_info_amount_word", "আয়ের পরিমাণ (কথায়)", "Income amount (in words)", false, { max: 300 }),
    radio("show_profession", "আপনার পেশা দেখাতে চান?", "Do you want to show your occupation?", false, yesNo),
    radio("show_other_income", "অন্য কারো পেশা দেখাতে চান?", "Do you want to show someone else's occupation?", false, yesNo),
    text("profession_en", "পেশা (ইংরেজিতে)", "Occupation (in English)", false, branchExtra),
    text("profession_bn", "পেশা (বাংলায়)", "Occupation (in Bangla)", false, branchExtra),
    select("other_person_relation", "সম্পর্ক (কার পেশা?)", "Relationship (whose occupation?)", false, relations, {
      placeholder: relationPlaceholder,
      ...branchExtra,
    }),
    text("other_person_name", "নাম (ইংরেজিতে)", "Name (in English)", false, branchExtra),
    text("other_person_name_bn", "নাম (বাংলায়)", "Name (in Bangla)", false, branchExtra),
  ]);
}

// svc31 অবিবাহিত অবস্থায় মৃত্যু সনদ — মৃত্যুর স্থান / মৃত্যুর কারণ merge to single
// required fields, মাতার নাম pair + মৃত্যুর তারিখ become required, the death
// register number goes, the relation label becomes আপনি মৃত ব্যক্তির সম্পর্কে
// কী হতেন?, and the ওয়ারিশ repeatable (svc3's "heirs" id + heir rows) is added.
function deathWhileUnmarried(schema: FormSchema): FormSchema {
  let out = removeFields(schema, ["dead_info_register_no", "dead_info_place_bn", "dead_info_reason_bn"]);
  out = renameField(out, "dead_info_place", "মৃত্যুর স্থান", "Place of death");
  out = renameField(out, "dead_info_reason", "মৃত্যুর কারণ", "Cause of death");
  out = renameField(out, "dead_info_relation", "আপনি মৃত ব্যক্তির সম্পর্কে কী হতেন?", "What is your relationship to the deceased?");
  for (const id of ["dead_info_mother_name", "dead_info_mother_name_bn", "dead_info_dod", "dead_info_place", "dead_info_reason"])
    out = setRequired(out, id, true);
  // Capture order (30 Nov 2026): মৃত্যুর তারিখ → মৃত্যুর কারণ → মৃত্যুর স্থান.
  out = reorderFields(out, "deceased", [
    "dead_info_name",
    "dead_info_name_bn",
    "dead_info_father_name",
    "dead_info_father_name_bn",
    "dead_info_mother_name",
    "dead_info_mother_name_bn",
    "dead_info_dod",
    "dead_info_reason",
    "dead_info_place",
    "dead_info_relation",
  ]);
  const heirs = section("heirs", "মৃত ব্যক্তির ওয়ারিশগণের বিবরণ", "The deceased's heirs", [
    repeatable("heirs", "মৃত ব্যক্তির ওয়ারিশগণের বিবরণ", "Heirs", heirRowSameToSame()),
  ]);
  const at = out.sections.findIndex((s) => s.id === "deceased");
  if (at < 0) throw new Error(`SAME-TO-SAME: service ${schema.serviceNo} has no section deceased.`);
  return replaceSections(out, [...out.sections.slice(0, at + 1), heirs, ...out.sections.slice(at + 1)]);
}

// svc33 জাতীয় পরিচয়পত্র/জন্ম নিবন্ধন সংশোধন প্রত্যয়ন — the repeatable তথ্য
// সংশোধন এর ধরণ list becomes the second-pass 21 options verbatim (existing
// values kept where the Bangla label matches; স্বামী/স্ত্রীর নাম and ই-মেইল
// are new). The top সংশোধনের ধরণ select is unchanged.
function correction(schema: FormSchema): FormSchema {
  return setOptions(schema, "correction_category_id", [
    opt("name_bn", "নাম (বাংলায়)", "Name (in Bangla)"),
    opt("name_en", "নাম (ইংরেজিতে)", "Name (in English)"),
    opt("father_name_bn", "পিতার নাম (বাংলায়)", "Father's name (in Bangla)"),
    opt("father_name_en", "পিতার নাম (ইংরেজিতে)", "Father's name (in English)"),
    opt("mother_name_bn", "মাতার নাম (বাংলায়)", "Mother's name (in Bangla)"),
    opt("mother_name_en", "মাতার নাম (ইংরেজিতে)", "Mother's name (in English)"),
    opt("dob", "জন্ম তারিখ", "Date of birth"),
    opt("birth_place", "জন্মস্থান", "Place of birth"),
    opt("gender", "লিঙ্গ", "Gender"),
    opt("blood_group", "রক্তের গ্রুপ", "Blood group"),
    opt("religion", "ধর্ম", "Religion"),
    opt("marital_status", "বৈবাহিক অবস্থা", "Marital status"),
    opt("spouse_name", "স্বামী/স্ত্রীর নাম", "Spouse's name"),
    opt("occupation", "পেশা", "Occupation"),
    opt("present_address", "বর্তমান ঠিকানা", "Present address"),
    opt("permanent_address", "স্থায়ী ঠিকানা", "Permanent address"),
    opt("nid_no", "জাতীয় পরিচয়পত্র নম্বর", "National ID card number"),
    opt("birth_reg_no", "জন্ম নিবন্ধন নম্বর", "Birth registration number"),
    opt("mobile", "মোবাইল নম্বর", "Mobile number"),
    opt("email", "ই-মেইল", "Email"),
    opt("other", "অন্যান্য", "Other"),
  ]);
}

export const transforms: Record<number, (schema: FormSchema) => FormSchema> = {
  25: marriage,
  26: marriage,
  // svc27 পাসপোর্ট প্রদানের প্রত্যয়ন — Pattern B fee page only on Prottoyon.
  27: (schema) => removeFields(schema, ["passport_purpose"]),
  // svc28 জীবিত ব্যক্তির প্রত্যয়ন — Pattern B fee page only on Prottoyon.
  28: (schema) => removeFields(schema, ["appearance_date"]),
  29: monthlyIncome,
  // svc30 আর্থিক স্বচ্ছলতার সনদ — Pattern B fee page only on Prottoyon.
  30: (schema) =>
    removeFields(schema, ["declared_assets_bdt", "declared_liabilities_bdt", "financial_basis", "financial_basis_en"]),
  31: deathWhileUnmarried,
  // svc32 আর্থিক অসচ্ছলতার সনদ — Pattern B fee page only on Prottoyon.
  32: (schema) => removeFields(schema, ["monthly_household_income_bdt"]),
  33: correction,
  // svc34 নিঃসন্তান প্রত্যয়ন — globals only, omitted.
  // svc35 চারিত্রিক সনদ — show_marital_status removal pending verification, omitted.
};
