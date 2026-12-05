import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { setLanguage } from "../src/i18n.js";
import { DemoBanner } from "../src/DemoModeBanner.js";

/**
 * Md (5 Dec 2026): no demo or non-government wording anywhere in the
 * system. The banner renders nothing in every mode (it used to show
 * "নমুনা সংস্করণ — … সরকারি নয়" in DEMO mode).
 */
test("Md 5 Dec: DemoBanner renders nothing in DEMO, OFFICIAL or unknown mode, in both languages", () => {
  for (const lang of ["bn", "en"] as const) {
    setLanguage(lang);
    for (const mode of ["DEMO", "OFFICIAL", null] as const) {
      assert.equal(renderToStaticMarkup(createElement(DemoBanner, { mode })), "", `${lang}/${mode}`);
    }
  }
});
