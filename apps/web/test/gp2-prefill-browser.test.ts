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

async function saveProfile(page: Page) {
  await page.getByRole("button", { name: "Save profile", exact: true }).click();
  await page.getByText(/Profile saved/).first().waitFor();
}

test(
  "G-P2 browser: citizen saves village, post office and post code in My Profile Section 3 and sees them prefilled on services 36 and 42",
  { timeout: 90000 },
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
      await page.getByLabel("Email or mobile number", { exact: true }).fill("citizen@alpha.local.test");
      await page.getByLabel("Password", { exact: true }).fill("Demo-Phase1!");
      await page.locator(".login-form").getByRole("button", { name: "Sign in", exact: true }).click();
      await page.getByRole("button", { name: "Sign out", exact: true }).waitFor();

      await goToWorkspacePage(page, "My profile");
      await page.locator("#profile-village-bn").waitFor();
      // Keep Profile as 4 sections and 1 Save button.
      assert.equal(await page.locator("fieldset.profile-section").count(), 4);
      assert.equal(await page.getByRole("button", { name: "Save profile", exact: true }).count(), 1);

      await page.locator("#profile-village-bn").fill("বেলাব পূর্বপাড়া");
      await page.locator("#profile-village-en").fill("Belabo Purbapara");
      await page.locator("#profile-post-office").fill("বেলাব");
      await page.locator("#profile-post-code").fill("1640");
      await saveProfile(page);

      // Service 42 (Trade Licence Version B): Tab 3 Institution address information.
      await goToWorkspacePage(page, "services");
      await page.locator('.catalog .svc-card[data-service="42"]').click();
      await page.getByRole("tab", { name: /3\. Institution address information/ }).click();
      assert.equal(await page.locator('[id$="-business_village_bn"]').inputValue(), "বেলাব পূর্বপাড়া");
      assert.equal(await page.locator('[id$="-business_village_en"]').inputValue(), "Belabo Purbapara");
      assert.equal(await page.locator('[id$="-post_office_id"]').inputValue(), "বেলাব");

      // Service 36 (NOC): Tab 3 Institution address information.
      await goToWorkspacePage(page, "services");
      await page.locator('.catalog .svc-card[data-service="36"]').click();
      await page.getByRole("tab", { name: /3\. Institution address information/ }).click();
      assert.equal(await page.locator('[id$="-business_village"]').inputValue(), "বেলাব পূর্বপাড়া");
      assert.equal(await page.locator('[id$="-post_office_id"]').inputValue(), "বেলাব");
      assert.equal(await page.locator('[id$="-business_post_code"]').inputValue(), "1640");

      // Revert optional profile fields so seeded citizen state stays clean.
      await goToWorkspacePage(page, "My profile");
      await page.locator("#profile-village-bn").fill("");
      await page.locator("#profile-village-en").fill("");
      await page.locator("#profile-post-office").fill("");
      await page.locator("#profile-post-code").fill("");
      await saveProfile(page);

      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);
