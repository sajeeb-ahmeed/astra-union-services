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

test(
  "Part C Phase 3 Browser: Owner Certificate Builder 47-service editor & live V7 preview",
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
      await page.locator('a[href="#owner-certificate-fees"]').click();
      await page.getByTestId("owner-service-fees-matrix").waitFor();
      const openBuilderBtn = page.getByTestId("toggle-cert-builder-btn");
      await openBuilderBtn.waitFor();
      await openBuilderBtn.scrollIntoViewIfNeeded();
      await openBuilderBtn.click();

      await page.getByTestId("builder-svc-1").waitFor();
      await page.getByTestId("builder-svc-47").waitFor();
      await page.getByTestId("builder-svc-3").click();

      await page.getByTestId("builder-header-bn").fill("বিল্ডার টেস্ট ইউনিয়ন পরিষদ");
      await page.getByTestId("builder-title-bn").fill("কাস্টম নাগরিক সনদ প্রিভিউ");
      await page.getByTestId("builder-body-bn").fill("এই সনদে প্রত্যয়ন করা হলো যে {applicantName}, পিতা: {fatherName}।");
      await page.getByTestId("builder-save-btn").click();
      await page.getByText(/Template #3 saved|টেমপ্লেট সংরক্ষণ হয়েছে/).waitFor();

      await page.getByTestId("builder-preview-bn-btn").click();
      const frameEl = page.getByTestId("builder-preview-frame");
      await frameEl.waitFor();
      const frame = page.frameLocator('[data-testid="builder-preview-frame"]');
      await frame.getByText("কাস্টম নাগরিক সনদ প্রিভিউ").waitFor();
      await frame.getByText(/মোঃ করিম উদ্দিন/).waitFor();
      await frame.getByText(/যাচাইকরণ:/).waitFor();

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 2,
      );
      assert.equal(overflow, false, "Horizontal overflow in Certificate Builder");
      await page.screenshot({
        path: path.join(proofDir, "owner-cert-builder-1440.png"),
        fullPage: true,
      });

      // Reset cleanly so built-in defaults stay intact for subsequent suites
      await page.getByTestId("builder-reset-btn").click();
      await page.getByText(/reset to default|ডিফল্ট V7 ফরম্যাটে রিসেট হয়েছে/).waitFor();

      assert.deepEqual(errors, []);
      await ctx.close();
    } finally {
      await browser.close();
    }
  },
);
