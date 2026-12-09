import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { certificateBengaliFont, certificateBengaliFontFace } from "../src/certificate-fonts.js";

/**
 * Part D #4 (Md, 3 Dec 2026): Kalpurush is the certificate's Bangla font.
 * Md supplied the file (apps/api/assets/fonts/Kalpurush.ttf); the resolver
 * picks it up by itself, and CERTIFICATE_BENGALI_FONT=noto switches back.
 */
const restore = (saved: Record<string, string | undefined>) => {
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k];
  else process.env[k] = v;
};

test("FONT-01: certificate Bangla font always has a REAL bold face (no synthetic bold)", () => {
  // CERT-FONT-FIX (9 Dec 2026): regular-only Kalpurush made Chromium
  // synthesise bold as Type 3 fonts; printed Bangla strokes broke.
  const font = certificateBengaliFont();
  assert.notEqual(font.bold, font.regular, "bold must be its own file");
  for (const file of [font.regular, font.bold]) {
    const head = fs.readFileSync(file).subarray(0, 4).toString("hex");
    assert.equal(head, "00010000", "a real TrueType file");
  }
  const face = certificateBengaliFontFace();
  assert.match(face, /font-weight:400/);
  assert.match(face, /font-weight:700/);
});

test("FONT-02: default certificate font is Noto Serif Bengali (sample FreeSerif match)", () => {
  const saved = { CERTIFICATE_BENGALI_FONT: process.env.CERTIFICATE_BENGALI_FONT };
  delete process.env.CERTIFICATE_BENGALI_FONT;
  try {
    assert.equal(certificateBengaliFont().name, "Noto Serif Bengali");
  } finally {
    restore(saved);
  }
});

test("FONT-03: a Kalpurush file in CERTIFICATE_FONT_DIR is found first", () => {
  const saved = { CERTIFICATE_FONT_DIR: process.env.CERTIFICATE_FONT_DIR, CERTIFICATE_BENGALI_FONT: process.env.CERTIFICATE_BENGALI_FONT };
  process.env.CERTIFICATE_BENGALI_FONT = "kalpurush";
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kalpurush-"));
  fs.copyFileSync(certificateBengaliFont().regular, path.join(dir, "Kalpurush.ttf"));
  fs.copyFileSync(certificateBengaliFont().bold, path.join(dir, "Kalpurush-Bold.ttf"));
  process.env.CERTIFICATE_FONT_DIR = dir;
  try {
    assert.equal(path.dirname(certificateBengaliFont().regular), dir);
  } finally {
    restore(saved);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
