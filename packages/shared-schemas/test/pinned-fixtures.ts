import type { FormSchema } from "../src/types.js";
import { createSyntheticPayload } from "../src/expanded-schemas.js";

/**
 * REFMATCH (28 Nov 2026): the demo payloads as they were for the versions
 * current before the reference-form release, so the tests that pin those
 * versions keep exercising exactly what they were written against.
 * Services 2, 42 and 45 carried hand-written fixtures; every other
 * service used the synthetic payload of its version.
 */
const handWritten: Record<number, Record<string, unknown>> = {
  45: {
    permanent_address_bn: "স্থানীয় গ্রাম, স্থানীয় ইউনিয়ন",
    permanent_address_en: "Sample Village, Local Union",
    residence_since: "2020-01-01",
    address_source: "permanent",
    purpose: "বাসিন্দা সনদ",
    purpose_language: "bn",
    delivery_language: "bilingual",
    confirmation: true,
  },
  2: {
    household_name_bn: "স্থানীয় পরিবার",
    household_name_en: "Sample Household",
    members: [
      {
        name_bn: "পরিবারের সদস্য",
        name_en: "Sample Member",
        relationship: "self",
        dob: "1990-01-01",
        is_minor: false,
      },
    ],
    address_source: "permanent",
    purpose: "পারিবারিক সনদ",
    purpose_language: "bn",
    delivery_language: "bilingual",
    confirmation: true,
  },
  42: {
    business_name_bn: "স্থানীয় দোকান",
    business_name_en: "Sample Shop",
    business_type: "retail",
    start_date: "2025-01-01",
    business_address_bn: "স্থানীয় বাজার, স্থানীয় ইউনিয়ন",
    business_address_en: "Sample Market, Local Union",
    proprietor_name_bn: "দোকানের মালিক",
    proprietor_name_en: "Sample Proprietor",
    mobile: "01000000000",
    has_previous_license: false,
    confirmation: true,
    address_source: "permanent",
    purpose: "ট্রেড লাইসেন্স",
    purpose_language: "bn",
    delivery_language: "bilingual",
  },
};

export function createSyntheticPayloadForPinned(schema: FormSchema, serviceNo: number): Record<string, unknown> {
  return structuredClone(handWritten[serviceNo] ?? createSyntheticPayload(schema));
}
