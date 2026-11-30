import type { FieldDefinition, FormSchema } from "./types.js";
import {
  addFields,
  branchVerifyNumber,
  GENERAL_RELATIONSHIPS,
  heirRowSameToSame,
  mapAllFields,
  opt,
  patchField,
  removeFields,
  renameField,
  reorderFields,
  repeatable,
  replaceSections,
  section,
  select,
  setOptions,
  setReadOnly,
  setRequired,
  setType,
  t,
  text,
} from "./same-to-same-helpers.js";

/** SAME-TO-SAME per-service transforms, services 1–12 (see same-to-same.ts). */

const svc1 = (schema: FormSchema): FormSchema =>
  removeFields(schema, ["holding_reference", "tax_year", "property_description"]);

const svc2 = (schema: FormSchema): FormSchema => {
  let out = renameField(schema, "household_husband_name_en", "স্ত্রীর নাম (ইংরেজিতে)", "Wife's name (in English)");
  out = renameField(out, "household_husband_name_bn", "স্ত্রীর নাম (বাংলায়)", "Wife's name (in Bangla)");
  out = setReadOnly(out, [
    "household_name_en",
    "household_name_bn",
    "household_father_name_en",
    "household_father_name_bn",
    "household_mother_name_en",
    "household_mother_name_bn",
    "date_of_birth",
    "nid_number",
  ]);
  out = mapAllFields(out, (field) =>
    field.id === "member_verify_no" ? branchVerifyNumber(field, "member_verify_type") : field,
  );
  return out;
};

const svc3 = (schema: FormSchema): FormSchema => {
  let out = renameField(
    schema,
    "warish_info_father_name",
    "ব্যক্তির পিতা / স্বামীর নাম (ইংরেজিতে)",
    "The person's father's / husband's name (in English)",
  );
  out = renameField(
    out,
    "warish_info_father_name_bn",
    "ব্যক্তির পিতা / স্বামীর নাম (বাংলায়)",
    "The person's father's / husband's name (in Bangla)",
  );
  out = setType(out, "warish_info_gender", "radio");
  out = renameField(out, "warish_info_gender", "ব্যক্তির লিঙ্গ", "The person's gender");
  out = patchField(out, "heirs", { children: heirRowSameToSame() });
  return out;
};

const svc4 = (schema: FormSchema): FormSchema => {
  let out = removeFields(schema, ["warish_info_gender"]);
  out = setRequired(out, "warish_info_mother_name", true);
  out = setRequired(out, "warish_info_mother_name_bn", true);
  out = renameField(
    out,
    "warish_info_father_name",
    "মৃত ব্যক্তির পিতা / স্বামীর নাম (ইংরেজিতে)",
    "The deceased's father's / husband's name (in English)",
  );
  out = renameField(
    out,
    "warish_info_father_name_bn",
    "মৃত ব্যক্তির পিতা / স্বামীর নাম (বাংলায়)",
    "The deceased's father's / husband's name (in Bangla)",
  );
  out = setType(out, "death_record_known", "radio");
  out = renameField(
    out,
    "death_record_known",
    "মৃত ব্যক্তির মৃত্যুর তারিখ/মৃত্যু রেজিস্টারের নিবন্ধন নম্বর জানা আছে?",
    "Are the date of death / death register number of the deceased known?",
  );
  out = patchField(out, "heirs", { children: heirRowSameToSame() });
  out = addFields(
    out,
    "deceased",
    [
      select("warish_info_verify_type", "যাচাইকরণ নং (ইংরেজিতে)", "Verification number type", true, [
        opt("nid", "জাতীয় পরিচয়পত্র নং", "National ID number"),
        opt("birth_reg", "জন্ম নিবন্ধন নং", "Birth registration number"),
        opt("death_reg", "মৃত্যু নিবন্ধন নং", "Death registration number"),
        opt("freedom_fighter", "মুক্তিযোদ্ধা নং", "Freedom fighter number"),
        opt("other", "অন্যান্য", "Other"),
      ]),
      text("warish_info_verify_no", "যাচাইকরণ নং", "Verification number", true, { max: 30 }),
    ],
    "warish_info_spouse_name_bn",
  );
  // Capture order (30 Nov 2026): the মৃত্যুর তারিখ জানা আছে? radio and its
  // হ্যাঁ branch come BEFORE যাচাইকরণ নং.
  out = reorderFields(out, "deceased", [
    "warish_info_name",
    "warish_info_name_bn",
    "warish_info_father_name",
    "warish_info_father_name_bn",
    "warish_info_mother_name",
    "warish_info_mother_name_bn",
    "warish_info_spouse_name",
    "warish_info_spouse_name_bn",
    "death_record_known",
    "warish_info_dod",
    "warish_info_register_no",
    "warish_info_verify_type",
    "warish_info_verify_no",
    "warish_attachment_religion_id",
    "witness_attestations",
  ]);
  return out;
};

const svc5 = (schema: FormSchema): FormSchema => {
  let out = setOptions(schema, "relationship", GENERAL_RELATIONSHIPS);
  // Delegator name/father labels switch জীবিত ↔ মৃত with the type select.
  // Capture verbatim (30 Nov 2026): the মৃত branch label is মৃত ব্যক্তির নাম.
  out = patchField(out, "authority_delegation_letter_name_bn", {
    label: t("ক্ষমতা অর্পণকারী জীবিত ব্যক্তির নাম (বাংলায়)", "Delegating person's name (in Bangla)"),
    labelVariants: [
      {
        when: { field: "authority_delegation_letter_type", equals: "deceased" },
        label: t("মৃত ব্যক্তির নাম (বাংলায়)", "Deceased person's name (in Bangla)"),
      },
    ],
  });
  out = patchField(out, "authority_delegation_letter_name_en", {
    label: t("ক্ষমতা অর্পণকারী জীবিত ব্যক্তির নাম (ইংরেজিতে)", "Delegating person's name (in English)"),
    labelVariants: [
      {
        when: { field: "authority_delegation_letter_type", equals: "deceased" },
        label: t("মৃত ব্যক্তির নাম (ইংরেজিতে)", "Deceased person's name (in English)"),
      },
    ],
  });
  out = patchField(out, "authority_delegation_letter_father_name_bn", {
    label: t(
      "ক্ষমতা অর্পণকারী জীবিত ব্যক্তির পিতা / স্বামীর নাম (বাংলায়)",
      "Delegating person's father's / husband's name (in Bangla)",
    ),
    labelVariants: [
      {
        when: { field: "authority_delegation_letter_type", equals: "deceased" },
        label: t(
          "মৃত ব্যক্তির পিতা / স্বামীর নাম (বাংলায়)",
          "Deceased person's father's / husband's name (in Bangla)",
        ),
      },
    ],
  });
  out = patchField(out, "authority_delegation_letter_father_name_en", {
    label: t(
      "ক্ষমতা অর্পণকারী জীবিত ব্যক্তির পিতা / স্বামীর নাম (ইংরেজিতে)",
      "Delegating person's father's / husband's name (in English)",
    ),
    labelVariants: [
      {
        when: { field: "authority_delegation_letter_type", equals: "deceased" },
        label: t(
          "মৃত ব্যক্তির পিতা / স্বামীর নাম (ইংরেজিতে)",
          "Deceased person's father's / husband's name (in English)",
        ),
      },
    ],
  });
  // বয়স-branch number field: hidden for minors, required for adults.
  out = mapAllFields(out, (field: FieldDefinition) => {
    if (field.id !== "member_verify_no") return field;
    return {
      ...field,
      label: t("জাতীয় পরিচয়পত্র নং", "National ID number"),
      labelVariants: [
        {
          when: { field: "member_age_group", equals: "adult_birth_reg" },
          label: t("জন্ম নিবন্ধন নং", "Birth registration number"),
        },
      ],
      constraints: { ...field.constraints, required: false },
      requiredWhen: {
        any: [
          { field: "member_age_group", equals: "adult_nid" },
          { field: "member_age_group", equals: "adult_birth_reg" },
        ],
      },
      visibleWhen: {
        any: [
          { field: "member_age_group", equals: "adult_nid" },
          { field: "member_age_group", equals: "adult_birth_reg" },
        ],
      },
    };
  });
  return out;
};

const svc6 = (schema: FormSchema): FormSchema =>
  renameField(
    schema,
    "electricity_connection_for",
    "আপনি কোন ঠিকানার উদ্দেশ্যে বিদ্যুৎ সংযোগ নিতে চান?",
    "For which address do you want the electricity connection?",
  );

const svc7 = (schema: FormSchema): FormSchema => {
  let out = removeFields(schema, [
    "dead_info_spouse_name",
    "dead_info_spouse_name_bn",
    "dead_info_register_no",
    "dead_info_place_bn",
    "dead_info_reason_bn",
  ]);
  out = setRequired(out, "dead_info_mother_name", true);
  out = setRequired(out, "dead_info_mother_name_bn", true);
  out = renameField(out, "dead_info_place", "মৃত্যুর স্থান", "Place of death");
  out = setRequired(out, "dead_info_place", true);
  out = renameField(out, "dead_info_reason", "মৃত্যুর কারণ", "Cause of death");
  out = setRequired(out, "dead_info_reason", true);
  out = setRequired(out, "dead_info_dod", true);
  out = renameField(
    out,
    "dead_info_relation",
    "আপনি মৃত ব্যক্তির সম্পর্কে কী হতেন?",
    "What is your relationship to the deceased?",
  );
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
  const heirsSection = section("heirs", "মৃত ব্যক্তির ওয়ারিশগণের বিবরণ", "The deceased's heirs", [
    repeatable("heirs", "মৃত ব্যক্তির ওয়ারিশগণের বিবরণ", "Heirs", heirRowSameToSame()),
  ]);
  const sections = [...out.sections];
  const createIdx = sections.findIndex((s) => s.id === "application_context");
  if (createIdx < 0) throw new Error(`SAME-TO-SAME: service ${out.serviceNo} has no create step.`);
  sections.splice(createIdx, 0, heirsSection);
  out = replaceSections(out, sections);
  return out;
};

const svc8 = (schema: FormSchema): FormSchema => {
  let out = schema;
  for (const id of ["land_info_bn", "land_info_en", "land_owner_info_bn", "land_owner_info_en"]) {
    out = setType(out, id, "textarea");
    out = setRequired(out, id, true);
  }
  out = mapAllFields(out, (field) =>
    field.id === "member_verify_no" ? branchVerifyNumber(field, "member_verify_type") : field,
  );
  return out;
};

const svc9 = (schema: FormSchema): FormSchema => {
  let out = replaceSections(
    schema,
    schema.sections.map((s) => {
      if (s.id === "voter_application")
        return { ...s, title: t("ভোটার নিবন্ধনে অনলাইনে আবেদনের তথ্য", "Online voter registration application") };
      if (s.id === "guardians")
        return {
          ...s,
          title: t("ভোটার নিবন্ধনে অভিভাবক সম্পর্কিত তথ্য এর বিবরণ", "Guardians for voter registration"),
        };
      return s;
    }),
  );
  out = mapAllFields(out, (field) =>
    field.id === "member_verify_no" ? branchVerifyNumber(field, "member_verify_type") : field,
  );
  return out;
};

const svc10 = (schema: FormSchema): FormSchema =>
  removeFields(schema, ["employment_history", "last_occupation", "last_occupation_en", "unemployed_since"]);

const svc11 = (schema: FormSchema): FormSchema => removeFields(schema, ["claimed_nationality"]);

const svc12 = (schema: FormSchema): FormSchema => removeFields(schema, ["citizenship_basis"]);

export const transforms: Record<number, (schema: FormSchema) => FormSchema> = {
  1: svc1,
  2: svc2,
  3: svc3,
  4: svc4,
  5: svc5,
  6: svc6,
  7: svc7,
  8: svc8,
  9: svc9,
  10: svc10,
  11: svc11,
  12: svc12,
};
