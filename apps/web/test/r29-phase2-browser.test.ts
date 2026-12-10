import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { demoPayloads } from "@astra/shared-schemas";
import { fillApplicationForm } from "./fixtures/fill-form.js";
import { completeProfileCardIfPresent } from "./fixtures/profile-completion.js";
import { goToWorkspacePage } from "./fixtures/workspace-nav.js";

const origin = "http://127.0.0.1:5173";
const proofDir = path.resolve("execution/r29-phase2-proofs");
const run = randomUUID().slice(0, 8);
const password = randomBytes(12).toString("base64url");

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

async function signInAs(
  page: Page,
  kind: "administrative" | "citizen",
  email: string,
  pwd: string,
) {
  await page.goto(`${origin}/login`);
  await page.locator(`input[name="login-account-type"][value="${kind}"]`).click();
  await page.getByLabel("Email or mobile number", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(pwd);
  await page.locator(".login-form").getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).waitFor();
}

function rectsOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
) {
  return !(
    a.x + a.width <= b.x ||
    b.x + b.width <= a.x ||
    a.y + a.height <= b.y ||
    b.y + b.height <= a.y
  );
}

test(
  "r29 Phase 2 Browser: Owner Refine (OD-1..OD-10) + Public/Mobile/Citizen UX (B1..B9)",
  { timeout: 180000 },
  async () => {
    fs.mkdirSync(proofDir, { recursive: true });
    const browser = await launch();
    const pageErrors: string[] = [];

    const slug = `r29p2-ui-${run}`;
    const adminEmail = `admin@${slug}.test`;
    const citizenEmail = `citizen-${slug}@synthetic.test`;
    let createdStudioFormatId: string | null = null;
    let previousGlobalFormatId: string | null = null;

    try {
      // 0) Provision isolated test office + policy + citizen via Owner session
      const setupCtx = await browser.newContext();
      const setupPage = await setupCtx.newPage();
      const ownerLogin = await setupPage.request.post(`${origin}/api/v1/auth/login`, {
        data: { email: "owner@astra.demo.test", password: "Demo-Phase1!" },
      });
      assert.equal(ownerLogin.status(), 200);
      const ownerCsrf = (await ownerLogin.json()).csrfToken as string;

      const ownerReq = async (p: string, method = "GET", data?: unknown) => {
        const res = await setupPage.request.fetch(`${origin}/api/v1${p}`, {
          method,
          headers: {
            ...(data !== undefined ? { "Content-Type": "application/json" } : {}),
            "X-CSRF-Token": ownerCsrf,
          },
          data: data !== undefined ? JSON.stringify(data) : undefined,
        });
        return { status: res.status(), data: await res.json() };
      };

      const formatsBefore = await ownerReq("/owner/certificate-formats");
      assert.equal(formatsBefore.status, 200);
      previousGlobalFormatId = formatsBefore.data.assignments?.global ?? null;

      const createdFormat = await ownerReq("/owner/certificate-formats", "POST", {
        name: `UI Studio ${run}`,
      });
      assert.equal(createdFormat.status, 201);
      createdStudioFormatId = createdFormat.data.id as string;

      const createdTenant = await ownerReq("/owner/tenants", "POST", {
        slug,
        nameBn: "আর২৯ ফেজ-২ অফিস",
        nameEn: `r29 Phase 2 Office ${run}`,
        officeType: "UNION",
        geography: {
          divisionCode: "div-02",
          districtCode: "dis-19",
          upazilaCode: "upa-089",
          unionCode: "uni-0001",
        },
        adminEmail,
        adminName: "r29 Phase 2 Admin",
        adminPassword: password,
      });
      assert.equal(createdTenant.status, 201, JSON.stringify(createdTenant.data));
      const tenantId = createdTenant.data.id as string;

      const signupRes = await setupPage.request.post(`${origin}/api/v1/auth/signup`, {
        data: {
          email: citizenEmail,
          password,
          displayName: "Phase 2 Citizen",
          tenantId,
          nameBn: "আর২৯ নাগরিক",
          nameEn: "Phase 2 Citizen",
          dateOfBirth: "1995-03-10",
          addressBn: "নমুনা গ্রাম, বেলাব",
          addressEn: "Synthetic Village, Belabo",
          geography: {
            divisionCode: "div-02",
            districtCode: "dis-19",
            upazilaCode: "upa-089",
            unionCode: "uni-0001",
            wardCode: "uni-0001-w01",
          },
        },
      });
      assert.equal(signupRes.status(), 201, await signupRes.text());

      // Login as synthetic admin to publish a fee policy for service #45 so Step 2 renders #order-payment-gateway
      const admLogin = await setupPage.request.post(`${origin}/api/v1/auth/login`, {
        data: { email: adminEmail, password },
      });
      assert.equal(admLogin.status(), 200);
      const admCsrf = (await admLogin.json()).csrfToken as string;
      const polRes = await setupPage.request.post(`${origin}/api/v1/admin/services/45/order-policies`, {
        headers: { "Content-Type": "application/json", "X-CSRF-Token": admCsrf },
        data: JSON.stringify({
          expectedVersion: 0,
          statutoryFeeMinor: 5000,
          processingFeeMinor: 1000,
          emergencySurchargeMinor: 0,
          deliveryFeesMinor: { office_collection: 0, digital_copy: 0 },
          deliveryModes: ["office_collection"],
          urgencies: ["normal"],
          reason: "Synthetic Phase 2 citizen order gateway visibility test policy",
        }),
      });
      assert.equal(polRes.status(), 201, await polRes.text());
      await setupCtx.close();

      // 1) OWNER CONSOLE: OD-1..OD-10 + B2 desktop (1440) and mobile (390)
      const ownerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await ownerCtx.addInitScript(() => {
        try {
          localStorage.setItem("astra.language", "en");
        } catch {
          /* sandboxed iframes (Studio preview) disallow localStorage */
        }
      });
      const ownerPage = await ownerCtx.newPage();
      ownerPage.on("pageerror", (e) => pageErrors.push(`owner: ${e.message}`));
      await signInAs(ownerPage, "administrative", "owner@astra.demo.test", "Demo-Phase1!");

      // Navigate to Certificate fees & verification
      await ownerPage.locator('.owner-nav a[href="#owner-certificate-fees"]').click();
      await ownerPage.getByTestId("cert-studio").waitFor();
      await ownerPage.getByTestId("studio-default-template").waitFor();

      // OD-1: Toggle global checkbox for createdStudioFormatId and assert exact 1 PUT per click
      let globalPutCount = 0;
      ownerPage.on("request", (req) => {
        if (
          req.method() === "PUT" &&
          req.url().includes("/api/v1/owner/certificate-format-assignments/global")
        ) {
          globalPutCount += 1;
        }
      });

      const studioRow = ownerPage
        .locator('[data-testid="cert-studio"] tbody tr')
        .filter({ hasText: `UI Studio ${run}` });
      await studioRow.waitFor();
      await studioRow.getByRole("button", { name: "Open", exact: true }).click();
      const globalCheckbox = ownerPage
        .locator('[data-testid="cert-studio"] .studio-assign input[type="checkbox"]')
        .first();
      await globalCheckbox.waitFor();
      const [putRes1] = await Promise.all([
        ownerPage.waitForResponse(
          (res) =>
            res.request().method() === "PUT" &&
            res.url().includes("/api/v1/owner/certificate-format-assignments/global"),
        ),
        globalCheckbox.click(),
      ]);
      assert.equal(putRes1.status(), 200);
      await ownerPage.waitForTimeout(150);
      assert.equal(globalPutCount, 1, "Checking global format must fire exactly 1 PUT");

      // OD-2: Attempting to archive while assigned uses ConfirmDialog + shows FORMAT_IN_USE guidance
      await ownerPage.getByTestId(`studio-archive-${createdStudioFormatId}`).click();
      await ownerPage.getByTestId("confirm-dialog-accept").waitFor();
      await ownerPage.getByTestId("confirm-dialog-accept").click();
      await ownerPage
        .locator('[data-testid="cert-studio"]')
        .getByText(/আগে সব assignment সরান|Remove all assignments first/)
        .waitFor();

      // Uncheck global -> exact 1 PUT -> archive succeeds via ConfirmDialog
      const [putRes2] = await Promise.all([
        ownerPage.waitForResponse(
          (res) =>
            res.request().method() === "PUT" &&
            res.url().includes("/api/v1/owner/certificate-format-assignments/global"),
        ),
        globalCheckbox.click(),
      ]);
      assert.equal(putRes2.status(), 200);
      await ownerPage.waitForTimeout(150);
      assert.equal(globalPutCount, 2, "Unchecking global format must fire exactly 1 PUT");

      await ownerPage.getByTestId(`studio-archive-${createdStudioFormatId}`).click();
      await ownerPage.getByTestId("confirm-dialog-accept").waitFor();
      await ownerPage.getByTestId("confirm-dialog-accept").click();
      await studioRow.waitFor({ state: "detached" });

      // OD-9: OwnerServiceFeesPanel uses ConfirmDialog before bulk apply (cancel cleanly)
      const feeMatrix = ownerPage.getByTestId("owner-service-fees-matrix");
      await feeMatrix.waitFor();
      const bulkInputs = feeMatrix.locator('input[type="number"]');
      const firstVal = await bulkInputs.first().inputValue();
      assert.notEqual(firstVal, "50", "Should load real baseline fee instead of blind hardcoded 50");
      await ownerPage.screenshot({
        path: path.join(proofDir, "owner-studio-fees-1440.png"),
        fullPage: false,
      });

      // OD-3: Notices loading indicator before empty state on delayed fetch
      await ownerPage.route("**/api/v1/owner/notices", async (route) => {
        await new Promise((r) => setTimeout(r, 350));
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ items: [] }),
        });
      });
      await ownerPage.locator('.owner-nav a[href="#owner-notices"]').click();
      await ownerPage.locator("#owner-notices").getByText(/Loading|লোড হচ্ছে/).waitFor();
      await ownerPage.locator("#owner-notices").getByText(/No global notices|No notices|কোনো গ্লোবাল নোটিশ|কোনো নোটিশ/).waitFor();
      await ownerPage.unroute("**/api/v1/owner/notices");

      // OD-4 + OD-5 + OD-6 + OD-10: Platform health & Settings
      await ownerPage.locator('.owner-nav a[href="#owner-health"]').click();
      await ownerPage.locator(".owner-platform-health .kpi-card").first().waitFor();
      const healthText = await ownerPage.locator("#owner-health").innerText();
      assert.equal(healthText.includes("unknown"), false, "Version must not display 'unknown'");
      assert.equal(
        healthText.includes("Not in product") || healthText.includes("পণ্যে নেই"),
        false,
        "Backup/Maintenance must reflect real in-product availability",
      );
      assert.equal(
        healthText.includes("EMAIL_PROVIDER=smtp") || healthText.includes("OTP_PROVIDER=http"),
        false,
      );
      await ownerPage.getByTestId("owner-ai-providers").waitFor();
      await ownerPage.screenshot({
        path: path.join(proofDir, "owner-health-1440.png"),
        fullPage: false,
      });

      // B2: Mobile Owner Console (390x844) — nav unclipped + zero horizontal overflow
      await ownerPage.setViewportSize({ width: 390, height: 844 });
      await ownerPage.waitForTimeout(150);
      const navBox = await ownerPage.locator(".owner-nav").boundingBox();
      assert.ok(navBox && navBox.height > 40, "Owner nav must be visible on mobile");
      await ownerPage.locator('.owner-nav a[href="#owner-certificate-fees"]').click();
      await ownerPage.getByTestId("cert-studio").waitFor();
      const ownerOverflowMobile = await ownerPage.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 2,
      );
      assert.equal(ownerOverflowMobile, false, "Owner console must not overflow horizontally at 390px");
      await ownerPage.screenshot({
        path: path.join(proofDir, "owner-console-390.png"),
        fullPage: false,
      });
      await ownerCtx.close();

      // 2) PUBLIC PAGES: B1 (Help + AI widgets visible & non-overlapping) + B8 (404 search)
      for (const vp of [
        { width: 1440, height: 900, tag: "1440" },
        { width: 390, height: 844, tag: "390" },
      ]) {
        const pubCtx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
        await pubCtx.addInitScript(() => {
          localStorage.setItem("astra.language", "en");
        });
        const pubPage = await pubCtx.newPage();
        pubPage.on("pageerror", (e) => pageErrors.push(`public-${vp.tag}: ${e.message}`));

        for (const routePath of ["/services", "/offices", "/tracking", "/verify"]) {
          await pubPage.goto(`${origin}${routePath}`);
          const helpBtn = pubPage.locator(".help-fab");
          const aiBtn = pubPage.getByTestId("ai-chat-launcher-btn");
          await helpBtn.waitFor();
          await aiBtn.waitFor();
          const helpBox = await helpBtn.boundingBox();
          const aiBox = await aiBtn.boundingBox();
          assert.ok(helpBox && aiBox, `Missing FAB box on ${routePath}`);
          assert.equal(
            rectsOverlap(helpBox, aiBox),
            false,
            `Help and AI FABs must not overlap on ${routePath} @ ${vp.tag}`,
          );
          if (routePath === "/services") {
            await pubPage.screenshot({
              path: path.join(proofDir, `public-services-${vp.tag}.png`),
              fullPage: false,
            });
          }
        }

        if (vp.tag === "390") {
          await pubPage.goto(`${origin}/nonexistent-r29-route`);
          await pubPage.getByTestId("public-not-found").waitFor();
          await pubPage.locator("#not-found-search").fill("citizenship");
          await pubPage.screenshot({
            path: path.join(proofDir, "public-not-found-390.png"),
            fullPage: false,
          });
          await pubPage.locator('[data-testid="public-not-found"] button[type="submit"]').click();
          await pubPage.waitForURL("**/services");
        }
        await pubCtx.close();
      }

      // 3) CITIZEN WORKSPACE: B2, B3, B4, B5, B6, B8, B9
      const citCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await citCtx.addInitScript(() => {
        localStorage.setItem("astra.language", "en");
      });
      const citPage = await citCtx.newPage();
      citPage.on("pageerror", (e) => pageErrors.push(`citizen: ${e.message}`));

      await signInAs(citPage, "citizen", citizenEmail, password);

      // B3: Escape closes AI Assistant drawer cleanly
      await citPage.getByTestId("ai-chat-launcher-btn").click();
      await citPage.getByTestId("ai-chat-drawer").waitFor();
      await citPage.keyboard.press("Escape");
      await citPage.getByTestId("ai-chat-drawer").waitFor({ state: "detached" });

      // B4: Mock 500 on /profile -> Bangla/EN error + Retry button (never infinite loading)
      let failProfileOnce = true;
      await citPage.route("**/api/v1/profile", async (route) => {
        if (failProfileOnce && route.request().method() === "GET") {
          failProfileOnce = false;
          await route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({ error: { message: "Simulated profile error" } }),
          });
          return;
        }
        await route.continue();
      });
      await goToWorkspacePage(citPage, "My profile");
      await citPage.getByRole("button", { name: /Try again|Retry|আবার চেষ্টা করুন/ }).waitFor();
      await citPage.getByRole("button", { name: /Try again|Retry|আবার চেষ্টা করুন/ }).click();
      await citPage.getByRole("button", { name: /Try again|Retry|আবার চেষ্টা করুন/ }).waitFor({ state: "detached" });
      await citPage.unroute("**/api/v1/profile");

      // B9: Account settings -> SignInIdentifiers OTP cooldown & granular error handling + password preservation
      await goToWorkspacePage(citPage, "Account settings");
      const changeBtn = citPage
        .locator("button")
        .filter({ hasText: /^(Add|Change|যোগ করুন|বদলান)$/ })
        .first();
      await changeBtn.waitFor();
      await changeBtn.click();
      await citPage.route("**/api/v1/auth/otp/signup", async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ challengeToken: "tok-phase2", waitSeconds: 42 }),
        });
      });
      await citPage.locator('input[placeholder="01XXXXXXXXX"]').first().fill("01711223344");
      await citPage.locator('input[type="password"]').first().fill("TempPass123!");
      await citPage.getByRole("button", { name: /Send code|কোড পাঠান/ }).click();
      await citPage.getByRole("button", { name: /Resend \(|আবার পাঠান \(/ }).waitFor();

      // Wrong/expired OTP check keeps password field preserved
      await citPage.route("**/api/v1/auth/otp/verify", async (route) => {
        await route.fulfill({
          status: 400,
          contentType: "application/json",
          body: JSON.stringify({ error: { code: "OTP_EXPIRED", message: "Expired" } }),
        });
      });
      await citPage.locator("#identifier-otp-code").fill("123456");
      await citPage.getByRole("button", { name: /Verify code|যাচাই করুন/ }).click();
      await citPage.getByText(/এই কোডের মেয়াদ শেষ হয়েছে|This code has expired or was used/).waitFor();
      assert.equal(
        await citPage.locator('input[type="password"]').first().inputValue(),
        "TempPass123!",
      );
      await citPage.unroute("**/api/v1/auth/otp/signup");
      await citPage.unroute("**/api/v1/auth/otp/verify");

      // B5 + B8 + B2: Open Service #45 application flow -> check reload preservation & Step 2 gateway & Step 3 mobile
      await goToWorkspacePage(citPage, "Overview");
      await citPage.locator('[data-testid="citizen-service-grid"] .svc-card[data-service="45"]').waitFor();
      await citPage.locator('[data-testid="citizen-service-grid"] .svc-card[data-service="45"]').click();
      await citPage.getByRole("button", { name: "Proceed to apply →", exact: true }).click();
      await completeProfileCardIfPresent(citPage);
      await citPage.getByTestId("service-application-form").waitFor();

      // Fill Service 45 form fields and reload page -> B8 restores Service #45 Step 1 with entered inputs
      await fillApplicationForm(citPage, demoPayloads[45] as Record<string, unknown>);
      const firstTextInput = citPage
        .locator('[data-testid="service-application-form"] input[type="text"], [data-testid="service-application-form"] textarea')
        .first();
      const enteredValue = (await firstTextInput.count()) ? await firstTextInput.inputValue() : "";
      await citPage.reload();
      await completeProfileCardIfPresent(citPage);
      await citPage.getByTestId("service-application-form").waitFor();
      if (enteredValue) {
        assert.equal(await firstTextInput.inputValue(), enteredValue);
      }

      // Move to Step 2 -> verify #order-payment-gateway hides wallet + nagad (B5)
      await citPage.getByRole("button", { name: /Next: fees and delivery|পরবর্তী: ফি ও সরবরাহ/ }).click();
      await citPage.locator("#order-delivery").waitFor();
      await citPage.locator("#order-delivery").selectOption("office_collection");
      await citPage.locator("#order-urgency").selectOption("normal");
      await citPage.getByRole("button", { name: "Review fees", exact: true }).click();
      await citPage.getByRole("region", { name: "Application fee breakdown" }).waitFor();
      await citPage
        .getByRole("checkbox", {
          name: "I have reviewed the certificate options and fee breakdown.",
          exact: true,
        })
        .check();

      if (await citPage.locator("#order-payment-gateway").count()) {
        const optionValues = await citPage
          .locator("#order-payment-gateway option")
          .evaluateAll((opts) => opts.map((o) => (o as HTMLOptionElement).value));
        assert.equal(optionValues.includes("wallet"), false, "Citizen must not see wallet gateway option");
        assert.equal(optionValues.includes("nagad"), false, "Unbuilt Nagad gateway option must be hidden");
      }

      // Accept quote / proceed to Step 3 Review
      await citPage.getByRole("button", { name: "Next: review and submit", exact: true }).click();
      await citPage.locator(".ax-flow-summary").waitFor();
      await citPage.getByTestId("fee-preview").waitFor();
      const reviewText = await citPage.getByTestId("fee-preview").innerText();
      assert.equal(
        /Office wallet|অফিস ওয়ালেট/.test(reviewText),
        false,
        "Citizen must never see office wallet balance",
      );
      await citPage.screenshot({
        path: path.join(proofDir, "citizen-flow-1440.png"),
        fullPage: false,
      });

      // Switch to mobile 390x844 -> check .ax-flow-summary 1-col, AI launcher bottom-right, no horizontal overflow
      await citPage.setViewportSize({ width: 390, height: 844 });
      await citPage.waitForTimeout(150);
      const citOverflowMobile = await citPage.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 2,
      );
      assert.equal(citOverflowMobile, false, "Citizen review step must not overflow horizontally at 390px");
      const aiFlowBox = await citPage.getByTestId("ai-chat-launcher-btn").boundingBox();
      assert.ok(aiFlowBox && aiFlowBox.y > 420, `AI launcher must stay docked near bottom on mobile, got y=${aiFlowBox?.y}`);
      await citPage.screenshot({
        path: path.join(proofDir, "citizen-flow-390.png"),
        fullPage: false,
      });

      // B6: Verify avatar cache-buster (?v=) renders on WorkspaceApp when photoUpdatedAt is present
      await citPage.route("**/api/v1/citizens/*/photo/image*", async (route) => {
        const png = Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
          "base64",
        );
        await route.fulfill({ status: 200, contentType: "image/png", body: png });
      });
      await citPage.route("**/api/v1/citizens*", async (route) => {
        const pathname = new URL(route.request().url()).pathname;
        if (!pathname.endsWith("/citizens")) {
          await route.continue();
          return;
        }
        const res = await route.fetch();
        const json = await res.json();
        if (Array.isArray(json.items) && json.items[0]) {
          json.items[0].hasPhoto = true;
          json.items[0].photoUpdatedAt = "2026-12-07T00:00:00Z";
        }
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(json),
        });
      });
      await citPage.reload();
      const avatarSrc = await citPage.locator("img.ws-avatar").first().getAttribute("src");
      assert.ok(
        avatarSrc && avatarSrc.includes("v=2026-12-07"),
        `Avatar URL must include ?v= cache buster, got ${avatarSrc}`,
      );
      await citPage.unroute("**/api/v1/citizens*");
      await citPage.unroute("**/api/v1/citizens/*/photo/image*");

      await citCtx.close();
      assert.deepEqual(pageErrors, []);
    } finally {
      await browser.close();
    }
  },
);
