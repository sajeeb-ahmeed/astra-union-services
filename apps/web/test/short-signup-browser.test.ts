/**
 * REG-UX Phase 1 — one-screen citizen signup in a real browser (design note §6.2/§6.3).
 *
 * Replaces the Phase 2c wizard walk (area → office → details → OTP): the account is
 * created from three typed fields on one screen, the citizen signs in with the
 * mobile number, and errors land at their field. Home-office model (30 Nov 2026):
 * registration never asks for an office — there is no office picker on the form;
 * the citizen's office is the union in their permanent address.
 * The timed walkthrough's numbers are written to execution/reg-ux-walkthrough.json.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { chromium, type Browser } from "playwright";
import { readOtpCode } from "./fixtures/otp-outbox.js";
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
  "REG-UX 1: one screen, three typed fields — no office choice, the account signs in with its mobile",
  { timeout: 120000 },
  async () => {
    const browser = await browserInstance();
    const unique = Date.now();
    const mobile = `016${String(unique).slice(-8)}`;
    const password = randomBytes(12).toString("base64url"); // generated per run
    try {
      fs.mkdirSync("execution/screenshots", { recursive: true });
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.addInitScript(() => localStorage.setItem("astra.language", "en"));
      const started = Date.now();
      // Home-office model: no office is asked for or shown at registration —
      // the office resolves from the permanent address in the profile.
      await page.goto(`${origin}/register`);
      await page.locator("#signup-name").waitFor();
      assert.equal(await page.locator(".du-signup-office").count(), 0, "no office picker at registration");
      assert.equal(await page.locator("#signup-geo-division").count(), 0, "no cascade up front");
      const typed = page.locator(".du-short-signup input:not([type=file])");
      assert.equal(await typed.count(), 4, "name, mobile, password and the optional email");
      assert.equal(await page.locator(".du-short-signup input[required]").count(), 3, "three required fields");
      await page.screenshot({ path: "execution/screenshots/reg-ux-signup-mobile.png", fullPage: true });

      // A malformed mobile is refused by the API and shown at the mobile field, focused.
      await page.locator("#signup-name").fill("Short Browser Citizen");
      await page.locator("#signup-mobile").fill("12345");
      await page.locator("#signup-password").fill(password);
      await page.getByRole("button", { name: "Create account", exact: true }).click();
      await page.locator("#signup-mobile-error").getByText(/11-digit/).waitFor();
      assert.equal(await page.locator("#signup-mobile").getAttribute("aria-invalid"), "true");
      assert.equal(await page.evaluate(() => document.activeElement?.id), "signup-mobile");
      assert.equal(await page.locator("#signup-name").inputValue(), "Short Browser Citizen", "typed values are kept");

      await page.locator("#signup-mobile").fill(mobile);
      await page.locator("#signup-password").fill(password);
      await page.getByRole("button", { name: "Create account", exact: true }).click();
      // S-001: a mobile-only signup lands on the verification panel, not
      // straight into the workspace — prove the number with the code sent
      // to the handset, then the citizen is signed straight in.
      await page.locator("#signup-verify-title").waitFor();
      const sentAt = Date.now();
      await page.getByRole("button", { name: "Send code", exact: true }).click();
      await page
        .locator("#signup-verify-code")
        .fill(await readOtpCode(mobile.slice(-8), sentAt));
      await page
        .getByRole("button", { name: "Verify and sign in", exact: true })
        .click();
      // PORTAL-B: no second form — the new citizen lands signed in, in their workspace.
      await page.getByRole("button", { name: "Sign out", exact: true }).waitFor();
      assert.equal(new URL(page.url()).pathname, "/");
      const seconds = (Date.now() - started) / 1000;
      fs.writeFileSync(
        "execution/reg-ux-walkthrough.json",
        JSON.stringify(
          { flow: "one-screen signup (automated)", screens: 1, requiredTypedFields: 3, secondsToAccount: Number(seconds.toFixed(1)) },
          null,
          2,
        ),
      );
      assert.ok(seconds < 60, `account created in ${seconds}s`);

      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);

      // PORTAL-B: signing back in needs no "sign in with" choice — the mobile
      // goes into the default email-or-mobile field (here with Bengali digits
      // and a +88 prefix, as people type it).
      await page.getByRole("button", { name: "Sign out", exact: true }).click();
      await page.goto(`${origin}/login`);
      assert.equal(await page.locator("#login-identifier-type").inputValue(), "email");
      const bengali = mobile.replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[Number(d)]);
      await page.locator('input[name="login-account-type"][value="citizen"]').click();
      await page.getByLabel("Email or mobile number", { exact: true }).fill(`+88 ${bengali}`);
      await page.getByLabel("Password", { exact: true }).fill(password);
      await page.locator(".login-form").getByRole("button", { name: "Sign in", exact: true }).click();
      await page.getByRole("button", { name: "Sign out", exact: true }).waitFor();
      await page.getByRole("button", { name: "Sign out", exact: true }).click();

      // The same mobile again: refused at the mobile field, with a sign-in button there.
      await page.goto(`${origin}/register`);
      await page.locator("#signup-name").waitFor();
      await page.locator("#signup-name").fill("Second Person");
      await page.locator("#signup-mobile").fill(mobile);
      await page.locator("#signup-password").fill(password);
      await page.getByRole("button", { name: "Create account", exact: true }).click();
      const taken = page.locator("#signup-mobile-error");
      await taken.getByText(/already has an account/).waitFor();
      await taken.getByRole("button", { name: "Sign in", exact: true }).waitFor();
      assert.equal(await page.locator("#signup-password").inputValue(), "", "the password is cleared after a refusal");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
      assert.deepEqual(errors, []);

      const desktop = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      await desktop.addInitScript(() => localStorage.setItem("astra.language", "bn"));
      await desktop.goto(`${origin}/register`);
      await desktop.locator("#signup-name").waitFor();
      assert.equal(await desktop.locator(".du-signup-office").count(), 0, "no office picker at registration (desktop)");
      await desktop.screenshot({ path: "execution/screenshots/reg-ux-signup-desktop.png", fullPage: true });
    } finally {
      await browser.close();
    }
  },
);
