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

async function savePresentModal(page: Page) {
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await page.getByText(/Present address saved\./).first().waitFor();
}

test(
  "G-P2 browser: citizen saves village, post office and post code in Tab 2 Present Address and sees them prefilled on services 36 and 42",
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
      await page.locator('input[name="login-account-type"][value="citizen"]').click();
      await page.getByLabel("Email or mobile number", { exact: true }).fill("citizen@alpha.local.test");
      await page.getByLabel("Password", { exact: true }).fill("Demo-Phase1!");
      await page.locator(".login-form").getByRole("button", { name: "Sign in", exact: true }).click();
      await page.getByRole("button", { name: "Sign out", exact: true }).waitFor();

      await goToWorkspacePage(page, "My profile");
      await page.getByTestId("profile-tab-present").click();
      await page.getByTestId("edit-present-btn").click();
      const sameChk = page.locator("#present-same-as-permanent");
      if (await sameChk.isChecked()) await sameChk.uncheck();
      await page.locator("#present-post-office").waitFor();

      const area = page.locator(".present-address .geography-fields select");
      for (const index of [0, 1, 2, 3, 4]) {
        const sel = area.nth(index);
        if (!(await sel.inputValue())) {
          await sel.locator("option:not([value=''])").first().waitFor({ state: "attached" });
          await sel.selectOption({ index: 1 });
        }
      }
      await page.locator("#present-road-bn").fill("বেলাব পূর্বপাড়া");
      await page.locator("#present-road-en").fill("Belabo Purbapara");
      // r36: village is its own required present-address part now.
      await page.locator("#present-village-bn").fill("বেলাব পূর্বপাড়া");
      await page.locator("#present-village-en").fill("Belabo Purbapara");
      await page.locator("#present-post-office").fill("বেলাব");
      await page.locator("#present-post-code").fill("1640");
      await savePresentModal(page);

      // Service 42 (Trade Licence Version B): Tab 3 Institution address information.
      await goToWorkspacePage(page, "Overview");
      await page.locator('[data-testid="citizen-service-grid"] .svc-card[data-service="42"]').click();
      await page.getByRole("button", { name: "Proceed to apply →", exact: true }).click();
      await page.getByRole("tab", { name: /3\. Institution address information/ }).click();
      assert.equal(await page.locator('[id$="-business_village_bn"]').inputValue(), "বেলাব পূর্বপাড়া");
      assert.equal(await page.locator('[id$="-business_village_en"]').inputValue(), "Belabo Purbapara");
      assert.equal(await page.locator('[id$="-post_office_id"]').inputValue(), "বেলাব");

      // Service 36 (NOC): Tab 3 Institution address information.
      await goToWorkspacePage(page, "Overview");
      await page.locator('[data-testid="citizen-service-grid"] .svc-card[data-service="36"]').click();
      await page.getByRole("button", { name: "Proceed to apply →", exact: true }).click();
      await page.getByRole("tab", { name: /3\. Institution address information/ }).click();
      assert.equal(await page.locator('[id$="-business_village"]').inputValue(), "বেলাব পূর্বপাড়া");
      assert.equal(await page.locator('[id$="-post_office_id"]').inputValue(), "বেলাব");
      assert.equal(await page.locator('[id$="-business_post_code"]').inputValue(), "1640");

      // Revert optional profile fields so seeded citizen state stays clean.
      await goToWorkspacePage(page, "My profile");
      await page.getByTestId("profile-tab-present").click();
      await page.getByTestId("edit-present-btn").click();
      const sameChk2 = page.locator("#present-same-as-permanent");
      if (await sameChk2.isChecked()) await sameChk2.uncheck();
      await page.locator("#present-road-bn").fill("স্থানীয় গ্রাম, স্থানীয় ইউনিয়ন");
      await page.locator("#present-road-en").fill("Local village, local union");
      await page.locator("#present-village-bn").fill("স্থানীয় গ্রাম");
      await page.locator("#present-village-en").fill("Local village");
      await page.locator("#present-post-office").fill("স্থানীয় ডাকঘর");
      await page.locator("#present-post-code").fill("");
      await savePresentModal(page);

      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);
