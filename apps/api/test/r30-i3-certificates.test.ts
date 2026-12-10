import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { createSyntheticPayload, getServiceSchema } from "@astra/shared-schemas";
import { renderCertificateHtml, type PdfInput } from "../src/certificate-template.js";
import { generatePdf, closePdfBrowser } from "../src/pdf.js";
import { pool } from "../src/db.js";

// I3 / R30 BUG-9 + BUG-10 (fix/r30-liveqa-bugfix). HTML (Chromium) engine
// assertions are string-order checks on renderCertificateHtml; React-PDF
// assertions render real PDFs and read them back with pdftotext.

process.env.CERTIFICATE_OFFICE_ASSETS_DIR = fileURLToPath(
  new URL("../assets/offices/belabo-up/", import.meta.url),
);
process.env.NODE_ENV = "test";

after(async () => {
  await closePdfBrowser().catch(() => {});
  await pool.end().catch(() => {});
});

const execFileAsync = promisify(execFile);
const qr = "data:image/png;base64,AAAA";
// A real (tiny, valid) portrait PNG — the React engine decodes the photo,
// so the "AAAA" stub used for HTML-only tests would corrupt the render.
const PHOTO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAOCAIAAACZwRr8AAAAFklEQVR4nGM8ISfHgBsw4ZEblR4QaQDQ5wEgPUK3LwAAAABJRU5ErkJggg==";

// pdftotext extracts Bengali in visual glyph order (vowel signs displaced,
// conjuncts split), so Bengali needles never match the raw extraction.
// Normalising both sides — strip Bengali vowel signs/virama/chandrabindu
// and whitespace — makes the comparison order-faithful without depending
// on the extractor's glyph placement.
const normBn = (s: string) => s.replace(/[ঁ-ঃা-্‌‍]/g, "").replace(/\s+/g, "");
const idxBn = (text: string, needle: string): number => {
  const t = normBn(text);
  const n = normBn(needle);
  const i = t.indexOf(n);
  assert.ok(i >= 0, `expected to find ${JSON.stringify(needle)} (normalised) in the extracted text`);
  return i;
};

const CITIZEN_BN = "আবেদনকারী পরীক্ষা নাম";
const CITIZEN_EN = "Applicant Test Name";
const SPOUSE_BN = "স্বামীর নাম পরীক্ষা";
const SPOUSE_EN = "Test Spouse Name";

function base(over: Partial<PdfInput> = {}): PdfInput {
  return {
    verificationUrl: "https://belabo.astra.test/verify/abc123",
    tenant: { id: "belabo-tenant", name_bn: "বেলাবো ইউনিয়ন পরিষদ", name_en: "Belabo Union Parishad" },
    citizen: {
      full_name_bn: CITIZEN_BN,
      full_name_en: CITIZEN_EN,
      address_bn: "বেলাব গাংকুল পাড়া",
      address_en: "Belab Gangkul Para",
      father_name_bn: "মোঃ আসাদুজ্জামান",
      father_name_en: "Md Asaduzzaman",
      mother_name_bn: "মুক্তি বেগম",
      mother_name_en: "Mukti Begum",
      gender: "male",
    },
    issuer: { nameBn: "মোঃ হাবিবুর রহমান", nameEn: "MD HABIBUR RAHMAN", accountType: "up_panel_chairman" },
    issuedAt: "2026-10-12T09:25:00+06:00",
    identity: { nid: "2405134038" },
    citizenGeography: {
      permanent: {
        division: { bn: "ঢাকা", en: "Dhaka" },
        district: { bn: "নরসিংদী", en: "Narsingdi" },
        upazila: { bn: "বেলাবো", en: "Belabo" },
        union: { bn: "বেলাবো", en: "Belabo" },
        wardNo: 3,
      },
    },
    officeGeography: {
      upazila: { bn: "বেলাবো", en: "Belabo" },
      district: { bn: "নরসিংদী", en: "Narsingdi" },
    },
    ...over,
  } as unknown as PdfInput;
}

function html(serviceNo: number, lang: "bn" | "en", payloadOver: Record<string, unknown> = {}, citizenOver: Record<string, unknown> = {}): string {
  const schema = getServiceSchema(serviceNo);
  // effectiveDeliveryLanguage prefers the language_bn/en booleans when
  // present (synthetic payloads carry them), so force both selectors
  // after the spread (a duplicate key in the literal is a TS error).
  const payload: Record<string, unknown> = { ...createSyntheticPayload(schema), delivery_language: lang, ...payloadOver };
  payload.language_bn = lang === "bn";
  payload.language_en = lang === "en";
  const input = base({
    number: "2026120800000001",
    service: { service_no: serviceNo, name_bn: `সেবা ${serviceNo}`, name_en: `Service ${serviceNo}` },
    payload,
    schema,
    citizenPhoto: PHOTO,
    citizen: { ...(base().citizen as Record<string, unknown>), ...citizenOver } as PdfInput["citizen"],
  });
  return renderCertificateHtml(input, qr);
}

function idx(htmlText: string, needle: string): number {
  const i = htmlText.indexOf(needle);
  assert.ok(i >= 0, `expected to find ${JSON.stringify(needle)} in the rendered certificate`);
  return i;
}

// --- BUG-9: svc 3 / 4 / 7 — applicant line added BEFORE the deceased intro ---
for (const serviceNo of [3, 4, 7]) {
  test(`I3 BUG-9 svc${serviceNo}: applicant line precedes the deceased intro (BN + EN)`, () => {
    const bn = html(serviceNo, "bn", {
      warish_info_name_bn: "মৃত রহিম উদ্দিন",
      warish_info_name: "Rahim Uddin",
      dead_info_name_bn: "মৃত করিম মিয়া",
      dead_info_name: "Karim Mia",
      dead_info_place_bn: "বেলাবো",
      dead_info_place: "Belabo",
      heirs: [{ warish_heir_name_bn: "ওয়ারিশ এক", warish_heir_name: "Heir One", warish_heir_dob: "1990-01-01", warish_heir_relation: "son" }],
    });
    assert.ok(bn.includes("আবেদনকারীঃ"), `svc${serviceNo} BN carries the applicant label`);
    assert.ok(idx(bn, "আবেদনকারীঃ") < idx(bn, CITIZEN_BN), `svc${serviceNo} BN applicant label precedes the name`);
    assert.ok(idx(bn, CITIZEN_BN) < idx(bn, "মৃত"), `svc${serviceNo} BN applicant name precedes the deceased intro`);
    const en = html(serviceNo, "en", {
      warish_info_name_bn: "মৃত রহিম উদ্দিন",
      warish_info_name: "Rahim Uddin",
      dead_info_name_bn: "মৃত করিম মিয়া",
      dead_info_name: "Karim Mia",
      dead_info_place_bn: "বেলাবো",
      dead_info_place: "Belabo",
      heirs: [{ warish_heir_name_bn: "ওয়ারিশ এক", warish_heir_name: "Heir One", warish_heir_dob: "1990-01-01", warish_heir_relation: "son" }],
    });
    assert.ok(en.includes("Applicant:"), `svc${serviceNo} EN carries the applicant label`);
    const deceasedEn = serviceNo === 7 ? "Karim Mia" : "Rahim Uddin";
    assert.ok(idx(en, CITIZEN_EN) < idx(en, deceasedEn), `svc${serviceNo} EN applicant name precedes the deceased name`);
  });
}

// --- BUG-9: svc 31 — applicant sentence moved to the front of the paragraph ---
test("I3 BUG-9 svc31: applicant sentence comes before the death sentences (BN + EN)", () => {
  const bn = html(31, "bn", { dead_info_name_bn: "মৃত করিম মিয়া", dead_info_name: "Karim Mia", dead_info_place_bn: "বেলাবো", dead_info_place: "Belabo", dead_info_relation: "son" });
  assert.ok(idx(bn, "আবেদনকারী") < idx(bn, "মৃত্যুবরণ"), "svc31 BN applicant sentence precedes the death sentence");
  const en = html(31, "en", { dead_info_name_bn: "মৃত করিম মিয়া", dead_info_name: "Karim Mia", dead_info_place_bn: "বেলাবো", dead_info_place: "Belabo", dead_info_relation: "son" });
  assert.ok(idx(en, "The applicant") < idx(en, "The death occurred"), "svc31 EN applicant sentence precedes the death sentence");
});

// --- BUG-9: svc 25 / 26 — citizen-first party blocks for a female applicant ---
for (const serviceNo of [25, 26]) {
  test(`I3 BUG-9 svc${serviceNo}: female applicant's block comes first (EN + BN26)`, () => {
    const female = { gender: "female", full_name_bn: "সানজিদা আক্তার", full_name_en: "Sanjida Akter" };
    const en = html(serviceNo, "en", { marriage_info_spouse_name: SPOUSE_EN, marriage_info_spouse_name_bn: SPOUSE_BN }, female);
    assert.ok(idx(en, "Sanjida Akter") < idx(en, SPOUSE_EN), `svc${serviceNo} EN citizen block precedes the spouse block`);
    if (serviceNo === 26) {
      const bn = html(serviceNo, "bn", { marriage_info_spouse_name: SPOUSE_EN, marriage_info_spouse_name_bn: SPOUSE_BN }, female);
      assert.ok(idx(bn, "সানজিদা আক্তার") < idx(bn, SPOUSE_BN), "svc26 BN citizen block precedes the spouse block");
    }
  });
}

// --- BUG-9: svc 41 — licensee falls back to the citizen record ---
test("I3 BUG-9 svc41: empty payload proprietor falls back to the citizen name (BN + EN)", () => {
  const bn = html(41, "bn", { primises_license_proprietor_bn: "", primises_license_proprietor: "", primises_license_org_name_bn: "পরীক্ষা প্রতিষ্ঠান" });
  assert.ok(idx(bn, CITIZEN_BN) < idx(bn, "পরীক্ষা প্রতিষ্ঠান"), "svc41 BN citizen name is the first row, before the establishment");
  const en = html(41, "en", { primises_license_proprietor_bn: "", primises_license_proprietor: "", primises_license_org_name: "Test Establishment" });
  assert.ok(idx(en, CITIZEN_EN) < idx(en, "Test Establishment"), "svc41 EN citizen name is the first row, before the establishment");
});

// --- BUG-9: svc 42 — applicant line above the field table + citizen fallback ---
test("I3 BUG-9 svc42: applicant line precedes the business name; proprietor falls back to citizen (BN + EN)", () => {
  const bn = html(42, "bn", {
    business_name_bn: "পরীক্ষা ব্যবসা",
    business_name_en: "Test Business",
    proprietor_name_bn: "",
    proprietor_name_en: "",
    proprietor_mother_name_bn: "",
    proprietor_mother_name: "",
    proprietor_father_name_bn: "",
    proprietor_father_name: "",
  });
  assert.ok(idx(bn, "আবেদনকারী/মালিকঃ") < idx(bn, "পরীক্ষা ব্যবসা"), "svc42 BN applicant line precedes the business name");
  assert.ok(bn.includes(CITIZEN_BN), "svc42 BN citizen name present via fallback/line");
  const en = html(42, "en", {
    business_name_bn: "পরীক্ষা ব্যবসা",
    business_name_en: "Test Business",
    proprietor_name_bn: "",
    proprietor_name_en: "",
    proprietor_mother_name_bn: "",
    proprietor_mother_name: "",
    proprietor_father_name_bn: "",
    proprietor_father_name: "",
  });
  assert.ok(idx(en, "Applicant/Proprietor:") < idx(en, "Test Business"), "svc42 EN applicant line precedes the business name");
  assert.ok(en.includes(CITIZEN_EN), "svc42 EN citizen name present via fallback/line");
});

// --- BUG-9: svc 46 — owner row first ---
test("I3 BUG-9 svc46: owner row is the first line of the card (BN + EN)", () => {
  const bn = html(46, "bn", { transport_license_no: "T-123", transport_license_engine_no: "ENG-1" });
  assert.ok(idx(bn, "মালিক") < idx(bn, "লাইসেন্স নং"), "svc46 BN owner row precedes the licence number");
  const en = html(46, "en", { transport_license_no: "T-123", transport_license_engine_no: "ENG-1" });
  assert.ok(idx(en, "Proprietor") < idx(en, "Licence No"), "svc46 EN owner row precedes the licence number");
});

// --- BUG-9: svc 2 — NO CHANGE: applicant name already first (guards the no-change verdict) ---
test("I3 BUG-9 svc2: applicant name stays first; no code change (BN)", () => {
  const bn = html(2, "bn", {
    members: [{ name_bn: "পরিবারের সদস্য", name_en: "Sample Member", dob: "1990-01-01", relationship: "son" }],
  });
  assert.ok(idx(bn, CITIZEN_BN) < idx(bn, "পরিবারের সদস্য"), "svc2 BN applicant name precedes the member table");
});

// --- BUG-10 (HTML engine): photo contain, watermark opacities, QR sizes ---
test("I3 BUG-10 HTML: photo contain + paper matte, derived watermark 0.25/0.20, QR 28/24/21mm", () => {
  const bn = html(12, "bn", { citizenship_basis: "জন্মসূত্রে" });
  assert.ok(bn.includes("object-fit:contain"), "photo uses object-fit:contain");
  assert.ok(bn.includes("background:#FFFFFF"), "photo matte is the paper tone (R36 white paper)");
  assert.ok(bn.includes(".qr{width:28mm;height:28mm"), "standard QR is 28mm (R36 larger QR)");
  assert.ok(bn.includes(".qr-tl{width:24mm;height:24mm"), "trade QR is 24mm");
  assert.ok(bn.includes(".qr-tcard{width:21mm;height:21mm"), "card QR is 21mm");
  const trade = html(42, "bn", { business_name_bn: "পরীক্ষা ব্যবসা" });
  assert.ok(trade.includes(".qr-tl{width:24mm;height:24mm"), "trade render carries the 24mm QR rule");
});

// --- React-PDF engine: same BUG-9 orderings read back from real PDFs ---
async function pdfText(pdf: Buffer): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "i3-reactpdf-"));
  const file = path.join(dir, "certificate.pdf");
  fs.writeFileSync(file, pdf);
  const { stdout } = await execFileAsync("pdftotext", [file, "-"]);
  return stdout.replace(/\s+/g, " ");
}

function reactInput(serviceNo: number, lang: "bn" | "en", payloadOver: Record<string, unknown> = {}, citizenOver: Record<string, unknown> = {}): PdfInput {
  const schema = getServiceSchema(serviceNo);
  const payload: Record<string, unknown> = { ...createSyntheticPayload(schema), delivery_language: lang, ...payloadOver };
  payload.language_bn = lang === "bn";
  payload.language_en = lang === "en";
  return base({
    number: "2026120800000001",
    service: { service_no: serviceNo, name_bn: `সেবা ${serviceNo}`, name_en: `Service ${serviceNo}` },
    payload,
    schema,
    citizenPhoto: PHOTO,
    citizen: { ...(base().citizen as Record<string, unknown>), ...citizenOver } as PdfInput["citizen"],
  });
}

test("I3 BUG-9 React: svc31 applicant before death sentence; svc3 applicant line present; svc46 owner first", async () => {
  const prev = process.env.PDF_ENGINE;
  process.env.PDF_ENGINE = "react-pdf";
  try {
    const t31 = await pdfText(await generatePdf(reactInput(31, "bn", { dead_info_name_bn: "মৃত করিম মিয়া", dead_info_name: "Karim Mia", dead_info_place_bn: "বেলাবো", dead_info_place: "Belabo", dead_info_relation: "son" })));
    assert.ok(idxBn(t31, "আবেদনকারী") < idxBn(t31, "মৃত্যুবরণ"), "react svc31 applicant sentence precedes the death sentence");
    const t3 = await pdfText(await generatePdf(reactInput(3, "bn", {
      warish_info_name_bn: "মৃত রহিম উদ্দিন",
      warish_info_name: "Rahim Uddin",
      heirs: [{ warish_heir_name_bn: "ওয়ারিশ এক", warish_heir_name: "Heir One", warish_heir_dob: "1990-01-01", warish_heir_relation: "son" }],
    })));
    assert.ok(idxBn(t3, "আবেদনকারী") < idxBn(t3, "মৃত"), "react svc3 BN applicant line precedes the deceased intro");
    const t3en = await pdfText(await generatePdf(reactInput(3, "en", {
      warish_info_name_bn: "মৃত রহিম উদ্দিন",
      warish_info_name: "Rahim Uddin",
      heirs: [{ warish_heir_name_bn: "ওয়ারিশ এক", warish_heir_name: "Heir One", warish_heir_dob: "1990-01-01", warish_heir_relation: "son" }],
    })));
    assert.ok(t3en.indexOf("Applicant:") < t3en.indexOf(CITIZEN_EN), "react svc3 EN applicant label precedes the name");
    assert.ok(t3en.indexOf(CITIZEN_EN) < t3en.indexOf("Rahim Uddin"), "react svc3 EN applicant name precedes the deceased name");
    const t46 = await pdfText(await generatePdf(reactInput(46, "bn", { transport_license_no: "T-123", transport_license_engine_no: "ENG-1" })));
    // NOTE: React's LicenceNoLine meta ("লাইসেন্স নং: T-123") sits ABOVE
    // the body by design, so the body-order check is Proprietor before
    // the vehicle rows — the owner row is the first line of the body.
    assert.ok(idxBn(t46, "মালিক") < idxBn(t46, "যানবাহনের ধরণ"), "react svc46 owner row precedes the vehicle-type row");
    assert.ok(idxBn(t46, "মালিক") < idxBn(t46, "মেয়াদ"), "react svc46 owner row precedes the validity row");
    const t42 = await pdfText(await generatePdf(reactInput(42, "bn", {
      business_name_bn: "পরীক্ষা ব্যবসা",
      business_name_en: "Test Business",
      proprietor_name_bn: "",
      proprietor_name_en: "",
    })));
    // Visual-order extraction (same precedent as the suite's "েচয়ারম্যান"
    // for "চেয়ারম্যান"): "আবেদনকারী" extracts with its pre-base sign
    // displaced or dropped, so the stable fragment is "বদনকারী".
    assert.ok(t42.includes("বদনকারী"), "react svc42 BN carries the applicant line");
    const t42en = await pdfText(await generatePdf(reactInput(42, "en", {
      business_name_bn: "পরীক্ষা ব্যবসা",
      business_name_en: "Test Business",
      proprietor_name_bn: "",
      proprietor_name_en: "",
    })));
    assert.ok(t42en.indexOf("Applicant/Proprietor:") < t42en.indexOf("Test Business"), "react svc42 EN applicant line precedes the business name");
    assert.ok(t42en.includes(CITIZEN_EN), "react svc42 EN citizen name present via fallback/line");
    const t26 = await pdfText(await generatePdf(reactInput(26, "en", { marriage_info_spouse_name: SPOUSE_EN, marriage_info_spouse_name_bn: SPOUSE_BN }, { gender: "female", full_name_bn: "সানজিদা আক্তার", full_name_en: "Sanjida Akter" })));
    assert.ok(t26.indexOf("Sanjida Akter") < t26.indexOf(SPOUSE_EN), "react svc26 EN citizen block precedes the spouse block");
    const t41en = await pdfText(await generatePdf(reactInput(41, "en", { primises_license_proprietor_bn: "", primises_license_proprietor: "", primises_license_org_name: "Test Establishment" })));
    assert.ok(t41en.indexOf(CITIZEN_EN) < t41en.indexOf("Test Establishment"), "react svc41 EN citizen name is the first row");
  } finally {
    if (prev === undefined) delete process.env.PDF_ENGINE;
    else process.env.PDF_ENGINE = prev;
  }
});
