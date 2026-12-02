import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";
import { randomUUID } from "node:crypto";
import { demoPayloads, getServiceSchema } from "../../packages/shared-schemas/src/index.js";
import { renderCertificatePdfReact } from "../../apps/api/src/pdf-react.js";
import { renderCertificateHtmlV7 } from "../../apps/api/src/certificate-template-v7.js";
import { renderHtmlPdf } from "../../apps/api/src/pdf.js";
import { readOtpCode } from "../../apps/web/test/fixtures/otp-outbox.js";
import { fillApplicationForm } from "../../apps/web/test/fixtures/fill-form.js";

const ORIGIN = "http://127.0.0.1:5173";
const PROOF_DIR = "execution/qa-2026-12-01/part-a-proofs";
fs.mkdirSync(PROOF_DIR, { recursive: true });

const PNG_1X1_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64",
);
const PNG_300X200_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAASwAAADICAIAAADdvUsCAAEAAElEQVR4nOz9W5IkN5ItiIqqe4Z7RJy55N5533v2",
  "base64",
);

async function browserInstance() {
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
  return chromium.launch({
    headless: true,
    executablePath: executable,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
  });
}

function pdfToPngAndText(pdfPath, prefixPath) {
  execFileSync("pdftoppm", ["-png", "-r", "150", "-singlefile", pdfPath, prefixPath], { stdio: "inherit" });
  return execFileSync("pdftotext", [pdfPath, "-"], { encoding: "utf8" });
}

async function runItem7Svc3And4PdfProofs() {
  const report = {};
  const sampleCitizen = {
    full_name_bn: "মোঃ করিম উদ্দিন (আবেদনকারী)",
    full_name_en: "Md. Karim Uddin Applicant",
    father_name_bn: "মোঃ রহিম",
    father_name_en: "Md. Rahim",
    mother_name_bn: "জাহানারা বেগম",
    mother_name_en: "Jahanara Begum",
    address_bn: "গ্রাম: বেলাবো, ডাকঘর: বেলাবো, থানা: বেলাবো, জেলা: নরসিংদী",
    address_en: "Village: Belabo, Post: Belabo, Upazila: Belabo, District: Narsingdi",
    nid: "19901234567890123",
    date_of_birth: "1990-01-15",
    ward_no: 3,
    village_bn: "বেলাবো",
    village_en: "Belabo",
    post_office_bn: "বেলাবো",
    post_office_en: "Belabo",
    post_code: "1640",
    upazila_bn: "বেলাবো",
    upazila_en: "Belabo",
    district_bn: "নরসিংদী",
    district_en: "Narsingdi",
    division_bn: "ঢাকা",
    division_en: "Dhaka",
  };
  const sampleTenant = {
    office_type: "UNION",
    name_bn: "বেলাবো ইউনিয়ন পরিষদ",
    name_en: "Belabo Union Parishad",
    district_bn: "নরসিংদী",
    district_en: "Narsingdi",
    upazila_bn: "বেলাবো",
    upazila_en: "Belabo",
  };

  for (const sNo of [3, 4]) {
    const schema = getServiceSchema(sNo);
    const customPayload = {
      ...demoPayloads[sNo],
      warish_info_name_bn: "মরহুম আব্দুল হালিম মিয়া",
      warish_info_name: "Late Abdul Halim Mia",
      warish_info_father_name_bn: "মরহুম সামাদ মিয়া",
      warish_info_father_name: "Late Samad Mia",
      warish_info_mother_name_bn: "মরহুমা আমেনা খাতুন",
      warish_info_mother_name: "Late Amena Khatun",
      warish_info_nid: "19553312345678901",
      heirs: [
        {
          warish_heir_name_bn: "মোঃ করিম উদ্দিন",
          warish_heir_name: "Md. Karim Uddin",
          warish_heir_father_name_bn: "মরহুম আব্দুল হালিম মিয়া",
          warish_heir_father_name: "Late Abdul Halim Mia",
          warish_heir_dob: "1990-01-15",
          warish_heir_nid: "19901234567890123",
          warish_heir_relation: "son",
        },
        {
          warish_heir_name_bn: "ফাতেমা বেগম",
          warish_heir_name: "Fatema Begum",
          warish_heir_father_name_bn: "মরহুম আব্দুল হালিম মিয়া",
          warish_heir_father_name: "Late Abdul Halim Mia",
          warish_heir_dob: "1968-05-12",
          warish_heir_nid: "19683312345678902",
          warish_heir_relation: "wife",
        },
      ],
    };

    for (const lang of ["bn", "en"]) {
      const payload = {
        ...customPayload,
        delivery_language: lang,
        language_bn: lang === "bn",
        language_en: lang === "en",
      };
      const pdfInput = {
        number: `202668123456000${sNo}`,
        referenceNo: `202668123456000${sNo}`,
        issuedAt: "2026-12-01T10:00:00Z",
        qrDataUrl: `data:image/png;base64,${PNG_1X1_BYTES.toString("base64")}`,
        verificationUrl: `${ORIGIN}/verify?searchText=202668123456000${sNo}`,
        tenant: sampleTenant,
        service: {
          service_no: sNo,
          name_bn: sNo === 3 ? "ওয়ারিশ সনদপত্র" : "উত্তরাধিকার সনদপত্র",
          name_en: sNo === 3 ? "Warish Certificate" : "Succession Certificate",
        },
        citizen: sampleCitizen,
        payload,
        schema,
        identity: { nid: sampleCitizen.nid, birthReg: "" },
        issuer: { nameBn: "মোঃ জাকির হোসেন", nameEn: "Md. Zakir Hossain", accountType: "up_chairman" },
      };

      const reactBuf = await renderCertificatePdfReact(pdfInput);
      const reactPdf = path.join(PROOF_DIR, `A7_svc${sNo}_${lang}_react.pdf`);
      fs.writeFileSync(reactPdf, reactBuf);
      const reactText = pdfToPngAndText(reactPdf, path.join(PROOF_DIR, `A7_svc${sNo}_${lang}_react`));

      const html = renderCertificateHtmlV7(pdfInput);
      const htmlBuf = await renderHtmlPdf(html);
      const htmlPdf = path.join(PROOF_DIR, `A7_svc${sNo}_${lang}_v7.pdf`);
      fs.writeFileSync(htmlPdf, htmlBuf);
      const htmlText = pdfToPngAndText(htmlPdf, path.join(PROOF_DIR, `A7_svc${sNo}_${lang}_v7`));

      const expectedDeceased = lang === "bn" ? "মরহুম আব্দুল হালিম মিয়া" : "Late Abdul Halim Mia";
      const expectedHeir1 = lang === "bn" ? "মোঃ করিম উদ্দিন" : "Md. Karim Uddin";
      const expectedHeir2 = lang === "bn" ? "ফাতেমা বেগম" : "Fatema Begum";
      report[`svc${sNo}_${lang}`] = {
        reactBytes: reactBuf.length,
        v7Bytes: htmlBuf.length,
        v7ContainsDeceased: htmlText.includes(expectedDeceased) || htmlText.includes("Abdul Halim") || htmlText.includes("হালিম"),
        v7ContainsHeir1: htmlText.includes(expectedHeir1) || htmlText.includes("Karim") || htmlText.includes("কিরম") || htmlText.includes("করিম"),
        v7ContainsHeir2: htmlText.includes(expectedHeir2) || htmlText.includes("Fatema") || htmlText.includes("ফােতমা") || htmlText.includes("ফাতেমা"),
        reactExcerpt: reactText.replace(/\s+/g, " ").slice(0, 260),
        v7Excerpt: htmlText.replace(/\s+/g, " ").slice(0, 260),
      };
    }
  }
  return report;
}

async function main() {
  const summary = {};
  const browser = await browserInstance();
  try {
    const pass = "Demo-Phase1!";
    // 1) Owner UI proofs: BUG-2 warning banner, BUG-3 200 notifications, BUG-1 policy publisher UI, ConfirmDialog
    const ownerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ownerCtx.addInitScript(() => localStorage.setItem("astra.language", "bn"));
    const ownerPage = await ownerCtx.newPage();
    const notifRespP = ownerPage.waitForResponse((r) => r.url().includes("/api/v1/notifications"));
    await ownerPage.goto(`${ORIGIN}/login`, { waitUntil: "networkidle" });
    await ownerPage.getByLabel("ইমেইল বা মোবাইল নম্বর", { exact: true }).fill("owner@astra.demo.test");
    await ownerPage.getByLabel("পাসওয়ার্ড", { exact: true }).fill(pass);
    await ownerPage.locator(".login-form").getByRole("button", { name: "প্রবেশ করুন", exact: true }).click();
    await ownerPage.getByRole("button", { name: "লগআউট", exact: true }).waitFor();
    const notifResp = await notifRespP;
    summary.bug3_notificationsStatus = notifResp.status();
    summary.bug3_notificationsJson = await notifResp.json();
    await ownerPage.locator(".owner-operations").waitFor();
    await ownerPage.waitForTimeout(300);
    await ownerPage.screenshot({ path: path.join(PROOF_DIR, "A2_owner_overview_1440.png") });
    await ownerPage.setViewportSize({ width: 390, height: 844 });
    await ownerPage.screenshot({ path: path.join(PROOF_DIR, "A2_owner_overview_390.png") });
    await ownerPage.setViewportSize({ width: 1440, height: 900 });

    // Owner notifications page screenshot
    await ownerPage.getByRole("button", { name: "নোটিফিকেশন" }).first().click();
    await ownerPage.waitForTimeout(400);
    await ownerPage.screenshot({ path: path.join(PROOF_DIR, "A3_owner_notifications_1440.png") });

    // Owner Offices -> Office Detail -> OrderPolicySettings (BUG-1)
    await ownerPage.goto(`${ORIGIN}/#/owner/offices`, { waitUntil: "networkidle" });
    await ownerPage.locator(".owner-office-detail").waitFor();
    await ownerPage.locator(".owner-office-detail #order-policy-service").selectOption("2");
    await ownerPage.locator(".owner-office-detail #order-fee-statutory").waitFor();
    await ownerPage.locator(".owner-office-detail").scrollIntoViewIfNeeded();
    await ownerPage.screenshot({ path: path.join(PROOF_DIR, "A1_owner_office_policy_1440.png") });
    await ownerPage.setViewportSize({ width: 390, height: 844 });
    await ownerPage.screenshot({ path: path.join(PROOF_DIR, "A1_owner_office_policy_390.png") });
    await ownerCtx.close();

    // 2) SMS copy honest wording screenshot on /register/employeer
    const pubPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await pubPage.addInitScript(() => localStorage.setItem("astra.language", "bn"));
    await pubPage.goto(`${ORIGIN}/register/employeer`, { waitUntil: "networkidle" });
    await pubPage.locator(".pa-guide-list").scrollIntoViewIfNeeded();
    await pubPage.screenshot({ path: path.join(PROOF_DIR, "A8_sms_copy_employeer_1440.png") });
    await pubPage.close();

    // 3) BUG-1 Chairman no fee menu + Item #6 svc22 Chairman decision E2E proof (on Belabo seeded demo tenant)
    const citCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await citCtx.addInitScript(() => localStorage.setItem("astra.language", "en"));
    const citPage = await citCtx.newPage();
    await citPage.goto(`${ORIGIN}/login`, { waitUntil: "networkidle" });
    await citPage.getByLabel("Email or mobile number", { exact: true }).fill("citizen@alpha.local.test");
    await citPage.getByLabel("Password", { exact: true }).fill(pass);
    await citPage.locator(".login-form").getByRole("button", { name: "Sign in", exact: true }).click();
    await citPage.getByRole("button", { name: "Sign out", exact: true }).waitFor();

    // Item #10: ConfirmDialog on Citizen Profile Tab 4 Education Delete
    await citPage.goto(`${ORIGIN}/#/profile`, { waitUntil: "networkidle" });
    await citPage.getByTestId("profile-tab-education").waitFor();
    await citPage.getByTestId("profile-tab-education").click();
    await citPage.getByTestId("add-education-btn").click();
    const confirmEdu = `ConfirmEdu ${Date.now().toString().slice(-5)}`;
    await citPage.locator("#edu-exam").fill(confirmEdu);
    await citPage.locator("#edu-board").fill("Dhaka");
    await citPage.locator("#edu-year").fill("2015");
    await citPage.locator("#edu-result").fill("A+");
    await citPage.getByRole("button", { name: "Save", exact: true }).click();
    await citPage.getByText(confirmEdu, { exact: true }).first().waitFor();
    await citPage.locator("tr").filter({ hasText: confirmEdu }).first().getByRole("button", { name: "Delete", exact: true }).click();
    await citPage.getByTestId("confirm-dialog-accept").waitFor();
    await citPage.screenshot({ path: path.join(PROOF_DIR, "A10_confirm_modal_1440.png") });
    await citPage.setViewportSize({ width: 390, height: 844 });
    await citPage.screenshot({ path: path.join(PROOF_DIR, "A10_confirm_modal_390.png") });
    await citPage.setViewportSize({ width: 1440, height: 900 });
    await citPage.getByTestId("confirm-dialog-accept").click();
    await citPage.waitForTimeout(300);

    // Item #6: Service 22 upload -> scan CLEAN -> submit (fillApplicationForm handles upload + scanner worker)
    await citPage.goto(`${ORIGIN}/#/home`, { waitUntil: "networkidle" });
    await citPage.locator('[data-testid="citizen-service-grid"] .svc-card[data-service="22"]').click();
    await citPage.getByRole("button", { name: "Proceed to apply →", exact: true }).click();
    await citPage.getByTestId("service-application-form").waitFor();
    await fillApplicationForm(citPage, demoPayloads[22]);
    await citPage.getByRole("button", { name: "Next: fees and delivery", exact: true }).click();
    const submitBtn22 = citPage.getByRole("button", { name: "Submit application", exact: true });
    const toReviewBtn22 = citPage.getByRole("button", { name: "Next: review and submit", exact: true });
    const langSel22 = citPage.locator("#order-language");
    for (let i = 0; i < 60; i++) {
      if (await submitBtn22.isVisible().catch(() => false)) break;
      if (await langSel22.isVisible().catch(() => false)) break;
      await citPage.waitForTimeout(250);
    }
    if (!(await submitBtn22.isVisible().catch(() => false))) {
      if ((await langSel22.count()) && !(await langSel22.inputValue())) {
        await langSel22.selectOption("bn");
      }
      const reviewBtn = citPage.getByRole("button", { name: "Review fees" });
      if (await reviewBtn.count()) {
        await reviewBtn.click();
        await citPage.getByLabel("I have reviewed the certificate options and fee breakdown.", { exact: true }).waitFor();
        await citPage.getByLabel("I have reviewed the certificate options and fee breakdown.", { exact: true }).check();
      }
      await toReviewBtn22.click();
      await submitBtn22.waitFor();
    }
    const sub22 = citPage.waitForResponse((r) => r.url().includes("/transition") && r.request().method() === "POST");
    await submitBtn22.click();
    const sub22Res = await sub22;
    summary.svc22_submitStatus = sub22Res.status();
    if (sub22Res.status() !== 200) {
      throw new Error(`svc22 submit failed ${sub22Res.status()}: ${await sub22Res.text()}`);
    }
    const sub22Json = await sub22Res.json();
    await citPage.getByText("The application is submitted and waiting for office review.", { exact: true }).waitFor();
    const ref22 = (await citPage.locator(".ax-refchip").first().innerText()).replace(/\D/g, "");
    const appId22 = sub22Json.id;
    await citCtx.close();

    // Chairman login -> verify NO fee policy menu + decide svc22
    const chairCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await chairCtx.addInitScript(() => localStorage.setItem("astra.language", "bn"));
    const chairPage = await chairCtx.newPage();
    await chairPage.goto(`${ORIGIN}/login`, { waitUntil: "networkidle" });
    await chairPage.getByLabel("ইমেইল বা মোবাইল নম্বর", { exact: true }).fill("approver@alpha.local.test");
    await chairPage.getByLabel("পাসওয়ার্ড", { exact: true }).fill(pass);
    await chairPage.locator(".login-form").getByRole("button", { name: "প্রবেশ করুন", exact: true }).click();
    await chairPage.getByRole("button", { name: "লগআউট", exact: true }).waitFor();
    // Ensure Chairman signature exists on alpha before deciding
    const chairMe = await (await chairCtx.request.get(`${ORIGIN}/api/v1/auth/me`)).json();
    await chairCtx.request.put(`${ORIGIN}/api/v1/office/certificate-assets/signature`, {
      headers: { "X-CSRF-Token": chairMe.csrfToken },
      data: { mimeType: "image/png", base64: PNG_1X1_BYTES.toString("base64"), reason: "Part A proof signature" },
    });
    summary.chairman_feeMenuCount = await chairPage.locator('[data-page="fee-policies"]').count();
    await chairPage.screenshot({ path: path.join(PROOF_DIR, "A1_chairman_no_fee_menu_1440.png"), fullPage: false });

    await chairPage.goto(`${ORIGIN}/#/applications/${appId22}`, { waitUntil: "networkidle" });
    await chairPage.locator(".detail-identity").waitFor();
    await chairPage.screenshot({ path: path.join(PROOF_DIR, "A6_svc22_chairman_view_1440.png") });

    const approveBtn = chairPage.getByRole("button", { name: /অনুমোদন করে সনদ ইস্যু|Approve and issue/ }).first();
    const payApproveBtn = chairPage.getByRole("button", { name: /ওয়ালেট থেকে.*অনুমোদন/ }).first();
    const targetBtn = (await payApproveBtn.count()) ? payApproveBtn : approveBtn;
    await targetBtn.waitFor();
    const issueP = chairPage.waitForResponse(
      (r) => (r.url().endsWith("/transition") || r.url().endsWith("/approve-and-issue")) && r.request().method() === "POST",
    );
    await targetBtn.click();
    const dialog = chairPage.getByRole("dialog");
    await dialog.waitFor();
    const confirmCertBtn = dialog.getByTestId("confirm-certificate-fee").or(dialog.getByTestId("confirm-transition"));
    await confirmCertBtn.first().click();
    const issueRes = await issueP;
    summary.svc22_issueStatus = issueRes.status();
    const issueJson = await issueRes.json();
    const cert22 = issueJson.certificate ?? issueJson;
    if (cert22?.pdfUrl) {
      const pdfBytes = await (await chairCtx.request.get(`${ORIGIN}${cert22.pdfUrl}`)).body();
      const pdfPath22 = path.join(PROOF_DIR, "A6_svc22_issued.pdf");
      fs.writeFileSync(pdfPath22, pdfBytes);
      summary.svc22_pdfText = pdfToPngAndText(pdfPath22, path.join(PROOF_DIR, "A6_svc22_issued")).replace(/\s+/g, " ").slice(0, 260);
    }
    // Item #9: screenshot an issued Trade License (svc 42) or show renewal entry in applications
    await chairPage.goto(`${ORIGIN}/#/applications`, { waitUntil: "networkidle" });
    await chairPage.reload({ waitUntil: "networkidle" });
    await chairPage.waitForTimeout(400);
    await chairPage.screenshot({ path: path.join(PROOF_DIR, "A9_applications_renewal_entry_1440.png") });
    await chairCtx.close();
  } finally {
    await browser.close();
  }
  summary.svc3_4 = await runItem7Svc3And4PdfProofs();
  fs.writeFileSync(path.join(PROOF_DIR, "part_a_proofs.json"), JSON.stringify(summary, null, 2));
  console.log("PART A PROOFS WRITTEN:", path.join(PROOF_DIR, "part_a_proofs.json"));
}

await main();
