/** Product contract for DigitalUnion services. */
export type LocalizedText = Readonly<{ bn: string; en: string }>;
export type EvidenceStatus =
  | "observed"
  | "inferred"
  | "proposed"
  | "unverified";
export type Predicate =
  | Readonly<{ field: string; equals: string | number | boolean }>
  | Readonly<{ field: string; present: boolean }>
  | Readonly<{ all: readonly Predicate[] }>
  | Readonly<{ any: readonly Predicate[] }>;

export interface FieldConstraints {
  readonly required?: boolean;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly min?: number;
  readonly max?: number;
  readonly pattern?: string;
  readonly minRows?: number;
  readonly maxRows?: number;
  readonly acceptedMimeTypes?: readonly string[];
  readonly maxBytes?: number;
  readonly mustBeTrue?: boolean;
  /** Date fields: the date must not be later than today in Asia/Dhaka. */
  readonly notFuture?: boolean;
  readonly integer?: boolean;
  /** Compare within the same object/repeatable row, never another tenant's data. */
  readonly differentFrom?: string;
  readonly uniqueBy?: string;
  /** Geography fields: deepest administrative level that must be selected. */
  readonly geographyDepth?: GeographyDepth;
  /** Geography fields: additionally require a union when this predicate holds. */
  readonly geographyUnionWhen?: Predicate;
  /**
   * SAME-TO-SAME (30 Nov 2026): checkbox groups where at least one box must
   * be ticked (the reference certificate-language pair বাংলা/ইংরেজী: both
   * unticked cannot proceed). Names sibling field ids in the same object;
   * this field or any named sibling must be `true`.
   */
  readonly anyOfTrue?: readonly string[];
}
export type GeographyDepth = "upazila" | "union" | "ward";
/** Codes only. Names are resolved from the stored geography dataset, never trusted from the client. */
export interface GeographyReference {
  readonly divisionCode: string;
  readonly districtCode: string;
  readonly upazilaCode: string;
  readonly unionCode?: string;
  readonly wardCode?: string;
}
export interface FieldDefinition {
  readonly id: string;
  readonly type:
    | "text"
    | "textarea"
    | "number"
    | "date"
    | "select"
    | "radio"
    | "checkbox"
    | "attachment"
    | "geography"
    | "repeatable";
  readonly label: LocalizedText;
  /**
   * SAME-TO-SAME (30 Nov 2026): branch-driven labels — the reference swaps
   * a field's label with a sibling toggle (e.g. জাতীয় পরিচয়পত্র নং ↔
   * জন্ম নিবন্ধন নং with যাচাইয়ের মাধ্যম; জীবিত ↔ মৃত on service 5). The
   * first variant whose predicate holds wins; otherwise `label` applies.
   */
  readonly labelVariants?: readonly Readonly<{
    when: Predicate;
    label: LocalizedText;
  }>[];
  /** SAME-TO-SAME: placeholder option text for selects (default নির্বাচন করুন). */
  readonly placeholder?: LocalizedText;
  /**
   * SAME-TO-SAME: profile-prefilled fields the reference shows read-only.
   * Renderers disable the input when a prefilled value is present; an
   * empty read-only field stays editable so citizens are never trapped.
   */
  readonly readOnly?: boolean;
  readonly description?: LocalizedText;
  readonly constraints?: FieldConstraints;
  readonly options?: readonly Readonly<{
    value: string;
    label: LocalizedText;
    /** Visible but not selectable (reference disables জন্ম নিবন্ধন নং on heir rows). */
    readonly disabled?: boolean;
  }>[];
  readonly visibleWhen?: Predicate;
  readonly requiredWhen?: Predicate;
  readonly children?: readonly FieldDefinition[];
  readonly evidence?: Readonly<{
    status: EvidenceStatus;
    fieldNames?: readonly string[];
    source?: string;
  }>;
}
export interface FormSection {
  readonly id: string;
  readonly title: LocalizedText;
  readonly fields: readonly FieldDefinition[];
}
export interface FormSchema {
  readonly serviceNo: number;
  readonly version: number;
  readonly title: LocalizedText;
  readonly stage: "operational_demo" | "catalog_preview";
  /**
   * SAME-TO-SAME (30 Nov 2026): render sections as stepped tabs with
   * পরবর্তী navigation (the reference licence forms 36/42/46) instead of
   * one long page. Validation still covers the whole payload.
   */
  readonly stepped?: boolean;
  readonly sections: readonly FormSection[];
  readonly evidence: Readonly<{
    status: "proposed";
    source: string;
    limitation: string;
  }>;
}
/** Only private upload handles can enter a payload. Never accept a caller-supplied object URL. */
export interface AttachmentReference {
  readonly attachmentId: string;
  readonly mimeType: string;
  readonly byteLength: number;
}
export interface ValidationIssue {
  readonly path: string;
  readonly code: string;
  readonly message: LocalizedText;
}
export interface ValidationResult {
  readonly valid: boolean;
  readonly issues: readonly ValidationIssue[];
}
export interface ReferenceField {
  readonly name: string;
  readonly type: string;
  readonly label_bn: string;
  readonly required_html: boolean;
  readonly maxlength: string | null;
  readonly accept: string | null;
  readonly repeatable_array: boolean;
}
export interface ReferenceService {
  readonly service_no: number;
  readonly name_bn: string;
  readonly name_en: string;
  readonly category_en: string;
  readonly initial_form_path_pattern: string;
  readonly initial_form_family:
    | "common_order_payment"
    | "specialist_additional_information";
  readonly field_group_codes: readonly string[];
  readonly service_specific_visible_field_names: readonly string[];
  readonly form_count: number;
  readonly forms: readonly Readonly<{
    form_index: number;
    method: string;
    observed_submit_path: string;
    fields: readonly ReferenceField[];
  }>[];
  readonly evidence_file: string;
  readonly evidence_limit: string;
}
