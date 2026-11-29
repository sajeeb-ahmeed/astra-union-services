import type { FieldDefinition, FormSchema, FormSection, LocalizedText } from "./types.js";
import { deepFreeze } from "./engine.js";

/**
 * REFMATCH (owner order, 28 Nov 2026): every service form follows the
 * reference portal's blank forms field for field — exact Bangla labels,
 * on-screen order, required marks and option lists — from the owner's
 * capture "Prottoyon — All 47 Forms Field Capture (Admin Blank-Form
 * Route) — 2026-11-28". Owner decisions on the same day:
 *
 *   1. Exact reference fields. Fields the reference does not ask for are
 *      removed — except the few a certificate prints and the citizen
 *      profile cannot supply (kept, listed in REFMATCH_KEPT_EXTRAS).
 *   2. Every form ends like the reference create step: address type
 *      (present / permanent) and the certificate language (Bangla,
 *      English or both), plus the existing submit confirmation. The free
 *      "purpose" and its language are no longer asked.
 *   3. Fields the reference shows prefilled from the applicant's profile
 *      are prefilled from the citizen record and stay editable
 *      (apps/web/src/citizen-prefill.ts).
 *
 * Field ids are kept wherever the reference field means the same thing as
 * an existing field, so certificates keep reading them. Every earlier
 * version stays published for applications pinned to it.
 */

const t = (bn: string, en: string): LocalizedText => ({ bn, en });
const opt = (value: string, bn: string, en: string) => ({ value, label: t(bn, en) });
const SOURCE = "Prottoyon admin blank-form capture, 28 Nov 2026 (owner)";
// "observed" is reserved for source-server validation; operational choices are "proposed".
const observed = { status: "proposed" as const, source: SOURCE };

type Extra = Partial<Pick<FieldDefinition, "visibleWhen" | "requiredWhen" | "description">> & {
  max?: number;
};
const text = (id: string, bn: string, en: string, required = false, extra: Extra = {}): FieldDefinition => ({
  id,
  type: "text",
  label: t(bn, en),
  constraints: { required, maxLength: extra.max ?? 150 },
  ...(extra.visibleWhen ? { visibleWhen: extra.visibleWhen } : {}),
  ...(extra.requiredWhen ? { requiredWhen: extra.requiredWhen } : {}),
  ...(extra.description ? { description: extra.description } : {}),
  evidence: observed,
});
const mobile = (id: string, bn = "মোবাইল নম্বর", en = "Mobile number"): FieldDefinition => ({
  id,
  type: "text",
  label: t(bn, en),
  constraints: { required: false, pattern: "^01[0-9]{9}$", maxLength: 11 },
  evidence: observed,
});
const email = (id: string): FieldDefinition => ({
  id,
  type: "text",
  label: t("ইমেইল", "Email"),
  constraints: { required: false, pattern: "^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$", maxLength: 150 },
  evidence: observed,
});
const date = (id: string, bn: string, en: string, required = false, extra: Extra = {}): FieldDefinition => ({
  id,
  type: "date",
  label: t(bn, en),
  constraints: { required, notFuture: true },
  ...(extra.visibleWhen ? { visibleWhen: extra.visibleWhen } : {}),
  ...(extra.requiredWhen ? { requiredWhen: extra.requiredWhen } : {}),
  evidence: observed,
});
const anyDate = (id: string, bn: string, en: string, required = false): FieldDefinition => ({
  id,
  type: "date",
  label: t(bn, en),
  constraints: { required },
  evidence: observed,
});
const number = (id: string, bn: string, en: string, required = false): FieldDefinition => ({
  id,
  type: "number",
  label: t(bn, en),
  constraints: { required, min: 0, max: 1_000_000_000_000 },
  evidence: observed,
});
const select = (
  id: string,
  bn: string,
  en: string,
  required: boolean,
  options: NonNullable<FieldDefinition["options"]>,
  extra: Extra = {},
): FieldDefinition => ({
  id,
  type: "select",
  label: t(bn, en),
  constraints: { required },
  options,
  ...(extra.visibleWhen ? { visibleWhen: extra.visibleWhen } : {}),
  ...(extra.requiredWhen ? { requiredWhen: extra.requiredWhen } : {}),
  evidence: observed,
});
const checkbox = (id: string, bn: string, en: string): FieldDefinition => ({
  id,
  type: "checkbox",
  label: t(bn, en),
  constraints: { required: false },
  evidence: observed,
});
const attachment = (id: string, bn: string, en: string, required: boolean): FieldDefinition => ({
  id,
  type: "attachment",
  label: t(bn, en),
  constraints: { required, acceptedMimeTypes: ["application/pdf", "image/png", "image/jpeg"], maxBytes: 2_097_152 },
  evidence: observed,
});
const repeatable = (
  id: string,
  bn: string,
  en: string,
  children: readonly FieldDefinition[],
  required = true,
  extra: Extra = {},
): FieldDefinition => ({
  id,
  type: "repeatable",
  label: t(bn, en),
  constraints: { required, minRows: required ? 1 : 0, maxRows: 30 },
  children,
  ...(extra.visibleWhen ? { visibleWhen: extra.visibleWhen } : {}),
  ...(extra.description ? { description: extra.description } : {}),
  evidence: observed,
});
const section = (id: string, bn: string, en: string, fields: readonly FieldDefinition[]): FormSection => ({
  id,
  title: t(bn, en),
  fields,
});

// ---- Shared option lists ---------------------------------------------------

const yesNo = [opt("yes", "হ্যাঁ", "Yes"), opt("no", "না", "No")];
const noYes = [opt("no", "না", "No"), opt("yes", "হ্যাঁ", "Yes")];
const gender = [opt("male", "পুরুষ", "Male"), opt("female", "মহিলা", "Female"), opt("other", "অন্যান্য", "Other")];
const verifyTypes = [
  opt("nid", "জাতীয় পরিচয়পত্র নং", "National ID number"),
  opt("birth_reg", "জন্ম নিবন্ধন নং", "Birth registration number"),
  opt("other", "অন্যান্য", "Other"),
];
const verifyTypesNidBirth = verifyTypes.slice(0, 2);

/** §R — the reference master relationship list, in the reference's order. */
export const REFERENCE_RELATIONSHIPS: readonly Readonly<{ value: string; label: LocalizedText }>[] = deepFreeze([
  opt("husband", "স্বামী", "Husband"),
  opt("wife", "স্ত্রী", "Wife"),
  opt("son", "পুত্র", "Son"),
  opt("daughter", "কন্যা", "Daughter"),
  opt("father", "পিতা", "Father"),
  opt("mother", "মাতা", "Mother"),
  opt("paternal_grandfather", "দাদা", "Paternal grandfather"),
  opt("deceased_son", "মৃত পুত্র", "Deceased son"),
  opt("deceased_daughter", "মৃত কন্যা", "Deceased daughter"),
  opt("paternal_grandmother", "দাদি", "Paternal grandmother"),
  opt("maternal_grandmother", "নানি", "Maternal grandmother"),
  opt("full_brother", "সহোদর ভাই", "Full brother"),
  opt("full_sister", "সহোদর বোন", "Full sister"),
  opt("half_brother_paternal", "সৎ ভাই (বৈমাত্রেয়)", "Half-brother (same father)"),
  opt("half_sister_paternal", "সৎ বোন (বৈমাত্রেয়)", "Half-sister (same father)"),
  opt("half_brother_maternal", "সৎ ভাই (বৈপিত্রেয়)", "Half-brother (same mother)"),
  opt("half_sister_maternal", "সৎ বোন (বৈপিত্রেয়)", "Half-sister (same mother)"),
  opt("full_brothers_son", "সহোদর ভাইয়ের পুত্র", "Full brother's son"),
  opt("half_brother_paternal_son", "সৎ ভাই(বৈমাত্রেয়)-এর পুত্র", "Half-brother's (same father) son"),
  opt("full_brothers_sons_son", "সহোদর ভাইয়ের পুত্রের পুত্র", "Full brother's son's son"),
  opt("half_brother_paternal_sons_son", "সৎ ভাই(বৈমাত্রেয়)-এর পুত্রের পুত্র", "Half-brother's (same father) son's son"),
  opt("paternal_uncle", "চাচা", "Paternal uncle"),
  opt("paternal_uncle_half", "চাচা (বৈমাত্রেয়)", "Paternal half-uncle (same father)"),
  opt("paternal_cousin_brother", "চাচাতো ভাই", "Paternal cousin (son of uncle)"),
  opt("paternal_cousin_brother_half", "চাচাতো ভাই (বৈমাত্রেয়)", "Paternal cousin (son of half-uncle)"),
  opt("paternal_cousin_brothers_son", "চাচাতো ভাইয়ের পুত্র", "Paternal cousin's son"),
  opt("paternal_cousin_brother_half_son", "চাচাতো ভাই (বৈমাত্রেয়) এর পুত্র", "Paternal half-cousin's son"),
  opt("paternal_cousin_brothers_sons_son", "চাচাতো ভাইয়ের পুত্রের পুত্র", "Paternal cousin's son's son"),
  opt("paternal_cousin_brother_half_sons_son", "চাচাতো ভাই (বৈমাত্রেয়)এর পুত্রের পুত্র", "Paternal half-cousin's son's son"),
  opt("grandson", "নাতি", "Grandson"),
  opt("granddaughter", "নাতনী", "Granddaughter"),
  opt("daughter_in_law", "পুত্রবধূ", "Daughter-in-law"),
  opt("full_brothers_wife", "সহোদর ভাইয়ের স্ত্রী", "Full brother's wife"),
  opt("full_brothers_daughter", "সহোদর ভাইয়ের কন্যা", "Full brother's daughter"),
  opt("full_sisters_son", "সহোদর বোনের পুত্র", "Full sister's son"),
  opt("full_sisters_daughter", "সহোদর বোনের কন্যা", "Full sister's daughter"),
  opt("paternal_cousin_brothers_daughter", "চাচাতো ভাইয়ের কন্যা", "Paternal cousin's daughter"),
  opt("second_wife", "২য় স্ত্রী", "Second wife"),
  opt("second_wifes_daughter", "২য় স্ত্রীর কন্যা", "Second wife's daughter"),
  opt("second_wifes_son", "২য় স্ত্রীর পুত্র", "Second wife's son"),
  opt("third_wife", "৩য় স্ত্রী", "Third wife"),
  opt("third_wifes_daughter", "৩য় স্ত্রীর কন্যা", "Third wife's daughter"),
  opt("third_wifes_son", "৩য় স্ত্রীর পুত্র", "Third wife's son"),
  opt("maternal_grandfather", "নানা", "Maternal grandfather"),
  opt("father_in_law", "শ্বশুর", "Father-in-law"),
  opt("mother_in_law", "শাশুড়ি", "Mother-in-law"),
  opt("deceased_sons_daughter", "মৃত পুত্রের কন্যা", "Deceased son's daughter"),
  opt("maternal_cousin_brother", "মামাতো ভাই", "Maternal cousin (son of maternal uncle)"),
  opt("maternal_cousin_sister", "মামাতো বোন", "Maternal cousin (daughter of maternal uncle)"),
  opt("son_in_law", "জামাতা", "Son-in-law"),
  opt("grandsons_son", "নাতির পুত্র", "Grandson's son"),
  opt("grandsons_daughter", "নাতির কন্যা", "Grandson's daughter"),
  opt("granddaughters_son", "নাতনীর পুত্র", "Granddaughter's son"),
  opt("granddaughters_daughter", "নাতনীর কন্যা", "Granddaughter's daughter"),
  opt("grandsons_wife", "নাতির স্ত্রী", "Grandson's wife"),
  opt("granddaughters_husband", "নাতনীর স্বামী", "Granddaughter's husband"),
  opt("son_in_laws_later_wife", "জামাতার পরবর্তী স্ত্রী", "Son-in-law's later wife"),
  opt("son_in_laws_daughter", "জামাতার কন্যা", "Son-in-law's daughter"),
  opt("son_in_laws_son", "জামাতার পুত্র", "Son-in-law's son"),
  opt("self", "নিজ", "Self"),
  opt("deceased_wife", "মৃত স্ত্রী", "Deceased wife"),
  opt("fourth_wife", "৪র্থ স্ত্রী", "Fourth wife"),
  opt("fourth_wifes_son", "৪র্থ স্ত্রীর পুত্র", "Fourth wife's son"),
  opt("fourth_wifes_daughter", "৪র্থ স্ত্রীর কন্যা", "Fourth wife's daughter"),
  opt("second_husband", "দ্বিতীয় স্বামী", "Second husband"),
  opt("second_husbands_son", "দ্বিতীয় স্বামীর পুত্র", "Second husband's son"),
  opt("second_husbands_daughter", "দ্বিতীয় স্বামীর কন্যা", "Second husband's daughter"),
  opt("second_husbands_grandson", "দ্বিতীয় স্বামীর নাতি", "Second husband's grandson"),
  opt("adopted_son", "পালক পুত্র", "Adopted son"),
  opt("full_sisters_daughters_son", "সহোদর বোনের কন্যার পুত্র", "Full sister's daughter's son"),
  opt("husbands_elder_brothers_son", "ভাসুর পুত্র", "Husband's elder brother's son"),
  opt("half_brother_paternal_daughter", "সৎ ভাই(বৈমাত্রেয়)-এর কন্যা", "Half-brother's (same father) daughter"),
  opt("half_brother_maternal_son", "সৎ ভাই (বৈপিত্রেয়) এর পুত্র", "Half-brother's (same mother) son"),
  opt("half_sister_maternal_daughter", "সৎ বোন (বৈপিত্রেয়) এর কন্যা", "Half-sister's (same mother) daughter"),
  opt("half_brother_maternal_daughter", "সৎ ভাই (বৈপিত্রেয়) এর কন্যা", "Half-brother's (same mother) daughter"),
  opt("half_sister_maternal_son", "সৎ বোন (বৈপিত্রেয়) এর পুত্র", "Half-sister's (same mother) son"),
  opt("paternal_cousin_sister", "চাচাতো বোন", "Paternal cousin (daughter of uncle)"),
  opt("adopted_daughter", "পালক কন্যা", "Adopted daughter"),
  opt("fathers_paternal_cousin", "চাচাতো চাচা", "Father's paternal cousin"),
  opt("deceased_husband", "মৃত স্বামী", "Deceased husband"),
  opt("deceased_sons_son", "মৃত পুত্রের পুত্র", "Deceased son's son"),
  opt("deceased_sons_daughter_2", "মৃত পুত্রের মেয়ে", "Deceased son's daughter"),
  opt("deceased_daughters_son", "মৃত কন্যার পুত্র", "Deceased daughter's son"),
  opt("deceased_daughters_daughter", "মৃত কন্যার মেয়ে", "Deceased daughter's daughter"),
  opt("first_wifes_daughter", "১ম স্ত্রীর কন্যা", "First wife's daughter"),
  opt("first_wifes_son", "১ম স্ত্রীর পুত্র", "First wife's son"),
  opt("first_wife", "১ম স্ত্রী", "First wife"),
  opt("fifth_wife", "৫ম স্ত্রী", "Fifth wife"),
  opt("fifth_wifes_son", "৫ম স্ত্রীর পুত্র", "Fifth wife's son"),
  opt("fifth_wifes_daughter", "৫ম স্ত্রীর কন্যা", "Fifth wife's daughter"),
  opt("sixth_wifes_son", "৬ষ্ঠ স্ত্রীর পুত্র", "Sixth wife's son"),
  opt("sixth_wifes_daughter", "৬ষ্ঠ স্ত্রীর কন্যা", "Sixth wife's daughter"),
  opt("sixth_wife", "৬ষ্ঠ স্ত্রী", "Sixth wife"),
  opt("sisters_husband", "বোন জামাই", "Sister's husband"),
  opt("paternal_aunt", "ফুপু", "Paternal aunt"),
  opt("step_grandmother", "সৎ দাদী", "Step-grandmother"),
  opt("fathers_elder_brothers_son", "জেঠাতো ভাই", "Son of father's elder brother"),
  opt("husbands_younger_brothers_son", "দেবরের পুত্র", "Husband's younger brother's son"),
  opt("husbands_younger_brothers_daughter", "দেবরের কন্যা", "Husband's younger brother's daughter"),
  opt("husbands_younger_brother", "দেবর (স্বামীর কনিষ্ঠ ভ্রাতা)", "Husband's younger brother"),
  opt("maternal_uncle", "মামা", "Maternal uncle"),
  opt("deceased_sons_wife", "মৃত পুত্রের স্ত্রী", "Deceased son's wife"),
  opt("brothers_sons_wife", "ভাইয়ের পুত্রের স্ত্রী", "Brother's son's wife"),
  opt("applicant", "আবেদনকারী", "Applicant"),
  opt("wifes_brother", "স্ত্রীর ভাই", "Wife's brother"),
  opt("wifes_sister", "স্ত্রীর বোন", "Wife's sister"),
  opt("full_sisters_sons_daughter", "সহোদর বোনের পুত্রের কন্যা", "Full sister's son's daughter"),
  opt("full_sisters_sons_wife", "সহোদর বোনের পুত্রের স্ত্রী", "Full sister's son's wife"),
  opt("stepmother", "সৎ মা", "Stepmother"),
  opt("stepson", "সৎ পুত্র", "Stepson"),
  opt("full_sisters_husband", "সহোদর বোনের স্বামী", "Full sister's husband"),
  opt("deceased_first_wife", "মৃত ১ম স্ত্রী", "Deceased first wife"),
  opt("deceased_second_wife", "মৃত ২য় স্ত্রী", "Deceased second wife"),
  opt("full_brothers_daughters_son", "সহোদর ভাইয়ের কন্যার পুত্র", "Full brother's daughter's son"),
  opt("deceased_daughters_husband", "মৃত কন্যার স্বামী", "Deceased daughter's husband"),
  opt("stepdaughter", "সৎ কন্যা", "Stepdaughter"),
  opt("full_sisters_sons_son", "সহোদর বোনের পুত্রের পুত্র", "Full sister's son's son"),
  opt("deceased_full_sister", "মৃত সহোদর বোন", "Deceased full sister"),
  opt("paternal_aunt_by_marriage", "চাচি", "Paternal aunt (uncle's wife)"),
]);
const relations = REFERENCE_RELATIONSHIPS as NonNullable<FieldDefinition["options"]>;

// ---- Shared blocks ---------------------------------------------------------

/** §C 1 — address type (the office is the citizen's own office). */
const addressSource = select("address_source", "ঠিকানার ধরণ নির্বাচন করুন", "Select the address type", true, [
  opt("present", "বর্তমান ঠিকানা", "Present address"),
  opt("permanent", "স্থায়ী ঠিকানা", "Permanent address"),
]);
/** The fee table's language choice: Bangla, English, or both. */
const certificateLanguage = select("delivery_language", "প্রত্যয়নপত্রের ভাষা", "Certificate language", true, [
  opt("bilingual", "বাংলা ও ইংরেজী", "Bangla and English"),
  opt("bn", "বাংলা", "Bangla"),
  opt("en", "ইংরেজী", "English"),
]);
const confirmation: FieldDefinition = {
  id: "confirmation",
  type: "checkbox",
  label: t("প্রদত্ত তথ্য সঠিক এবং আমি এই আবেদন জমা দিচ্ছি।", "I confirm the information is correct and I submit this application."),
  constraints: { required: true, mustBeTrue: true },
  evidence: { status: "proposed" },
};
/** The create step: address type, any service-specific create fields, then language. */
const createStep = (fields: readonly FieldDefinition[] = []): FormSection =>
  section("application_context", "আবেদন প্রক্রিয়া", "Application", [
    addressSource,
    ...fields,
    certificateLanguage,
    confirmation,
  ]);

/** A person row: the reference "verification" member block (sections 2, 8, 9). */
const memberRow = (opts: { nidLabelOnlyBirth?: boolean; fatherRequired?: boolean } = {}): FieldDefinition[] => [
  select("member_verify_type", "যাচাইয়ের মাধ্যম", "Verification method", true, opts.nidLabelOnlyBirth ? verifyTypesNidBirth : verifyTypes),
  text("member_verify_no", "জাতীয় পরিচয়পত্র নং", "National ID number", true, {
    max: 30,
    description: t("নির্বাচিত মাধ্যমের নম্বর লিখুন", "Enter the number of the selected document"),
  }),
  date("dob", "জন্ম তারিখ", "Date of birth", true),
  select("relationship", "সম্পর্ক", "Relationship", true, relations),
  text("name_en", "নাম (ইংরেজিতে)", "Name (in English)", true),
  text("name_bn", "নাম (বাংলায়)", "Name (in Bangla)", true),
  text("father_or_husband_name", "পিতা / স্বামীর নাম", "Father's / husband's name", !!opts.fatherRequired),
  mobile("mobile"),
  text("comment_bn", "মন্তব্য (বাংলায়)", "Comment (in Bangla)", false, { max: 500 }),
  text("comment_en", "মন্তব্য (ইংরেজিতে)", "Comment (in English)", false, { max: 500 }),
];
/** The heir row (services 3 and 4): the same block with the warish ids certificates read. */
const heirRow: FieldDefinition[] = [
  select("warish_heir_verify_type", "যাচাইয়ের মাধ্যম", "Verification method", true, verifyTypesNidBirth),
  text("warish_heir_nid", "জাতীয় পরিচয়পত্র নং", "National ID number", true, {
    max: 30,
    description: t("নির্বাচিত মাধ্যমের নম্বর লিখুন", "Enter the number of the selected document"),
  }),
  date("warish_heir_dob", "জন্ম তারিখ", "Date of birth", true),
  select("warish_heir_relation", "সম্পর্ক", "Relationship", true, relations),
  text("warish_heir_name", "নাম (ইংরেজিতে)", "Name (in English)", true),
  text("warish_heir_name_bn", "নাম (বাংলায়)", "Name (in Bangla)", true),
  text("warish_heir_father_name_bn", "পিতা / স্বামীর নাম", "Father's / husband's name"),
  mobile("warish_heir_mobile_no"),
  text("warish_heir_comment", "মন্তব্য (বাংলায়)", "Comment (in Bangla)", false, { max: 500 }),
  text("warish_heir_comment_en", "মন্তব্য (ইংরেজিতে)", "Comment (in English)", false, { max: 500 }),
];
/** The deceased person's identity block (services 3, 4, 7, 31). */
const deceasedNames = (prefix: string, bnLead: string, enLead: string, motherRequired: boolean) => [
  text(`${prefix}_name`, `${bnLead}নাম (ইংরেজিতে)`, `${enLead}name (in English)`, true),
  text(`${prefix}_name_bn`, `${bnLead}নাম (বাংলায়)`, `${enLead}name (in Bangla)`, true),
  text(`${prefix}_father_name`, `${bnLead}পিতার নাম (ইংরেজিতে)`, `${enLead}father's name (in English)`, true),
  text(`${prefix}_father_name_bn`, `${bnLead}পিতার নাম (বাংলায়)`, `${enLead}father's name (in Bangla)`, true),
  text(`${prefix}_mother_name`, `${bnLead}মাতার নাম (ইংরেজিতে)`, `${enLead}mother's name (in English)`, motherRequired),
  text(`${prefix}_mother_name_bn`, `${bnLead}মাতার নাম (বাংলায়)`, `${enLead}mother's name (in Bangla)`, motherRequired),
];

/** Proprietor + business tabs shared by 36, 41 and 42. */
const proprietorTab = (ids: { nameBn: string; nameEn: string }) =>
  section("proprietor", "প্রতিষ্ঠানের তথ্য", "Proprietor details", [
    text(ids.nameBn, "স্বত্ত্বাধিকারী/প্রোপাইটর নাম (বাংলায়)", "Proprietor's name (in Bangla)", true),
    text(ids.nameEn, "স্বত্ত্বাধিকারী/প্রোপাইটর নাম (ইংরেজিতে)", "Proprietor's name (in English)", true),
    text("proprietor_mother_name_bn", "মাতার নাম (বাংলায়)", "Mother's name (in Bangla)", true),
    text("proprietor_mother_name", "মাতার নাম (ইংরেজিতে)", "Mother's name (in English)", true),
    text("proprietor_father_name_bn", "পিতার নাম (বাংলায়)", "Father's name (in Bangla)", true),
    text("proprietor_father_name", "পিতার নাম (ইংরেজিতে)", "Father's name (in English)", true),
    text("proprietor_spouse_name_bn", "স্বামী/স্ত্রীর নাম (বাংলায়)", "Spouse's name (in Bangla)"),
    text("proprietor_spouse_name", "স্বামী/স্ত্রীর নাম (ইংরেজিতে)", "Spouse's name (in English)"),
    email("business_email"),
    mobile("business_mobile"),
  ]);
const businessAddressTab = section("business_address", "ঠিকানা (ব্যবসা প্রতিষ্ঠান)", "Business address", [
  text("business_village_bn", "গ্রাম / বাড়ী (বাংলায়)", "Village / house (in Bangla)", true),
  text("business_village_en", "গ্রাম / বাড়ী (ইংরেজিতে)", "Village / house (in English)", true),
  text("business_road_bn", "রাস্তা / ব্লক / শাখা (বাংলায়)", "Road / block / branch (in Bangla)"),
  text("business_road_en", "রাস্তা / ব্লক / শাখা (ইংরেজিতে)", "Road / block / branch (in English)"),
  text("business_holding_bn", "হোল্ডিং নম্বর (বাংলায়)", "Holding number (in Bangla)", false, { max: 50 }),
  text("business_holding_en", "হোল্ডিং নম্বর (ইংরেজিতে)", "Holding number (in English)", false, { max: 50 }),
  {
    id: "org_location",
    type: "geography",
    label: t("বিভাগ / জেলা / উপজেলা / ইউনিয়ন", "Division / district / upazila / union"),
    constraints: { required: true, geographyDepth: "union" },
    evidence: observed,
  },
  number("business_ward_no", "ওয়ার্ড নং", "Ward number", true),
  text("business_thana", "থানা", "Police station", false, { max: 80 }),
  text("post_office_id", "ডাকঘর", "Post office", true, { max: 80 }),
  select("business_ownership", "মালিকানার ধরণ", "Ownership type", true, [
    opt("own", "নিজ", "Own"),
    opt("rented", "ভাড়া", "Rented"),
    opt("lease", "ইজারা", "Lease"),
  ]),
  select("business_address_type", "ঠিকানার ধরণ", "Address type", true, [
    opt("present", "বর্তমান ঠিকানা", "Present address"),
    opt("permanent", "স্থায়ী ঠিকানা", "Permanent address"),
  ]),
]);
const fiscalYears = ["2021-2022", "2022-2023", "2023-2024", "2024-2025", "2025-2026", "2026-2027", "2027-2028", "2028-2029", "2029-2030"].map(
  (y) => opt(y, y.replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[Number(d)]), y),
);
const licenceTab = (ids: { nameBn: string; nameEn: string; capital: string }) =>
  section("licence", "প্রতিষ্ঠান এবং লাইসেন্সের বিবরণ", "Business and licence details", [
    text(ids.nameBn, "প্রতিষ্ঠানের নাম (বাংলায়)", "Business name (in Bangla)", true),
    text(ids.nameEn, "প্রতিষ্ঠানের নাম (ইংরেজিতে)", "Business name (in English)", true),
    select("business_nature", "ব্যবসার প্রকৃতি", "Nature of business", true, [
      opt("manufacturer", "উৎপাদনকারী", "Manufacturer"),
      opt("importer", "আমদানীকারক", "Importer"),
      opt("exporter", "রপ্তানীকারক", "Exporter"),
      opt("wholesale", "পাইকারী", "Wholesale"),
      opt("retail", "খুচরা", "Retail"),
      opt("supplier", "সরবরাহকারী", "Supplier"),
      opt("dealer", "ডিলার", "Dealer"),
      opt("agency", "এজেন্সী", "Agency"),
      opt("contractor", "ঠিকাদারী", "Contractor"),
      opt("distributor", "ডিস্ট্রিবিউটর", "Distributor"),
      opt("service", "সেবা", "Service"),
    ]),
    select("business_form", "ব্যবসার ধরণ", "Type of business", true, [
      opt("sole", "মালিকানা", "Sole proprietorship"),
      opt("partnership", "অংশীদারী", "Partnership"),
      opt("limited", "লিমিটেড কোম্পানী", "Limited company"),
      opt("private_limited", "প্রাইভেট লিমিটেড কোম্পানী", "Private limited company"),
      opt("joint_venture", "যৌথ উদ্যোগ", "Joint venture"),
      opt("public_limited", "পাবলিক লিমিটেড কোম্পানী", "Public limited company"),
    ]),
    date("start_date", "ব্যবসা শুরুর তারিখ", "Business start date", true),
    number(ids.capital, "মূলধন", "Capital", true),
    number("business_unit_count", "পত্র/কারখানার সংখ্যা", "Number of units / factories"),
    text("premises_licence_no", "প্রিমিসেস লাইসেন্স নং", "Premises licence number", false, { max: 50 }),
    select("fiscal_year", "অর্থ বছর", "Fiscal year", true, fiscalYears),
  ]);

// ---- The 47 forms ----------------------------------------------------------

type Spec = { sections: readonly FormSection[] };
const deceasedRegisterKnown = { field: "death_record_known", equals: "yes" } as const;
const deceasedRegisterUnknown = { field: "death_record_known", equals: "no" } as const;

/**
 * Fields kept on create-only forms although the reference does not ask for
 * them: the certificate prints them and the citizen profile cannot supply
 * them (owner decision 1). Listed for the owner's review.
 */
export const REFMATCH_KEPT_EXTRAS: Readonly<Record<number, readonly string[]>> = deepFreeze({
  1: ["holding_reference", "tax_year", "property_description"],
  10: ["employment_history", "last_occupation", "last_occupation_en", "unemployed_since"],
  11: ["claimed_nationality"],
  12: ["citizenship_basis"],
  16: ["deceased_spouse_name", "deceased_spouse_name_en", "spouse_death_date"],
  21: ["farming_activity", "farming_activity_en"],
  24: [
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
  ],
  27: ["passport_purpose"],
  28: ["appearance_date"],
  30: ["declared_assets_bdt", "declared_liabilities_bdt", "financial_basis", "financial_basis_en"],
  32: ["monthly_household_income_bdt"],
  40: ["community_name", "community_name_en"],
  43: ["omission_details", "omission_details_en"],
  44: ["previous_spouse_name", "previous_spouse_name_en", "marriage_end_type", "spouse_death_date", "divorce_date"],
  45: ["residence_since"],
});

/** Kept fields are carried over verbatim from the previous version. */
function kept(previous: FormSchema, ids: readonly string[]): FieldDefinition[] {
  const all = previous.sections.flatMap((s) => s.fields);
  return ids.map((id) => {
    const field = all.find((f) => f.id === id);
    if (!field) throw new Error(`REFMATCH: service ${previous.serviceNo} has no field ${id} to keep.`);
    return field;
  });
}

function specFor(previous: FormSchema): Spec {
  const n = previous.serviceNo;
  const extras = REFMATCH_KEPT_EXTRAS[n];
  switch (n) {
    // Create-only services: §C 1–2 (+ kept certificate fields) and the language.
    case 1:
    case 10:
    case 11:
    case 12:
    case 14:
    case 15:
    case 16:
    case 21:
    case 24:
    case 27:
    case 28:
    case 30:
    case 32:
    case 34:
    case 40:
    case 43:
    case 44:
    case 45:
      return { sections: [createStep(extras ? kept(previous, extras) : [])] };

    case 2:
      return {
        sections: [
          section("applicant", "আবেদনকারীর তথ্য", "Applicant's details", [
            text("household_name_en", "নাম (ইংরেজিতে)", "Name (in English)", true),
            text("household_name_bn", "নাম (বাংলায়)", "Name (in Bangla)", true),
            text("household_father_name_en", "পিতার নাম (ইংরেজিতে)", "Father's name (in English)", true),
            text("household_father_name_bn", "পিতার নাম (বাংলায়)", "Father's name (in Bangla)", true),
            text("household_mother_name_en", "মাতার নাম (ইংরেজিতে)", "Mother's name (in English)", true),
            text("household_mother_name_bn", "মাতার নাম (বাংলায়)", "Mother's name (in Bangla)", true),
            text("household_husband_name_en", "স্বামীর নাম (ইংরেজিতে)", "Husband's name (in English)"),
            text("household_husband_name_bn", "স্বামীর নাম (বাংলায়)", "Husband's name (in Bangla)"),
            date("date_of_birth", "জন্ম তারিখ", "Date of birth", true),
            text("nid_number", "জাতীয় পরিচয়পত্র নং", "National ID number", true, { max: 30 }),
          ]),
          section("family", "পরিবারের সদস্যদের তথ্য", "Family members", [
            repeatable("members", "পরিবারের সদস্যদের তথ্য", "Family members", memberRow()),
          ]),
          createStep(),
        ],
      };

    case 3:
      return {
        sections: [
          section("deceased", "ব্যক্তির বিবরণ", "The person's details", [
            ...deceasedNames("warish_info", "ব্যক্তির ", "The person's ", true),
            select("warish_info_gender", "ব্যক্তির লিঙ্গ ?", "The person's gender", false, gender),
            text("warish_info_spouse_name", "ব্যক্তির স্বামী / স্ত্রীর নাম (ইংরেজিতে)", "The person's spouse's name (in English)"),
            text("warish_info_spouse_name_bn", "ব্যক্তির স্বামী / স্ত্রীর নাম (বাংলায়)", "The person's spouse's name (in Bangla)"),
            select("warish_info_register_type", "যাচাইকরণ নং (ইংরেজিতে)", "Verification number type", true, [
              opt("nid", "জাতীয় পরিচয়পত্র নং", "National ID number"),
              opt("birth_reg", "জন্ম নিবন্ধন নং", "Birth registration number"),
              opt("death_reg", "মৃত্যু নিবন্ধন নং", "Death registration number"),
              opt("freedom_fighter", "মুক্তিযোদ্ধা নং", "Freedom fighter number"),
              opt("other", "অন্যান্য", "Other"),
            ]),
            text("warish_info_register_no", "যাচাইকরণ নং", "Verification number", true, { max: 30 }),
            date("warish_info_dod", "তারিখ", "Date", true),
          ]),
          section("heirs", "ব্যক্তির ওয়ারিশগণের বিবরণ", "The person's heirs", [
            repeatable("heirs", "ব্যক্তির ওয়ারিশগণের বিবরণ", "Heirs", heirRow),
          ]),
          createStep(),
        ],
      };

    case 4:
      return {
        sections: [
          section("deceased", "মৃত ব্যক্তির বিবরণ", "The deceased's details", [
            ...deceasedNames("warish_info", "মৃত ব্যক্তির ", "The deceased's ", false),
            select("warish_info_gender", "মৃত ব্যক্তির লিঙ্গ ?", "The deceased's gender", false, gender),
            text("warish_info_spouse_name", "মৃত ব্যক্তির স্বামী / স্ত্রীর নাম (ইংরেজিতে)", "The deceased's spouse's name (in English)"),
            text("warish_info_spouse_name_bn", "মৃত ব্যক্তির স্বামী / স্ত্রীর নাম (বাংলায়)", "The deceased's spouse's name (in Bangla)"),
            select(
              "death_record_known",
              "মৃত ব্যক্তির মৃত্যুর তারিখ এবং মৃত্যু রেজিস্টারের নিবন্ধন নম্বর কি জানা আছে ?",
              "Are the date of death and the death register number known?",
              false,
              noYes,
            ),
            date("warish_info_dod", "মৃত্যুর তারিখ", "Date of death", false, {
              visibleWhen: deceasedRegisterKnown,
              requiredWhen: deceasedRegisterKnown,
            }),
            text("warish_info_register_no", "মৃত্যু রেজিস্টারের নিবন্ধন নম্বর", "Death register number", false, {
              max: 30,
              visibleWhen: deceasedRegisterKnown,
              requiredWhen: deceasedRegisterKnown,
            }),
            select(
              "warish_attachment_religion_id",
              "ধর্ম",
              "Religion",
              false,
              [
                opt("islam", "ইসলাম", "Islam"),
                opt("hinduism", "হিন্দুধর্ম", "Hinduism"),
                opt("buddhism", "বৌদ্ধধর্ম", "Buddhism"),
                opt("christianity", "খ্রিস্টধর্ম", "Christianity"),
                opt("other", "অন্যান্য", "Other"),
              ],
              { visibleWhen: deceasedRegisterUnknown },
            ),
            repeatable(
              "witness_attestations",
              "ন্যূনতম ২টি সাক্ষী প্রত্যয়নপত্র",
              "At least two witness attestation letters",
              [
                select("warish_attachment_certificate_id", "প্রত্যয়নপত্রের ধরণ", "Attestation type", true, [
                  opt("janaza_leader", "জানাজা পাঠকারী", "Funeral prayer leader"),
                  opt("grave_digger", "কবর খনন কারী", "Grave digger"),
                  opt("other", "অন্যান্য", "Other"),
                ]),
                attachment("warish_attachment_file", "প্রত্যয়নপত্র নির্বাচন করুন", "Select the attestation letter", true),
              ],
              false,
              {
                visibleWhen: deceasedRegisterUnknown,
                description: t(
                  "মৃত্যুর তথ্য জানা না থাকলে কমপক্ষে ২টি সাক্ষী প্রত্যয়নপত্র যুক্ত করুন।",
                  "When the death record is not known, attach at least two witness attestation letters.",
                ),
              },
            ),
          ]),
          section("heirs", "মৃত ব্যক্তির উত্তরাধিকারীগণের বিবরণ", "The deceased's successors", [
            repeatable("heirs", "মৃত ব্যক্তির উত্তরাধিকারীগণের বিবরণ", "Successors", heirRow),
          ]),
          createStep(),
        ],
      };

    case 5:
      return {
        sections: [
          section("delegator", "ক্ষমতা অর্পণকারী ব্যক্তির বিবরণ", "The delegating person", [
            select("authority_delegation_letter_type", "ক্ষমতা অর্পণকারী", "Delegating person", true, [
              opt("living", "জীবিত", "Living"),
              opt("deceased", "মৃত", "Deceased"),
            ]),
            select("authority_delegation_letter_subject", "ক্ষমতা অর্পণপত্র বিষয়", "Subject of the delegation", true, [
              opt("sim_card", "ব্যবহৃত সিম কার্ড উত্তোলন", "Collecting a used SIM card"),
              opt("pension", "পেনশনের টাকা উত্তোলন", "Drawing pension money"),
              opt("family_transactions", "পারিবারিক যাবতীয় লেনদেন", "All family transactions"),
              opt("old_age_allowance", "বয়স্ক ভাতা উত্তোলন", "Drawing the old-age allowance"),
              opt("family_pension_fund", "পারিবারিক পেনশন/ বদান্য তহবিলের টাকাউত্তোলন", "Drawing family pension / benevolent fund money"),
              opt("group_insurance", "যৌথ বীমা, আনুতোষিক ও অবসর ভাতা", "Group insurance, gratuity and retirement allowance"),
              opt("disability_allowance", "প্রতিবন্ধী ভাতা উত্তোলন", "Drawing the disability allowance"),
              opt("widow_allowance", "বিধবা ও স্বামী পরিত্যক্ত ভাতা উত্তোলন", "Drawing the widow / deserted-wife allowance"),
              opt("labour_welfare", "বাংলাদেশ শ্রমিক কল্যাণ ফাউন্ডেশন অর্থ উত্তোলন", "Drawing Bangladesh Labour Welfare Foundation money"),
              opt("burial_grant", "লাশ ও দাফন বাবদ আর্থিক অনুদানের চেক গ্রহণ", "Receiving the funeral grant cheque"),
              opt("passport", "পাসপোর্ট উত্তোলন", "Collecting a passport"),
              opt("freedom_fighter_allowance", "মুক্তিযোদ্ধা ভাতার টাকা উত্তোলন", "Drawing the freedom fighter allowance"),
              opt("bank_savings", "ব্যাংক হিসাব ও সঞ্চয়পত্র", "Bank account and savings certificates"),
            ]),
            text("authority_delegation_letter_name_bn", "ক্ষমতা অর্পণকারী জীবিত ব্যক্তির নাম (বাংলায়)", "Delegating person's name (in Bangla)", true),
            text("authority_delegation_letter_name_en", "ক্ষমতা অর্পণকারী জীবিত ব্যক্তির নাম (ইংরেজিতে)", "Delegating person's name (in English)", true),
            text("authority_delegation_letter_father_name_bn", "ক্ষমতা অর্পণকারী জীবিত ব্যক্তির পিতা / স্বামীর নাম (বাংলায়)", "Delegating person's father's / husband's name (in Bangla)", true),
            text("authority_delegation_letter_father_name_en", "ক্ষমতা অর্পণকারী জীবিত ব্যক্তির পিতা / স্বামীর নাম (ইংরেজিতে)", "Delegating person's father's / husband's name (in English)", true),
          ]),
          section("witnesses", "ক্ষমতা অর্পণ প্রত্যয়ন ওয়ারিশগণ / সাক্ষীগণের এর বিবরণ", "Heirs / witnesses of the delegation", [
            repeatable("delegation_witnesses", "ওয়ারিশগণ / সাক্ষীগণ", "Heirs / witnesses", [
              select("member_age_group", "বয়স", "Age", true, [
                opt("adult_nid", "১৮ বছরের ঊর্ধ্বে (এনআইডি আছে)", "Over 18 (has an NID)"),
                opt("adult_birth_reg", "১৮ বছরের ঊর্ধ্বে (জন্মনিবন্ধন আছে)", "Over 18 (has a birth registration)"),
                opt("minor", "১৮ বছরের নিম্নে", "Under 18"),
              ]),
              text("member_verify_no", "জাতীয় পরিচয়পত্র নং", "National ID number", true, { max: 30 }),
              date("dob", "জন্ম তারিখ", "Date of birth", true),
              select("relationship", "সম্পর্ক", "Relationship", true, relations),
              text("name_en", "নাম (ইংরেজিতে)", "Name (in English)", true),
              text("name_bn", "নাম (বাংলায়)", "Name (in Bangla)", true),
              text("father_or_husband_name", "পিতা / স্বামীর নাম", "Father's / husband's name", true),
              mobile("mobile"),
              text("comment_bn", "মন্তব্য (বাংলায়)", "Comment (in Bangla)", false, { max: 500 }),
              text("comment_en", "মন্তব্য (ইংরেজিতে)", "Comment (in English)", false, { max: 500 }),
            ]),
          ]),
          createStep(),
        ],
      };

    case 6:
      return {
        sections: [
          section("purpose", "বিদ্যুৎ সংযোগের আবেদনকারীর উদ্দেশ্য", "Purpose of the connection", [
            select("electricity_connection_for", "কোন ঠিকানার উদ্দেশ্যে বিদ্যুৎ সংযোগ নিতে চান?", "For which kind of address is the connection?", true, [
              opt("residential", "আবাসিক", "Residential"),
              opt("commercial", "বাণিজ্যিক", "Commercial"),
              opt("industrial", "শিল্প", "Industrial"),
            ]),
          ]),
          section("address", "ঠিকানার বিবরণ", "Address details", [
            text("electricity_connection_mouza_name_bn", "মৌজার নাম (বাংলায়)", "Mouza name (in Bangla)", true),
            text("electricity_connection_mouza_name", "মৌজার নাম (ইংরেজিতে)", "Mouza name (in English)", true),
            text("electricity_connection_mouza_no", "মৌজা নং (ইংরেজিতে)", "Mouza number (in English)", true, { max: 30 }),
            text("electricity_connection_khatiyan_no", "খতিয়ান নং (ইংরেজিতে)", "Khatian number (in English)", true, { max: 30 }),
            text("electricity_connection_daag_no", "দাগ নং (ইংরেজিতে)", "Dag number (in English)", true, { max: 30 }),
          ]),
          createStep(),
        ],
      };

    case 7:
      return {
        sections: [
          section("deceased", "মৃত ব্যক্তির বিবরণ", "The deceased's details", [
            ...deceasedNames("dead_info", "মৃত ব্যক্তির ", "The deceased's ", false),
            text("dead_info_spouse_name", "মৃত ব্যক্তির স্বামী / স্ত্রীর নাম (ইংরেজিতে)", "The deceased's spouse's name (in English)"),
            text("dead_info_spouse_name_bn", "মৃত ব্যক্তির স্বামী / স্ত্রীর নাম (বাংলায়)", "The deceased's spouse's name (in Bangla)"),
            text("dead_info_place", "মৃত্যুর স্থান (ইংরেজিতে)", "Place of death (in English)", true),
            text("dead_info_place_bn", "মৃত্যুর স্থান (বাংলায়)", "Place of death (in Bangla)", true),
            text("dead_info_reason", "মৃত্যুর কারণ (ইংরেজিতে)", "Cause of death (in English)", true),
            text("dead_info_reason_bn", "মৃত্যুর কারণ (বাংলায়)", "Cause of death (in Bangla)", true),
            date("dead_info_dod", "মৃত্যুর তারিখ", "Date of death"),
            text("dead_info_register_no", "মৃত্যু রেজিস্টারের নিবন্ধন নম্বর", "Death register number", false, { max: 30 }),
            select("dead_info_relation", "আবেদনকারী মৃত ব্যক্তির সম্পর্কে কী হতেন?", "The applicant's relationship to the deceased", false, relations),
          ]),
          createStep(),
        ],
      };

    case 8:
      return {
        sections: [
          section("land", "তফশিল ভুক্ত জমির মালিকানারা তথ্য", "Scheduled land ownership", [
            text("land_info_bn", "জমির তথ্য (বাংলায়)", "Land details (in Bangla)", false, { max: 500 }),
            text("land_info_en", "জমির তথ্য (ইংরেজিতে)", "Land details (in English)", false, { max: 500 }),
            text("land_owner_info_bn", "জমির মালিকানারা তথ্য (বাংলায়)", "Land ownership details (in Bangla)", false, { max: 500 }),
            text("land_owner_info_en", "জমির মালিকানারা তথ্য (ইংরেজিতে)", "Land ownership details (in English)", false, { max: 500 }),
          ]),
          section("related_people", "রোহিঙ্গা নয় সম্পর্কিত তথ্য এর বিবরণ", "Related persons", [
            repeatable("members", "রোহিঙ্গা নয় সম্পর্কিত তথ্য এর বিবরণ", "Related persons", memberRow()),
          ]),
          createStep(),
        ],
      };

    case 9:
      return {
        sections: [
          section("voter_application", "ভোটার নিবন্ধনে অনলাইনে আবেদনের তথ্য", "Online voter registration application", [
            text("voter_application_no", "আবেদন ফরম আইডি", "Application form ID", true, { max: 50 }),
          ]),
          section("guardians", "ভোটার নিবন্ধনে অভিভাবক সম্পর্কিত তথ্য এর বিবরণ", "Guardians for voter registration", [
            repeatable("members", "ভোটার নিবন্ধনে অভিভাবক সম্পর্কিত তথ্য এর বিবরণ", "Guardians", memberRow()),
          ]),
          createStep(),
        ],
      };

    case 13:
      return {
        sections: [
          createStep([
            text("application_husband_name_bn", "স্বামী / স্ত্রীর নাম (বাংলায়)", "Spouse's name (in Bangla)", true),
            text("application_husband_name", "স্বামী / স্ত্রীর নাম (ইংরেজিতে)", "Spouse's name (in English)", true),
          ]),
        ],
      };

    case 17:
      return {
        sections: [
          section("profession", "বর্তমান পেশা", "Current occupation", [
            text("profession_en", "পেশা (ইংরেজিতে)", "Occupation (in English)", true),
            text("profession_bn", "পেশা (বাংলায়)", "Occupation (in Bangla)", true),
          ]),
          createStep(),
        ],
      };

    case 18:
      return {
        sections: [
          createStep([
            select("community_type_id", "সম্প্রদায় এর ধরণ", "Community", true, [
              opt("islam", "ইসলাম", "Islam"),
              opt("hindu", "হিন্দু", "Hindu"),
              opt("chakma", "চাকমা", "Chakma"),
              opt("marma", "মারমা", "Marma"),
              opt("buddhism", "বৌদ্ধধর্ম", "Buddhism"),
              opt("bhumij", "ক্ষুদ্র নৃ গোষ্ঠীর (ভুমিজ)", "Small ethnic group (Bhumij)"),
              opt("malo", "মালো", "Malo"),
              opt("tanchangya", "তঞ্চঙ্গ্যা", "Tanchangya"),
              opt("rabidas", "রবিদাস", "Rabidas"),
              opt("harijan", "হরিজন", "Harijan"),
              opt("rajbanshi", "ক্ষুদ্র নৃ গোষ্ঠীর (রাজবংশী)", "Small ethnic group (Rajbanshi)"),
              opt("malo_ethnic", "ক্ষুদ্র নৃ গোষ্ঠীর (মালো)", "Small ethnic group (Malo)"),
            ]),
          ]),
        ],
      };

    case 19:
      return {
        sections: [
          section("consent", "আবেদনের তথ্য দিন", "Application details", [
            select("consent_applicant", "আবেদনকারী", "Applicant", true, [
              opt("guardian", "অভিভাবক", "Guardian"),
              opt("child", "সন্তান", "Child"),
            ]),
            select("consent_subject", "সম্মতির বিষয়", "Subject of consent", true, [
              ["police", "পুলিশ বাহিনীতে যোগদানে", "Joining the police"],
              ["air_force", "বিমান বাহিনীতে যোগদানে", "Joining the air force"],
              ["army", "বাংলাদেশ সেনা বাহিনীতে যোগদানে", "Joining the Bangladesh Army"],
              ["navy", "নৌ বাহিনীতে যোগদানে", "Joining the navy"],
              ["bgb", "বিজিবি বাহিনীতে যোগদানে", "Joining the BGB"],
              ["ansar", "আনসার বাহিনীতে যোগদানে", "Joining the Ansar"],
              ["battalion_ansar", "ব্যাটালিয়ন আনসার বাহিনীতে যোগদানে", "Joining the Battalion Ansar"],
              ["fire_service", "ফায়ার সার্ভিস বাহিনীতে যোগদানে", "Joining the fire service"],
              ["rural_development_board", "পল্লী উন্নয়ন বোর্ডে যোগদানে", "Joining the Rural Development Board"],
              ["transfer_certificate", "ট্রান্সফার সার্টিফিকেট প্রদানে", "Issuing a transfer certificate"],
              ["nsi", "এন এস আই বাহিনীতে যোগদানে", "Joining the NSI"],
              ["bgb_civil", "বিজিবি অসামরিক পদে যোগদানে", "Joining a BGB civilian post"],
              ["prison_guard", "কারারক্ষী বাহিনীতে যোগদানে", "Joining the prison guards"],
              ["narcotics_control", "মাদকদ্রব্য নিয়ন্ত্রণ অধিদপ্তরে যোগদানে", "Joining the Department of Narcotics Control"],
              ["army_modc", "সেনাবাহিনী এমওডিসি সৈনিক পদে যোগদানে", "Joining the Army MODC as a soldier"],
              ["world_vision", "ওয়ার্ল্ড ভিশন বাংলাদেশে যোগদানে", "Joining World Vision Bangladesh"],
              ["public_works", "গণপূর্ত অধিদপ্তরে যোগদানে", "Joining the Public Works Department"],
              ["study_abroad", "বিদেশে লেখাপাড়া জন্য", "Studying abroad"],
              ["university_admission", "বিশ্ববিদ্যালয় ভর্তির জন্য", "University admission"],
              ["railway", "বাংলাদেশ রেলওয়ে যোগদান", "Joining Bangladesh Railway"],
              ["army_pump_operator", "বাংলাদেশ সেনাবাহিনী (পাম্প অপারেটর)", "Bangladesh Army (pump operator)"],
              ["army_pump_driver", "বাংলাদেশ সেনাবাহিনী (পাম্প ড্রাইভার )", "Bangladesh Army (pump driver)"],
              ["army_mess_waiter", "বাংলাদেশ সেনাবাহিনী (মেস ওয়েটার)", "Bangladesh Army (mess waiter)"],
              ["army_assistant_pump_operator", "বাংলাদেশ সেনাবাহিনী সহকারী পাম্প অপারেটর", "Bangladesh Army assistant pump operator"],
              ["vat_intelligence", "ভ্যাট গোয়েন্দা সংস্থায় যোগদানে", "Joining VAT intelligence"],
              ["bangladesh_police", "বাংলাদেশ পুলিশ বাহিনীতে যোগদানে", "Joining the Bangladesh Police"],
              ["bangladesh_air_force", "বাংলাদেশ বিমান বাহিনীতে যোগদানে", "Joining the Bangladesh Air Force"],
              ["bangladesh_navy", "বাংলাদেশ নৌ বাহিনীতে যোগদানে", "Joining the Bangladesh Navy"],
              ["inland_water_transport", "বাংলাদেশ অভ্যন্তরীণ নৌ পরিবহন কর্তৃপক্ষে যোগদানে", "Joining the Bangladesh Inland Water Transport Authority"],
              ["police_asi", "বাংলাদেশ পুলিশ বাহিনীর এ এসআই পদে যোগদানে", "Joining the Bangladesh Police as an ASI"],
              ["ansar_japanese", "বাংলাদেশ আনসার ও গ্রাম প্রতিরক্ষা বাহিনীর কর্তিক পরিচালিত জাপানিজ ভাষা প্রশিক্ষণের জন্য", "Japanese language training run by Ansar and VDP"],
              ["fire_service_driver", "ফায়ার সার্ভিসের ড্রাইভিং পদে যোগদান", "Joining the fire service as a driver"],
              ["cmh", "সম্মিলিত সামরিক হাসপাতালে যোগদানে", "Joining the Combined Military Hospital"],
              ["army_soldier", "বাংলাদেশ সেনাবাহিনী সৈনিক পদে যোগদানে", "Joining the Bangladesh Army as a soldier"],
              ["marriage", "বিবাহ বন্ধনে আবদ্ধ হওয়ার", "Getting married"],
              ["customs_sepoy", "কাস্টম সিপাহী", "Customs sepoy"],
            ].map(([v, bn, en]) => opt(v, bn, en))),
            text("consent_child_name_bn", "সন্তানএর নাম (বাংলায়)", "Child's name (in Bangla)", true),
            text("consent_child_name_en", "সন্তানএর নাম (ইংরেজিতে)", "Child's name (in English)", true),
          ]),
          createStep(),
        ],
      };

    case 20:
      return {
        sections: [
          section("freedom_fighter", "মুক্তিযোদ্ধার বিবরণ", "Freedom fighter's details", [
            select("show_relative", "সনদে আপনার আত্মীয়ের বিবরণ দেখাতে চান?", "Show your relative's details on the certificate?", false, yesNo),
            text("freedom_fighter_id_number", "মুক্তিযোদ্ধা পরিচিতি নম্বর", "Freedom fighter ID number", false, { max: 50 }),
            text("freedom_fighter_batch_number", "মুক্তিযোদ্ধা ব্যাচ নম্বর", "Freedom fighter batch number", false, { max: 50 }),
            text("freedom_fighter_certificate_number", "মুক্তিযোদ্ধা সনদ নম্বর", "Freedom fighter certificate number", false, { max: 50 }),
            date("freedom_fighter_certificate_given_date", "মুক্তিযোদ্ধা সনদ প্রদানের তারিখ", "Freedom fighter certificate date"),
            text("freedom_fighter_muktibarta_number", "মুক্তিবার্তা নম্বর", "Muktibarta number", false, { max: 50 }),
            text("freedom_fighter_indian_gazette", "ভারতীয় গেজেট নম্বর", "Indian gazette number", false, { max: 50 }),
            text("freedom_fighter_gazette_number", "গেজেট", "Gazette", false, {
              max: 200,
              description: t("গেজেটের নাম লিখুন (যেমন: ১নং কেরানীগঞ্জ থানা কমান্ডের মুক্তিযোদ্ধা সমূহ)", "Enter the gazette (for example: Freedom fighters of the No. 1 Keraniganj thana command)"),
            }),
          ]),
          createStep(),
        ],
      };

    case 22:
      return {
        sections: [createStep([attachment("guardian_consent_letter", "অভিভাবকের সম্মতিপত্র", "Guardian's consent letter", true)])],
      };

    case 23:
    case 29:
      return {
        sections: [
          section("income", "আয়কৃত টাকার পরিমাণ", "Income amount", [
            number("income_info_amount", "সংখ্যায় (ইংরেজিতে)", "In figures (in English)", true),
            text("income_info_amount_word", "কথায় (বাংলায়)", "In words (in Bangla)", false, { max: 300 }),
            select("show_profession", "আপনি কি পেশা উল্লেখ করতে চান?", "Do you want to state an occupation?", false, yesNo),
            text("profession_bn", "পেশা (বাংলায়)", "Occupation (in Bangla)", false, {
              visibleWhen: { field: "show_profession", equals: "yes" },
              requiredWhen: { field: "show_profession", equals: "yes" },
            }),
            text("profession_en", "পেশা (ইংরেজিতে)", "Occupation (in English)", false, {
              visibleWhen: { field: "show_profession", equals: "yes" },
              requiredWhen: { field: "show_profession", equals: "yes" },
            }),
            select("show_other_income", "সনদে অন্য কারো আয় হিসেবে দেখাতে চান?", "Show it as someone else's income on the certificate?", false, yesNo),
            select("other_person_relation", "সম্পর্ক", "Relationship", false, relations, {
              visibleWhen: { field: "show_other_income", equals: "yes" },
              requiredWhen: { field: "show_other_income", equals: "yes" },
            }),
            text("other_person_name_bn", "নাম (বাংলায়)", "Name (in Bangla)", false, {
              visibleWhen: { field: "show_other_income", equals: "yes" },
              requiredWhen: { field: "show_other_income", equals: "yes" },
            }),
            text("other_person_name", "নাম (ইংরেজিতে)", "Name (in English)", false, {
              visibleWhen: { field: "show_other_income", equals: "yes" },
              requiredWhen: { field: "show_other_income", equals: "yes" },
            }),
          ]),
          createStep(),
        ],
      };

    case 25:
    case 26:
      return {
        sections: [
          section("marriage", "বিবাহের বিবরণ", "Marriage details", [
            text("marriage_info_spouse_name", "স্বামীর নাম (ইংরেজিতে)", "Husband's name (in English)", true),
            text("marriage_info_spouse_name_bn", "স্বামীর নাম (বাংলায়)", "Husband's name (in Bangla)", true),
            select("marriage_info_spouse_id_type", "স্বামীরজাতীয় পরিচয়পত্র নং", "Husband's ID type", false, verifyTypes),
            text("marriage_info_spouse_nid", "স্বামীর পরিচয় নম্বর", "Husband's ID number", false, { max: 30 }),
            date("marriage_info_spouse_dob", "স্বামীর জন্ম তারিখ", "Husband's date of birth"),
            date("marriage_info_date", "বিবাহের তারিখ", "Date of marriage"),
          ]),
          createStep(),
        ],
      };

    case 31:
      return {
        sections: [
          section("deceased", "মৃত ব্যক্তির বিবরণ", "The deceased's details", [
            ...deceasedNames("dead_info", "মৃত ব্যক্তির ", "The deceased's ", false),
            text("dead_info_place", "মৃত্যুর স্থান (ইংরেজিতে)", "Place of death (in English)"),
            text("dead_info_place_bn", "মৃত্যুর স্থান (বাংলায়)", "Place of death (in Bangla)"),
            text("dead_info_reason", "মৃত্যুর কারণ (ইংরেজিতে)", "Cause of death (in English)"),
            text("dead_info_reason_bn", "মৃত্যুর কারণ (বাংলায়)", "Cause of death (in Bangla)"),
            date("dead_info_dod", "মৃত্যুর তারিখ", "Date of death"),
            text("dead_info_register_no", "মৃত্যু রেজিস্টারের নিবন্ধন নম্বর", "Death register number", false, { max: 30 }),
            select("dead_info_relation", "আবেদনকারী মৃত ব্যক্তির সম্পর্কে কী হতেন?", "The applicant's relationship to the deceased", false, relations),
          ]),
          createStep(),
        ],
      };

    case 33:
      return {
        sections: [
          section("correction_document", "জাতীয় পরিচয় তথ্য সংশোধন", "Identity information correction", [
            select("correction_type", "জাতীয় পরিচয় তথ্য সংশোধন এর ধরণ", "Document to correct", true, [
              opt("nid", "জাতীয় পরিচয়পত্র", "National ID card"),
              opt("birth_reg", "জন্ম নিবন্ধন", "Birth registration"),
              opt("death_reg", "মৃত্যু নিবন্ধন", "Death registration"),
              opt("education", "শিক্ষাগত যোগ্যতার সনদ", "Educational certificate"),
              opt("passport", "পাসপোর্ট", "Passport"),
              opt("driving_licence", "ড্রাইভিং লাইসেন্স", "Driving licence"),
            ]),
          ]),
          section("corrections", "তথ্য সংশোধন এর বিবরণ", "Corrections", [
            {
              ...repeatable("corrections", "তথ্য সংশোধন এর বিবরণ", "Corrections", [
                select("correction_category_id", "তথ্য সংশোধন এর ধরণ", "Information to correct", true, [
                  ["name_bn", "নাম (বাংলায়)", "Name (in Bangla)"],
                  ["name_en", "নাম (ইংরেজিতে)", "Name (in English)"],
                  ["father_name_bn", "পিতার নাম (বাংলায়)", "Father's name (in Bangla)"],
                  ["father_name_en", "পিতার নাম (ইংরেজিতে)", "Father's name (in English)"],
                  ["mother_name_bn", "মাতার নাম (বাংলায়)", "Mother's name (in Bangla)"],
                  ["mother_name_en", "মাতার নাম (ইংরেজিতে)", "Mother's name (in English)"],
                  ["dob", "জন্ম তারিখ", "Date of birth"],
                  ["religion", "ধর্ম", "Religion"],
                  ["gender", "লিঙ্গ", "Gender"],
                  ["blood_group", "রক্তের গ্রুপ", "Blood group"],
                  ["occupation", "পেশা", "Occupation"],
                  ["permanent_address", "স্থায়ী ঠিকানা", "Permanent address"],
                  ["present_address", "বর্তমান ঠিকানা", "Present address"],
                  ["marital_status", "বৈবাহিক অবস্থা", "Marital status"],
                  ["birth_place", "জন্ম স্থান", "Place of birth"],
                  ["birth_reg_no", "জন্ম নিবন্ধন নম্বর", "Birth registration number"],
                  ["nid_no", "জাতীয় পরিচয়পত্র নম্বর", "National ID card number"],
                  ["passport_no", "পাসপোর্ট নম্বর", "Passport number"],
                  ["personal_no", "ব্যক্তিগত নম্বর", "Personal number"],
                  ["nationality", "জাতীয়তা", "Nationality"],
                  ["division", "বিভাগ", "Division"],
                  ["district", "জেলা", "District"],
                  ["upazila", "উপজেলা", "Upazila"],
                  ["union", "ইউনিয়ন", "Union"],
                  ["village", "গ্রাম", "Village"],
                  ["education", "শিক্ষাগত যোগ্যতা", "Educational qualification"],
                  ["father_name_bn_2", "পিতার নাম (বাংলায়)", "Father's name (in Bangla)"],
                  ["mother_name_bn_2", "মাতার নাম (বাংলায়)", "Mother's name (in Bangla)"],
                  ["village_name", "গ্রামের নাম", "Village name"],
                  ["post_office", "ডাকঘর", "Post office"],
                  ["district_region", "জেলা (অঞ্চল)", "District (region)"],
                  ["upazila_thana", "উপজেলা / থানা", "Upazila / police station"],
                  ["spouse_name_bn", "স্বামী / স্ত্রীর নাম (বাংলায়)", "Spouse's name (in Bangla)"],
                  ["spouse_name_en", "স্বামী / স্ত্রীর নাম (ইংরেজিতে)", "Spouse's name (in English)"],
                  ["telephone", "টেলিফোন নম্বর", "Telephone number"],
                  ["mobile", "মোবাইল নম্বর", "Mobile number"],
                  ["other", "অন্যান্য", "Other"],
                  ["voter_area", "ভোটার এলাকা", "Voter area"],
                  ["holding_no", "হোল্ডিং নং", "Holding number"],
                  ["national_id_no", "জাতীয় পরিচয় নং", "National ID number"],
                ].map(([v, bn, en]) => opt(v, bn, en))),
                text("incorrect_info", "ভুল তথ্য", "Incorrect information", true, { max: 300 }),
                text("correct_info", "সঠিক তথ্য", "Correct information", true, { max: 300 }),
              ]),
              constraints: { required: true, minRows: 1, maxRows: 30, uniqueBy: "correction_category_id" },
            },
          ]),
          createStep(),
        ],
      };

    case 35:
      return {
        sections: [
          createStep([select("show_marital_status", "সনদে বৈবাহিক অবস্থা উল্লেখ করতে চান?", "State the marital status on the certificate?", false, noYes)]),
        ],
      };

    case 36:
      return {
        sections: [
          proprietorTab({ nameBn: "noc_proprietor_bn", nameEn: "noc_proprietor" }),
          businessAddressTab,
          licenceTab({ nameBn: "noc_org_name_bn", nameEn: "noc_org_name", capital: "noc_capital" }),
          createStep(),
        ],
      };

    case 37:
      return {
        sections: [
          createStep([
            select("application_voter_area_transfer_reason", "ভোটার এলাকা স্থানান্তরের কারন", "Reason for the voter area transfer", false, [
              opt("marriage", "বিবাহসূত্রে", "By marriage"),
              opt("husband_workplace", "স্বামীর কর্মস্থল পরিবর্তন", "Husband's change of workplace"),
              opt("employment", "চাকরীর কারণে", "Because of employment"),
              opt("live_with_husband", "স্বামীর সাথে বসবাসের জন্য", "To live with the husband"),
              opt("permanent_settlement", "স্থায়ীভাবে বসবাসের জন্য", "To settle permanently"),
              opt("live_with_parents", "পিতা-মাতার সাথে বসবাসের জন্য", "To live with the parents"),
              opt("business", "ব্যবসার জন্য", "For business"),
              opt("transfer", "স্থানান্তরের জন্য", "For a transfer"),
            ]),
          ]),
        ],
      };

    case 38:
      return {
        sections: [
          createStep([
            select("application_autistic_type", "প্রতিবন্ধীর ধরণ নির্বাচন করুন", "Select the type of disability", true, [
              opt("autism", "অটিজম", "Autism"),
              opt("physical", "শারীরিক প্রতিবন্ধিতা", "Physical disability"),
              opt("psychosocial", "মানসিক অসুস্থতাজনিত প্রতিবন্ধিতা", "Psychosocial disability"),
              opt("visual", "দৃষ্টি প্রতিবন্ধিতা", "Visual disability"),
              opt("speech", "বাক প্রতিবন্ধিতা", "Speech disability"),
              opt("hearing", "শ্রবন প্রতিবন্ধিতা", "Hearing disability"),
              opt("intellectual", "বুদ্ধি প্রতিবন্ধিতা", "Intellectual disability"),
              opt("deafblind", "শ্রবন-দৃষ্টি প্রতিবন্ধিতা", "Deafblindness"),
              opt("cerebral_palsy", "সেরিব্রাল পালসি", "Cerebral palsy"),
              opt("down_syndrome", "ডাউন সিনড্রোম", "Down syndrome"),
              opt("multiple", "বহুমাত্রিক প্রতিবন্ধিতা", "Multiple disabilities"),
              opt("other", "অন্যান্য প্রতিবন্ধিতা", "Other disability"),
            ]),
          ]),
        ],
      };

    case 39:
      return {
        sections: [
          createStep([
            text("spi_name_bn", "নাম (বাংলায়)", "Name (in Bangla)", true),
            text("spi_name_en", "নাম (ইংরেজিতে)", "Name (in English)", true),
            checkbox("spi_is_dead", "ব্যক্তি কি মারা গিয়েছেন?", "Has the person died?"),
            select("relation_person", "সনদে অন্য কারো নাম হিসেবে দেখাতে চান?", "Show it as someone else's name on the certificate?", false, noYes),
          ]),
        ],
      };

    case 41:
      return {
        sections: [
          proprietorTab({ nameBn: "primises_license_proprietor_bn", nameEn: "primises_license_proprietor" }),
          businessAddressTab,
          licenceTab({ nameBn: "primises_license_org_name_bn", nameEn: "primises_license_org_name", capital: "primises_license_capital" }),
          createStep(),
        ],
      };

    case 42:
      return {
        sections: [
          proprietorTab({ nameBn: "proprietor_name_bn", nameEn: "proprietor_name_en" }),
          businessAddressTab,
          licenceTab({ nameBn: "business_name_bn", nameEn: "business_name_en", capital: "trade_license_capital" }),
          createStep(),
        ],
      };

    case 46:
      return {
        sections: [
          section("vehicle", "যানবাহনের তথ্য", "Vehicle details", [
            select("vehicle_type", "গাড়ীর ধরন", "Vehicle type", true, [
              opt("cng", "CNG", "CNG"),
              opt("bus", "Bus", "Bus"),
              opt("truck", "Truck", "Truck"),
              opt("car", "Car", "Car"),
              opt("pickup", "Pickup", "Pickup"),
              opt("motorcycle", "Motorcycle", "Motorcycle"),
              opt("microbus", "Microbus", "Microbus"),
              opt("minibus", "Minibus", "Minibus"),
              opt("auto_rickshaw", "Auto rickshaw", "Auto rickshaw"),
              opt("other", "অন্যান্য", "Other"),
            ]),
            text("vehicle_number", "গাড়ীর নম্বর", "Vehicle number", true, { max: 50 }),
            text("vehicle_model", "গাড়ীর মডেল নম্বর", "Vehicle model number", false, { max: 50 }),
            text("vehicle_engine_no", "ইঞ্জিন নম্বর", "Engine number", false, { max: 50 }),
            text("vehicle_chassis_no", "চেসিস নম্বর", "Chassis number", false, { max: 50 }),
            select("vehicle_colour", "গাড়ীর রং", "Vehicle colour", true, [
              opt("red", "লাল", "Red"),
              opt("blue", "নীল", "Blue"),
              opt("green", "সবুজ", "Green"),
              opt("white", "সাদা", "White"),
              opt("black", "কালো", "Black"),
              opt("silver", "রূপালী", "Silver"),
              opt("yellow", "হলুদ", "Yellow"),
              opt("brown", "বাদামী", "Brown"),
              opt("grey", "ধূসর", "Grey"),
              opt("orange", "কমলা", "Orange"),
              opt("other", "অন্যান্য", "Other"),
            ]),
          ]),
          section("owner", "মালিকের তথ্য", "Owner's details", [
            text("transport_license_proprietor_bn", "মালিকের নাম (বাংলায়)", "Owner's name (in Bangla)", true),
            text("transport_license_proprietor", "মালিকের নাম (ইংরেজিতে)", "Owner's name (in English)", true),
            text("proprietor_mother_name_bn", "মাতার নাম (বাংলায়)", "Mother's name (in Bangla)", true),
            text("proprietor_mother_name", "মাতার নাম (ইংরেজিতে)", "Mother's name (in English)", true),
            text("proprietor_father_name_bn", "পিতার নাম (বাংলায়)", "Father's name (in Bangla)", true),
            text("proprietor_father_name", "পিতার নাম (ইংরেজিতে)", "Father's name (in English)", true),
            text("proprietor_spouse_name_bn", "স্বামী/স্ত্রীর নাম (বাংলায়)", "Spouse's name (in Bangla)"),
            text("proprietor_spouse_name", "স্বামী/স্ত্রীর নাম (ইংরেজিতে)", "Spouse's name (in English)"),
            email("transport_license_email"),
            mobile("transport_license_mobile"),
          ]),
          createStep(),
        ],
      };

    case 47:
      return {
        sections: [
          createStep([
            select("misc_reason", "বিবিধ সনদপত্র নেয়ার কারণ", "Reason for the miscellaneous certificate", false, [
              opt("other", "অন্যান্য", "Other"),
            ]),
          ]),
        ],
      };

    default:
      throw new Error(`REFMATCH: no reference form for service ${n}.`);
  }
}

export const refMatchServices: readonly number[] = deepFreeze(Array.from({ length: 47 }, (_, i) => i + 1));

/** The next version of a service: the reference form, field for field. */
export function buildRefMatchVersion(previous: FormSchema): FormSchema {
  const spec = specFor(previous);
  return {
    serviceNo: previous.serviceNo,
    version: previous.version + 1,
    title: previous.title,
    stage: previous.stage,
    sections: spec.sections,
    evidence: {
      status: "proposed",
      source: SOURCE,
      limitation:
        "Field labels, order, required marks and options follow the owner's reference capture; the office is the citizen's own office, so the reference's office selector is not asked.",
    },
  };
}
