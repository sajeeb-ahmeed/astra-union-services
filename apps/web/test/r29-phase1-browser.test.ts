import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { demoPayloads } from "@astra/shared-schemas";
import { fillApplicationForm } from "./fixtures/fill-form.js";

const origin = "http://127.0.0.1:5173";
const apiBase = "http://127.0.0.1:3001/api/v1";
const proofsDir = path.resolve("execution/r29-phase1-proofs");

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

async function throughFees(page: Page) {
  const submit = page.getByRole("button", { name: "Submit application", exact: true });
  const toReview = page.getByRole("button", { name: "Next: review and submit", exact: true });
  const language = page.locator("#order-language");
  for (let i = 0; i < 60; i++) {
    if (await submit.isVisible().catch(() => false)) return;
    if (await language.isVisible().catch(() => false)) break;
    await page.waitForTimeout(200);
  }
  if (await submit.isVisible().catch(() => false)) return;
  if ((await language.count()) && !(await language.inputValue())) await language.selectOption("bn");
  const review = page.getByRole("button", { name: "Review fees" });
  if (await review.count()) await review.click();
  const accept = page.locator(".ax-flow input[type=checkbox]").last();
  if (await accept.count()) await accept.check();
  await toReview.click();
  await submit.waitFor();
}

test(
  "r29 Phase 1 Frontend fixes: F1 /offline, F2 return, F3 /verify/, F4 #for-offices, F5 tel:, F6-F8 draft+retry, F10, PT-L05",
  { timeout: 120000 },
  async () => {
    fs.mkdirSync(proofsDir, { recursive: true });

    // F1: /offline.html (vite preview + Express ROOT_FILE_PATHS) + sw.js precache paths return 200 OK
    const offRes = await fetch(`${origin}/offline.html`);
    assert.equal(offRes.status, 200);
    const offHtml = await offRes.text();
    assert.match(offHtml, /ইন্টারনেট সংযোগ/);
    assert.ok(fs.readFileSync(path.resolve("apps/api/src/web-assets.ts"), "utf8").includes('"/offline.html"'));

    const swRes = await fetch(`${origin}/sw.js`);
    assert.equal(swRes.status, 200);
    const swText = await swRes.text();
    assert.match(swText, /\/offline\.html/);
    for (const precachePath of ["/", "/manifest.webmanifest", "/offline.html"]) {
      const r = await fetch(`${origin}${precachePath}`);
      assert.equal(r.status, 200, `Expected 200 for precache path ${precachePath}`);
    }

    const browser = await browserInstance();
    try {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await ctx.addInitScript(() => localStorage.setItem("astra.language", "en"));
      const page = await ctx.newPage();

      // F1 screenshots (1440 + 390)
      await page.goto(`${origin}/offline.html`, { waitUntil: "networkidle" });
      await page.screenshot({ path: path.join(proofsDir, "offline-1440.png"), fullPage: true });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({ path: path.join(proofsDir, "offline-390.png"), fullPage: true });
      await page.setViewportSize({ width: 1440, height: 900 });

      // F3 & F4: /verify/ trailing slash renders invalid-token message & links to /#for-offices
      await page.goto(`${origin}/verify/`, { waitUntil: "networkidle" });
      await page.getByRole("heading", { name: /Verify certificate|সনদ যাচাই/ }).waitFor();
      assert.match(await page.locator("section.panel").innerText(), /incomplete or invalid|অসম্পূর্ণ বা সঠিক নয়/);
      const officeHref = await page.locator("a", { hasText: /Contact the issuing office|ইস্যুকারী অফিসে যোগাযোগ করুন/ }).getAttribute("href");
      assert.equal(officeHref, "/#for-offices");
      await page.screenshot({ path: path.join(proofsDir, "verify-invalid-1440.png"), fullPage: true });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({ path: path.join(proofsDir, "verify-invalid-390.png"), fullPage: true });
      await page.setViewportSize({ width: 1440, height: 900 });

      // F2 signed-out: /payments/return?applicationId=<uuid> stays on /payments/return notice
      const sampleAppId = randomUUID();
      await page.goto(`${origin}/payments/return?applicationId=${sampleAppId}`, { waitUntil: "networkidle" });
      assert.equal(new URL(page.url()).pathname, "/payments/return");
      await page.getByRole("link", { name: /Sign in|লগইন করুন/ }).waitFor();

      // PT-L05 UI: /verify-email#token=<64hex> consumes hash token and clears URL fragment
      const tok = "a".repeat(64);
      await page.route("**/api/v1/auth/email/verify", async (route) => {
        const post = route.request().postDataJSON();
        assert.equal(post.token, tok);
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ verified: true, email: "u@example.com" }) });
      });
      await page.goto(`${origin}/verify-email#token=${tok}`, { waitUntil: "networkidle" });
      await page.getByText(/যাচাই হয়েছে|verified/i).waitFor();
      assert.equal(new URL(page.url()).hash, "");
      await page.unroute("**/api/v1/auth/email/verify");

      // Sign up & log in a fresh citizen in alpha office
      const run = randomUUID().slice(0, 8);
      const email = `f-r29-${run}@synthetic.test`;
      const pwd = `Pass#${randomBytes(6).toString("hex")}`;
      const reg = await fetch(`${apiBase}/auth/signup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          password: pwd,
          displayName: "Phase1 Citizen",
          nameBn: "ফেজ ১ নাগরিক",
          nameEn: "Phase1 Citizen",
          dateOfBirth: "1995-01-01",
          addressBn: "বেলাব গ্রাম, আলফা ইউনিয়ন",
          addressEn: "Belabo Village, Alpha Union",
        }),
      });
      assert.equal(reg.status, 201, await reg.text());

      await page.goto(`${origin}/login`, { waitUntil: "networkidle" });
      await page.locator('input[name="login-account-type"][value="citizen"]').click();
      await page.getByLabel("Email or mobile number", { exact: true }).fill(email);
      await page.getByLabel("Password", { exact: true }).fill(pwd);
      await page.locator(".login-form").getByRole("button", { name: "Sign in", exact: true }).click();
      await page.getByRole("button", { name: "Sign out", exact: true }).waitFor();

      // Fetch citizenId for F6 key scoping verification
      const citInfo = await page.evaluate(async () => {
        const r = await fetch("/api/v1/citizens", { credentials: "include" });
        return r.json();
      });
      const cid = citInfo.items[0].id as string;

      // Seed citizen-scoped offline draft for svc 45 BEFORE opening ServiceFlow (F6 + F7)
      await page.evaluate(
        ({ cId }) => {
          localStorage.setItem(`astra.draft.${cId}.45`, JSON.stringify({ address_source: "present", language_bn: true, language_en: false }));
        },
        { cId: cid },
      );

      // Open Service 45 from dashboard grid
      await page.locator('[data-testid="citizen-service-grid"] .svc-card[data-service="45"]').click();
      await page.getByRole("button", { name: "Proceed to apply →", exact: true }).click();

      // Complete inline profile card if present (e.g. ward missing)
      const pc = page.locator(".du-profile-completion");
      if (await pc.isVisible().catch(() => false)) {
        const w = page.locator("#pc-geo-ward");
        if (await w.count()) {
          const first = await w.locator("option").nth(1).getAttribute("value");
          if (first) await w.selectOption(first);
        }
        await page.getByRole("button", { name: "Save and continue to the form", exact: true }).click();
        await pc.waitFor({ state: "detached" });
      }

      await page.getByTestId("restore-offline-draft-btn").waitFor();

      // F7: Wait briefly and confirm autosave did NOT clobber the un-restored draft
      await page.waitForTimeout(300);
      const unClobbered = await page.evaluate(({ cId }) => localStorage.getItem(`astra.draft.${cId}.45`), { cId: cid });
      assert.ok(unClobbered && unClobbered.includes('"present"'), "F7: autosave must not clobber un-restored draft");

      // Click Restore and verify address_source select restored to "present"
      await page.getByTestId("restore-offline-draft-btn").click();
      assert.equal(await page.locator('[data-field-path="address_source"]').inputValue(), "present");

      // F8: Fill service 45 form, proceed to Step 3, simulate failed transition -> draft badge + Retry button (NO green medallion!)
      await fillApplicationForm(page, demoPayloads[45]);
      await page.getByRole("button", { name: "Next: fees and delivery", exact: true }).click();
      await throughFees(page);

      let interceptSubmit = true;
      await page.route("**/api/v1/applications/*/transition", async (route) => {
        if (interceptSubmit && route.request().method() === "POST") {
          interceptSubmit = false;
          await route.fulfill({
            status: 422,
            contentType: "application/json",
            body: JSON.stringify({ error: { code: "SIMULATED_SUBMIT_FAIL", message: "Simulated submit failure for F8 test." } }),
          });
          return;
        }
        await route.continue();
      });

      await page.getByRole("button", { name: "Submit application", exact: true }).click();
      await page.getByTestId("ax-submit-retry-badge").waitFor();
      await page.getByTestId("ax-retry-submit-btn").waitFor();
      assert.equal(await page.locator(".ax-done-medallion").count(), 0, "F8: failed submit must NOT show green success medallion");

      await page.screenshot({ path: path.join(proofsDir, "f8-submit-retry-1440.png"), fullPage: true });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.getByTestId("ax-retry-submit-btn").scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(proofsDir, "f8-submit-retry-390.png"), fullPage: false });
      await page.setViewportSize({ width: 1440, height: 900 });

      // Retry inline -> succeeds & shows green medallion
      await page.getByTestId("ax-retry-submit-btn").click();
      await page.locator(".ax-done-medallion").waitFor();
      assert.equal(await page.getByTestId("ax-submit-retry-badge").count(), 0);
      await page.unroute("**/api/v1/applications/*/transition");

      // F2 signed-in: /payments/return?applicationId=<uuid> clears to / (never stays at /login)
      await page.goto(`${origin}/payments/return?applicationId=${sampleAppId}`, { waitUntil: "networkidle" });
      assert.notEqual(new URL(page.url()).pathname, "/login");

      // F5 & F10 checks
      assert.equal(fs.readFileSync(path.resolve("apps/web/src/PublicShell.tsx"), "utf8").includes("replace(/\\s+/g"), true);
      assert.equal(fs.readFileSync(path.resolve("apps/web/src/AsyncPanel.tsx"), "utf8").includes('"astra:navigate"'), true);

      await ctx.close();
    } finally {
      await browser.close();
    }
  },
);
