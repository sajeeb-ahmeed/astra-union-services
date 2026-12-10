import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { demoPayloads } from "@astra/shared-schemas";
import { fillApplicationForm } from "./fixtures/fill-form.js";
import { completeProfileCardIfPresent } from "./fixtures/profile-completion.js";
import { readOtpCode } from "./fixtures/otp-outbox.js";

const origin = "http://127.0.0.1:5173";
const PNG_1X1_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64",
);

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

async function submitAndIssueService(
  citizen: Page,
  chair: Page,
  chairContext: any,
  serviceNo: number,
  payload: Record<string, unknown>,
) {
  await citizen.goto(origin);
  await citizen.locator(`[data-testid="citizen-service-grid"] .svc-card[data-service="${serviceNo}"]`).waitFor();
  await citizen.locator(`[data-testid="citizen-service-grid"] .svc-card[data-service="${serviceNo}"]`).click();
  await citizen.getByRole("button", { name: "Proceed to apply →", exact: true }).click();
  await completeProfileCardIfPresent(citizen);
  const form = citizen.getByTestId("service-application-form");
  await form.waitFor();
  await fillApplicationForm(citizen, payload);
  await citizen.getByRole("button", { name: "Next: fees and delivery", exact: true }).click();
  const language = citizen.locator("#order-language");
  await language.waitFor({ timeout: 5000 }).catch(async () => {
    const errs = await citizen.locator(".field-error, [role='alert'], .error").allInnerTexts().catch(() => []);
    const h2 = await citizen.locator("h2, .ax-step-card, [aria-current]").allInnerTexts().catch(() => []);
    throw new Error(`#order-language missing on svc ${serviceNo}; url=${citizen.url()}; errs=${JSON.stringify(errs)}; headings=${JSON.stringify(h2)}`);
  });
  if (!(await language.inputValue())) await language.selectOption("bn");
  await citizen.getByRole("button", { name: "Review fees" }).click();
  const accept = citizen.getByLabel("I have reviewed the certificate options and fee breakdown.", { exact: true });
  await accept.waitFor();
  await accept.check();
  await citizen.getByRole("button", { name: "Next: review and submit", exact: true }).click();
  const submitted = citizen.waitForResponse(
    (r) => r.url().includes("/transition") && r.request().method() === "POST",
  );
  await citizen.getByRole("button", { name: "Submit application", exact: true }).click();
  const subRes = await submitted;
  assert.equal(subRes.status(), 200, await subRes.text());
  await citizen.getByText("The application is submitted and waiting for office review.", { exact: true }).waitFor();
  const ref = (await citizen.locator(".ax-refchip").first().innerText()).replace(/\D/g, "");
  assert.match(ref, /^\d{16}$/);

  await chair.goto(`${origin}/#/pending`);
  await chair.reload();
  const card = chair.locator("article.ax-card, tr").filter({ hasText: ref }).first();
  await card.waitFor();
  await card.getByRole("button", { name: "Open", exact: true }).click();
  const walletApproveBtn = chair.getByRole("button", { name: /^Approve, pay .* from the wallet and issue$/ });
  const plainApproveBtn = chair.getByRole("button", { name: "Approve and issue certificate", exact: true });
  await walletApproveBtn.or(plainApproveBtn).first().waitFor();
  const issued = chair.waitForResponse(
    (r) => (r.url().endsWith("/transition") || r.url().endsWith("/approve-and-issue")) && r.request().method() === "POST",
  );
  if (await walletApproveBtn.count()) {
    await walletApproveBtn.click();
    await chair.getByTestId("confirm-certificate-fee").click();
  } else {
    await plainApproveBtn.click();
    const dialog = chair.getByRole("dialog");
    await dialog.waitFor();
    await dialog.getByRole("button", { name: "Confirm approval", exact: true }).click();
  }
  const approveRes = await issued;
  assert.equal(approveRes.status(), 200, await approveRes.text());
  const approveJson = await approveRes.json();
  const cert = approveJson.certificate ?? approveJson;
  const pdfUrl = cert?.pdfUrl ?? (cert?.id ? `/api/v1/certificates/${cert.id}/pdf` : "");
  assert.ok(pdfUrl, "issued certificate must provide pdfUrl");
  await chair.getByRole("link", { name: "Download PDF", exact: true }).first().waitFor();
  const pdf = await chairContext.request.get(`${origin}${pdfUrl}`);
  assert.equal(pdf.status(), 200);
  const bytes = await pdf.body();
  assert.equal(bytes.subarray(0, 4).toString(), "%PDF");
  return { ref, certNumber: cert.number as string, pdfBytes: bytes.length };
}

test("SPARK BUG-1 E2E: fresh /register/union -> Chairman publishes policy for 47 services in UI -> citizen submits svc 41 & 42 -> Chairman approves & PDF opens", { timeout: 180000 }, async () => {
  const browser = await browserInstance();
  const stamp = String(Date.now()).slice(-8);
  const chairMobile = `018${stamp}`;
  const citizenMobile = `019${stamp}`;
  const pass = "Demo-Phase1!";
  try {
    // Choose an uncovered union outside upa-001 by scanning from the end of geo_unions
    const ctxSetup = await browser.newContext();
    const unions = JSON.parse(fs.readFileSync("data/geo/unions.json", "utf8")) as any[];
    const upazilas = JSON.parse(fs.readFileSync("data/geo/upazilas.json", "utf8")) as any[];
    const districts = JSON.parse(fs.readFileSync("data/geo/districts.json", "utf8")) as any[];
    const wards = JSON.parse(fs.readFileSync("data/geo/wards.json", "utf8")) as any[];
    let targetUnion: any = null;
    let targetUpazila: any = null;
    let targetDistrict: any = null;
    let targetWard: any = null;
    for (const candidate of [...unions].reverse()) {
      if (candidate.upazilaCode === "upa-001") continue;
      const upa = upazilas.find((u) => u.code === candidate.upazilaCode);
      const dis = districts.find((d) => d.code === upa?.districtCode);
      const ward = wards.find((w) => w.unionCode === candidate.code);
      if (!upa || !dis || !ward) continue;
      const existing = await (
        await ctxSetup.request.get(
          `${origin}/api/v1/public/employeer/offices?addressType=UNION&divisionCode=${dis.divisionCode}&districtCode=${dis.code}&localBodyCode=${candidate.code}`,
        )
      ).json();
      if ((existing.items ?? []).length === 0) {
        targetUnion = candidate;
        targetUpazila = upa;
        targetDistrict = dis;
        targetWard = ward;
        break;
      }
    }
    assert.ok(targetUnion && targetUpazila && targetDistrict && targetWard, "expected an uncovered union outside upa-001");
    await ctxSetup.close();

    // 1. Create fresh union via public /register/union UI wizard
    const wizardPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await wizardPage.addInitScript(() => localStorage.setItem("astra.language", "bn"));
    await wizardPage.goto(`${origin}/register/union`, { waitUntil: "networkidle" });
    await wizardPage.locator("#u-district").selectOption(targetDistrict.code);
    await wizardPage.locator(`#u-upazila option[value="${targetUpazila.code}"]`).waitFor({ state: "attached" });
    await wizardPage.locator("#u-upazila").selectOption(targetUpazila.code);
    await wizardPage.locator(`#u-union option[value="${targetUnion.code}"]`).waitFor({ state: "attached" });
    await wizardPage.locator("#u-union").selectOption(targetUnion.code);
    await wizardPage.locator("#u-logo").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: PNG_1X1_BYTES });
    await wizardPage.locator("#u-watermark").setInputFiles({ name: "seal.png", mimeType: "image/png", buffer: PNG_1X1_BYTES });

    await wizardPage.getByRole("tab", { name: /২\. প্রশাসনিক তথ্য/ }).click();
    await wizardPage.locator("#uc-name-bn").fill(`চেয়ারম্যান ${stamp}`);
    await wizardPage.locator("#uc-name-en").fill(`Chairman ${stamp}`);
    await wizardPage.locator("#uc-mobile").fill(chairMobile);
    await wizardPage.locator("#uc-email").fill(`chair.${stamp}@union.test`);
    await wizardPage.locator("#uc-nid").fill(`1988123456${stamp.slice(0, 7)}`);
    await wizardPage.locator("#uc-nid-photo").setInputFiles({ name: "nid.png", mimeType: "image/png", buffer: PNG_1X1_BYTES });
    await wizardPage.locator("#uc-photo").setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: PNG_1X1_BYTES });

    await wizardPage.getByRole("tab", { name: /৩\. সেবা সমূহ এবং সেবা খরচ/ }).click();
    await wizardPage.locator("#u-master-services").check();

    await wizardPage.getByRole("tab", { name: /৪\. ব্যাংক তথ্য/ }).click();
    await wizardPage.locator("#ub-method").selectOption("bkash");
    await wizardPage.locator("#ub-recipient").fill(`Chairman ${stamp}`);
    await wizardPage.locator("#ub-email").fill(`accounts.${stamp}@union.test`);
    await wizardPage.locator("#ub-mobile").fill(chairMobile);
    await wizardPage.locator("#ub-acc-name").fill(`Chairman ${stamp}`);
    await wizardPage.locator("#ub-points").fill(chairMobile);

    const otpSentAt = Date.now();
    await wizardPage.getByRole("button", { name: /সম্পূর্ণ করুন/ }).click();
    await wizardPage.locator("#u-otp-code").waitFor();
    const chairCode = await readOtpCode(chairMobile.slice(-8), otpSentAt);
    await wizardPage.locator("#u-otp-code").fill(chairCode);
    await wizardPage.locator("#u-password").fill(pass);
    const createdRes = wizardPage.waitForResponse((r) => r.url().includes("/api/v1/public/union/register") && r.request().method() === "POST");
    await wizardPage.getByRole("button", { name: /নিশ্চিত ও সম্পন্ন করুন/ }).click();
    const createdJson = await (await createdRes).json();
    const tenantId = createdJson.id as string;
    assert.ok(tenantId, "wizard must return created union tenantId");
    await wizardPage.close();

    // Owner verifies union + grants credits + Chairman uploads signature
    const apiCtx = await browser.newContext();
    const ownerLogin = await apiCtx.request.post(`${origin}/api/v1/auth/login`, {
      data: { email: "owner@astra.demo.test", password: pass },
    });
    assert.equal(ownerLogin.status(), 200);
    const ownerCsrf = (await ownerLogin.json()).csrfToken;
    const verifyRes = await apiCtx.request.post(`${origin}/api/v1/owner/tenants/${tenantId}/verification`, {
      headers: { "X-CSRF-Token": ownerCsrf },
      data: { decision: "VERIFIED", note: "SPARK BUG-1 E2E verification" },
    });
    assert.equal(verifyRes.status(), 200, await verifyRes.text());
    const grantRes = await apiCtx.request.post(`${origin}/api/v1/owner/tenants/${tenantId}/points/adjust`, {
      headers: { "X-CSRF-Token": ownerCsrf },
      data: { deltaMinor: 500000, reason: "SPARK BUG-1 E2E credits", requestKey: randomUUID() },
    });
    assert.ok([200, 201].includes(grantRes.status()), await grantRes.text());

    // Register citizen in the fresh wizard union
    const citSentAt = Date.now();
    const citOtpRes = await apiCtx.request.post(`${origin}/api/v1/auth/otp/signup`, { data: { mobile: citizenMobile } });
    assert.equal(citOtpRes.status(), 202);
    const citChallenge = (await citOtpRes.json()).challengeToken;
    const citCode = await readOtpCode(citizenMobile.slice(-8), citSentAt);
    const citVerRes = await apiCtx.request.post(`${origin}/api/v1/auth/otp/verify`, { data: { challengeToken: citChallenge, code: citCode } });
    assert.equal(citVerRes.status(), 200);
    const citSignup = await apiCtx.request.post(`${origin}/api/v1/auth/signup`, {
      data: {
        email: `cit.${stamp}@union.test`,
        password: pass,
        displayName: `Citizen ${stamp}`,
        nameBn: `নাগরিক ${stamp}`,
        nameEn: `Citizen ${stamp}`,
        dateOfBirth: "1995-05-05",
        addressBn: "গ্রাম: টেস্ট, ডাকঘর: টেস্ট",
        addressEn: "Village: Test, Post: Test",
        geography: {
          divisionCode: targetDistrict.divisionCode,
          districtCode: targetDistrict.code,
          upazilaCode: targetUpazila.code,
          unionCode: targetUnion.code,
          wardCode: targetWard.code,
        },
        mobile: citizenMobile,
        otpToken: citChallenge,
      },
    });
    assert.equal(citSignup.status(), 201, await citSignup.text());

    // 2. Verify Chairman (approver) NEVER sees "Application fee policies", while Owner publishes policy in Office Detail UI
    const chairCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await chairCtx.addInitScript(() => localStorage.setItem("astra.language", "en"));
    const chair = await chairCtx.newPage();
    await chair.goto(`${origin}/login`);
    await chair.locator(`input[name="login-account-type"][value="${(/citizen/i.test(String(chairMobile)) ? "citizen" : "administrative")}"]`).click();
    await chair.getByLabel("Email or mobile number", { exact: true }).fill(chairMobile);
    await chair.getByLabel("Password", { exact: true }).fill(pass);
    await chair.locator(".login-form").getByRole("button", { name: "Sign in", exact: true }).click();
    await chair.getByRole("button", { name: "Sign out", exact: true }).waitFor();

    // Upload Chairman signature cleanly over API using logged-in Chairman context
    const meJson = await (await chairCtx.request.get(`${origin}/api/v1/auth/me`)).json();
    const sigRes = await chairCtx.request.put(`${origin}/api/v1/office/certificate-assets/signature`, {
      headers: { "X-CSRF-Token": meJson.csrfToken },
      data: { mimeType: "image/png", base64: PNG_1X1_BYTES.toString("base64"), reason: "Synthetic Chairman signature for BUG-1 E2E" },
    });
    assert.ok([200, 201].includes(sigRes.status()), await sigRes.text());

    const chairFeeNav = chair.getByRole("navigation", { name: "Workspace navigation" }).getByRole("button", { name: "Application fee policies", exact: true });
    assert.equal(await chairFeeNav.count(), 0, "Chairman must NOT see Application fee policies in sidebar");

    // Owner publishes policy for the wizard union via Owner Office Detail UI (BUG-1 + BUG-3 200 notifications)
    const ownerCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await ownerCtx.addInitScript(() => localStorage.setItem("astra.language", "en"));
    const ownerPage = await ownerCtx.newPage();
    const ownerNotifPromise = ownerPage.waitForResponse((r) => r.url().includes("/api/v1/notifications"));
    await ownerPage.goto(`${origin}/login`);
    await ownerPage.locator('input[name="login-account-type"][value="administrative"]').click();
    await ownerPage.getByLabel("Email or mobile number", { exact: true }).fill("owner@astra.demo.test");
    await ownerPage.getByLabel("Password", { exact: true }).fill(pass);
    await ownerPage.locator(".login-form").getByRole("button", { name: "Sign in", exact: true }).click();
    await ownerPage.getByRole("button", { name: "Sign out", exact: true }).waitFor();
    const ownerNotifRes = await ownerNotifPromise;
    assert.equal(ownerNotifRes.status(), 200, "BUG-3: owner GET /notifications must return 200");

    await ownerPage.getByRole("navigation", { name: "Platform management sections" }).getByRole("link", { name: "Offices", exact: true }).click();
    const officeDetailPanel = ownerPage.locator(".owner-office-detail");
    await officeDetailPanel.waitFor();
    await officeDetailPanel.locator("select").first().selectOption(tenantId);
    await officeDetailPanel.locator("#order-policy-service").waitFor();
    assert.equal(await officeDetailPanel.locator("#order-policy-service option").count(), 48, "placeholder + all 47 services in Owner order-policy selector");
    await officeDetailPanel.locator("#order-policy-service").selectOption("2");
    await officeDetailPanel.getByRole("button", { name: "Reload latest policy", exact: true }).waitFor();
    await officeDetailPanel.locator("#order-fee-statutory").fill("0");
    await officeDetailPanel.locator("#order-fee-processing").fill("0");
    await officeDetailPanel.locator("#order-fee-emergency").fill("0");
    await officeDetailPanel.locator("#order-fee-office_collection").fill("0");
    await officeDetailPanel.locator("#order-fee-digital_copy").fill("0");
    await officeDetailPanel.locator("#order-mode-digital_copy").check();
    await officeDetailPanel.locator("#order-urgency-normal").check();
    await officeDetailPanel.locator("#order-policy-reason").fill("Owner published policy via UI");
    const ownerPubRes = ownerPage.waitForResponse((r) => r.url().includes(`/api/v1/owner/tenants/${tenantId}/services/2/order-policies`) && r.request().method() === "POST");
    await officeDetailPanel.getByRole("button", { name: "Publish fee policy version", exact: true }).click();
    assert.equal((await ownerPubRes).status(), 201);
    await officeDetailPanel.getByText("The new fee policy is published.", { exact: false }).first().waitFor();
    await ownerCtx.close();

    // Complete citizen profile core fields for issuance + sign in UI
    const citCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await citCtx.addInitScript(() => localStorage.setItem("astra.language", "en"));
    const citizen = await citCtx.newPage();
    await citizen.goto(`${origin}/login`);
    await citizen.locator('input[name="login-account-type"][value="citizen"]').click();
    await citizen.getByLabel("Email or mobile number", { exact: true }).fill(citizenMobile);
    await citizen.getByLabel("Password", { exact: true }).fill(pass);
    await citizen.locator(".login-form").getByRole("button", { name: "Sign in", exact: true }).click();
    await citizen.getByRole("button", { name: "Sign out", exact: true }).waitFor();
    const citMe = await (await citCtx.request.get(`${origin}/api/v1/auth/me`)).json();
    assert.equal(citMe.tenant?.id, tenantId, "citizen must resolve directly into the wizard-created union");
    const patchRes = await citCtx.request.patch(`${origin}/api/v1/profile`, {
      headers: { "X-CSRF-Token": citMe.csrfToken },
      data: {
        displayName: `Citizen ${stamp}`,
        nameBn: `নাগরিক ${stamp}`,
        citizenNameEn: `Citizen ${stamp}`,
        dateOfBirth: "1995-05-05",
        permanentAddressBn: "গ্রাম: টেস্ট, ডাকঘর: টেস্ট",
        permanentAddressEn: "Village: Test, Post: Test",
        villageBn: "টেস্ট গ্রাম",
        villageEn: "Test Village",
        postOffice: "Test Post",
        postCode: "1340",
      },
    });
    assert.equal(patchRes.status(), 200, await patchRes.text());
    await apiCtx.close();

    // 3 & 4. Citizen submits svc 41 and svc 42 in UI -> Chairman approves & issues -> PDF opens
    const p41 = { ...(demoPayloads as any)[41] };
    delete p41.premises_fee_licence;
    delete p41.premises_fee_vat;
    const res41 = await submitAndIssueService(citizen, chair, chairCtx, 41, p41);
    assert.ok(res41.pdfBytes > 5000);

    const p42 = { ...(demoPayloads as any)[42] };
    delete p42.trade_fee_new;
    const res42 = await submitAndIssueService(citizen, chair, chairCtx, 42, p42);
    assert.ok(res42.pdfBytes > 5000);

    // 5. Part A #9: Trade License (svc 42) renewal flow end-to-end (Chairman Renew -> Submit -> Approve & Issue -> PDF)
    await chair.goto(`${origin}/#/applications`);
    await chair.reload();
    const row42 = chair.locator("article.ax-card, tr").filter({ hasText: res42.ref }).first();
    await row42.waitFor();
    await row42.getByRole("button", { name: "Renew", exact: true }).click();
    await chair.locator("#trade-license-renewal #order-language").waitFor();
    await chair.locator("#trade-license-renewal #order-language").selectOption("bn");
    await chair.locator("#trade-license-renewal").getByRole("button", { name: "Review fees" }).click();
    await chair.locator("#trade-license-renewal").getByLabel("I have reviewed the certificate options and fee breakdown.", { exact: true }).check();
    const renewDraftRes = chair.waitForResponse((r) => r.url().includes("/renew") && r.request().method() === "POST");
    await chair.getByRole("button", { name: "Start trade license renewal", exact: true }).click();
    assert.equal((await renewDraftRes).status(), 201);
    await chair.getByText("This is a renewal application.", { exact: false }).waitFor();
    const renewSubmitRes = chair.waitForResponse((r) => r.url().includes("/transition") && r.request().method() === "POST");
    await chair.getByRole("button", { name: "Submit application", exact: true }).click();
    assert.equal((await renewSubmitRes).status(), 200);
    const walletApproveBtn = chair.getByRole("button", { name: /^Approve, pay .* from the wallet and issue$/ });
    const plainApproveBtn = chair.getByRole("button", { name: "Approve and issue certificate", exact: true });
    await walletApproveBtn.or(plainApproveBtn).first().waitFor();
    const renewIssueRes = chair.waitForResponse(
      (r) => (r.url().endsWith("/transition") || r.url().endsWith("/approve-and-issue")) && r.request().method() === "POST",
    );
    if (await walletApproveBtn.count()) {
      await walletApproveBtn.click();
      await chair.getByTestId("confirm-certificate-fee").click();
    } else {
      await plainApproveBtn.click();
      const confirmModal = chair.getByRole("dialog");
      await confirmModal.waitFor();
      await confirmModal.getByRole("button", { name: "Confirm approval", exact: true }).click();
    }
    const renewIssuedJson = await (await renewIssueRes).json();
    const renewCert = renewIssuedJson.certificate ?? renewIssuedJson;
    assert.ok(renewCert?.pdfUrl, "renewed trade license must yield pdfUrl");
    const renewPdf = await chairCtx.request.get(`${origin}${renewCert.pdfUrl}`);
    assert.equal(renewPdf.status(), 200);
    assert.equal((await renewPdf.body()).subarray(0, 4).toString(), "%PDF");

    await chairCtx.close();
    await citCtx.close();
  } finally {
    await browser.close();
  }
});
