import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { goToWorkspacePage } from "./fixtures/workspace-nav.js";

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
  "Prottoyon citizen dashboard & 5-tab profile E2E (desktop 1440 + mobile 390, zero overflow)",
  { timeout: 120000 },
  async () => {
    const browser = await browserInstance();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.addInitScript(() => {
      if (!localStorage.getItem("astra.language")) localStorage.setItem("astra.language", "en");
    });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    try {
      await page.goto(`${origin}/login`);
      await page.locator('input[name="login-account-type"][value="citizen"]').click();
      await page.getByLabel("Email or mobile number", { exact: true }).fill("citizen@alpha.local.test");
      await page.getByLabel("Password", { exact: true }).fill("Demo-Phase1!");
      await page.locator(".login-form").getByRole("button", { name: "Sign in", exact: true }).click();
      await page.getByRole("button", { name: "Sign out", exact: true }).waitFor();

      // Dashboard: welcome banner, 47 service cards, emergency rail, NO completeness %
      await page.getByTestId("citizen-service-grid").waitFor();
      assert.equal(await page.locator('[data-testid="citizen-service-grid"] .svc-card').count(), 47);
      assert.equal(await page.getByTestId("dashboard-completeness").count(), 0);
      await page.getByText("999", { exact: true }).waitFor();
      assert.equal(await page.locator("aside nav .ax-sidebar-item").count(), 10);

      // Navigate to 5-tab Profile
      await goToWorkspacePage(page, "My profile");
      const profile = page.getByTestId("citizen-prottoyon-profile");
      await profile.waitFor();

      // Tab 3 Permanent Address: display-only (no edit btn), request link opens change-request page
      await profile.getByTestId("profile-tab-permanent").click();
      await profile.getByTestId("request-permanent-change-btn").click();
      await page.getByTestId("permanent-address-change-page").waitFor();
      await page.getByRole("button", { name: /Back to profile/ }).click();
      await profile.waitFor();

      // Tab 4 Education: add & delete row
      const eduLabel = `HSC Test ${Date.now().toString().slice(-6)}`;
      await profile.getByTestId("profile-tab-education").click();
      await profile.getByTestId("add-education-btn").click();
      await page.locator("#edu-exam").fill(eduLabel);
      await page.locator("#edu-board").fill("Dhaka");
      await page.locator("#edu-year").fill("2013");
      await page.locator("#edu-result").fill("GPA 5.00");
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await profile.getByText(eduLabel, { exact: true }).first().waitFor();
      await profile.locator("tr").filter({ hasText: eduLabel }).first().getByRole("button", { name: "Delete", exact: true }).click();
      await page.getByTestId("confirm-dialog-accept").click();

      // Tab 5 Work History: add & delete row
      const workLabel = `Civic Tech Test ${Date.now().toString().slice(-6)}`;
      await profile.getByTestId("profile-tab-work").click();
      await profile.getByTestId("add-work-btn").click();
      await page.locator("#work-org").fill(workLabel);
      await page.locator("#work-designation").fill("Clerk");
      await page.locator("#work-joining").fill("2020-01-15");
      await page.locator("#work-status").fill("Active");
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await profile.getByText(workLabel, { exact: true }).first().waitFor();
      await profile.locator("tr").filter({ hasText: workLabel }).first().getByRole("button", { name: "Delete", exact: true }).click();
      await page.getByTestId("confirm-dialog-accept").click();

      // Emergency page via sidebar
      await page.locator("aside").getByText("Emergency contacts", { exact: true }).click();
      await page.getByTestId("citizen-emergency-page").waitFor();

      // Mobile 390 check
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(150);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);
