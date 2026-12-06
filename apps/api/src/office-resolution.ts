import { pool, transaction } from "./db.js";
import type { Geography } from "./geography.js";
import { citizenDataAvailable, encryptNumber, tryDecryptNumber } from "./citizen-data.js";

/**
 * Citizen home-office model (owner decision, 30 Nov 2026): a citizen's office
 * is the union in their PERMANENT address (geography cascade codes, never
 * free text). No office selector exists at registration or on any form.
 *
 * - Permanent union served by a live office -> that office is the citizen's
 *   office for new applications.
 * - Permanent union not served -> the account and profile stay fully
 *   functional, but no service forms: the API refuses application creation
 *   with UNION_NOT_COVERED and the web shows "আপনার ইউনিয়ন এখনো সেবার
 *   আওতায় আসেনি".
 * - No permanent union yet -> profile completion is prompted first
 *   (PROFILE_INCOMPLETE at apply time).
 * - Changing the permanent address to another covered union moves the
 *   citizen's home office for NEW applications (move_citizen_home,
 *   migration 090) — only while no tenant-scoped history references the
 *   citizen row; history never moves.
 *
 * "Served by" reuses the Phase 3E listed-union semantics: an ACTIVE,
 * owner-VERIFIED office whose division/district/upazila match and which is
 * either the union's own office (union_code = union) or an upazila-wide
 * office (union_code IS NULL). An exact union office wins over an
 * upazila-wide one. In OFFICIAL mode demo-flagged test offices never serve
 * citizens (same rule as signup).
 */

export type OfficeRow = {
  id: string;
  slug: string;
  name_bn: string;
  name_en: string;
  division_code: string | null;
  district_code: string | null;
  upazila_code: string | null;
  union_code: string | null;
  demo: boolean;
  status?: string;
  verification_status?: string;
};

const OFFICE_COLUMNS =
  "id, slug, name_bn, name_en, division_code, district_code, upazila_code, union_code, demo, status, verification_status";

export async function resolveOfficeForGeography(
  db: Pick<typeof pool, "query">,
  geography: Geography,
): Promise<OfficeRow | null> {
  if (!geography.divisionCode || !geography.districtCode || !geography.upazilaCode || !geography.unionCode)
    return null;
  const official = process.env.ISSUANCE_MODE === "official";
  const row = (
    await db.query(
      `SELECT ${OFFICE_COLUMNS} FROM tenants
        WHERE status='ACTIVE' AND verification_status='VERIFIED'
          AND division_code=$1 AND district_code=$2 AND upazila_code=$3
          AND (union_code=$4 OR union_code IS NULL)
          ${official ? "AND NOT demo" : ""}
        ORDER BY (union_code IS NULL) ASC, created_at ASC
        LIMIT 1`,
      [geography.divisionCode, geography.districtCode, geography.upazilaCode, geography.unionCode],
    )
  ).rows[0];
  return (row as OfficeRow) ?? null;
}

export type OfficeCoverageStatus =
  | "covered"
  | "uncovered"
  | "no_union"
  | "office_mismatch"
  | "legacy_office";

export type OfficeCoverage = {
  status: OfficeCoverageStatus;
  /** The office serving the permanent-address union, when one exists. */
  office: { id: string; slug: string; nameBn: string; nameEn: string } | null;
  /** The office the citizen row currently belongs to. */
  homeOffice: { id: string; slug: string; nameBn: string; nameEn: string } | null;
};

const officeView = (row: OfficeRow | null | undefined) =>
  row ? { id: row.id, slug: row.slug, nameBn: row.name_bn, nameEn: row.name_en } : null;

/**
 * Coverage for one citizen row (raw DB row with geography columns).
 * `legacy_office`: the citizen's home office declares no geography (a legacy
 * preview office) — it serves its citizens as before, no union gate applies.
 */
export async function officeCoverageForCitizen(
  db: Pick<typeof pool, "query">,
  citizen: any,
): Promise<OfficeCoverage> {
  const home = (
    await db.query(`SELECT ${OFFICE_COLUMNS} FROM tenants WHERE id=$1`, [citizen.tenant_id])
  ).rows[0] as OfficeRow | undefined;
  const homeOffice = officeView(home);
  if (!citizen.union_code)
    return {
      status: home && !home.division_code ? "legacy_office" : "no_union",
      office: home && !home.division_code ? homeOffice : null,
      homeOffice,
    };
  const office = await resolveOfficeForGeography(db, {
    divisionCode: citizen.division_code,
    districtCode: citizen.district_code,
    upazilaCode: citizen.upazila_code,
    unionCode: citizen.union_code,
  });
  if (!office) return { status: "uncovered", office: null, homeOffice };
  if (office.id !== citizen.tenant_id) {
    // When several offices claim the same union, a citizen stays with the
    // office they already belong to if that office also serves the union —
    // no surprise move between two offices of the same union.
    const homeServes =
      home &&
      home.status === "ACTIVE" &&
      home.verification_status === "VERIFIED" &&
      home.division_code === citizen.division_code &&
      home.district_code === citizen.district_code &&
      home.upazila_code === citizen.upazila_code &&
      (home.union_code === citizen.union_code || home.union_code === null);
    if (!homeServes)
      return { status: "office_mismatch", office: officeView(office), homeOffice };
    return { status: "covered", office: homeOffice, homeOffice };
  }
  return { status: "covered", office: officeView(office), homeOffice };
}

export type HomeMoveResult =
  | "MOVED"
  | "HAS_HISTORY"
  | "NUMBER_TAKEN"
  | "REFERENCE_TAKEN"
  | "NO_ACCOUNT"
  | "NOT_FOUND";

/** Attempt the FK-safe home move (migration 090/112). Re-encrypts AAD-bound identity ciphers cleanly. */
export async function attemptCitizenHomeMove(
  db: Pick<typeof pool, "query">,
  citizenId: string,
  fromTenantId: string,
  toTenantId: string,
): Promise<HomeMoveResult> {
  let newNidCipher: string | null = null;
  let newBirthCipher: string | null = null;
  if (citizenDataAvailable()) {
    const existing = await transaction(fromTenantId, async (tx) =>
      (
        await tx.query(
          "SELECT nid_cipher, birth_reg_cipher FROM citizens WHERE id=$1 AND tenant_id=$2",
          [citizenId, fromTenantId],
        )
      ).rows[0],
    );
    if (existing) {
      const nidPlain = tryDecryptNumber(existing.nid_cipher, fromTenantId, "nid");
      if (nidPlain) newNidCipher = encryptNumber(nidPlain, toTenantId, "nid");
      const birthPlain = tryDecryptNumber(existing.birth_reg_cipher, fromTenantId, "birth_reg");
      if (birthPlain) newBirthCipher = encryptNumber(birthPlain, toTenantId, "birth_reg");
    }
  }
  const row = (
    await db.query("SELECT move_citizen_home($1,$2,$3,$4,$5) AS result", [
      citizenId,
      fromTenantId,
      toTenantId,
      newNidCipher,
      newBirthCipher,
    ])
  ).rows[0];
  return row.result as HomeMoveResult;
}

export const UNION_NOT_COVERED_MESSAGE =
  "আপনার ইউনিয়ন এখনো সেবার আওতায় আসেনি। / Your union is not yet covered by our services.";
