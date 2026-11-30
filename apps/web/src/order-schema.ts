import type { getServiceSchema } from "@astra/shared-schemas/web";

/**
 * When an office order policy is configured, the certificate language is chosen in the order step,
 * so the form hides its own language fields. Shared by the legacy intake and the Phase 1 flow.
 * SAME-TO-SAME (30 Nov 2026): new schema versions carry the reference's
 * language_bn/language_en checkboxes instead of the delivery_language
 * select; both shapes are hidden here.
 */
export function withoutOrderLanguage(schema: ReturnType<typeof getServiceSchema>) {
  return {
    ...schema,
    sections: schema.sections.map((section) => ({
      ...section,
      fields: section.fields.filter(
        (field) =>
          field.id !== "delivery_language" &&
          field.id !== "language_bn" &&
          field.id !== "language_en",
      ),
    })),
  };
}
