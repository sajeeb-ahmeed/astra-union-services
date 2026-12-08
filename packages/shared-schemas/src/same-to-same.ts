import type { FieldDefinition, FormSchema } from "./types.js";
import { deepFreeze } from "./engine.js";
import {
  mapAllFields,
  opt,
  patchField,
  relations,
  relationPlaceholder,
  SOURCE,
  t,
} from "./same-to-same-helpers.js";
import { transforms as transforms0112 } from "./same-to-same-svc-01-12.js";
import { transforms as transforms1324 } from "./same-to-same-svc-13-24.js";
import { transforms as transforms2535 } from "./same-to-same-svc-25-35.js";
import { transforms as transforms3647, svc42VersionB, svc42HouseFields, SVC42_HOUSE_FIELD_IDS } from "./same-to-same-svc-36-47.js";

/**
 * SAME-TO-SAME (owner order, 30 Nov 2026): every service form is made 100%
 * identical to Prottoyon's live forms — same fields, labels, dropdowns,
 * option lists, required/optional, order/tabs, prefill behaviour. No
 * extras, no renames, no different meanings. Truth: the 30 Nov citizen-route
 * live capture + second pass (see same-to-same-helpers.ts header). This
 * layer transforms the REFMATCH schemas; per-service fix actions live in
 * same-to-same-svc-*.ts, globals below. Every earlier version stays
 * published for applications pinned to it.
 */

export const sameToSameServices: readonly number[] = deepFreeze(
  Array.from({ length: 47 }, (_, i) => i + 1),
);

const PER_SERVICE: Readonly<Record<number, (schema: FormSchema) => FormSchema>> = {
  ...transforms0112,
  ...transforms1324,
  ...transforms2535,
  ...transforms3647,
};

/**
 * G10: align the 5 দ্বিতীয়/মেয়ে spellings to the live capture's codepoints
 * (য + ়). The capture's সহোদর variant was first treated as a glyph
 * artifact (the capture also contains সহোদর in সহোদর বোন etc.); the owner
 * overruled that on 30 Nov 2026 after the field-by-field comparison —
 * সহোদর ভাই is adopted verbatim for that one list item, as captured.
 */
const SPELLING_ALIGNMENT: Readonly<Record<string, string>> = {
  "দ্বিতীয় স্বামী": "দ্বিতীয় স্বামী",
  "দ্বিতীয় স্বামীর পুত্র": "দ্বিতীয় স্বামীর পুত্র",
  "দ্বিতীয় স্বামীর কন্যা": "দ্বিতীয় স্বামীর কন্যা",
  "দ্বিতীয় স্বামীর নাতি": "দ্বিতীয় স্বামীর নাতি",
  "মৃত পুত্রের মেয়ে": "মৃত পুত্রের মেয়ে",
  "সহোদর ভাই": "সহোদর ভাই",
};

const languageBn: FieldDefinition = {
  id: "language_bn",
  type: "checkbox",
  label: t("বাংলা", "Bangla"),
  constraints: { required: true, anyOfTrue: ["language_en"] },
  evidence: { status: "proposed", source: SOURCE },
};
const languageEn: FieldDefinition = {
  id: "language_en",
  type: "checkbox",
  label: t("ইংরেজী", "English"),
  constraints: { required: true, anyOfTrue: ["language_bn"] },
  evidence: { status: "proposed", source: SOURCE },
};

/**
 * Global transform (all 47 forms):
 *  - G2: ঠিকানার ধরণ নির্বাচন করুন keeps only বর্তমান ঠিকানা (pre-selected
 *    by the web defaults; the reference offers no other option).
 *  - G3: প্রত্যয়নপত্রের ভাষা becomes the reference's two checkboxes
 *    (বাংলা + ইংরেজী, both default-checked, at least one required).
 *  - G5: the platform `confirmation` checkbox is removed (the reference
 *    has none on the form pages).
 *  - G7: সম্পর্ক selects carry the সম্পর্ক নির্বাচন করুন placeholder.
 *  - G10: relationship-list spelling alignment (above).
 */
function globalTransform(schema: FormSchema): FormSchema {
  let out = mapAllFields(schema, (field) => {
    if (field.id === "delivery_language" || field.id === "confirmation") return null;
    let next = field;
    if (field.id === "address_source")
      next = { ...next, options: [opt("present", "বর্তমান ঠিকানা", "Present address")] };
    if (next.options && next.options.some((o) => SPELLING_ALIGNMENT[o.label.bn]))
      next = {
        ...next,
        options: next.options.map((o) =>
          SPELLING_ALIGNMENT[o.label.bn]
            ? { ...o, label: { ...o.label, bn: SPELLING_ALIGNMENT[o.label.bn]! } }
            : o,
        ),
      };
    if (next.type === "select" && next.options === relations && !next.placeholder)
      next = { ...next, placeholder: relationPlaceholder };
    return next;
  });
  // Append the language checkboxes to the create step (last section).
  const createStepId = "application_context";
  const hasCreateStep = out.sections.some((s) => s.id === createStepId);
  if (!hasCreateStep)
    throw new Error(`SAME-TO-SAME: service ${schema.serviceNo} has no create step.`);
  out = {
    ...out,
    sections: out.sections.map((s) =>
      s.id === createStepId ? { ...s, fields: [...s.fields, languageBn, languageEn] } : s,
    ),
  };
  return out;
}

/** The next version of a service: the Prottoyon live form, field for field. */
export function buildSameToSameVersion(previous: FormSchema): FormSchema {
  const perService = PER_SERVICE[previous.serviceNo];
  const transformed = perService ? perService(globalTransform(previous)) : globalTransform(previous);
  return {
    ...transformed,
    serviceNo: previous.serviceNo,
    version: previous.version + 1,
    title: previous.title,
    stage: previous.stage,
    evidence: {
      status: "proposed",
      source: SOURCE,
      limitation:
        "Field labels, order, required marks, options and prefill behaviour follow the owner's 30 Nov 2026 live capture of the reference forms; the office is the citizen's own office, so the reference's office selector is not asked.",
    },
  };
}

/**
 * Service 42 Version B (owner decision, 30 Nov 2026): the owner's
 * screenshots of the Prottoyon trade-licence form are final, superseding
 * the citizen-route same-to-same version. Built on top of it (v9 → v10);
 * v9 stays published. Field evidence is rewritten to the screenshot
 * source so no field claims the citizen-route capture.
 */
export const SVC42_VERSION_B_SOURCE = "Owner's Prottoyon trade-licence screenshots, 30 Nov 2026 (Version B)";

export function buildSvc42VersionBVersion(previous: FormSchema): FormSchema {
  if (previous.serviceNo !== 42)
    throw new Error(`SVC42-VERSION-B: service ${previous.serviceNo} is not 42.`);
  const transformed = mapAllFields(svc42VersionB(previous), (field) => ({
    ...field,
    evidence: { status: "proposed" as const, source: SVC42_VERSION_B_SOURCE },
  }));
  return {
    ...transformed,
    serviceNo: 42,
    version: previous.version + 1,
    title: previous.title,
    stage: previous.stage,
    evidence: {
      status: "proposed",
      source: SVC42_VERSION_B_SOURCE,
      limitation:
        "Field labels, order, required marks, options and prefill behaviour follow the owner's 30 Nov 2026 screenshots of the reference trade-licence form; the office is the citizen's own office, so the reference's office selector is not asked. কর অঞ্চল এর ওয়ার্ড is a text input by owner decision (the reference select's options were never recorded).",
    },
  };
}

/**
 * Service 42 কর অঞ্চল placement (owner decision, 30 Nov 2026): the
 * Version B screenshots place কর অঞ্চল (বাংলায়), কর অঞ্চল (ইংরেজিতে) and
 * কর অঞ্চল এর ওয়ার্ড in Tab 2 (প্রতিষ্ঠানের তথ্য); v10 put them at the
 * head of Tab 3 (প্রতিষ্ঠানের ঠিকানার তথ্য). v11 moves the trio into
 * Tab 2 after প্রমাণাদির সংযুক্তি — placement only: field ids, types,
 * required marks, labels and evidence are unchanged, and মূলধন সংখ্যায়
 * stays in Tab 3 after গ্রাম/হোল্ডিং/এলাকা. v10 stays published for
 * applications pinned to it.
 */
const SVC42_TAX_ZONE_FIELD_IDS: readonly string[] = [
  "trade_license_org_zone_bn",
  "trade_license_org_zone",
  "trade_license_org_zone_ward",
];

export function buildSvc42TaxZonePlacementVersion(previous: FormSchema): FormSchema {
  if (previous.serviceNo !== 42)
    throw new Error(`SVC42-TAX-ZONE-PLACEMENT: service ${previous.serviceNo} is not 42.`);
  const address = previous.sections.find((s) => s.id === "address_info");
  const business = previous.sections.find((s) => s.id === "business_info");
  if (!address || !business)
    throw new Error("SVC42-TAX-ZONE-PLACEMENT: business_info/address_info section missing.");
  const trio = SVC42_TAX_ZONE_FIELD_IDS.map((id) => {
    const field = address.fields.find((f) => f.id === id);
    if (!field)
      throw new Error(`SVC42-TAX-ZONE-PLACEMENT: ${id} not found in address_info.`);
    return field;
  });
  const anchor = business.fields.findIndex((f) => f.id === "business_evidence_attachment");
  if (anchor < 0)
    throw new Error("SVC42-TAX-ZONE-PLACEMENT: business_evidence_attachment anchor missing.");
  const sections = previous.sections.map((s) => {
    if (s.id === "address_info")
      return {
        ...s,
        fields: s.fields.filter((f) => !SVC42_TAX_ZONE_FIELD_IDS.includes(f.id)),
      };
    if (s.id === "business_info")
      return {
        ...s,
        fields: [
          ...s.fields.slice(0, anchor + 1),
          ...trio,
          ...s.fields.slice(anchor + 1),
        ],
      };
    return s;
  });
  return {
    ...previous,
    sections,
    serviceNo: 42,
    version: previous.version + 1,
    title: previous.title,
    stage: previous.stage,
    evidence: {
      status: "proposed",
      source: SVC42_VERSION_B_SOURCE,
      limitation:
        "Placement correction only: কর অঞ্চল (বাংলায়), কর অঞ্চল (ইংরেজিতে) and কর অঞ্চল এর ওয়ার্ড sit in Tab 2 (প্রতিষ্ঠানের তথ্য) after প্রমাণাদির সংযুক্তি, as in the owner's 30 Nov 2026 screenshots; v10 placed them in Tab 3 and stays published for pinned applications. Field ids, types, required marks and labels are unchanged.",
    },
  };
}

/**
 * Service 42 বাড়ি fields (BUG-11, owner product decision, 8 Dec 2026):
 * Md ordered "আপনার বাড়ি" + "বাড়ি কি নামে পরিচিত" on the Trade Licence
 * form. This is a DELIBERATE DEVIATION from Prottoyon — the Prottoyon
 * capture has neither field — overriding the same-to-same freeze for
 * these two fields only; it does not restore parity. v12 adds the two
 * optional text fields to Tab 3 (address_info); every other field,
 * label, option and required mark is unchanged from v11, and v11 stays
 * published for applications pinned to it. The two new fields carry
 * owner-decision evidence, never a Prottoyon-capture claim.
 */
export const SVC42_HOUSE_FIELDS_SOURCE =
  "Owner product decision, 8 Dec 2026 (BUG-11) — deliberate deviation from Prottoyon, which has neither বাড়ি field";

export function buildSvc42HouseFieldsVersion(previous: FormSchema): FormSchema {
  if (previous.serviceNo !== 42)
    throw new Error(`SVC42-HOUSE-FIELDS: service ${previous.serviceNo} is not 42.`);
  const transformed = mapAllFields(svc42HouseFields(previous), (field) =>
    SVC42_HOUSE_FIELD_IDS.includes(field.id)
      ? {
          ...field,
          evidence: { status: "proposed" as const, source: SVC42_HOUSE_FIELDS_SOURCE },
        }
      : field,
  );
  return {
    ...transformed,
    serviceNo: 42,
    version: previous.version + 1,
    title: previous.title,
    stage: previous.stage,
    evidence: {
      status: "proposed",
      source: SVC42_HOUSE_FIELDS_SOURCE,
      limitation:
        "Deliberate deviation from Prottoyon per the owner's 8 Dec 2026 product decision (BUG-11): আপনার বাড়ি (house_name) and বাড়ি কি নামে পরিচিত (house_known_as) are optional text fields in Tab 3 (প্রতিষ্ঠানের ঠিকানার তথ্য); Prottoyon's trade-licence form has neither field. All other fields follow the owner's 30 Nov 2026 screenshots (Version B, কর অঞ্চল in Tab 2); v11 stays published for pinned applications. কর অর্থবছর / সম্পত্তির বিবরণ were never asked by v11, so nothing was removed.",
    },
  };
}

export { patchField };
