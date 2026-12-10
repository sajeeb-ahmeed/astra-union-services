import { geographyRow, presentAddressRow } from "./geography.js";
export const camelRow = (row: any) =>
  row
    ? Object.fromEntries(
        Object.entries(row).map(([k, v]) => [
          k.replace(/_([a-z])/g, (_, c) => c.toUpperCase()),
          v,
        ]),
      )
    : null;
export const citizenRow = (r: any) =>
  r
    ? {
        id: r.id,
        tenantId: r.tenant_id,
        userId: r.user_id,
        nameBn: r.full_name_bn,
        nameEn: r.full_name_en,
        dateOfBirth:
          typeof r.date_of_birth === "string"
            ? r.date_of_birth
            : r.date_of_birth?.toISOString().slice(0, 10),
        addressBn: r.address_bn,
        addressEn: r.address_en,
        villageBn: r.village_bn ?? null,
        villageEn: r.village_en ?? null,
        postOffice: r.post_office ?? null,
        postCode: r.post_code ?? null,
        roadBn: r.road_bn ?? null,
        roadEn: r.road_en ?? null,
        holdingBn: r.holding_bn ?? null,
        holdingEn: r.holding_en ?? null,
        thana: r.thana ?? null,
        houseName: r.house_name ?? null,
        houseKnownAs: r.house_known_as ?? null,
        presentVillageBn: r.present_village_bn ?? null,
        presentVillageEn: r.present_village_en ?? null,
        presentRoadBn: r.present_road_bn ?? null,
        presentRoadEn: r.present_road_en ?? null,
        presentHoldingBn: r.present_holding_bn ?? null,
        presentHoldingEn: r.present_holding_en ?? null,
        presentThana: r.present_thana ?? null,
        birthPlaceBn: r.birth_place_bn ?? null,
        birthPlaceEn: r.birth_place_en ?? null,
        religion: r.religion ?? null,
        weightKg: r.weight_kg != null ? Number(r.weight_kg) : null,
        heightCm: r.height_cm != null ? Number(r.height_cm) : null,
        contactEmail: r.contact_email ?? null,
        presentAddressType: r.present_address_type ?? "UNION",
        presentPostOffice: r.present_post_office ?? null,
        presentPostCode: r.present_post_code ?? null,
        presentOwnershipType: r.present_ownership_type ?? null,
        maritalStatus: r.marital_status ?? null,
        occupation: r.occupation ?? null,
        syntheticReference: r.synthetic_reference,
        verificationState: r.verification_state,
        geography: geographyRow(r),
        presentAddress: presentAddressRow(r),
        // Phase 3a details. NID/birth-registration numbers appear only as masked hints here;
        // the full numbers come from GET /citizens/:id/identity, which is audited.
        gender: r.gender ?? null,
        fatherNameBn: r.father_name_bn ?? null,
        fatherNameEn: r.father_name_en ?? null,
        motherNameBn: r.mother_name_bn ?? null,
        motherNameEn: r.mother_name_en ?? null,
        spouseNameBn: r.spouse_name_bn ?? null,
        spouseNameEn: r.spouse_name_en ?? null,
        bloodGroup: r.blood_group ?? null,
        nidHint: r.nid_hint ?? null,
        birthRegHint: r.birth_reg_hint ?? null,
        contactMobile: r.contact_mobile ?? null,
        noMobile: r.no_mobile ?? false,
        // Phase 3c: the linked NID/birth-registration image; its scan state comes from /attachments/:id/status.
        identityDocument: r.identity_document_id
          ? { attachmentId: r.identity_document_id, kind: r.identity_document_kind }
          : null,
        // CERTNO-01: the optional citizen photo — presence only, never the bytes.
        hasPhoto: Boolean(r.photo),
        photoUpdatedAt: r.photo_updated_at ?? null,
        createdAt: r.created_at,
      }
    : null;
/**
 * The plaintext verification token is never stored (migration 017), so `verificationUrl` is only
 * present in the issuance response that created the certificate; later reads return null.
 */
export const certificateRow = (r: any, verificationUrl: string | null = null) =>
  r
    ? {
        id: r.id,
        applicationId: r.application_id,
        number: r.number,
        serviceNo: r.service_no,
        templateVersion: r.template_version,
        status: r.status,
        issuedAt: r.issued_at,
        revokedAt: r.revoked_at,
        verificationUrl,
        pdfUrl: `/api/v1/certificates/${r.id}/pdf`,
        // CERTNO-01: the English render stored at issuance (null for pre-bilingual rows).
        pdfUrlEn: r.pdf_en ? `/api/v1/certificates/${r.id}/pdf?lang=en` : null,
        // QA Fix 3 (C-3): SHA-256 of the final PDF bytes, stored at issuance.
        pdfSha256: r.pdf_sha256 ?? null,
        pdfEnSha256: r.pdf_en_sha256 ?? null,
        // CERT-FEE: the language version(s) issued; rows before CERT-FEE are
        // "as stored" (Bangla, plus English when it was rendered).
        languages: r.languages ?? (r.pdf_en ? "bilingual" : "bn"),
        demo: process.env.ISSUANCE_MODE === "official" ? false : true,
      }
    : null;
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public issues?: any,
    /** REG-UX §4: the form field the error belongs to, so the UI shows it there. */
    public field?: string,
  ) {
    super(message);
  }
}
export function fail(status: number, code: string, message: string): never {
  throw new ApiError(status, code, message);
}
export function fieldFail(status: number, code: string, message: string, field: string): never {
  throw new ApiError(status, code, message, undefined, field);
}
export function isPointsInsufficientError(error: unknown): boolean {
  const err = error as { code?: unknown; hint?: unknown } | null;
  return err?.code === "P0001" && err?.hint === "POINTS_INSUFFICIENT";
}
