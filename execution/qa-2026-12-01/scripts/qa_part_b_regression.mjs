import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const repoDir = "C:\\Users\\USER\\.gemini\\antigravity\\scratch\\astra-union-services";
const require = createRequire(path.join(repoDir, "package.json"));
const { chromium } = require("playwright");

const outDir = "C:\\Users\\USER\\.gemini\\antigravity\\brain\\0d80a5f4-cdbc-4cc0-9163-540a83cf9d4f\\scratch\\qa_proof";
fs.mkdirSync(outDir, { recursive: true });
const origin = "http://127.0.0.1:5173";

function execPath() {
  const local = path.join(process.env.LOCALAPPDATA || "", "ms-playwright");
  if (!fs.existsSync(local)) return undefined;
  return fs
    .readdirSync(local)
    .filter((n) => /^chromium-/.test(n))
    .sort()
    .reverse()
    .map((n) => path.join(local, n, "chrome-win64", "chrome.exe"))
    .find((f) => fs.existsSync(f));
}

const results = { partA_screens: [], partB1: {}, partB2: [], partB3: {}, partB4: {} };

const browser = await chromium.launch({ headless: true, executablePath: execPath() });
try {
  // === 1. Part A Screenshots ===
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.addInitScript(() => localStorage.setItem("astra.language", "bn"));
    await page.goto(`${origin}/register/employeer`, { waitUntil: "networkidle" });
    await page.locator("#emp-account-type").waitFor();
    await page.screenshot({ path: path.join(outDir, "A1_employeer_1440.png"), fullPage: false });
    results.partA_screens.push("A1_employeer_1440.png");

    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: path.join(outDir, "A1_employeer_390.png"), fullPage: false });
    results.partA_screens.push("A1_employeer_390.png");

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${origin}/register/union`, { waitUntil: "networkidle" });
    await page.locator("#u-district").waitFor();
    await page.screenshot({ path: path.join(outDir, "A2_union_step1_1440.png"), fullPage: false });

    await page.getByRole("tab", { name: /২\. প্রশাসনিক তথ্য/ }).click();
    await page.locator("#uc-name-bn").waitFor();
    await page.screenshot({ path: path.join(outDir, "A2_union_step2_1440.png"), fullPage: false });

    await page.getByRole("tab", { name: /৩\. সেবা সমূহ এবং সেবা খরচ/ }).click();
    await page.locator("#u-master-services").check();
    await page.screenshot({ path: path.join(outDir, "A2_union_step3_1440.png"), fullPage: false });

    await page.getByRole("tab", { name: /৪\. ব্যাংক তথ্য/ }).click();
    await page.locator("#ub-ref").waitFor();
    await page.screenshot({ path: path.join(outDir, "A2_union_step4_1440.png"), fullPage: false });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("tab", { name: /১\. ইউনিয়নের তথ্য/ }).click();
    await page.screenshot({ path: path.join(outDir, "A2_union_wizard_390.png"), fullPage: false });
    await page.close();
  }

  // === 2. Part B2: Owner Overview 12 deep-link cards ===
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.addInitScript(() => localStorage.setItem("astra.language", "en"));
    await page.goto(`${origin}/login`, { waitUntil: "networkidle" });
    await page.getByLabel("Email or mobile number", { exact: true }).fill("owner@astra.demo.test");
    await page.getByLabel("Password", { exact: true }).fill("Demo-Phase1!");
    await page.locator(".login-form").getByRole("button", { name: "Sign in", exact: true }).click();
    await page.locator('[data-testid="owner-quick-onboard"]').waitFor({ timeout: 20000 });
    await page.screenshot({ path: path.join(outDir, "B2_owner_overview_1440.png"), fullPage: false });

    const cardSpecs = [
      { id: "onboard", selector: ".owner-onboarding" },
      { id: "inclusion", selector: ".owner-inclusion" },
      { id: "recharges", selector: ".owner-recharges" },
      { id: "office-detail", selector: ".owner-office-detail" },
      { id: "office-users", selector: ".owner-office-users" },
      { id: "backup", selector: ".owner-backup" },
      { id: "point-prices", selector: ".owner-point-prices" },
      { id: "branding", selector: ".owner-branding" },
      { id: "support-contact", selector: ".owner-support-contact" },
      { id: "witness-types", selector: ".owner-witness-types" },
      { id: "gateway-status", selector: ".owner-gateway-status" },
      { id: "public-purge", selector: ".owner-public-data-purge" },
    ];
    for (const c of cardSpecs) {
      await page.locator('.owner-nav a[href="#owner-overview"]').click();
      const card = page.locator(`[data-testid="owner-quick-${c.id}"]`);
      await card.waitFor();
      await card.click();
      await page.locator(c.selector).first().waitFor({ state: "visible", timeout: 4000 }).catch(() => {});
      const count = await page.locator(c.selector).count();
      const visible = count > 0 ? await page.locator(c.selector).first().isVisible() : false;
      results.partB2.push({ id: c.id, selector: c.selector, found: count > 0, visible });
    }
    await page.close();
  }

  // === 3. Part B1, B3, B4: Citizen Login, 11-Sidebar, 5-Tab Profile, CRUD + Pagination, G-P2 Prefill ===
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.addInitScript(() => localStorage.setItem("astra.language", "bn"));
    await page.goto(`${origin}/login`, { waitUntil: "networkidle" });
    await page.locator('.login-form input').first().fill("citizen@alpha.local.test");
    await page.locator('#password').fill("Demo-Phase1!");
    await page.locator('.login-form button[type="submit"]').click();
    await page.locator('[data-testid="citizen-service-grid"]').waitFor({ timeout: 20000 });

    // B3 Dashboard & B4 CSS checks
    const gridCount = await page.locator('[data-testid="citizen-service-grid"] .svc-card').count();
    const helplinesCount = await page.locator('.cd-helplines li, .cd-emergency-item, .cd-right li, aside + * li, main a[href^="tel:"], main .cd-helpline, .cd-aside strong').count();
    const logoutStyles = await page.locator('[data-page="logout"]').evaluate((el) => {
      const s = getComputedStyle(el);
      return { bg: s.backgroundColor, color: s.color, visible: el.offsetHeight > 0 };
    });
    results.partB4.logout = logoutStyles;
    results.partB3.dashboardServicesCount = gridCount;
    results.partB3.helplineItemsCount = await page.evaluate(() => {
      const txt = document.body.innerText;
      return ["999", "109", "333", "16263", "৯৯৯", "১০৯", "৩৩৩", "১৬২৬৩"].filter((n) => txt.includes(n)).length;
    });
    await page.screenshot({ path: path.join(outDir, "B3_citizen_dashboard_1440.png"), fullPage: false });

    // Check 10 sidebar nav destinations (Logout tested at end)
    const navItems = [
      { key: "account", sel: 'aside [data-page="profile"]' },
      { key: "changePassword", sel: 'aside [data-page="security"]' },
      { key: "bioDataPrint", sel: 'aside [data-page="prints"]' },
      { key: "bioDataList", sel: 'aside [data-page="bioDataList"]' },
      { key: "holding-information", sel: 'aside [data-page="holding-information"]' },
      { key: "notification", sel: 'aside [data-page="notifications"]' },
      { key: "application", sel: 'aside [data-page="applications"]' },
      { key: "add-application", sel: 'aside button:has-text("আবেদন যোগ করুন")' },
      { key: "emergency", sel: 'aside [data-page="emergency"]' },
      { key: "dashboard", sel: 'aside [data-page="home"]' },
    ];
    results.partB3.sidebarChecks = [];
    for (const item of navItems) {
      const targetBtn = page.locator(item.sel).first();
      const count = await targetBtn.count();
      if (count > 0) {
        await targetBtn.click();
        await page.waitForTimeout(350);
      }
      const hText = await page.locator("main h1, main h2").first().textContent().catch(() => "");
      results.partB3.sidebarChecks.push({ key: item.key, clicked: count > 0, heading: hText?.trim() ?? "" });
    }

    // Open Profile (প্রোফাইল ব্যবস্থাপনা)
    await page.locator('aside [data-page="profile"]').click();
    await page.locator(".cp-tabs").waitFor();

    // B4 tab-strip overflow-y / scrollbar check
    const tabClipCheck = await page.locator(".cp-tabs").evaluate((el) => ({
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      overflowY: getComputedStyle(el).overflowY,
    }));
    results.partB4.tabStrip = tabClipCheck;

    // Tab 1 + Modal
    await page.screenshot({ path: path.join(outDir, "B3_tab1_general_1440.png"), fullPage: false });
    await page.locator('[data-testid="edit-general-btn"]').click();
    await page.locator('[role="dialog"]').waitFor();
    const roChecks = await page.evaluate(() => ({
      phoneReadOnly: (document.getElementById("gen-phone-ro"))?.hasAttribute("readonly") ?? false,
      nidReadOnly: (document.getElementById("gen-nid-ro"))?.hasAttribute("readonly") ?? false,
    }));
    results.partB3.tab1ReadonlyInputs = roChecks;
    await page.screenshot({ path: path.join(outDir, "B3_modal1_general_1440.png"), fullPage: false });
    await page.locator('[role="dialog"] button:has-text("বাতিল")').click();

    // Tab 2: Present Address + G-P2 save
    await page.locator('[data-testid="profile-tab-present"]').click();
    await page.locator('[data-testid="edit-present-btn"]').click();
    await page.locator('[role="dialog"]').waitFor();
    await page.locator("#present-post-office").fill("Savar Bazar");
    await page.locator("#present-post-code").fill("1340");
    await page.locator("#present-road-bn").fill("সাভার মডেল গ্রাম, সড়ক ২");
    await page.locator("#present-road-en").fill("Savar Model Village, Road 2");
    await page.screenshot({ path: path.join(outDir, "B3_modal2_present_1440.png"), fullPage: false });
    const [patchProfileResp] = await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/v1/profile") && r.request().method() === "PATCH"),
      page.locator('[role="dialog"] button[type="submit"]').click(),
    ]);
    results.partB1.profilePatchStatus = patchProfileResp.status();
    results.partB1.profilePatchBody = await patchProfileResp.json().catch(() => null);
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(outDir, "B1_profile_tab2_saved_1440.png"), fullPage: false });

    // Tab 3: Permanent Address (readonly + change request)
    await page.locator('[data-testid="profile-tab-permanent"]').click();
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(outDir, "B3_tab3_permanent_1440.png"), fullPage: false });
    await page.locator('[data-testid="request-permanent-change-btn"]').click();
    await page.waitForTimeout(400);
    const permSelects = page.locator("main .geography-fields select");
    for (let idx = 0; idx < (await permSelects.count()); idx++) {
      const sel = permSelects.nth(idx);
      await sel.locator("option:not([value=''])").first().waitFor({ state: "attached", timeout: 3000 }).catch(() => {});
      await sel.selectOption({ index: 1 }).catch(() => {});
    }
    const permTextInputs = page.locator("main form input:not([readonly])");
    for (let idx = 0; idx < (await permTextInputs.count()); idx++) {
      const id = (await permTextInputs.nth(idx).getAttribute("id")) || "";
      if (/post.*code/i.test(id)) await permTextInputs.nth(idx).fill("1340");
      else if (/post/i.test(id)) await permTextInputs.nth(idx).fill("Savar");
      else await permTextInputs.nth(idx).fill("নতুন ঠিকানা পাড়া");
    }
    await page.screenshot({ path: path.join(outDir, "B3_permanent_change_page_1440.png"), fullPage: false });
    const permSubmitBtn = page.locator('[data-testid="permanent-address-change-page"] form button[type="submit"]').first();
    if (await permSubmitBtn.count()) {
      const [reqResp] = await Promise.all([
        page.waitForResponse((r) => r.url().includes("/permanent-address-requests") && r.request().method() === "POST"),
        permSubmitBtn.click(),
      ]);
      results.partB3.permanentChangeStatus = reqResp.status();
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(outDir, "B3_permanent_change_submitted_1440.png"), fullPage: false });
    }

    // Back to Profile -> Tab 4 Education CRUD
    await page.locator('aside [data-page="profile"]').click();
    await page.locator('[data-testid="profile-tab-education"]').click();
    await page.waitForTimeout(250);
    await page.locator('[data-testid="add-education-btn"]').click();
    await page.locator('[role="dialog"]').waitFor();
    await page.locator("#edu-exam").fill("HSC");
    await page.locator("#edu-board").fill("Dhaka Board");
    await page.locator("#edu-year").fill("2019");
    await page.locator("#edu-reg").fill("9001122");
    await page.locator("#edu-roll").fill("102233");
    await page.locator("#edu-result").fill("GPA 5.00");
    await page.screenshot({ path: path.join(outDir, "B3_modal4_education_1440.png"), fullPage: false });
    const [eduAdd] = await Promise.all([
      page.waitForResponse((r) => r.url().includes("/educations") && r.request().method() === "POST"),
      page.locator('[role="dialog"] button[type="submit"]').click(),
    ]);
    results.partB3.educationAddStatus = eduAdd.status();
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(outDir, "B3_tab4_education_1440.png"), fullPage: false });
    const eduEditBtn = page.locator('table button:has-text("সম্পাদনা")').first();
    if (await eduEditBtn.count()) {
      await eduEditBtn.click();
      await page.locator('[role="dialog"]').waitFor();
      await page.locator("#edu-result").fill("GPA 5.00 (Edited)");
      const [eduPatch] = await Promise.all([
        page.waitForResponse((r) => r.url().includes("/educations/") && r.request().method() === "PATCH"),
        page.locator('[role="dialog"] button[type="submit"]').click(),
      ]);
      results.partB3.educationEditStatus = eduPatch.status();
      await page.waitForTimeout(200);
    }
    const eduDelBtn = page.locator('table button:has-text("মুছুন")').first();
    if (await eduDelBtn.count()) {
      const [eduDel] = await Promise.all([
        page.waitForResponse((r) => r.url().includes("/educations/") && r.request().method() === "DELETE"),
        eduDelBtn.click(),
      ]);
      results.partB3.educationDeleteStatus = eduDel.status();
    }

    // Tab 5 Work History CRUD + Pagination (add 11 rows since pageSize=10 -> verify page 2!)
    await page.locator('[data-testid="profile-tab-work"]').click();
    await page.waitForTimeout(250);
    results.partB3.workAdded = 0;
    for (let k = 1; k <= 11; k++) {
      await page.locator('[data-testid="add-work-btn"]').click();
      await page.locator('[role="dialog"]').waitFor();
      await page.locator("#work-org").fill(`QA Org #${k}`);
      await page.locator("#work-designation").fill(`Officer #${k}`);
      await page.locator("#work-joining").fill("2022-01-15");
      await page.locator("#work-status").fill("চলমান");
      if (k === 1) await page.screenshot({ path: path.join(outDir, "B3_modal5_work_1440.png"), fullPage: false });
      const [wAdd] = await Promise.all([
        page.waitForResponse((r) => r.url().includes("/work-history") && r.request().method() === "POST"),
        page.locator('[role="dialog"] button[type="submit"]').click(),
      ]);
      if (wAdd.status() === 201) results.partB3.workAdded++;
      await page.waitForTimeout(80);
    }
    await page.screenshot({ path: path.join(outDir, "B3_tab5_work_1440.png"), fullPage: false });
    const nextPg = page.locator('.cp-pager-btns button:has-text("পরবর্তী")').first();
    results.partB3.workPaginationNextEnabled = (await nextPg.count()) > 0 && (await nextPg.isEnabled());
    if (results.partB3.workPaginationNextEnabled) {
      await nextPg.click();
      await page.waitForTimeout(200);
      results.partB3.workPage2Rows = await page.locator("table tbody tr").count();
    }
    const workEditBtn = page.locator('table button:has-text("সম্পাদনা")').first();
    if (await workEditBtn.count()) {
      await workEditBtn.click();
      await page.locator('[role="dialog"]').waitFor();
      await page.locator("#work-status").fill("প্রাক্তন (Edited)");
      const [wPatch] = await Promise.all([
        page.waitForResponse((r) => r.url().includes("/work-history/") && r.request().method() === "PATCH"),
        page.locator('[role="dialog"] button[type="submit"]').click(),
      ]);
      results.partB3.workEditStatus = wPatch.status();
      await page.waitForTimeout(150);
    }
    let delSafety = 0;
    while (delSafety++ < 15 && (await page.locator('table button:has-text("মুছুন")').count())) {
      await Promise.all([
        page.waitForResponse((r) => r.url().includes("/work-history/") && r.request().method() === "DELETE"),
        page.locator('table button:has-text("মুছুন")').first().click(),
      ]).catch(() => {});
      await page.waitForTimeout(100);
      if (await page.locator("table tbody tr td[colspan]").count()) break;
    }

    // B1 Prefill screenshots on services 36, 41, 42
    results.partB1.services = {};
    for (const sno of [36, 41, 42]) {
      await page.locator('aside [data-page="home"]').click();
      await page.locator(`[data-testid="citizen-service-grid"] .svc-card[data-service="${sno}"]`).click();
      await page.locator('[role="dialog"] button:has-text("আবেদন করুন"), button:has-text("আবেদন শুরু")').first().click().catch(() => {});
      await page.waitForTimeout(600);
      const addrTab = page.locator('[role="tab"]').filter({ hasText: /ঠিকানা|Address/i }).first();
      if (await addrTab.count()) await addrTab.click().catch(() => {});
      await page.waitForTimeout(300);
      const prefilled = await page.evaluate(() => {
        const getSuf = (s) => document.querySelector(`[id$="-${s}"]`)?.value ?? null;
        return {
          business_village: getSuf("business_village"),
          business_village_bn: getSuf("business_village_bn"),
          business_village_en: getSuf("business_village_en"),
          post_office_id: getSuf("post_office_id"),
          business_post_code: getSuf("business_post_code"),
        };
      });
      results.partB1.services[sno] = prefilled;
      await page.screenshot({ path: path.join(outDir, `B1_svc${sno}_prefill_1440.png`), fullPage: false });
      const backBtn = page.getByRole("button", { name: /বাতিল করে ড্যাশবোর্ডে ফিরুন/ });
      if (await backBtn.count()) await backBtn.click();
    }

    // Finally click Logout sidebar item (11th item)
    await page.locator('[data-page="logout"]').click();
    await page.waitForTimeout(400);
    results.partB3.sidebarChecks.push({ key: "logout", clicked: true, url: page.url() });
    await page.close();
  }
} finally {
  await browser.close();
}

fs.writeFileSync(path.join(outDir, "part_b_results.json"), JSON.stringify(results, null, 2));
console.log("PART B COMPLETE:", JSON.stringify(results, null, 2));
