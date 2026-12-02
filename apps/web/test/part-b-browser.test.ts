import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { goToWorkspacePage } from "./fixtures/workspace-nav.js";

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

async function signIn(page: Page, email: string) {
  await page.goto(`${origin}/login`);
  await page.locator(`input[name="login-account-type"][value="${(/citizen/i.test(String(email)) ? "citizen" : "administrative")}"]`).click();
  await page.getByLabel("Email or mobile number", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill("Demo-Phase1!");
  await page.locator(".login-form").getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).waitFor();
}

async function assertNoOverflow(page: Page, tag: string) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
  assert.equal(overflow, false, `Horizontal overflow detected on ${tag}`);
}

test(
  "Part B Browser E2E: Chairman wallet, citizen verify/apply, 5 lists, printable docs, batil, reports, user approvals & Owner wallet queue",
  { timeout: 180000 },
  async () => {
    fs.mkdirSync(proofDir, { recursive: true });
    const browser = await launch();
    const errors: string[] = [];

    try {
      // 1. Chairman desktop 1440
      const chairCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await chairCtx.addInitScript(() => {
        if (!localStorage.getItem("astra.language")) localStorage.setItem("astra.language", "en");
      });
      const chair = await chairCtx.newPage();
      chair.on("pageerror", (e) => errors.push(`chair: ${e.message}`));
      await signIn(chair, "approver@alpha.local.test");

      // Owner-only fee policy screen must NEVER appear for Chairman
      assert.equal(await chair.locator('aside button[data-page="fee-policies"]').count(), 0);
      assert.equal(await chair.locator('aside button[data-page="wallet"]').count(), 1);
      assert.equal(await chair.locator('aside button[data-page="citizens"]').count(), 1);
      assert.equal(await chair.locator('aside button[data-page="reports"]').count(), 1);

      // Wallet page & top-up request (#2)
      await goToWorkspacePage(chair, "Proshashonik wallet");
      await chair.getByTestId("proshashonik-wallet-page").waitFor();
      await chair.locator("#wallet-topup-amount").fill("250");
      await chair.getByRole("button", { name: "Submit recharge request", exact: true }).click();
      await chair.getByText(/Recharge request submitted|রিচার্জ অনুরোধ/).waitFor();
      await assertNoOverflow(chair, "chairman-wallet-1440");
      await chair.screenshot({ path: path.join(proofDir, "chairman-wallet-1440.png"), fullPage: true });

      // Citizens verify & register citizen (#3, #4)
      await goToWorkspacePage(chair, "Citizens");
      await chair.getByTestId("citizen-verify-panel").waitFor();
      await chair.getByRole("heading", { name: "Register citizen" }).waitFor();
      await chair.screenshot({ path: path.join(proofDir, "chairman-citizens-verify-1440.png"), fullPage: true });

      // Chairman 5-list bar (#6)
      await goToWorkspacePage(chair, "Pending applications");
      await chair.getByTestId("chairman-five-lists").waitFor();
      await chair.screenshot({ path: path.join(proofDir, "chairman-pending-5lists-1440.png"), fullPage: true });

      // Trade licenses, User approvals, Certificates & revocation (#9, #10, #12, #14)
      await goToWorkspacePage(chair, "Trade license info");
      await chair.getByTestId("trade-licenses-page").waitFor();

      await goToWorkspacePage(chair, "User approvals");
      await chair.getByTestId("office-user-approvals-page").waitFor();

      await goToWorkspacePage(chair, "Certificates & downloads");
      await chair.getByTestId("certificates-center-page").waitFor();
      await chair.getByTestId("revocation-requests-panel").waitFor();
      await chair.screenshot({ path: path.join(proofDir, "chairman-certificates-1440.png"), fullPage: true });

      // Open any application to inspect printable docs bar (#7, #8)
      await goToWorkspacePage(chair, "Applications");
      const openBtn = chair.getByRole("button", { name: /Open|Details|বিস্তারিত|খুলুন/i }).first();
      if (await openBtn.count()) {
        await openBtn.click();
        await chair.getByTestId("application-printable-docs").waitFor();
        await chair.screenshot({ path: path.join(proofDir, "chairman-detail-docs-1440.png"), fullPage: true });
      }

      // Mobile 390 layout check
      await chair.setViewportSize({ width: 390, height: 844 });
      await chair.goto(`${origin}/#/wallet`);
      await chair.getByTestId("proshashonik-wallet-page").waitFor();
      await assertNoOverflow(chair, "chairman-wallet-390");
      await chair.screenshot({ path: path.join(proofDir, "chairman-wallet-390.png"), fullPage: true });
      await chairCtx.close();

      // 2. Citizen download center + classic 10-item sidebar preserved (#17)
      const citCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await citCtx.addInitScript(() => {
        if (!localStorage.getItem("astra.language")) localStorage.setItem("astra.language", "en");
      });
      const cit = await citCtx.newPage();
      cit.on("pageerror", (e) => errors.push(`citizen: ${e.message}`));
      await signIn(cit, "citizen@alpha.local.test");
      assert.equal(await cit.locator("aside nav .ax-sidebar-item").count(), 10);
      await cit.goto(`${origin}/#/certificates`);
      await cit.getByTestId("certificates-center-page").waitFor();
      await assertNoOverflow(cit, "citizen-certificates-1440");
      await cit.screenshot({ path: path.join(proofDir, "citizen-certificates-1440.png"), fullPage: true });
      await citCtx.close();

      // 3. Owner wallet queues approval (#2)
      const ownerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await ownerCtx.addInitScript(() => {
        if (!localStorage.getItem("astra.language")) localStorage.setItem("astra.language", "en");
      });
      const owner = await ownerCtx.newPage();
      owner.on("pageerror", (e) => errors.push(`owner: ${e.message}`));
      await signIn(owner, "owner@astra.demo.test");
      await owner.goto(`${origin}/#/owner/certificate-fees`);
      await owner.getByTestId("owner-wallet-queues").waitFor();
      await owner.getByTestId("owner-service-fees-matrix").waitFor();
      await owner.screenshot({ path: path.join(proofDir, "owner-service-fees-matrix-1440.png"), fullPage: true });
      const approveBtn = owner.getByTestId("owner-wallet-queues").getByRole("button", { name: "Approve", exact: true }).first();
      if (await approveBtn.count()) {
        await approveBtn.click();
        await owner.getByText(/Decision saved|সিদ্ধান্ত সংরক্ষিত/).waitFor();
      }
      await assertNoOverflow(owner, "owner-wallet-queues-1440");
      await owner.screenshot({ path: path.join(proofDir, "owner-wallet-queues-1440.png"), fullPage: true });
      await ownerCtx.close();

      assert.deepEqual(errors, [], `Uncaught browser errors: ${errors.join("; ")}`);
    } finally {
      await browser.close();
    }
  },
);
