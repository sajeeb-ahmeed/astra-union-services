import type { FormSchema } from "@astra/shared-schemas";

/**
 * PORTAL-B: form fields that ask again for what the citizen record already
 * holds. The form opens with these filled (still editable), so nobody types
 * the same address or parents' names twice.
 * QAFIX-01 (live QA §4 item 1): the map now covers every field id that asks
 * for the APPLICANT's own facts across the catalogue — the household head
 * (service 2), the proprietor (36/41/42/46) and the same-person subject
 * (39) are the applicant themselves. Fields that belong to OTHER people
 * (the deceased on warish/death forms, heirs, the spouse on marriage
 * forms, delegates, the related person on 39) are deliberately absent:
 * pre-filling them with the applicant's data would write wrong facts.
 * The citizen's NID is never in this map: the record the client holds
 * carries only a masked hint. WS-C (Md's decision): a self-applying
 * citizen's own NID is fetched through the audited reveal endpoint
 * (GET /citizens/:id/identity) inside ServiceFlow and filled from there —
 * never from the list/detail payload, and never for another person.
 * WS-C cleanup: dead entries father_name_*, mother_name_* and
 * spouse_name_* were deleted — no operational schema carries those bare
 * ids (schemas use prefixed ids). The mapping-existence test
 * (apps/web/test/citizen-prefill.test.ts) now pins every id below to a
 * real schema field so dead entries cannot creep back.
 */
export const CITIZEN_FIELD_SOURCES: Record<string, string> = {
  permanent_address_bn: "addressBn",
  permanent_address_en: "addressEn",
  date_of_birth: "dateOfBirth",
  // The applicant under another title: household head (2), proprietor
  // (36/41/42/46), the person both names belong to (39).
  household_name_bn: "nameBn",
  household_name_en: "nameEn",
  proprietor_name_bn: "nameBn",
  proprietor_name_en: "nameEn",
  // SAME-TO-SAME (30 Nov 2026): the proprietor parents/spouse fields no
  // longer exist on any licence form (the reference does not ask them),
  // so their prefill entries were removed with the fields.
  // QAFIX-07 (service 34): the childless attestation concerns the
  // applicant couple, so its spouse pair is the applicant's own.
  childless_spouse_name_bn: "spouseNameBn",
  childless_spouse_name: "spouseNameEn",
  noc_proprietor_bn: "nameBn",
  noc_proprietor: "nameEn",
  noc_mobile: "contactMobile",
  primises_license_proprietor_bn: "nameBn",
  primises_license_proprietor: "nameEn",
  transport_license_proprietor_bn: "nameBn",
  transport_license_proprietor: "nameEn",
  transport_license_mobile: "contactMobile",
  mobile: "contactMobile",
  spi_name_bn: "nameBn",
  spi_name_en: "nameEn",
  // SAME-TO-SAME (30 Nov 2026): service 13's spouse pair is NOT
  // prefilled — the live capture shows the fields empty, and the
  // remarriage certificate names the person remarried to, which is not
  // necessarily the profile's spouse pair. The WS-C mapping was removed.
  // REFMATCH (28 Nov 2026): the reference licence tabs ask the
  // proprietor's (the applicant's) mobile on services 36/41/42.
  business_mobile: "contactMobile",
  // G-P2: optional village, post office and post code from My Profile Section 3
  // prefill the licence address fields on services 36, 41 and 42 (editable).
  business_village: "villageBn",
  business_village_bn: "villageBn",
  business_village_en: "villageEn",
  post_office_id: "postOffice",
  business_post_code: "postCode",
  // r36 data-gap: road/holding/thana + house parts from the profile
  // (migration 118) prefill the licence address fields (editable). The
  // single-language licence fields take the Bangla part, falling back to
  // English in citizenFormDefaults below.
  business_road: "roadBn",
  business_road_bn: "roadBn",
  business_road_en: "roadEn",
  business_holding: "holdingBn",
  business_holding_bn: "holdingBn",
  business_holding_en: "holdingEn",
  business_thana: "thana",
  house_name: "houseName",
  house_known_as: "houseKnownAs",
};

/**
 * Field ids whose meaning depends on the service: on service 2 the
 * warish_info block describes the household head (the applicant), so the
 * head's parents and spouse are the applicant's own. On services 3/4 the
 * same ids describe the DECEASED — never prefilled there.
 */
export const CITIZEN_FIELD_SOURCES_BY_SERVICE: Record<
  number,
  Record<string, string>
> = {
  2: {
    warish_info_father_name_bn: "fatherNameBn",
    warish_info_father_name: "fatherNameEn",
    warish_info_mother_name_bn: "motherNameBn",
    warish_info_mother_name: "motherNameEn",
    warish_info_spouse_name_bn: "spouseNameBn",
    warish_info_spouse_name: "spouseNameEn",
    // REFMATCH (28 Nov 2026): the reference's applicant block, prefilled
    // from the profile and still editable (owner decision 3).
    household_father_name_bn: "fatherNameBn",
    household_father_name_en: "fatherNameEn",
    household_mother_name_bn: "motherNameBn",
    household_mother_name_en: "motherNameEn",
    household_husband_name_bn: "spouseNameBn",
    household_husband_name_en: "spouseNameEn",
  },
  // REFMATCH: the reference shows the husband's name prefilled on the
  // married (25) and dowry-free marriage (26) attestations — the
  // applicant's own spouse.
  25: {
    marriage_info_spouse_name_bn: "spouseNameBn",
    marriage_info_spouse_name: "spouseNameEn",
  },
  26: {
    marriage_info_spouse_name_bn: "spouseNameBn",
    marriage_info_spouse_name: "spouseNameEn",
  },
  // VERSION B (30 Nov 2026, owner's screenshots): the trade-licence
  // proprietor block opens filled from the profile — parents and spouse
  // included — and the স্বত্বাধিকারীর তথ্য summary block mirrors the
  // profile (name + permanent address here; present address is computed
  // in citizenFormDefaults, the NID arrives via the audited reveal).
  42: {
    proprietor_mother_name_bn: "motherNameBn",
    proprietor_mother_name: "motherNameEn",
    proprietor_father_name_bn: "fatherNameBn",
    proprietor_father_name: "fatherNameEn",
    proprietor_spouse_name_bn: "spouseNameBn",
    proprietor_spouse_name: "spouseNameEn",
    summary_name_bn: "nameBn",
    summary_name_en: "nameEn",
    summary_permanent_address_bn: "addressBn",
    summary_permanent_address_en: "addressEn",
  },
};

/**
 * WS-C: values derived from the citizen record rather than copied from
 * one key. Explicit functions, never magic: each entry names the field
 * it fills and computes it from named record keys. Number fields are
 * the only non-string defaults (DynamicForm stores real numbers).
 */
export const CITIZEN_COMPUTED_SOURCES: Record<
  string,
  (citizen: any) => string | number | undefined
> = {
  // Service 15 (voter certificate) asks the applicant's age in years;
  // the record holds the date of birth, so the age is derived from it.
  voter_age: (citizen) => {
    const dob = typeof citizen?.dateOfBirth === "string" ? citizen.dateOfBirth : "";
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dob);
    if (!match) return undefined;
    const birth = new Date(Date.UTC(+match[1], +match[2] - 1, +match[3]));
    const now = new Date();
    let age = now.getUTCFullYear() - birth.getUTCFullYear();
    const monthDiff = now.getUTCMonth() - birth.getUTCMonth();
    if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < birth.getUTCDate()))
      age -= 1;
    return age >= 0 && age <= 120 ? age : undefined;
  },
};

/**
 * SAME-TO-SAME (30 Nov 2026): services whose first heir/witness row opens
 * pre-filled from the citizen profile on the reference (NID + date of
 * birth; the NID itself arrives through ServiceFlow's audited reveal).
 * Services 2/8/9 open with an empty first row — deliberately absent.
 */
const FIRST_ROW_PREFILL_SERVICES = new Set([3, 4, 5, 7, 31]);

/** Normalize /citizens, /profile, and snake_case records into canonical keys before prefill. */
export function normalizeCitizenPrefillRecord(raw: any): Record<string, any> | null {
  if (!raw || typeof raw !== "object") return null;
  const pickStr = (...vals: unknown[]) => {
    for (const v of vals) {
      if (typeof v === "string" && v.trim()) return v.trim();
    }
    return undefined;
  };
  const dobRaw = pickStr(raw.dateOfBirth, raw.date_of_birth);
  const dateOfBirth = dobRaw ? dobRaw.slice(0, 10) : undefined;
  return {
    ...raw,
    nameBn: pickStr(raw.nameBn, raw.citizenNameBn, raw.name_bn, raw.full_name_bn),
    nameEn: pickStr(raw.nameEn, raw.citizenNameEn, raw.name_en, raw.full_name_en),
    dateOfBirth,
    addressBn: pickStr(raw.addressBn, raw.permanentAddressBn, raw.address_bn, raw.permanent_address_bn),
    addressEn: pickStr(raw.addressEn, raw.permanentAddressEn, raw.address_en, raw.permanent_address_en),
    fatherNameBn: pickStr(raw.fatherNameBn, raw.father_name_bn),
    fatherNameEn: pickStr(raw.fatherNameEn, raw.father_name_en),
    motherNameBn: pickStr(raw.motherNameBn, raw.mother_name_bn),
    motherNameEn: pickStr(raw.motherNameEn, raw.mother_name_en),
    spouseNameBn: pickStr(raw.spouseNameBn, raw.spouse_name_bn),
    spouseNameEn: pickStr(raw.spouseNameEn, raw.spouse_name_en),
    contactMobile: pickStr(raw.contactMobile, raw.contact_mobile, raw.phone, raw.mobile),
    villageBn: pickStr(raw.villageBn, raw.village_bn),
    villageEn: pickStr(raw.villageEn, raw.village_en),
    postOffice: pickStr(raw.postOffice, raw.post_office),
    postCode: pickStr(raw.postCode, raw.post_code),
    roadBn: pickStr(raw.roadBn, raw.road_bn),
    roadEn: pickStr(raw.roadEn, raw.road_en),
    holdingBn: pickStr(raw.holdingBn, raw.holding_bn),
    holdingEn: pickStr(raw.holdingEn, raw.holding_en),
    thana: pickStr(raw.thana),
    houseName: pickStr(raw.houseName, raw.house_name),
    houseKnownAs: pickStr(raw.houseKnownAs, raw.house_known_as),
    presentVillageBn: pickStr(raw.presentVillageBn, raw.present_village_bn),
    presentVillageEn: pickStr(raw.presentVillageEn, raw.present_village_en),
    presentRoadBn: pickStr(raw.presentRoadBn, raw.present_road_bn),
    presentRoadEn: pickStr(raw.presentRoadEn, raw.present_road_en),
    presentHoldingBn: pickStr(raw.presentHoldingBn, raw.present_holding_bn),
    presentHoldingEn: pickStr(raw.presentHoldingEn, raw.present_holding_en),
    presentThana: pickStr(raw.presentThana, raw.present_thana),
    presentPostOffice: pickStr(raw.presentPostOffice, raw.present_post_office),
    presentPostCode: pickStr(raw.presentPostCode, raw.present_post_code),
  };
}

/** Starting values for a new application. */
export function citizenFormDefaults(
  schema: FormSchema,
  rawCitizen: any,
  accountEmail?: string | null,
): Record<string, unknown> {
  const defaults: Record<string, unknown> = {};
  const citizen = normalizeCitizenPrefillRecord(rawCitizen);
  if (!citizen) return defaults;
  const sources = {
    ...CITIZEN_FIELD_SOURCES,
    ...(CITIZEN_FIELD_SOURCES_BY_SERVICE[schema.serviceNo] ?? {}),
  };
  for (const section of schema.sections)
    for (const field of section.fields) {
      // SAME-TO-SAME: the reference opens with both certificate-language
      // boxes ticked.
      if (
        field.type === "checkbox" &&
        (field.id === "language_bn" || field.id === "language_en")
      ) {
        defaults[field.id] = true;
        continue;
      }
      // SAME-TO-SAME: a select with a single enabled option opens with
      // that option chosen (ঠিকানার ধরণ: বর্তমান ঠিকানা, pre-selected).
      if (field.type === "select") {
        const enabled = (field.options ?? []).filter((o) => !o.disabled);
        if (enabled.length === 1) defaults[field.id] = enabled[0]!.value;
        continue;
      }
      // SAME-TO-SAME: the licence address geography opens on the
      // citizen's own address geography (editable).
      if (field.type === "geography") {
        const geo = citizen.presentAddress?.geography ?? citizen.geography;
        if (geo) {
          const picked: Record<string, string> = {};
          for (const key of ["divisionCode", "districtCode", "upazilaCode", "unionCode", "wardCode"])
            if (typeof geo[key] === "string" && geo[key]) picked[key] = geo[key];
          if (picked.divisionCode && picked.districtCode && picked.upazilaCode)
            defaults[field.id] = picked;
        }
        continue;
      }
      // SAME-TO-SAME (G-P1): the applicant's e-mail opens filled from the
      // signed-in account (the citizen record carries no e-mail; the
      // placeholder address of a mobile-only account is never shown).
      if (
        (field.id === "business_email" || field.id === "transport_license_email") &&
        typeof accountEmail === "string" &&
        accountEmail.trim() &&
        !accountEmail.trim().toLowerCase().endsWith("@no-email.digitalunion.invalid")
      ) {
        defaults[field.id] = accountEmail.trim();
        continue;
      }
      // VERSION B (svc42): the summary block's present address is the
      // citizen's present address when one is recorded separately, else
      // the permanent (registered) address — the same fallback the
      // profile itself uses.
      if (
        field.id === "summary_present_address_bn" ||
        field.id === "summary_present_address_en"
      ) {
        const present = citizen.presentAddress;
        const usePresent = present && present.sameAsPermanent === false;
        const value = field.id.endsWith("_bn")
          ? usePresent
            ? present.addressBn
            : citizen.addressBn
          : usePresent
            ? present.addressEn
            : citizen.addressEn;
        if (typeof value === "string" && value.trim())
          defaults[field.id] = value.trim();
        continue;
      }
      if (field.type === "repeatable") {
        // Heir rows (3/4/7/31) name the date warish_heir_dob; the
        // witness rows (5) use dob.
        const dobChild = (field.children ?? []).find(
          (child) =>
            child.id === "warish_heir_dob" ||
            child.id === "member_dob" ||
            child.id === "dob",
        );
        if (
          FIRST_ROW_PREFILL_SERVICES.has(schema.serviceNo) &&
          dobChild &&
          typeof citizen.dateOfBirth === "string" &&
          citizen.dateOfBirth
        ) {
          const row: Record<string, string> = { [dobChild.id]: citizen.dateOfBirth };
          // SAME-TO-SAME (G-P3): service 5's first witness row opens
          // pre-filled with the applicant's own name/father/mobile too
          // (editable) — the reference shows the first row filled.
          if (schema.serviceNo === 5) {
            const childIds = new Set((field.children ?? []).map((c) => c.id));
            const fill = (id: string, value: unknown) => {
              if (childIds.has(id) && typeof value === "string" && value.trim())
                row[id] = value.trim();
            };
            fill("name_bn", citizen.nameBn);
            fill("name_en", citizen.nameEn);
            fill("father_or_husband_name", citizen.fatherNameBn);
            fill("mobile", citizen.contactMobile);
          }
          defaults[field.id] = [row];
        }
        continue;
      }
      const computed = CITIZEN_COMPUTED_SOURCES[field.id];
      if (computed && field.type === "number") {
        const value = computed(citizen);
        if (value !== undefined) defaults[field.id] = value;
        continue;
      }
      const source = sources[field.id];
      if (!source || !["text", "textarea", "date"].includes(field.type)) continue;
      // G-P2 / r36: the licence address is where the business is — the
      // PRESENT address parts (Tab 2) win when a separate present address
      // is recorded; the permanent parts are the fallback. (Before r36 the
      // present save copied its text over the permanent village/post, which
      // is how Tab 2 values reached these fields; that overwrite is gone,
      // so the precedence lives here instead.)
      const presentSeparate = citizen.presentAddress?.sameAsPermanent === false;
      const presentFirst: Record<string, string | undefined> = presentSeparate ? {
        business_village: citizen.presentVillageBn || citizen.presentVillageEn,
        business_village_bn: citizen.presentVillageBn,
        business_village_en: citizen.presentVillageEn,
        business_road: citizen.presentRoadBn || citizen.presentRoadEn,
        business_road_bn: citizen.presentRoadBn,
        business_road_en: citizen.presentRoadEn,
        business_holding: citizen.presentHoldingBn || citizen.presentHoldingEn,
        business_holding_bn: citizen.presentHoldingBn,
        business_holding_en: citizen.presentHoldingEn,
        business_thana: citizen.presentThana,
        post_office_id: citizen.presentPostOffice,
        business_post_code: citizen.presentPostCode,
      } : {};
      const value =
        presentFirst[field.id]?.trim() ||
        (field.id === "business_village"
          ? citizen.villageBn?.trim() || citizen.villageEn?.trim()
          : field.id === "business_road"
            ? citizen.roadBn?.trim() || citizen.roadEn?.trim()
            : field.id === "business_holding"
              ? citizen.holdingBn?.trim() || citizen.holdingEn?.trim()
              : citizen[source]);
      if (typeof value === "string" && value.trim()) defaults[field.id] = value.trim();
    }
  return defaults;
}
