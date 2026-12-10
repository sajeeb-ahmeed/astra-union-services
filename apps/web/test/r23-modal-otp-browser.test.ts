import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { readOtpCode } from "./fixtures/otp-outbox.js";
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

async function assertModalScrollableAndFits(page: Page, modalSel: string, bodySel: string | null) {
  const stats = await page.evaluate(
    ({ modalSel, bodySel }) => {
      const modal = document.querySelector(modalSel) as HTMLElement | null;
      if (!modal) return { found: false };
      const cs = getComputedStyle(modal);
      const rect = modal.getBoundingClientRect();
      const body = bodySel ? (document.querySelector(bodySel) as HTMLElement | null) : null;
      const bodyCs = body ? getComputedStyle(body) : null;
      if (body && body.scrollHeight > body.clientHeight) {
        body.scrollTop = body.scrollHeight;
      }
      const afterRect = modal.getBoundingClientRect();
      return {
        found: true,
        display: cs.display,
        flexDirection: cs.flexDirection,
        height: rect.height,
        top: afterRect.top,
        bottom: afterRect.bottom,
        viewportHeight: window.innerHeight,
        bodyOverflowY: bodyCs?.overflowY ?? cs.overflowY,
      };
    },
    { modalSel, bodySel },
  );
  assert.equal(stats.found, true, `Modal ${modalSel} not found`);
  assert.equal(stats.display, "flex", `${modalSel} display must be flex`);
  assert.equal(stats.flexDirection, "column", `${modalSel} flex-direction must be column`);
  assert.ok(
    (stats.bottom ?? 9999) <= (stats.viewportHeight ?? 640) + 2,
    `${modalSel} overflows viewport bottom (${stats.bottom} > ${stats.viewportHeight})`,
  );
  assert.ok(
    stats.bodyOverflowY === "auto" || stats.bodyOverflowY === "scroll",
    `Modal body must scroll (got ${stats.bodyOverflowY})`,
  );
}

test(
  "R23 Interaction QA: modal scroll fixes on mobile 390x640 + OTP-first citizen signup (both paths & invalid OTP)",
  { timeout: 150000 },
  async () => {
    fs.mkdirSync(proofDir, { recursive: true });
    const browser = await launch();
    const errors: string[] = [];

    try {
      // 1) OTP-FIRST Registration QA — Path A: mobile-only + invalid OTP check (creates fresh isolated citizen)
      const mCtx = await browser.newContext({ viewport: { width: 390, height: 640 } });
      await mCtx.addInitScript(() => {
        if (!localStorage.getItem("astra.language")) localStorage.setItem("astra.language", "en");
      });
      const cit = await mCtx.newPage();
      cit.on("pageerror", (e) => errors.push(`mobile-otp: ${e.message}`));

      let signupPosts = 0;
      cit.on("request", (req) => {
        if (req.url().endsWith("/api/v1/auth/signup") && req.method() === "POST") signupPosts++;
      });

      const unique = Date.now();
      const mobOnly = `017${String(unique).slice(-8)}`;
      const pwdOnly = randomBytes(10).toString("base64url");
      await cit.goto(`${origin}/register`);
      await cit.locator("#signup-name").fill("R23 Fresh Citizen");
      await cit.locator("#signup-mobile").fill(mobOnly);
      await cit.locator("#signup-password").fill(pwdOnly);
      const sentAt1 = Date.now();
      await cit.getByRole("button", { name: "Create account", exact: true }).click();
      await cit.locator("#signup-verify-title").waitFor();
      assert.equal(signupPosts, 0, "Account must NOT be created before OTP verification");

      // Wrong code fails honestly & creates ZERO account
      const realCode1 = await readOtpCode(mobOnly.slice(-8), sentAt1);
      const badCode1 = realCode1 === "000000" ? "111111" : "000000";
      await cit.locator("#signup-verify-code").fill(badCode1);
      await cit.getByRole("button", { name: "Verify and create account", exact: true }).click();
      await cit.getByTestId("signup-otp-error").waitFor();
      assert.equal(signupPosts, 0, "Account must NOT be created on failed OTP");
      await cit.screenshot({ path: path.join(proofDir, "r23-otp-first-error-390.png") });

      // Valid code verifies & creates account
      await cit.locator("#signup-verify-code").fill(realCode1);
      await cit.screenshot({ path: path.join(proofDir, "r23-otp-first-verify-390.png") });
      await cit.getByRole("button", { name: "Verify and create account", exact: true }).click();
      await cit.getByTestId("citizen-service-grid").waitFor();
      assert.equal(signupPosts, 1, "Account created once after valid OTP");

      // 2) Modal Scroll Interaction QA on compact mobile viewport 390x640 using this fresh isolated citizen
      // Dashboard modal (.cd-modal)
      await cit.locator('[data-testid="citizen-service-grid"] .svc-card[data-service="12"]').click();
      await cit.locator(".cd-modal").waitFor();
      await assertModalScrollableAndFits(cit, ".cd-modal", ".cd-modal-body");
      await cit.screenshot({ path: path.join(proofDir, "r23-dashboard-modal-390.png") });
      await cit.locator(".cd-modal-foot").getByRole("button", { name: "Cancel", exact: true }).click();

      // Citizen 5-Tab Profile Modals (.cp-modal) — scroll each body to bottom & verify save
      await goToWorkspacePage(cit, "My profile");
      const profile = cit.getByTestId("citizen-prottoyon-profile");
      await profile.waitFor();

      async function fillIfEmpty(selector: string, val: string) {
        const el = cit.locator(selector);
        if ((await el.count()) > 0 && !(await el.inputValue()).trim()) await el.fill(val);
      }
      async function selectFirstNonEmptyIfEmpty(selector: string) {
        const el = cit.locator(selector);
        if ((await el.count()) > 0 && !(await el.inputValue()).trim()) {
          const opts = await el.locator("option[value]:not([value=''])").all();
          if (opts.length > 0) {
            const v = await opts[0].getAttribute("value");
            if (v) await el.selectOption(v);
          }
        }
      }

      // Tab 1 General edit modal: ensure required fields, scroll to bottom & save
      await profile.getByTestId("edit-general-btn").click();
      await cit.locator(".cp-modal").waitFor();
      await fillIfEmpty("#gen-name-bn", "মোঃ আরিফ হোসেন");
      await fillIfEmpty("#gen-name-en", "Md. Arif Hossain");
      await fillIfEmpty("#gen-dob", "1992-05-14");
      await fillIfEmpty("#gen-father-bn", "আব্দুল করিম");
      await fillIfEmpty("#gen-father-en", "Abdul Karim");
      await fillIfEmpty("#gen-mother-bn", "রোকেয়া বেগম");
      await fillIfEmpty("#gen-mother-en", "Rokeya Begum");
      await fillIfEmpty("#gen-birthplace-bn", "নরসিংদী");
      await fillIfEmpty("#gen-birthplace-en", "Narsingdi");
      await selectFirstNonEmptyIfEmpty("#gen-religion");
      await selectFirstNonEmptyIfEmpty("#gen-gender");
      await selectFirstNonEmptyIfEmpty("#gen-blood");
      await assertModalScrollableAndFits(cit, ".cp-modal", ".cp-modal-body");
      await cit.screenshot({ path: path.join(proofDir, "r23-profile-general-modal-390.png") });
      await cit.locator(".cp-modal-foot").getByRole("button", { name: /^Save/ }).click();
      await cit.locator(".cp-modal").waitFor({ state: "detached" });

      // Tab 2 Family & Present address modal: ensure required fields, scroll to bottom & save
      await profile.getByTestId("profile-tab-present").click();
      await profile.getByTestId("edit-present-btn").click();
      await cit.locator(".cp-modal").waitFor();
      await cit.locator("#present-address-type").selectOption("UNION");
      await selectFirstNonEmptyIfEmpty("#present-geo-division");
      await cit.locator("#present-geo-district option[value]:not([value=''])").first().waitFor({ state: "attached" });
      await selectFirstNonEmptyIfEmpty("#present-geo-district");
      await cit.locator("#present-geo-upazila option[value]:not([value=''])").first().waitFor({ state: "attached" });
      await selectFirstNonEmptyIfEmpty("#present-geo-upazila");
      await cit.locator("#present-geo-union option[value]:not([value=''])").first().waitFor({ state: "attached" });
      await selectFirstNonEmptyIfEmpty("#present-geo-union");
      await cit.locator("#present-geo-ward option[value]:not([value=''])").first().waitFor({ state: "attached" });
      await selectFirstNonEmptyIfEmpty("#present-geo-ward");
      await fillIfEmpty("#present-post-office", "বেলাবো");
      await fillIfEmpty("#present-road-bn", "বেলাবো উত্তর পাড়া, ওয়ার্ড ০২");
      // r36: village (both scripts) is required in the present modal.
      await fillIfEmpty("#present-village-bn", "বেলাবো উত্তর পাড়া");
      await fillIfEmpty("#present-village-en", "Belabo Uttar Para");
      await assertModalScrollableAndFits(cit, ".cp-modal", ".cp-modal-body");
      await cit.screenshot({ path: path.join(proofDir, "r23-profile-present-modal-390.png") });
      await cit.locator(".cp-modal-foot").getByRole("button", { name: /^Save/ }).click();
      await cit.locator(".cp-modal").waitFor({ state: "detached" });

      // Tab 4 Education modal: scroll to bottom & save + confirm dialog scroll
      const eduName = `R23 Scroll Edu ${Date.now().toString().slice(-4)}`;
      await profile.getByTestId("profile-tab-education").click();
      await profile.getByTestId("add-education-btn").click();
      await cit.locator(".cp-modal").waitFor();
      await assertModalScrollableAndFits(cit, ".cp-modal", ".cp-modal-body");
      await cit.locator("#edu-exam").fill(eduName);
      await cit.locator("#edu-board").fill("Dhaka");
      await cit.locator("#edu-year").fill("2016");
      await cit.locator("#edu-result").fill("GPA 5.00");
      await cit.locator(".cp-modal-foot").getByRole("button", { name: /^Save/ }).click();
      await profile.getByText(eduName, { exact: true }).first().waitFor();
      await profile.locator("tr").filter({ hasText: eduName }).first().getByRole("button", { name: "Delete", exact: true }).click();
      async function completeRemainingProfileGaps(p: Page) {
        const me = await (await p.request.get(`${origin}/api/v1/auth/me`)).json();
        const list = await (await p.request.get(`${origin}/api/v1/citizens`)).json();
        const c = list?.items?.[0];
        if (!c?.id || !me?.csrfToken) return;
        const body: Record<string, string> = {};
        if (!c.nameBn) body.nameBn = "আর২৩ নাগরিক";
        if (!c.nameEn) body.nameEn = "R23 Test Citizen";
        if (!c.dateOfBirth) body.dateOfBirth = "1994-04-04";
        if (!c.addressBn) body.addressBn = "বেলাবো গ্রাম, বেলাবো";
        if (!c.addressEn) body.addressEn = "Belabo village, Belabo";
        if (Object.keys(body).length > 0) {
          await p.request.patch(`${origin}/api/v1/citizens/${c.id}/profile`, {
            headers: { "X-CSRF-Token": me.csrfToken },
            data: body,
          });
        }
      }

      await cit.locator('[role="alertdialog"]').waitFor();
      await assertModalScrollableAndFits(cit, '[role="alertdialog"]', null);
      await cit.getByTestId("confirm-dialog-accept").click();

      // Leave this fresh citizen with permanent profile gaps filled so subsequent alpha tests never pick an incomplete record
      await completeRemainingProfileGaps(cit);

      await mCtx.close();

      // 3) OTP-FIRST Registration QA — Path B: email + mobile MUST also go through OTP before account creation!
      const eCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      await eCtx.addInitScript(() => {
        if (!localStorage.getItem("astra.language")) localStorage.setItem("astra.language", "en");
      });
      const ePage = await eCtx.newPage();
      ePage.on("pageerror", (e) => errors.push(`email-otp: ${e.message}`));

      let emailSignupPosts = 0;
      ePage.on("request", (req) => {
        if (req.url().endsWith("/api/v1/auth/signup") && req.method() === "POST") emailSignupPosts++;
      });

      const mobEmail = `018${String(Date.now() + 1).slice(-8)}`;
      const emailAddr = `r23-otp-${unique}@example.test`;
      const pwdEmail = randomBytes(10).toString("base64url");
      await ePage.goto(`${origin}/register`);
      await ePage.locator("#signup-name").fill("R23 Email Mobile");
      await ePage.locator("#signup-mobile").fill(mobEmail);
      await ePage.locator("#signup-password").fill(pwdEmail);
      await ePage.locator("#signup-email").fill(emailAddr);
      const sentAt2 = Date.now();
      await ePage.getByRole("button", { name: "Create account", exact: true }).click();
      await ePage.locator("#signup-verify-title").waitFor();
      assert.equal(emailSignupPosts, 0, "Email+mobile registration must NOT skip OTP");
      const realCode2 = await readOtpCode(mobEmail.slice(-8), sentAt2);
      await ePage.locator("#signup-verify-code").fill(realCode2);
      await ePage.screenshot({ path: path.join(proofDir, "r23-otp-first-email-mobile-390.png") });
      await ePage.getByRole("button", { name: "Verify and create account", exact: true }).click();
      await ePage.getByTestId("citizen-service-grid").waitFor();
      assert.equal(emailSignupPosts, 1);

      const me2 = await (await ePage.request.get(`${origin}/api/v1/auth/me`)).json();
      const list2 = await (await ePage.request.get(`${origin}/api/v1/citizens`)).json();
      const c2 = list2?.items?.[0];
      if (c2?.id && me2?.csrfToken) {
        const body2: Record<string, string> = {};
        if (!c2.nameBn) body2.nameBn = "আর২৩ ইমেইল নাগরিক";
        if (!c2.nameEn) body2.nameEn = "R23 Email Mobile";
        if (!c2.dateOfBirth) body2.dateOfBirth = "1994-04-04";
        if (!c2.addressBn) body2.addressBn = "বেলাবো গ্রাম, বেলাবো";
        if (!c2.addressEn) body2.addressEn = "Belabo village, Belabo";
        if (Object.keys(body2).length > 0) {
          await ePage.request.patch(`${origin}/api/v1/citizens/${c2.id}/profile`, {
            headers: { "X-CSRF-Token": me2.csrfToken },
            data: body2,
          });
        }
      }

      await eCtx.close();

      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);
