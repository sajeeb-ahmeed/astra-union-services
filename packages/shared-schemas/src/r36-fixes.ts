import type { FormSchema } from "./types.js";
import { addFields, mapAllFields, opt, patchField, select, text } from "./same-to-same-helpers.js";

/**
 * R36 live-QA fixes (owner QA, 10 Dec 2026), new published versions;
 * earlier versions stay pinned for existing applications.
 *  - svc17 পেশাগত সনদ: the branch profession pair duplicated the top
 *    profession pair when "আপনার পেশা দেখাতে চান?" = হ্যাঁ. The branch
 *    fields (profession + relation + name) now appear only for
 *    "অন্য কারো পেশা" = হ্যাঁ; the citizen's own profession is the top pair.
 *  - svc39 একই ব্যক্তির প্রত্যয়ন: the certificate reads the second
 *    document's name (spi_name_2_bn/en) but the form never asked it.
 *    The document fields join the form: second-document name (BN/EN),
 *    document type and document number.
 */
export const r36FixServices: readonly number[] = [17, 39];
const SOURCE = "R36 owner live QA, 10 Dec 2026";

export function buildR36FixVersion(previous: FormSchema): FormSchema {
  let out = previous;
  if (previous.serviceNo === 17) {
    const otherOnly = { field: "show_other_income", equals: "yes" } as const;
    for (const id of [
      "branch_profession_en",
      "branch_profession_bn",
      "other_person_relation",
      "other_person_name",
      "other_person_name_bn",
    ])
      out = patchField(out, id, { visibleWhen: otherOnly, requiredWhen: otherOnly });
  }
  if (previous.serviceNo === 39) {
    out = addFields(
      out,
      "application_context",
      [
        text("spi_name_2_bn", "দ্বিতীয় নথিতে নাম (বাংলায়)", "Name in the second document (in Bangla)", true),
        text("spi_name_2_en", "দ্বিতীয় নথিতে নাম (ইংরেজিতে)", "Name in the second document (in English)", true),
        select(
          "spi_document_type",
          "দ্বিতীয় নথির ধরন",
          "Second document type",
          false,
          [
            opt("nid", "জাতীয় পরিচয়পত্র", "National ID card"),
            opt("birth_reg", "জন্ম নিবন্ধন", "Birth registration"),
            opt("passport", "পাসপোর্ট", "Passport"),
            opt("education", "শিক্ষাগত যোগ্যতার সনদ", "Education certificate"),
            opt("driving_licence", "ড্রাইভিং লাইসেন্স", "Driving licence"),
            opt("other", "অন্যান্য", "Other"),
          ],
        ),
        text("spi_document_no", "দ্বিতীয় নথির নম্বর", "Second document number"),
      ],
      "spi_name_en",
    );
  }
  out = mapAllFields(out, (field) => ({
    ...field,
    evidence: { status: "proposed" as const, source: SOURCE },
  }));
  return {
    ...out,
    serviceNo: previous.serviceNo,
    version: previous.version + 1,
    title: previous.title,
    stage: previous.stage,
    evidence: {
      status: "proposed",
      source: SOURCE,
      limitation:
        "R36 owner live-QA fix layer over the same-to-same form; see r36-fixes.ts.",
    },
  };
}
