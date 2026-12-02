import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";

const origin = "http://127.0.0.1:5173";
const proofDir = path.resolve("execution/qa-2026-12-01/part-b-proofs");

async function launch(): Promise<Browser> {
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

async function signInOwner(page: Page) {
  await page.goto(`${origin}/login`);
  await page.locator('input[name="login-account-type"][value="administrative"]').click();
  await page.getByLabel("Email or mobile number", { exact: true }).fill("owner@astra.demo.test");
  await page.getByLabel("Password", { exact: true }).fill("Demo-Phase1!");
  await page.locator(".login-form").getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).waitFor();
}

async function assertNoOverflow(page: Page, tag: string) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
  assert.equal(overflow, false, `Horizontal overflow detected on ${tag}`);
}

test(
  "Part C Phase 2 Browser: Owner Control Panel (22 controls live counters, global search, service toggle, user control, audit & security settings)",
  { timeout: 120000 },
  async () => {
    fs.mkdirSync(proofDir, { recursive: true });
    const browser = await launch();
    const errors: string[] = [];

    try {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await ctx.addInitScript(() => {
        if (!localStorage.getItem("astra.language")) localStorage.setItem("astra.language", "en");
      });
      const page = await ctx.newPage();
      page.on("pageerror", (e) => errors.push(`owner: ${e.message}`));

      await signInOwner(page);

      // 1) Overview: Live Counters, Global Search, Money Report
      await page.getByTestId("owner-command-hub").waitFor();
      await page.getByTestId("owner-live-counters").waitFor();
      await page.getByTestId("owner-money-report").waitFor();
      await page.getByTestId("owner-global-search-input").fill("alpha");
      await page.getByTestId("owner-global-search-btn").click();
      await page.getByTestId("owner-global-search-results").waitFor();
      await assertNoOverflow(page, "owner-command-hub-1440");
      await page.screenshot({ path: path.join(proofDir, "owner-command-hub-1440.png"), fullPage: true });

      // 2) Offices: Service On/Off & Charter Days
      await page.locator('a[href="#owner-offices"]').click();
      await page.getByTestId("owner-service-controls").waitFor();
      await assertNoOverflow(page, "owner-service-controls-1440");

      // 3) Permissions: Global User & Proshashonik ID Control
      await page.locator('a[href="#owner-permissions"]').click();
      await page.getByTestId("owner-user-control").waitFor();
      await page.getByTestId("owner-user-control").locator("summary").nth(1).click();
      await page.getByTestId("owner-user-control").locator("table").waitFor();
      await assertNoOverflow(page, "owner-user-control-1440");

      // 4) Audit: Security & Owner Audit Explorer
      await page.locator('a[href="#owner-audit"]').click();
      await page.getByTestId("owner-audit-explorer").waitFor();
      await assertNoOverflow(page, "owner-audit-explorer-1440");

      // 5) Settings: Notifications, Maintenance, Backup/Restore, Security Limits & IP Block
      await page.locator('a[href="#owner-settings"]').click();
      await page.getByTestId("owner-platform-controls-settings").waitFor();
      await page.getByTestId("owner-maintenance-panel").waitFor();
      await page.getByTestId("owner-security-panel").waitFor();
      await assertNoOverflow(page, "owner-settings-1440");

      assert.deepEqual(errors, []);
      await ctx.close();
    } finally {
      await browser.close();
    }
  },
);
