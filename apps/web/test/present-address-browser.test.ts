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
async function openProfile(page: Page) {
  await goToWorkspacePage(page, "My profile");
  await page.getByTestId("profile-tab-present").click();
  await page.getByTestId("edit-present-btn").waitFor();
}
async function saveModal(page: Page) {
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await page.getByText(/Present address saved\./).first().waitFor();
}

test(
  "present address browser: citizen profile Tab 2 saves present address with cascading geography at phone width and persists",
  { timeout: 90000 },
  async () => {
    const browser = await browserInstance();
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.addInitScript(() => { if (!localStorage.getItem("astra.language")) localStorage.setItem("astra.language", "en"); });
    try {
      await page.goto(`${origin}/login`);
      await page.locator('input[name="login-account-type"][value="citizen"]').click();
      await page
        .getByLabel("Email or mobile number", { exact: true })
        .fill("citizen@alpha.local.test");
      await page.getByLabel("Password", { exact: true }).fill("Demo-Phase1!");
      await page
        .locator(".login-form")
        .getByRole("button", { name: "Sign in", exact: true })
        .click();
      await page.getByRole("button", { name: "Sign out", exact: true }).waitFor();
      const errors: string[] = [];
      page.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text());
      });
      await openProfile(page);
      await page.getByTestId("edit-present-btn").click();
      const sameChk = page.locator("#present-same-as-permanent");
      if (await sameChk.isChecked()) await sameChk.uncheck();
      await page.locator("#present-address-type").selectOption("UNION");
      await page.locator("#present-ownership").selectOption("tenant");
      await page.locator("#present-post-office").fill("বেলাব");
      await page.locator("#present-road-bn").fill("ভাড়া বাসা, পরীক্ষা");
      await page.locator("#present-road-en").fill("Rented flat, demo");
      const area = page.locator(".present-address .geography-fields select");
      for (const index of [0, 1, 2, 3, 4]) {
        await area
          .nth(index)
          .locator("option:not([value=''])")
          .first()
          .waitFor({ state: "attached" });
        await area.nth(index).selectOption({ index: 1 });
      }
      const upazila = await area.nth(2).inputValue();
      assert.ok(upazila);
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
        true,
      );
      await saveModal(page);
      // Persisted: a fresh load shows the saved values in Tab 2 & its edit modal.
      await page.reload();
      await openProfile(page);
      await page.getByText("Rented flat, demo", { exact: false }).count();
      await page.getByTestId("edit-present-btn").click();
      assert.equal(
        await page.locator("#present-road-en").inputValue(),
        "Rented flat, demo",
      );
      await area.nth(2).locator(`option[value="${upazila}"]`).waitFor({
        state: "attached",
      });
      assert.equal(await area.nth(2).inputValue(), upazila);
      await page.getByRole("button", { name: "Cancel", exact: true }).click();
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);
