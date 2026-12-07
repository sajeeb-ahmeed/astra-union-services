import test from "node:test";
import assert from "node:assert/strict";
import { allServiceSchemaVersions, getServiceSchema } from "@astra/shared-schemas";
import {
  CITIZEN_COMPUTED_SOURCES,
  CITIZEN_FIELD_SOURCES,
  CITIZEN_FIELD_SOURCES_BY_SERVICE,
  citizenFormDefaults,
} from "../src/citizen-prefill.js";

/**
 * WS-C: every prefill id must exist as a real top-level field in the
 * operational schemas — dead map entries (father_name_* and friends,
 * deleted in WS-C) can never creep back. citizenFormDefaults only fills
 * top-level text/textarea/date/number fields, so existence is checked
 * at the top level, where the filler actually looks.
 */
// REFMATCH (28 Nov 2026): an entry may serve any PUBLISHED version — a
// draft pinned to an earlier version still opens with its prefill — so
// existence is checked across every version of the service.
const topLevelFields = (serviceNo: number) => {
  const byId = new Map<string, string>();
  for (const schema of allServiceSchemaVersions.filter((s) => s.serviceNo === serviceNo))
    for (const section of schema.sections)
      for (const field of section.fields) byId.set(field.id, field.type);
  return byId;
};

test("prefill map: every global id exists in at least one schema", () => {
  const all = new Map<string, string>();
  for (let serviceNo = 1; serviceNo <= 47; serviceNo++)
    for (const [id, type] of topLevelFields(serviceNo)) all.set(id, type);
  for (const [id] of Object.entries(CITIZEN_FIELD_SOURCES)) {
    assert.ok(all.has(id), `dead prefill entry: ${id} is in no schema`);
    assert.ok(
      ["text", "textarea", "date"].includes(all.get(id)!),
      `${id} is a ${all.get(id)} field — citizenFormDefaults cannot fill it`,
    );
  }
});

test("prefill map: per-service overrides exist in their own schema", () => {
  for (const [serviceNo, entries] of Object.entries(
    CITIZEN_FIELD_SOURCES_BY_SERVICE,
  )) {
    const fields = topLevelFields(Number(serviceNo));
    for (const id of Object.keys(entries))
      assert.ok(
        fields.has(id),
        `dead prefill entry: ${id} is not in service ${serviceNo}`,
      );
  }
});

test("prefill map: computed sources target real number fields", () => {
  for (const id of Object.keys(CITIZEN_COMPUTED_SOURCES)) {
    let found: string | undefined;
    for (let serviceNo = 1; serviceNo <= 47 && !found; serviceNo++)
      found = topLevelFields(serviceNo).get(id);
    assert.equal(found, "number", `computed source ${id} must be a number field`);
  }
});

test("citizenFormDefaults: fills applicant facts, derives voter_age, never other people", () => {
  const citizen = {
    nameBn: "মোঃ সাজিব",
    nameEn: "Mohamed Sajib",
    fatherNameBn: "জসিম উদ্দিন",
    fatherNameEn: "Jasim Uddin",
    motherNameBn: "ফজিলাত বেগম",
    motherNameEn: "Fazilat Begum",
    spouseNameBn: "আয়েশা সিদ্দিকা",
    spouseNameEn: "Ayesha Siddika",
    dateOfBirth: "1995-06-15",
    addressBn: "বেলাবো, নরসিংদী",
    addressEn: "Belabo, Narsingdi",
    contactMobile: "01748402018",
  };
  const svc15 = citizenFormDefaults(getServiceSchema(15, 4), citizen);
  assert.equal(svc15.date_of_birth, "1995-06-15");
  const expectedAge = (() => {
    const now = new Date();
    let age = now.getUTCFullYear() - 1995;
    if (
      now.getUTCMonth() < 5 ||
      (now.getUTCMonth() === 5 && now.getUTCDate() < 15)
    )
      age -= 1;
    return age;
  })();
  assert.equal(svc15.voter_age, expectedAge);
  // NID is never a map default — it arrives only via the audited reveal.
  assert.ok(!("nid_number" in svc15));

  // SAME-TO-SAME (30 Nov 2026): service 13's spouse pair is NOT
  // prefilled — the live capture shows the fields empty.
  const svc13 = citizenFormDefaults(getServiceSchema(13, 4), citizen);
  assert.ok(!("application_husband_name_bn" in svc13));
  assert.ok(!("application_husband_name" in svc13));

  // Service 3's warish_info block describes the deceased — no prefill.
  const svc3 = citizenFormDefaults(getServiceSchema(3, 5), citizen);
  assert.ok(
    !Object.keys(svc3).some((id) => id.startsWith("warish_info_")),
    `service 3 must not prefill the deceased: ${JSON.stringify(svc3)}`,
  );

  assert.deepEqual(citizenFormDefaults(getServiceSchema(15, 4), null), {});
});

test("REFMATCH: the reference applicant blocks open prefilled from the profile (2, 25, 42)", () => {
  const citizen = {
    nameBn: "মোঃ সাজিব",
    nameEn: "Mohamed Sajib",
    fatherNameBn: "জসিম উদ্দিন",
    fatherNameEn: "Jasim Uddin",
    motherNameBn: "ফজিলাত বেগম",
    motherNameEn: "Fazilat Begum",
    spouseNameBn: "আয়েশা সিদ্দিকা",
    spouseNameEn: "Ayesha Siddika",
    dateOfBirth: "1995-06-15",
    contactMobile: "01748402018",
  };
  const family = citizenFormDefaults(getServiceSchema(2), citizen);
  assert.equal(family.household_name_bn, "মোঃ সাজিব");
  assert.equal(family.household_father_name_en, "Jasim Uddin");
  assert.equal(family.household_mother_name_bn, "ফজিলাত বেগম");
  assert.equal(family.date_of_birth, "1995-06-15");
  assert.ok(!("nid_number" in family), "the NID arrives only via the audited reveal");
  const married = citizenFormDefaults(getServiceSchema(25), citizen);
  assert.equal(married.marriage_info_spouse_name_bn, "আয়েশা সিদ্দিকা");
  const trade = citizenFormDefaults(getServiceSchema(42), citizen);
  assert.equal(trade.proprietor_name_bn, "মোঃ সাজিব");
  assert.equal(trade.business_mobile, "01748402018");
  // VERSION B (30 Nov 2026): the proprietor block's parents + spouse and
  // the স্বত্বাধিকারীর তথ্য summary block open filled from the profile.
  assert.equal(trade.proprietor_mother_name_bn, "ফজিলাত বেগম");
  assert.equal(trade.proprietor_father_name, "Jasim Uddin");
  assert.equal(trade.proprietor_spouse_name_bn, "আয়েশা সিদ্দিকা");
  assert.equal(trade.summary_name_en, "Mohamed Sajib");
  assert.ok(!("nid_number" in trade), "the summary NID arrives only via the audited reveal");
  // Present address falls back to the permanent address when the profile
  // carries no separate present address.
  const withAddress = citizenFormDefaults(getServiceSchema(42), {
    ...citizen,
    addressBn: "স্থায়ী ঠিকানা",
    addressEn: "Permanent address",
  });
  assert.equal(withAddress.summary_present_address_bn, "স্থায়ী ঠিকানা");
  assert.equal(withAddress.summary_permanent_address_en, "Permanent address");
  const withPresent = citizenFormDefaults(getServiceSchema(42), {
    ...citizen,
    addressBn: "স্থায়ী ঠিকানা",
    addressEn: "Permanent address",
    presentAddress: { sameAsPermanent: false, addressBn: "বর্তমান ঠিকানা", addressEn: "Present address" },
  });
  assert.equal(withPresent.summary_present_address_bn, "বর্তমান ঠিকানা");
  assert.equal(withPresent.summary_present_address_en, "Present address");
});

test("citizenFormDefaults: account e-mail prefills licence forms (G-P1), placeholder never shown", () => {
  const citizen = { nameBn: "মোঃ সাজিব", nameEn: "Mohamed Sajib", contactMobile: "01748402018" };
  const noc = citizenFormDefaults(getServiceSchema(36), citizen, "sajib@example.com");
  assert.equal(noc.business_email, "sajib@example.com");
  const vehicle = citizenFormDefaults(getServiceSchema(46), citizen, "sajib@example.com");
  assert.equal(vehicle.transport_license_email, "sajib@example.com");
  const trade = citizenFormDefaults(getServiceSchema(42), citizen, "sajib@example.com");
  assert.equal(trade.business_email, "sajib@example.com");
  // A mobile-only account's placeholder address is never prefilled.
  const placeholder = citizenFormDefaults(
    getServiceSchema(36),
    citizen,
    "citizen-abc@no-email.digitalunion.invalid",
  );
  assert.ok(!("business_email" in placeholder));
  // No account e-mail (staff intake) — the field opens empty.
  const staff = citizenFormDefaults(getServiceSchema(36), citizen);
  assert.ok(!("business_email" in staff));
});

test("citizenFormDefaults: service 5 first witness row prefilled with name/father/mobile (G-P3)", () => {
  const citizen = {
    nameBn: "মোঃ সাজিব",
    nameEn: "Mohamed Sajib",
    fatherNameBn: "জসিম উদ্দিন",
    dateOfBirth: "1995-06-15",
    contactMobile: "01748402018",
  };
  const d = citizenFormDefaults(getServiceSchema(5), citizen);
  const rows = d.delegation_witnesses as Record<string, string>[];
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.dob, "1995-06-15");
  assert.equal(rows[0]!.name_bn, "মোঃ সাজিব");
  assert.equal(rows[0]!.name_en, "Mohamed Sajib");
  assert.equal(rows[0]!.father_or_husband_name, "জসিম উদ্দিন");
  assert.equal(rows[0]!.mobile, "01748402018");
  // Heir rows (3) still prefill only the date of birth.
  const heir = citizenFormDefaults(getServiceSchema(3), citizen);
  const heirRows = heir.heirs as Record<string, string>[];
  assert.deepEqual(Object.keys(heirRows[0]!), ["warish_heir_dob"]);
});

test("citizenFormDefaults: licence geography prefill carries the ward code", () => {
  const citizen = {
    nameBn: "মোঃ সাজিব",
    geography: {
      divisionCode: "div-01",
      districtCode: "dis-01",
      upazilaCode: "upa-001",
      unionCode: "uni-3283",
      wardCode: "uni-3283-w01",
    },
  };
  const d = citizenFormDefaults(getServiceSchema(36), citizen);
  assert.deepEqual(d.org_location, {
    divisionCode: "div-01",
    districtCode: "dis-01",
    upazilaCode: "upa-001",
    unionCode: "uni-3283",
    wardCode: "uni-3283-w01",
  });
});

test("citizenFormDefaults: G-P2 village, post office and post code prefill services 36, 41 and 42", () => {
  const citizen = {
    nameBn: "মোঃ সাজিব",
    nameEn: "Mohamed Sajib",
    villageBn: "বেলাব পূর্বপাড়া",
    villageEn: "Belabo Purbapara",
    postOffice: "বেলাব",
    postCode: "1640",
  };
  const s36 = citizenFormDefaults(getServiceSchema(36), citizen);
  assert.equal(s36.business_village, "বেলাব পূর্বপাড়া");
  assert.equal(s36.post_office_id, "বেলাব");
  assert.equal(s36.business_post_code, "1640");

  const s41 = citizenFormDefaults(getServiceSchema(41), citizen);
  assert.equal(s41.business_village, "বেলাব পূর্বপাড়া");
  assert.equal(s41.post_office_id, "বেলাব");
  assert.equal(s41.business_post_code, "1640");

  const s42 = citizenFormDefaults(getServiceSchema(42), citizen);
  assert.equal(s42.business_village_bn, "বেলাব পূর্বপাড়া");
  assert.equal(s42.business_village_en, "Belabo Purbapara");
  assert.equal(s42.post_office_id, "বেলাব");

  // Falls back to villageEn when only English village is recorded.
  const enOnly = citizenFormDefaults(getServiceSchema(36), { villageEn: "Belabo" });
  assert.equal(enOnly.business_village, "Belabo");

  // Empty profile leaves G-P2 fields unset.
  const empty = citizenFormDefaults(getServiceSchema(42), { nameBn: "মোঃ সাজিব" });
  assert.ok(!("business_village_bn" in empty));
  assert.ok(!("business_village_en" in empty));
  assert.ok(!("post_office_id" in empty));
});

test("r29 B7: complete /profile and snake_case records prefill Bangla name, DOB, and permanent address across all 47 forms", () => {
  const canonical = {
    nameBn: "আশরাফুল আলম",
    nameEn: "Ashraful Alam",
    fatherNameBn: "মোঃ রফিকুল আলম",
    fatherNameEn: "Md. Rafiqul Alam",
    motherNameBn: "রোকসানা বেগম",
    motherNameEn: "Roksana Begum",
    spouseNameBn: "সাবিনা ইয়াসমিন",
    spouseNameEn: "Sabina Yasmin",
    dateOfBirth: "1992-08-19",
    addressBn: "বেলাব সদর, নরসিংদী",
    addressEn: "Belabo Sadar, Narsingdi",
    contactMobile: "01711223344",
    villageBn: "পূর্বপাড়া",
    villageEn: "Purbapara",
    postOffice: "বেলাব",
    postCode: "1640",
  };
  const profileShaped = {
    citizenNameBn: canonical.nameBn,
    citizenNameEn: canonical.nameEn,
    father_name_bn: canonical.fatherNameBn,
    father_name_en: canonical.fatherNameEn,
    mother_name_bn: canonical.motherNameBn,
    mother_name_en: canonical.motherNameEn,
    spouse_name_bn: canonical.spouseNameBn,
    spouse_name_en: canonical.spouseNameEn,
    date_of_birth: canonical.dateOfBirth,
    permanentAddressBn: canonical.addressBn,
    permanentAddressEn: canonical.addressEn,
    contact_mobile: canonical.contactMobile,
    village_bn: canonical.villageBn,
    village_en: canonical.villageEn,
    post_office: canonical.postOffice,
    post_code: canonical.postCode,
  };

  for (let serviceNo = 1; serviceNo <= 47; serviceNo++) {
    const schema = getServiceSchema(serviceNo);
    const fromCanonical = citizenFormDefaults(schema, canonical, "ashraful@example.com");
    const fromProfile = citizenFormDefaults(schema, profileShaped, "ashraful@example.com");
    assert.deepEqual(
      fromProfile,
      fromCanonical,
      `Service #${serviceNo}: /profile-shaped record must produce identical prefill to /citizens record`,
    );
  }
});
