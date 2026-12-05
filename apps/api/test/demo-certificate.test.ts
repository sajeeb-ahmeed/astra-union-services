/**
 * Md 5 Dec 2026 — all demo / non-government wording removed: NO generated
 * certificate PDF carries demo wording in any mode (this reverses the
 * W-001 marking rule). demoMarksOnDocuments() is always false, so the
 * banner, notice and watermark never render; the dormant texts stay in
 * demo-notice.ts only so the marks could be switched back on.
 *
 * HTML assertions check the exact Bengali strings are absent; PDF text
 * extraction (pdftotext) checks the English lines, "DEMO" and the Bengali
 * banner head "নমুনা সনদ" are absent — pdftotext reorders Bengali pre-base
 * vowel signs (see pdf-react-engine.test.ts), so full Bengali sentences
 * are asserted at the HTML level, not on extracted PDF text.
 */
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { getServiceSchema } from "@astra/shared-schemas";
import {
  renderCertificateHtml,
  type PdfInput,
} from "../src/certificate-template.js";
import {
  DEMO_BANNER_BN,
  DEMO_BANNER_EN,
  DEMO_NOTICE_BN,
  DEMO_NOTICE_EN,
} from "../src/demo-notice.js";
import { closePdfBrowser, generatePdf } from "../src/pdf.js";
import { renderCertificatePdfReact } from "../src/pdf-react.js";
import { pool } from "../src/db.js";

process.env.NODE_ENV = "test";
// The Chromium renderer and the pg pool (pulled in through pdf.ts) keep the
// event loop alive; without this the runner never exits.
after(async () => {
  await closePdfBrowser();
  await pool.end();
});
const execFileAsync = promisify(execFile);
const qr = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const residentInput: PdfInput = {
  number: "DEMO-2026112512345678",
  verificationUrl: "https://example.test/verify/x",
  tenant: { name_bn: "টেস্ট ইউনিয়ন", name_en: "Test Union" },
  service: { service_no: 45, name_bn: "বাসিন্দা সনদ", name_en: "Resident certificate" },
  citizen: {
    full_name_bn: "টেস্ট নাগরিক",
    full_name_en: "Test Citizen",
    address_bn: "ঠিকানা",
    address_en: "Address",
  },
  payload: {
    language_bn: false, language_en: true,
    residence_since: "2020-01-01",
    purpose_en: "Test",
    purpose_bn: "টেস্ট",
    permanent_address_en: "Address",
    permanent_address_bn: "ঠিকানা",
  },
  schema: getServiceSchema(45),
} as PdfInput;

async function pdfText(pdf: Buffer): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "demo-cert-"));
  const file = path.join(dir, "certificate.pdf");
  fs.writeFileSync(file, pdf);
  const { stdout } = await execFileAsync("pdftotext", [file, "-"]);
  return stdout.replace(/\s+/g, " ");
}
async function pdfWords(pdf: Buffer): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "demo-cert-bbox-"));
  const file = path.join(dir, "certificate.pdf");
  fs.writeFileSync(file, pdf);
  const { stdout } = await execFileAsync("pdftotext", ["-bbox", file, "-"]);
  return stdout;
}
function assertNoDemoText(text: string, where: string) {
  assert.ok(!text.includes("DEMO"), `${where}: no DEMO word`);
  assert.ok(!text.includes("not an official certificate"), `${where}: no not-official line`);
  assert.ok(!text.includes("নমুনা সনদ"), `${where}: no Bengali demo banner`);
}

test("Md 5 Dec: HTML (template 6 and 7) carries no demo banner, watermark or not-official lines in any mode", () => {
  delete process.env.ISSUANCE_MODE;
  for (const version of [6, 7]) {
    // Plain number (new numbers carry no DEMO- marker), so the bare "DEMO"
    // absence check below measures the marks, not the printed number.
    const html = renderCertificateHtml({ ...residentInput, number: "2026112512345678" }, qr, version);
    assert.ok(!html.includes(DEMO_BANNER_BN), `v${version}: no Bengali banner`);
    assert.ok(!html.includes(DEMO_BANNER_EN), `v${version}: no English banner`);
    assert.ok(!html.includes(DEMO_NOTICE_BN), `v${version}: no Bengali notice`);
    assert.ok(!html.includes(DEMO_NOTICE_EN), `v${version}: no English notice`);
    assert.ok(!html.includes("DEMO"), `v${version}: no DEMO watermark`);
  }
  process.env.ISSUANCE_MODE = "official";
  try {
    // Official mode also uses a production number (no DEMO- marker).
    const officialInput = { ...residentInput, number: "2026112512345678" };
    for (const version of [6, 7]) {
      const html = renderCertificateHtml(officialInput, qr, version);
      assert.ok(!html.includes(DEMO_BANNER_BN), `v${version} official: no Bengali banner`);
      assert.ok(!html.includes(DEMO_BANNER_EN), `v${version} official: no English banner`);
      assert.ok(!html.includes(DEMO_NOTICE_BN), `v${version} official: no Bengali notice`);
      assert.ok(!html.includes(DEMO_NOTICE_EN), `v${version} official: no English notice`);
      assert.ok(!html.includes("DEMO"), `v${version} official: no DEMO word`);
    }
  } finally {
    delete process.env.ISSUANCE_MODE;
  }
});

test("Md 5 Dec: PDF text extraction (Chromium engine, template 7 and 6) carries no demo wording in any mode", async () => {
  delete process.env.ISSUANCE_MODE;
  try {
    for (const version of [7, 6]) {
      const pdf = await generatePdf({ ...residentInput, number: "2026112512345678" }, version);
      assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
      assertNoDemoText(await pdfText(pdf), `Chromium v${version} demo-mode PDF`);
    }
    // No demo banner anywhere on the page: the banner's CERTIFICATE word
    // must not be extractable at all.
    const v7 = await generatePdf({ ...residentInput, number: "2026112512345678" }, 7);
    const bbox = await pdfWords(v7);
    const certWord = /<word xMin="[\d.]+" yMin="([\d.]+)"[^>]*>CERTIFICATE<\/word>/.exec(bbox);
    assert.ok(!certWord, "no demo banner CERTIFICATE word in the PDF");
  } finally {
    delete process.env.ISSUANCE_MODE;
  }
  process.env.ISSUANCE_MODE = "official";
  try {
    for (const version of [7, 6]) {
      const pdf = await generatePdf({ ...residentInput, number: "2026112512345678" }, version);
      assertNoDemoText(await pdfText(pdf), `Chromium v${version} official PDF`);
    }
  } finally {
    delete process.env.ISSUANCE_MODE;
  }
});

test("Md 5 Dec: PDF text extraction (react-pdf engine, template 7) carries no demo wording in any mode", async () => {
  delete process.env.ISSUANCE_MODE;
  try {
    const demo = await renderCertificatePdfReact({ ...residentInput, number: "2026112512345678" }, qr);
    assert.equal(demo.subarray(0, 5).toString(), "%PDF-");
    assertNoDemoText(await pdfText(demo), "react-pdf demo-mode PDF");
  } finally {
    delete process.env.ISSUANCE_MODE;
  }
  process.env.ISSUANCE_MODE = "official";
  try {
    const official = await renderCertificatePdfReact({ ...residentInput, number: "2026112512345678" }, qr);
    assertNoDemoText(await pdfText(official), "react-pdf official PDF");
  } finally {
    delete process.env.ISSUANCE_MODE;
  }
});
