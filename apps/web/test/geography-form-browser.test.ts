import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { workspacePage, goToWorkspacePage } from "./fixtures/workspace-nav.js";
import { completeProfileCardIfPresent } from "./fixtures/profile-completion.js";
import { chromium, type Browser } from "playwright";
const origin = "http://127.0.0.1:5173";
async function browserInstance(): Promise<Browser> {
  const local = path.join(process.env.LOCALAPPDATA || "", "ms-playwright");
  const executable =
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ||
    (fs.existsSync(local)
      ? fs
          .readdirSync(local)
          .filter((name) => /^chromium-/.test(name))
          .sort()
          .reverse()
          .map((name) => path.join(local, name, "chrome-win64", "chrome.exe"))
          .find((filename) => fs.existsSync(filename))
      : undefined);
  return chromium.launch({ headless: true, executablePath: executable });
}

test(
  "geography form browser: NOC cascades to ward for a union address and clears a stale union",
  { timeout: 90000 },
  async () => {
    const browser = await browserInstance();
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.addInitScript(() => { if (!localStorage.getItem("astra.language")) localStorage.setItem("astra.language", "en"); });
    try {
      await page.goto(`${origin}/login`);
      await page.locator('input[name="login-account-type"][value="administrative"]').click();
      await page
        .getByLabel("Email or mobile number", { exact: true })
        .fill("staff@alpha.local.test");
      await page.getByLabel("Password", { exact: true }).fill("Demo-Phase1!");
      await page
        .locator(".login-form")
        .getByRole("button", { name: "Sign in", exact: true })
        .click();
      await page.getByRole("button", { name: "Sign out", exact: true }).waitFor();
      // Anonymous session probes before sign-in are expected 401s; only form interaction errors count.
      const errors: string[] = [];
      page.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text());
      });
      await goToWorkspacePage(page, "services");
      // UIUX-FIX-01: the catalog launches the guided flow; the form (with its geography
      // cascades) lives on the flow's form step after the citizen step.
      // FULL-UIUX-01: catalog entries are ServiceCards named by category +
      // service name (service 36 = No objection certificate).
      await page
        .locator("button.svc-card", { hasText: "No objection certificate" })
        .click();
      await page.locator(".ax-citizen input").first().check();
      await page
        .getByRole("button", { name: "Next: application form", exact: true })
        .click();
      await completeProfileCardIfPresent(page);
      const form = page.getByTestId("service-application-form");
      await form.waitFor();
      // SAME-TO-SAME (30 Nov 2026): the NOC form is stepped — the
      // business-address tab is the third tab.
      await form.locator(".step-tabs button").nth(2).click();
      // SAME-TO-SAME (30 Nov 2026): the reference NOC form's business-address
      // tab cascades division → district → upazila → union → ward (Prottoyon
      // shows ওয়ার্ড নং); a changed upazila clears the stale union and ward.
      const selects = form.locator(".geography-picker select");
      await selects.first().waitFor();
      assert.equal(await selects.count(), 5);
      const pick = async (index: number, label: RegExp) => {
        const option = selects.nth(index).locator("option", { hasText: label }).first();
        await option.waitFor({ state: "attached" });
        await selects.nth(index).selectOption((await option.getAttribute("value"))!);
      };
      await pick(0, /Chattogram/);
      await pick(1, /Cumilla/);
      await pick(2, /Debidwar/);
      await pick(3, /Subil/);
      assert.equal(await selects.nth(3).inputValue(), "uni-0001");
      await pick(4, /1/);
      assert.equal(await selects.nth(4).inputValue(), "uni-0001-w01");
      // Another upazila: the union chosen under the old one is dropped.
      const otherUpazila = await selects
        .nth(2)
        .locator("option:not([value='']):not([value='upa-089'])")
        .first()
        .getAttribute("value");
      await selects.nth(2).selectOption(otherUpazila!);
      assert.equal(await selects.nth(3).inputValue(), "");
      assert.equal(await selects.nth(4).inputValue(), "");
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);
