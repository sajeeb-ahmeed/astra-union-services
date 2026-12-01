import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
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

test("Prottoyon Admin Flow UI: /register/employeer 21 types + /register/union 4-step clickable wizard (1440 & 390)", { timeout: 120000 }, async () => {
  const browser = await browserInstance();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => localStorage.setItem("astra.language", "bn"));

    // A1: /register/employeer
    await page.goto(`${origin}/register/employeer`, { waitUntil: "networkidle" });
    await page.locator("#emp-account-type").waitFor();
    const typeCount = await page.locator("#emp-account-type option").count();
    assert.equal(typeCount, 22, "placeholder + exact 21 Prottoyon account types");

    await page.locator("#emp-address-type").selectOption("UNION");
    await page.locator("label[for='emp-local-body']").getByText(/ইউনিয়ন/).waitFor();
    await page.locator("#emp-division").selectOption({ index: 1 });
    await page.locator("#emp-district option").nth(1).waitFor({ state: "attached" });
    await page.locator("#emp-district").selectOption({ index: 1 });
    // Thana/Upazila is optional; local-body enables straight from district
    await page.locator("#emp-local-body option").nth(1).waitFor({ state: "attached" });

    // Mobile 390 check on /register/employeer
    await page.setViewportSize({ width: 390, height: 844 });
    const empOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    assert.equal(empOverflow, true, "/register/employeer must have zero horizontal overflow on 390px");

    // A2: /register/union clickable 4-step wizard
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${origin}/register/union`, { waitUntil: "networkidle" });
    await page.locator("#u-district").waitFor();
    const districtOptions = await page.locator("#u-district option").count();
    assert.equal(districtOptions, 65, "placeholder + 64 districts");

    // Click Step 2 tab directly without submitting
    await page.getByRole("tab", { name: /২\. প্রশাসনিক তথ্য/ }).click();
    assert.equal(await page.locator("#uc-account-type option").count(), 1);
    assert.equal(await page.locator("#uc-account-type option").textContent(), "ইউনিয়ন চেয়ারম্যান");

    // Click Step 3 tab -> verify 47 rows, readonly=0 until ticked, master checkbox ticks all
    await page.getByRole("tab", { name: /৩\. সেবা সমূহ এবং সেবা খরচ/ }).click();
    const fee1Before = page.getByLabel("বাংলা মূল্য সেবা 1", { exact: true });
    assert.equal(await fee1Before.getAttribute("readonly"), "");
    await page.locator("#u-master-services").check();
    assert.equal(await fee1Before.getAttribute("readonly"), null);
    assert.equal(await page.locator(".pa-svc-table tbody tr").count(), 47);

    // Click Step 4 tab -> Bank vs bKash + auto reference ID OL...
    await page.getByRole("tab", { name: /৪\. ব্যাংক তথ্য/ }).click();
    assert.equal(await page.locator("#ub-bank option").count(), 41);
    assert.match(await page.locator("#ub-ref").inputValue(), /^OL\d+/);
    await page.locator("#ub-method").selectOption("bkash");
    await page.locator("#ub-points").waitFor();

    await page.setViewportSize({ width: 390, height: 844 });
    const unionOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    assert.equal(unionOverflow, true, "/register/union must have zero horizontal overflow on 390px");

    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
