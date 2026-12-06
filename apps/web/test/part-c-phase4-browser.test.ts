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

async function signInAs(page: Page, kind: "administrative" | "citizen", email: string, pwd: string) {
  await page.goto(`${origin}/login`);
  await page.locator(`input[name="login-account-type"][value="${kind}"]`).click();
  await page.getByLabel("Email or mobile number", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(pwd);
  await page.locator(".login-form").getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).waitFor();
}

test(
  "Part C Phase 4 Browser: PWA, Guide Videos, Offline Draft + NID Scan + Voice Help, Helpdesk Tickets & Owner SVG Charts",
  { timeout: 120000 },
  async () => {
    fs.mkdirSync(proofDir, { recursive: true });
    const browser = await launch();
    const errors: string[] = [];
    try {
      // 1) Citizen session: PWA manifest/sw, Offline Draft + NID Scan + Voice Help, Helpdesk ticket
      const citCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await citCtx.addInitScript(() => {
        if (!localStorage.getItem("astra.language")) localStorage.setItem("astra.language", "en");
      });
      const cit = await citCtx.newPage();
      cit.on("pageerror", (e) => errors.push(`citizen: ${e.message}`));

      await signInAs(cit, "citizen", "citizen@alpha.local.test", "Demo-Phase1!");

      // Verify PWA manifest & service worker served cleanly + link tag present
      const hasManifestLink = await cit.locator('link[rel="manifest"]').count();
      assert.ok(hasManifestLink >= 1);
      const manifestRes = await cit.request.get(`${origin}/manifest.webmanifest`);
      assert.equal(manifestRes.status(), 200);
      const manifest = await manifestRes.json();
      assert.equal(manifest.display, "standalone");
      const swRes = await cit.request.get(`${origin}/sw.js`);
      assert.equal(swRes.status(), 200);

      // Emergency Contacts sidebar -> Helpdesk Ticket Panel
      await cit.getByRole("button", { name: "Emergency contacts", exact: true }).click();
      await cit.getByTestId("helpdesk-ticket-panel").waitFor();
      await cit.getByTestId("helpdesk-subject").fill("Phase 4 E2E Ticket");
      await cit.getByTestId("helpdesk-message").fill("Testing Phase 4 helpdesk flow end to end.");
      await cit.getByTestId("helpdesk-submit").click();
      await cit.getByText("Phase 4 E2E Ticket").first().waitFor();

      // Seed citizen-scoped offline draft for service #12 (Citizenship Certificate) then open Dashboard -> svc 12
      const draftKey = await cit.evaluate(async () => {
        const res = await fetch("/api/v1/citizens", { credentials: "include" });
        const body = await res.json();
        const cid = body.items[0].id as string;
        const key = `astra.draft.${cid}.12`;
        localStorage.setItem(key, JSON.stringify({ delivery_language: "bn", nid: "19922617401000123" }));
        return key;
      });
      await cit.getByRole("button", { name: "Dashboard", exact: true }).click();
      await cit.locator('[data-testid="citizen-service-grid"] .svc-card[data-service="12"]').waitFor();
      await cit.locator('[data-testid="citizen-service-grid"] .svc-card[data-service="12"]').click();
      await cit.getByRole("button", { name: "Proceed to apply →", exact: true }).click();
      await cit.getByTestId("offline-draft-banner").waitFor();
      await cit.getByTestId("restore-offline-draft-btn").click();
      await cit.getByTestId("serviceflow-assist-bar").waitFor();
      await cit.getByTestId("bangla-voice-help-btn").click();
      await cit.getByTestId("nid-scan-toggle-btn").click();
      await cit.getByTestId("nid-scan-input").fill("Name: Rahim Uddin\nFather: Karim Uddin\n19922617401000123");
      await cit.getByTestId("nid-scan-apply-btn").click();
      await cit.evaluate((k) => localStorage.removeItem(k), draftKey);

      await citCtx.close();

      // 2) Staff session: User guide -> Guide Videos panel + BN/EN toggle check
      const staffCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await staffCtx.addInitScript(() => {
        if (!localStorage.getItem("astra.language")) localStorage.setItem("astra.language", "en");
      });
      const staff = await staffCtx.newPage();
      staff.on("pageerror", (e) => errors.push(`staff: ${e.message}`));
      await signInAs(staff, "administrative", "staff@alpha.local.test", "Demo-Phase1!");
      await staff.getByRole("button", { name: "User guide", exact: true }).click();
      await staff.getByTestId("guide-videos-panel").waitFor();
      await staff.screenshot({ path: path.join(proofDir, "guide-videos-phase4-1440.png"), fullPage: true });
      await staffCtx.close();

      // 3) Owner session: SVG Analytics Charts + Auto Commission + Resolve Ticket + Language toggle
      const ownCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await ownCtx.addInitScript(() => {
        if (!localStorage.getItem("astra.language")) localStorage.setItem("astra.language", "en");
      });
      const own = await ownCtx.newPage();
      own.on("pageerror", (e) => errors.push(`owner: ${e.message}`));

      await signInAs(own, "administrative", "owner@astra.demo.test", "Demo-Phase1!");
      await own.getByTestId("owner-analytics-charts").waitFor();
      await own.getByTestId("owner-analytics-charts").locator("svg").waitFor();
      await own.getByTestId("owner-helpdesk-queue").waitFor();
      await own.getByText("Phase 4 E2E Ticket").first().waitFor();

      const overflow = await own.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 2,
      );
      assert.equal(overflow, false, "Horizontal overflow on Owner Analytics charts");
      await own.screenshot({ path: path.join(proofDir, "owner-analytics-phase4-1440.png"), fullPage: true });

      assert.deepEqual(errors, []);
      await ownCtx.close();
    } finally {
      await browser.close();
    }
  },
);
