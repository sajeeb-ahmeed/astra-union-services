import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { certificateBengaliFont, certificateBengaliFontFace } from "../src/certificate-fonts.js";

/**
 * Part D #4 (Md, 3 Dec 2026): Kalpurush becomes the certificate's Bangla font
 * as soon as its file is installed; until then Noto Sans Bengali stays. The
 * stand-in file here is a copy of the bundled Noto font renamed — the test
 * proves the switch, not the typeface (no font is downloaded).
 */
test("FONT-01: without Kalpurush.ttf the bundled Noto Sans Bengali is used", () => {
  const saved = process.env.CERTIFICATE_FONT_DIR;
  process.env.CERTIFICATE_FONT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "nofont-"));
  try {
    assert.equal(certificateBengaliFont().name, "Noto Sans Bengali");
    assert.equal(certificateBengaliFontFace(), "");
  } finally {
    if (saved === undefined) delete process.env.CERTIFICATE_FONT_DIR;
    else process.env.CERTIFICATE_FONT_DIR = saved;
  }
});

test("FONT-02: dropping Kalpurush.ttf in switches both engines to it; CERTIFICATE_BENGALI_FONT=noto switches back", () => {
  const saved = { dir: process.env.CERTIFICATE_FONT_DIR, pick: process.env.CERTIFICATE_BENGALI_FONT };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kalpurush-"));
  const noto = certificateBengaliFont().regular; // resolves the bundled file
  fs.copyFileSync(noto, path.join(dir, "Kalpurush.ttf"));
  process.env.CERTIFICATE_FONT_DIR = dir;
  try {
    const font = certificateBengaliFont();
    assert.equal(font.name, "Kalpurush");
    assert.equal(path.basename(font.regular), "Kalpurush.ttf");
    assert.equal(font.bold, font.regular, "a single-weight Kalpurush serves bold too");
    assert.match(certificateBengaliFontFace(), /@font-face\{font-family:'Kalpurush'/);
    process.env.CERTIFICATE_BENGALI_FONT = "noto";
    assert.equal(certificateBengaliFont().name, "Noto Sans Bengali");
  } finally {
    if (saved.dir === undefined) delete process.env.CERTIFICATE_FONT_DIR;
    else process.env.CERTIFICATE_FONT_DIR = saved.dir;
    if (saved.pick === undefined) delete process.env.CERTIFICATE_BENGALI_FONT;
    else process.env.CERTIFICATE_BENGALI_FONT = saved.pick;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
