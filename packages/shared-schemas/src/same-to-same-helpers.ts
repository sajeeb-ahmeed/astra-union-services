import type {
  FieldDefinition,
  FormSchema,
  FormSection,
  LocalizedText,
  Predicate,
} from "./types.js";
import { REFERENCE_RELATIONSHIPS } from "./refmatch.js";

/**
 * SAME-TO-SAME (owner order, 30 Nov 2026): builders + immutable transform
 * helpers for the same-to-same layer (same-to-same.ts). Every form is made
 * 100% identical to Prottoyon's live forms — same fields, labels,
 * dropdowns, options, required/optional, order/tabs, prefill behaviour —
 * from the 30 Nov citizen-route live capture + second pass
 * (~/workspace/astra-logs/same-to-same-audit/PROTTOYON-LIVE-CAPTURE-2026-11-30.md,
 * PROTTOYON-SECOND-PASS-AND-ACCOUNT-AUDIT-2026-11-30.md) and the per-form
 * fix plans PLAN-1-24.md / PLAN-25-47.md. Field ids are kept wherever the
 * reference field means the same thing as an existing field, so
 * certificates keep reading them.
 */

export const SOURCE = "Prottoyon citizen-route live capture, 30 Nov 2026 (owner)";
export const observed = { status: "proposed" as const, source: SOURCE };

export const t = (bn: string, en: string): LocalizedText => ({ bn, en });
export const opt = (value: string, bn: string, en: string, disabled = false) => ({
  value,
  label: t(bn, en),
  ...(disabled ? { disabled: true } : {}),
});

type Extra = Partial<
  Pick<FieldDefinition, "visibleWhen" | "requiredWhen" | "description" | "labelVariants" | "placeholder" | "readOnly">
> & { max?: number };
const withExtra = (field: FieldDefinition, extra: Extra): FieldDefinition => ({
  ...field,
  ...(extra.visibleWhen ? { visibleWhen: extra.visibleWhen } : {}),
  ...(extra.requiredWhen ? { requiredWhen: extra.requiredWhen } : {}),
  ...(extra.description ? { description: extra.description } : {}),
  ...(extra.labelVariants ? { labelVariants: extra.labelVariants } : {}),
  ...(extra.placeholder ? { placeholder: extra.placeholder } : {}),
  ...(extra.readOnly ? { readOnly: true } : {}),
});

export const text = (id: string, bn: string, en: string, required = false, extra: Extra = {}): FieldDefinition =>
  withExtra(
    { id, type: "text", label: t(bn, en), constraints: { required, maxLength: extra.max ?? 150 }, evidence: observed },
    extra,
  );
export const textarea = (id: string, bn: string, en: string, required = false, extra: Extra = {}): FieldDefinition =>
  withExtra(
    { id, type: "textarea", label: t(bn, en), constraints: { required, maxLength: extra.max ?? 1000 }, evidence: observed },
    extra,
  );
export const mobile = (id: string, bn = "মোবাইল নম্বর", en = "Mobile number", required = false): FieldDefinition => ({
  id,
  type: "text",
  label: t(bn, en),
  constraints: { required, pattern: "^01[0-9]{9}$", maxLength: 11 },
  evidence: observed,
});
export const email = (id: string, bn = "ইমেইল", en = "Email"): FieldDefinition => ({
  id,
  type: "text",
  label: t(bn, en),
  constraints: { required: false, pattern: "^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$", maxLength: 150 },
  evidence: observed,
});
export const date = (id: string, bn: string, en: string, required = false, extra: Extra = {}): FieldDefinition =>
  withExtra({ id, type: "date", label: t(bn, en), constraints: { required, notFuture: true }, evidence: observed }, extra);
export const anyDate = (id: string, bn: string, en: string, required = false): FieldDefinition => ({
  id,
  type: "date",
  label: t(bn, en),
  constraints: { required },
  evidence: observed,
});
export const number = (id: string, bn: string, en: string, required = false): FieldDefinition => ({
  id,
  type: "number",
  label: t(bn, en),
  constraints: { required, min: 0, max: 1_000_000_000_000 },
  evidence: observed,
});
export const select = (
  id: string,
  bn: string,
  en: string,
  required: boolean,
  options: NonNullable<FieldDefinition["options"]>,
  extra: Extra = {},
): FieldDefinition =>
  withExtra({ id, type: "select", label: t(bn, en), constraints: { required }, options, evidence: observed }, extra);
export const radio = (
  id: string,
  bn: string,
  en: string,
  required: boolean,
  options: NonNullable<FieldDefinition["options"]>,
  extra: Extra = {},
): FieldDefinition =>
  withExtra({ id, type: "radio", label: t(bn, en), constraints: { required }, options, evidence: observed }, extra);
export const checkbox = (id: string, bn: string, en: string): FieldDefinition => ({
  id,
  type: "checkbox",
  label: t(bn, en),
  constraints: { required: false },
  evidence: observed,
});
export const attachment = (id: string, bn: string, en: string, required: boolean): FieldDefinition => ({
  id,
  type: "attachment",
  label: t(bn, en),
  constraints: {
    required,
    acceptedMimeTypes: ["application/pdf", "image/png", "image/jpeg"],
    maxBytes: 2_097_152,
  },
  evidence: observed,
});
export const repeatable = (
  id: string,
  bn: string,
  en: string,
  children: readonly FieldDefinition[],
  required = true,
  extra: Extra = {},
): FieldDefinition =>
  withExtra(
    {
      id,
      type: "repeatable",
      label: t(bn, en),
      constraints: { required, minRows: required ? 1 : 0, maxRows: 30 },
      children,
      evidence: observed,
    },
    extra,
  );
export const section = (id: string, bn: string, en: string, fields: readonly FieldDefinition[]): FormSection => ({
  id,
  title: t(bn, en),
  fields,
});

// ---- Shared option lists ---------------------------------------------------

export const yesNo = [opt("yes", "হ্যাঁ", "Yes"), opt("no", "না", "No")];
export const noYes = [opt("no", "না", "No"), opt("yes", "হ্যাঁ", "Yes")];
export const gender = [opt("male", "পুরুষ", "Male"), opt("female", "মহিলা", "Female"), opt("other", "অন্যান্য", "Other")];
export const verifyTypes = [
  opt("nid", "জাতীয় পরিচয়পত্র নং", "National ID number"),
  opt("birth_reg", "জন্ম নিবন্ধন নং", "Birth registration number"),
  opt("other", "অন্যান্য", "Other"),
];
export const verifyTypesNidBirth = verifyTypes.slice(0, 2);
/** Heir rows (3/4/7/31): জন্ম নিবন্ধন নং visible but disabled on the reference. */
export const verifyTypesNidBirthDisabled = [
  opt("nid", "জাতীয় পরিচয়পত্র নং", "National ID number"),
  opt("birth_reg", "জন্ম নিবন্ধন নং", "Birth registration number", true),
];
export const relations = (REFERENCE_RELATIONSHIPS as NonNullable<FieldDefinition["options"]>).map((o) =>
  // Owner decision (30 Nov 2026, post-comparison): List W's সহোদর ভাই is
  // adopted verbatim as captured (the same-to-same layer only; earlier
  // published versions keep the REFMATCH spelling).
  o.value === "full_brother" ? { ...o, label: { ...o.label, bn: "সহোদর ভাই" } } : o,
);
export const relationPlaceholder = t("সম্পর্ক নির্বাচন করুন", "Select relationship");

/** List G — the general relations list (service 5), live-capture verbatim. */
export const GENERAL_RELATIONSHIPS: NonNullable<FieldDefinition["options"]> = [
  opt("self", "নিজ", "Self"),
  opt("husband", "স্বামী", "Husband"),
  opt("wife", "স্ত্রী", "Wife"),
  opt("father", "বাবা", "Father"),
  opt("mother", "মা", "Mother"),
  opt("paternal_grandfather", "বাবার বাবা (দাদা)", "Father's father (grandfather)"),
  opt("paternal_grandmother", "বাবার মা (দাদী)", "Father's mother (grandmother)"),
  opt("maternal_grandfather", "মায়ের বাবা (নানা)", "Mother's father (grandfather)"),
  opt("maternal_grandmother", "মায়ের মা (নানী)", "Mother's mother (grandmother)"),
  opt("father_in_law", "শ্বশুর", "Father-in-law"),
  opt("mother_in_law", "শাশুড়ী", "Mother-in-law"),
  opt("son", "পুত্র", "Son"),
  opt("daughter", "কন্যা", "Daughter"),
  opt("daughter_in_law", "পুত্রবধু", "Daughter-in-law"),
  opt("son_in_law", "জামাতা", "Son-in-law"),
  opt("younger_brother", "ছোট ভাই", "Younger brother"),
  opt("elder_brother", "বড় ভাই", "Elder brother"),
  opt("younger_sister", "ছোট বোন", "Younger sister"),
  opt("elder_sister", "বড় বোন", "Elder sister"),
  opt("brother_in_law_younger", "দেবর", "Husband's younger brother"),
  opt("brother_in_law_elder", "ভাসুর", "Husband's elder brother"),
  opt("sister_in_law_younger", "ননদ", "Husband's sister"),
  opt("sister_in_law_elder_wife", "জা", "Elder brother's wife"),
  opt("paternal_uncle", "চাচা", "Paternal uncle"),
  opt("paternal_aunt", "চাচী", "Paternal aunt (uncle's wife)"),
  opt("paternal_cousin_brother", "চাচাত ভাই", "Paternal cousin (brother)"),
  opt("paternal_cousin_sister", "চাচাত বোন", "Paternal cousin (sister)"),
  opt("maternal_uncle", "মামা", "Maternal uncle"),
  opt("maternal_aunt", "মামী", "Maternal aunt (uncle's wife)"),
  opt("maternal_cousin_brother", "মামাতো ভাই", "Maternal cousin (brother)"),
  opt("maternal_cousin_sister", "মামাতো বোন", "Maternal cousin (sister)"),
  opt("paternal_aunt_husband", "ফুফা", "Paternal aunt's husband"),
  opt("paternal_aunt_father_sister", "ফুফু", "Father's sister"),
  opt("fathers_sisters_son", "ফুফাত ভাই", "Father's sister's son"),
  opt("fathers_sisters_daughter", "ফুফাত বোন", "Father's sister's daughter"),
  opt("maternal_aunt_mother_sister", "খালা", "Mother's sister"),
  opt("maternal_aunt_husband", "খালু", "Mother's sister's husband"),
  opt("mothers_sisters_son", "খালাত ভাই", "Mother's sister's son"),
  opt("mothers_sisters_daughter", "খালাত বোন", "Mother's sister's daughter"),
  opt("sisters_husband", "বোনজামাই", "Sister's husband"),
  opt("brothers_wife", "ভাবী", "Brother's wife"),
  opt("sisters_son", "ভাগিনা", "Sister's son"),
  opt("sisters_daughter", "ভাগিনী", "Sister's daughter"),
  opt("brothers_son", "ভাইপো", "Brother's son"),
  opt("brothers_daughter", "ভাইঝি", "Brother's daughter"),
  opt("grandson", "নাতি", "Grandson"),
  opt("granddaughter", "নাতনি", "Granddaughter"),
  opt("sons_grandson", "ছেলের নাতি", "Son's grandson"),
  opt("sons_granddaughter", "ছেলের নাতনি", "Son's granddaughter"),
  opt("daughters_grandson", "মেয়ের নাতি", "Daughter's grandson"),
  opt("daughters_granddaughter", "মেয়ের নাতনি", "Daughter's granddaughter"),
  opt("fathers_grandfather", "বাবার দাদা", "Father's grandfather"),
  opt("fathers_grandmother", "বাবার দাদী", "Father's grandmother"),
  opt("mothers_grandfather", "মায়ের নানা", "Mother's grandfather"),
  opt("mothers_grandmother", "মায়ের নানী", "Mother's grandmother"),
  opt("grandfathers_father", "দাদার বাবা", "Grandfather's father"),
  opt("grandfathers_mother", "দাদার মা", "Grandfather's mother"),
  opt("maternal_grandfathers_father", "নানার বাবা", "Maternal grandfather's father"),
  opt("maternal_grandfathers_mother", "নানার মা", "Maternal grandfather's mother"),
  opt("elder_paternal_uncle", "বড় চাচা", "Elder paternal uncle"),
  opt("elder_paternal_aunt", "বড় চাচী", "Elder paternal aunt"),
  opt("younger_paternal_uncle", "ছোট চাচা", "Younger paternal uncle"),
  opt("younger_paternal_aunt", "ছোট চাচী", "Younger paternal aunt"),
  opt("elder_maternal_uncle", "বড় মামা", "Elder maternal uncle"),
  opt("elder_maternal_aunt", "বড় মামী", "Elder maternal aunt"),
  opt("younger_maternal_uncle", "ছোট মামা", "Younger maternal uncle"),
  opt("younger_maternal_aunt", "ছোট মামী", "Younger maternal aunt"),
  opt("elder_fathers_sister_husband", "বড় ফুফা", "Elder father's sister's husband"),
  opt("elder_fathers_sister", "বড় ফুফু", "Elder father's sister"),
  opt("younger_fathers_sister_husband", "ছোট ফুফা", "Younger father's sister's husband"),
  opt("younger_fathers_sister", "ছোট ফুফু", "Younger father's sister"),
  opt("elder_mothers_sister", "বড় খালা", "Elder mother's sister"),
  opt("elder_mothers_sister_husband", "বড় খালু", "Elder mother's sister's husband"),
  opt("younger_mothers_sister", "ছোট খালা", "Younger mother's sister"),
  opt("younger_mothers_sister_husband", "ছোট খালু", "Younger mother's sister's husband"),
  opt("wifes_brother", "শ্যালক", "Wife's brother"),
  opt("wifes_sister", "শ্যালিকা", "Wife's sister"),
  opt("sisters_son_alt", "বোনপো", "Sister's son"),
  opt("sisters_daughter_alt", "বোনঝি", "Sister's daughter"),
  opt("godson", "ধর্ম পুত্র", "Godson"),
  opt("goddaughter", "ধর্ম কন্যা", "Goddaughter"),
  opt("foster_son", "পালক পুত্র", "Foster son"),
  opt("foster_daughter", "পালক কন্যা", "Foster daughter"),
  opt("godfather", "ধর্ম বাবা", "Godfather"),
  opt("godmother", "ধর্ম মা", "Godmother"),
  opt("foster_father", "পালক বাবা", "Foster father"),
  opt("foster_mother", "পালক মা", "Foster mother"),
  opt("godbrother", "ধর্ম ভাই", "Godbrother"),
  opt("godsister", "ধর্ম বোন", "Godsister"),
  opt("god_paternal_uncle", "ধর্ম চাচা", "God paternal uncle"),
  opt("god_paternal_aunt", "ধর্ম চাচী", "God paternal aunt"),
  opt("god_maternal_uncle", "ধর্ম মামা", "God maternal uncle"),
  opt("god_maternal_aunt", "ধর্ম মামী", "God maternal aunt"),
  opt("god_fathers_sister_husband", "ধর্ম ফুফা", "God father's sister's husband"),
  opt("god_fathers_sister", "ধর্ম ফুফু", "God father's sister"),
  opt("god_mothers_sister", "ধর্ম খালা", "God mother's sister"),
  opt("god_mothers_sister_husband", "ধর্ম খালু", "God mother's sister's husband"),
  opt("beyai", "বেয়াই", "Co-father-in-law"),
  opt("beyain", "বেয়াইন", "Co-mother-in-law"),
  opt("taloi", "তালই", "Spouse's uncle (father's side)"),
  opt("maoi", "মাওই", "Spouse's aunt (mother's side)"),
  opt("kin_brother", "জ্ঞাতি ভাই", "Kin brother"),
  opt("kin_sister", "জ্ঞাতি বোন", "Kin sister"),
  opt("step_brother", "সৎ ভাই", "Stepbrother"),
  opt("step_sister", "সৎ বোন", "Stepsister"),
  opt("step_father", "সৎ বাবা", "Stepfather"),
  opt("step_mother", "সৎ মা", "Stepmother"),
  opt("step_son", "সৎ ছেলে", "Stepson"),
  opt("step_daughter", "সৎ মেয়ে", "Stepdaughter"),
  opt("friend_male", "বন্ধু", "Friend (male)"),
  opt("friend_female", "বান্ধবী", "Friend (female)"),
  opt("other", "অন্যান্য", "Other"),
];

// ---- Immutable schema transforms --------------------------------------------

type Transform = (schema: FormSchema) => FormSchema;

function mapFieldList(
  fields: readonly FieldDefinition[],
  fn: (field: FieldDefinition) => FieldDefinition | null,
): FieldDefinition[] {
  const out: FieldDefinition[] = [];
  for (const field of fields) {
    const mapped = fn(
      field.children ? { ...field, children: mapFieldList(field.children, fn) } : field,
    );
    if (mapped) out.push(mapped);
  }
  return out;
}

/** Apply `fn` to every field (repeatable children included); null removes. */
export function mapAllFields(schema: FormSchema, fn: (field: FieldDefinition) => FieldDefinition | null): FormSchema {
  return {
    ...schema,
    sections: schema.sections.map((s) => ({ ...s, fields: mapFieldList(s.fields, fn) })),
  };
}

export function findField(schema: FormSchema, id: string): FieldDefinition | undefined {
  const walk = (fields: readonly FieldDefinition[]): FieldDefinition | undefined => {
    for (const field of fields) {
      if (field.id === id) return field;
      const hit = field.children ? walk(field.children) : undefined;
      if (hit) return hit;
    }
    return undefined;
  };
  return walk(schema.sections.flatMap((s) => s.fields));
}

function mustFind(schema: FormSchema, id: string): FieldDefinition {
  const field = findField(schema, id);
  if (!field) throw new Error(`SAME-TO-SAME: service ${schema.serviceNo} has no field ${id}.`);
  return field;
}

/** Patch one field (by id, anywhere in the schema). Throws if absent. */
export function patchField(schema: FormSchema, id: string, patch: Partial<FieldDefinition>): FormSchema {
  mustFind(schema, id);
  return mapAllFields(schema, (field) => (field.id === id ? { ...field, ...patch } : field));
}

export function removeFields(schema: FormSchema, ids: readonly string[]): FormSchema {
  for (const id of ids) mustFind(schema, id);
  const drop = new Set(ids);
  return mapAllFields(schema, (field) => (drop.has(field.id) ? null : field));
}

export function renameField(schema: FormSchema, id: string, bn: string, en: string): FormSchema {
  return patchField(schema, id, { label: t(bn, en) });
}

export function setRequired(schema: FormSchema, id: string, required: boolean): FormSchema {
  const field = mustFind(schema, id);
  return patchField(schema, id, { constraints: { ...field.constraints, required } });
}

export function setType(schema: FormSchema, id: string, type: FieldDefinition["type"]): FormSchema {
  return patchField(schema, id, { type });
}

export function setOptions(schema: FormSchema, id: string, options: NonNullable<FieldDefinition["options"]>): FormSchema {
  return patchField(schema, id, { options });
}

export function setReadOnly(schema: FormSchema, ids: readonly string[]): FormSchema {
  let out = schema;
  for (const id of ids) out = patchField(out, id, { readOnly: true });
  return out;
}

/** Insert fields into a section (after `afterId`, or appended). */
export function addFields(
  schema: FormSchema,
  sectionId: string,
  fields: readonly FieldDefinition[],
  afterId?: string,
): FormSchema {
  const target = schema.sections.find((s) => s.id === sectionId);
  if (!target) throw new Error(`SAME-TO-SAME: service ${schema.serviceNo} has no section ${sectionId}.`);
  return {
    ...schema,
    sections: schema.sections.map((s) => {
      if (s.id !== sectionId) return s;
      if (!afterId) return { ...s, fields: [...s.fields, ...fields] };
      const at = s.fields.findIndex((f) => f.id === afterId);
      if (at < 0) throw new Error(`SAME-TO-SAME: service ${schema.serviceNo} section ${sectionId} has no field ${afterId}.`);
      return { ...s, fields: [...s.fields.slice(0, at + 1), ...fields, ...s.fields.slice(at + 1)] };
    }),
  };
}

/** Replace one section's fields wholesale (restructures). */
export function replaceSectionFields(
  schema: FormSchema,
  sectionId: string,
  fields: readonly FieldDefinition[],
  title?: LocalizedText,
): FormSchema {
  if (!schema.sections.some((s) => s.id === sectionId))
    throw new Error(`SAME-TO-SAME: service ${schema.serviceNo} has no section ${sectionId}.`);
  return {
    ...schema,
    sections: schema.sections.map((s) =>
      s.id === sectionId ? { ...s, ...(title ? { title } : {}), fields } : s,
    ),
  };
}

export function replaceSections(schema: FormSchema, sections: readonly FormSection[]): FormSchema {
  return { ...schema, sections };
}

/** Reorder one section's fields to the given id sequence (must name every field). */
export function reorderFields(schema: FormSchema, sectionId: string, orderedIds: readonly string[]): FormSchema {
  const target = schema.sections.find((s) => s.id === sectionId);
  if (!target) throw new Error(`SAME-TO-SAME: service ${schema.serviceNo} has no section ${sectionId}.`);
  const byId = new Map(target.fields.map((f) => [f.id, f]));
  if (byId.size !== orderedIds.length || orderedIds.some((id) => !byId.has(id)))
    throw new Error(
      `SAME-TO-SAME: service ${schema.serviceNo} section ${sectionId} reorder must name every field exactly once.`,
    );
  return {
    ...schema,
    sections: schema.sections.map((s) =>
      s.id === sectionId ? { ...s, fields: orderedIds.map((id) => byId.get(id)!) } : s,
    ),
  };
}

export function setStepped(schema: FormSchema): FormSchema {
  return { ...schema, stepped: true };
}

/**
 * Branch-driven verification-number field (repeatable rows): the label and
 * requiredness follow the sibling যাচাইয়ের মাধ্যম select — জাতীয় পরিচয়পত্র
 * নং* / জন্ম নিবন্ধন নং* / যাচাইকরণ নং (optional for অন্যান্য).
 */
export function branchVerifyNumber(field: FieldDefinition, verifyFieldId: string): FieldDefinition {
  return {
    ...field,
    label: t("জাতীয় পরিচয়পত্র নং", "National ID number"),
    labelVariants: [
      { when: { field: verifyFieldId, equals: "birth_reg" }, label: t("জন্ম নিবন্ধন নং", "Birth registration number") },
      { when: { field: verifyFieldId, equals: "other" }, label: t("যাচাইকরণ নং", "Verification number") },
    ],
    constraints: { ...field.constraints, required: false },
    requiredWhen: {
      any: [
        { field: verifyFieldId, equals: "nid" },
        { field: verifyFieldId, equals: "birth_reg" },
      ],
    },
  };
}

/**
 * The reference person row (services 2, 8, 9, 25/26-removed, 31 heir block):
 * যাচাইয়ের মাধ্যম + branch number + জন্ম তারিখ + সম্পর্ক (List W) + names +
 * পিতা / স্বামীর নাম + মোবাইল + মন্তব্য pair. Ids follow the memberRow naming.
 */
export function memberRowSameToSame(opts: { fatherRequired?: boolean } = {}): FieldDefinition[] {
  return [
    select("member_verify_type", "যাচাইয়ের মাধ্যম", "Verification method", true, verifyTypes),
    branchVerifyNumber(
      text("member_verify_no", "জাতীয় পরিচয়পত্র নং", "National ID number", true, { max: 30 }),
      "member_verify_type",
    ),
    date("dob", "জন্ম তারিখ", "Date of birth", true),
    select("relationship", "সম্পর্ক", "Relationship", true, relations, { placeholder: relationPlaceholder }),
    text("name_en", "নাম (ইংরেজিতে)", "Name (in English)", true),
    text("name_bn", "নাম (বাংলায়)", "Name (in Bangla)", true),
    text("father_or_husband_name", "পিতা / স্বামীর নাম", "Father's / husband's name", !!opts.fatherRequired),
    mobile("mobile"),
    text("comment_bn", "মন্তব্য (বাংলায়)", "Comment (in Bangla)", false, { max: 500 }),
    text("comment_en", "মন্তব্য (ইংরেজিতে)", "Comment (in English)", false, { max: 500 }),
  ];
}

/**
 * The heir row (services 3, 4, 7, 31) with warish ids certificates read:
 * জন্ম নিবন্ধন নং disabled, NID/DOB read-only (first row prefilled).
 */
export function heirRowSameToSame(): FieldDefinition[] {
  return [
    select("warish_heir_verify_type", "যাচাইয়ের মাধ্যম", "Verification method", true, verifyTypesNidBirthDisabled),
    {
      ...branchVerifyNumber(
        text("warish_heir_nid", "জাতীয় পরিচয়পত্র নং", "National ID number", true, { max: 30 }),
        "warish_heir_verify_type",
      ),
      readOnly: true,
    },
    date("warish_heir_dob", "জন্ম তারিখ", "Date of birth", true, { readOnly: true }),
    select("warish_heir_relation", "সম্পর্ক", "Relationship", true, relations, { placeholder: relationPlaceholder }),
    text("warish_heir_name", "নাম (ইংরেজিতে)", "Name (in English)", true),
    text("warish_heir_name_bn", "নাম (বাংলায়)", "Name (in Bangla)", true),
    text("warish_heir_father_name_bn", "পিতা / স্বামীর নাম", "Father's / husband's name"),
    mobile("warish_heir_mobile_no"),
    text("warish_heir_comment", "মন্তব্য (বাংলায়)", "Comment (in Bangla)", false, { max: 500 }),
    text("warish_heir_comment_en", "মন্তব্য (ইংরেজিতে)", "Comment (in English)", false, { max: 500 }),
  ];
}

/** Address set of licence Tab 3 (36/41/42), second-pass verbatim. */
export function licenceAddressFields(): FieldDefinition[] {
  return [
    select("business_address_type", "ঠিকানার ধরণ", "Address type", true, [
      opt("city_corporation", "সিটি কর্পোরেশন", "City corporation"),
      opt("municipality", "পৌরসভা", "Municipality"),
      opt("union", "ইউনিয়ন", "Union"),
    ]),
    {
      id: "org_location",
      type: "geography",
      label: t("বিভাগ / জেলা / থানা-উপজেলা / ইউনিয়ন / ওয়ার্ড", "Division / district / thana-upazila / union / ward"),
      // Owner order (30 Nov 2026, post-comparison): ওয়ার্ড নং is a select in
      // the cascade (ইউনিয়ন/ওয়ার্ড), not a separate number field.
      constraints: { required: true, geographyDepth: "ward" },
      evidence: observed,
    },
    text("business_village", "গ্রাম", "Village", true),
    text("business_road", "রাস্তা", "Road"),
    text("business_holding", "হোল্ডিং", "Holding", false, { max: 50 }),
    text("post_office_id", "ডাকঘর", "Post office", true, { max: 80 }),
    text("business_post_code", "পোস্ট কোড", "Post code", true, { max: 20 }),
  ];
}

export type { Transform };
