import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { demoPayloads } from "@astra/shared-schemas";
import { renderCertificateHtml, type PdfInput } from "../../api/src/certificate-template.js";
import { readOtpCode } from "./fixtures/otp-outbox.js";
import { goToWorkspacePage } from "./fixtures/workspace-nav.js";
import { fillApplicationForm, scanAttachmentClean } from "./fixtures/fill-form.js";
import { completeProfileCardIfPresent } from "./fixtures/profile-completion.js";

const origin = "http://127.0.0.1:5173";
const proofDir = path.resolve("execution/qa-2026-12-03/six-fixes-proofs");

// Valid 1x1 JPEG + trailing padding bytes after EOI FF D9
const BASE_JPEG = Buffer.concat([
  Buffer.from(
    "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=",
    "base64",
  ),
  Buffer.from([0xff, 0xd9]),
]);
const DIRTY_JPEG = Buffer.concat([BASE_JPEG, Buffer.from("PHONE_EXIF_TAIL_OK")]);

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

async function apiJson(
  method: string,
  route: string,
  data?: unknown,
  session?: { cookie: string; csrf: string },
) {
  const res = await fetch(`http://127.0.0.1:3001/api/v1${route}`, {
    method,
    headers: {
      ...(data === undefined ? {} : { "Content-Type": "application/json" }),
      ...(session ? { Cookie: session.cookie, "X-CSRF-Token": session.csrf } : {}),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const ct = res.headers.get("content-type") ?? "";
  return { status: res.status, body: ct.includes("json") ? await res.json() : await res.text() };
}

async function nodeLogin(body: Record<string, string>) {
  const res = await fetch("http://127.0.0.1:3001/api/v1/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  assert.equal(res.status, 200, JSON.stringify(json));
  return { cookie: res.headers.get("set-cookie")!.split(";")[0]!, csrf: json.csrfToken as string, user: json.user };
}

test(
  "E2E QA (All 6 Citizen Fixes): NID reg/edit, trailing-byte/image-jpg JPEG, svc42 fresh draft->submit, no-sig issuance, watermark PNG proof, OTP change-number",
  { timeout: 180000 },
  async () => {
    fs.mkdirSync(proofDir, { recursive: true });
    const browser = await browserInstance();
    const errors: string[] = [];

    try {
      // =========================================================================
      // TEST 1 & 2: Register WITH NID + birth reg + dirty JPEG (image/jpg) ->
      //             verify profile shows them -> edit NID -> upload JPEG w/ empty MIME
      // =========================================================================
      const ctx1 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      await ctx1.addInitScript(() => localStorage.setItem("astra.language", "en"));
      const p1 = await ctx1.newPage();
      p1.on("pageerror", (e) => errors.push(`reg-nid: ${e.message}`));

      const uniq1 = String(Date.now()).slice(-7);
      const mobile1 = `0171${uniq1}`;
      const nid1 = `1991${uniq1}000001`; // 17 digits
      const birth1 = `2000${uniq1}000002`;
      const pass1 = `Pass_${randomBytes(6).toString("base64url")}`;

      await p1.goto(`${origin}/register`);
      await p1.locator("#signup-name").fill("Md NID Citizen");
      await p1.locator("#signup-mobile").fill(mobile1);
      await p1.locator("#signup-password").fill(pass1);
      await p1.locator("#signup-nid").fill(nid1);
      await p1.locator("#signup-birth-reg").fill(birth1);
      // Upload JPEG reporting image/jpg AND trailing bytes after EOI
      await p1.locator("#signup-photo").setInputFiles({
        name: "phone-camera.jpeg",
        mimeType: "image/jpg",
        buffer: Buffer.concat([DIRTY_JPEG, Buffer.from("CAM1")]),
      });
      await p1.locator(".du-signup-photo img").waitFor();
      await p1.screenshot({ path: path.join(proofDir, "issue1-2-signup-nid-jpeg.png"), fullPage: true });

      const sentAt1 = Date.now();
      await p1.getByRole("button", { name: "Create account", exact: true }).click();
      await p1.locator("#signup-verify-title").waitFor();
      await p1.locator("#signup-verify-code").fill(await readOtpCode(mobile1.slice(-8), sentAt1));
      await p1.getByRole("button", { name: "Verify and create account", exact: true }).click();
      await p1.getByTestId("citizen-service-grid").waitFor({ timeout: 20000 });

      // Profile shows masked NID + birth reg hints; edit NID works + validation error surfaces cleanly
      await goToWorkspacePage(p1, "My profile");
      const profile = p1.getByTestId("citizen-prottoyon-profile");
      await profile.waitFor();
      await profile.getByText(`••••${nid1.slice(-3)}`).first().waitFor();
      await profile.getByText(`••••${birth1.slice(-3)}`).first().waitFor();

      await profile.getByTestId("edit-general-btn").click();
      await p1.locator("#gen-nid").waitFor();
      assert.equal(await p1.locator("#gen-nid").getAttribute("readonly"), null, "NID input must be editable");
      // Fill required general modal fields first (fresh short-signup has none)
      const fillIfEmpty = async (sel: string, val: string) => {
        const el = p1.locator(sel);
        if ((await el.count()) > 0 && !(await el.inputValue()).trim()) await el.fill(val);
      };
      const selectFirstIfEmpty = async (sel: string) => {
        const el = p1.locator(sel);
        if ((await el.count()) > 0 && !(await el.inputValue()).trim()) {
          const val = await el.locator("option[value]:not([value=''])").first().getAttribute("value");
          if (val) await el.selectOption(val);
        }
      };
      await fillIfEmpty("#gen-name-bn", "মোঃ এনআইডি টেস্ট");
      await fillIfEmpty("#gen-name-en", "Md NID Citizen");
      await fillIfEmpty("#gen-dob", "1992-01-01");
      await fillIfEmpty("#gen-father-bn", "আব্দুল করিম");
      await fillIfEmpty("#gen-father-en", "Abdul Karim");
      await fillIfEmpty("#gen-mother-bn", "রোকেয়া বেগম");
      await fillIfEmpty("#gen-mother-en", "Rokeya Begum");
      await fillIfEmpty("#gen-birthplace-bn", "সাভার");
      await fillIfEmpty("#gen-birthplace-en", "Savar");
      await selectFirstIfEmpty("#gen-religion");
      await selectFirstIfEmpty("#gen-gender");
      await selectFirstIfEmpty("#gen-blood");

      // Invalid NID shows field error inside modal without closing modal
      await p1.locator("#gen-nid").fill("1234");
      await p1.locator(".cp-modal-foot").getByRole("button", { name: "Save changes", exact: true }).click();
      await p1.locator("#gen-nid-error").waitFor();

      // Valid new 10-digit NID + empty-MIME .jpeg photo update accepted
      const newNid = `44${uniq1}9`; // 10 digits
      await p1.locator("#gen-nid").fill(newNid);
      await p1.locator('.cp-modal input[type="file"]').setInputFiles({
        name: "android-no-mime.jpeg",
        mimeType: "",
        buffer: Buffer.concat([DIRTY_JPEG, Buffer.from("CAM2")]),
      });
      await p1.waitForTimeout(400);
      await p1.locator(".cp-modal-foot").getByRole("button", { name: "Save changes", exact: true }).click();
      await p1.locator(".cp-modal").waitFor({ state: "hidden" });
      await profile.getByText(`••••${newNid.slice(-3)}`).first().waitFor();
      await p1.screenshot({ path: path.join(proofDir, "issue1-profile-nid-edited.png"), fullPage: true });

      // =========================================================================
      // TEST 7: "Permanent and present address are the same" checkbox on Tab 2 + modal
      // =========================================================================
      await profile.getByTestId("profile-tab-present").click();
      await profile.getByTestId("edit-present-btn").click();
      const sameChk = p1.locator("#present-same-as-permanent");
      await sameChk.waitFor();
      // Fresh short-signup citizen has no permanent address yet -> checkbox disabled!
      assert.equal(await sameChk.isDisabled(), true, "sameAsPermanent disabled without permanent address");
      await p1.getByRole("button", { name: "Cancel", exact: true }).click();

      // Add permanent address via /citizens/:id/profile completion (only addressBn/En still missing)
      await p1.evaluate(async () => {
        const auth = await (await fetch("/api/v1/auth/me", { credentials: "include" })).json();
        const me = await (await fetch("/api/v1/citizens", { credentials: "include" })).json();
        const cid = me.items[0].id;
        const r = await fetch(`/api/v1/citizens/${cid}/profile`, {
          method: "PATCH",
          credentials: "include",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": auth.csrfToken },
          body: JSON.stringify({
            addressBn: "মূল স্থায়ী গ্রাম, সাভার",
            addressEn: "Original Permanent Village, Savar",
          }),
        });
        if (!r.ok) throw new Error(`profile completion failed: ${r.status} ${await r.text()}`);
      });
      await p1.reload();
      await goToWorkspacePage(p1, "My profile");
      await p1.getByTestId("profile-tab-present").click();
      // By default sameAsPermanent is true -> visible banner + permanent address mirrored
      await p1.getByTestId("present-same-status").getByText(/same \(mirrored/i).waitFor();
      await p1.getByText("মূল স্থায়ী গ্রাম, সাভার").first().waitFor();

      // Open modal -> checkbox is checked and enabled, present inputs are disabled/readOnly!
      await p1.getByTestId("edit-present-btn").click();
      assert.equal(await sameChk.isDisabled(), false, "sameAsPermanent enabled once permanent address exists");
      assert.equal(await sameChk.isChecked(), true, "sameAsPermanent checked when mirroring permanent");
      assert.equal(await p1.locator("#present-road-bn").isDisabled(), true, "present road disabled while sameAsPermanent checked");

      // Uncheck -> fields become editable -> save separate address (sameAsPermanent: false)
      await sameChk.uncheck();
      assert.equal(await p1.locator("#present-road-bn").isDisabled(), false);
      await p1.locator("#present-address-type").selectOption("UNION");
      const area7 = p1.locator(".present-address .geography-fields select");
      for (const idx of [0, 1, 2, 3, 4]) {
        await area7.nth(idx).locator("option:not([value=''])").first().waitFor({ state: "attached" });
        await area7.nth(idx).selectOption({ index: 1 });
      }
      await p1.locator("#present-post-office").fill("আশুলিয়া");
      await p1.locator("#present-road-bn").fill("আলাদা বর্তমান বাসা");
      await p1.locator("#present-road-en").fill("Separate Present House");
      // r36: village (both scripts) is required in the present modal.
      await p1.locator("#present-village-bn").fill("আলাদা বর্তমান গ্রাম");
      await p1.locator("#present-village-en").fill("Separate Present Village");
      await p1.locator(".cp-modal-foot").getByRole("button", { name: "Save changes", exact: true }).click();
      await p1.locator(".cp-modal").waitFor({ state: "hidden" });
      await p1.getByTestId("present-same-status").getByText(/Separate present address/i).waitFor();
      await p1.getByText("আলাদা বর্তমান বাসা").first().waitFor();

      // Re-open -> check "same" -> fields reset & disable -> save -> sameAsPermanent=true restored!
      await p1.getByTestId("edit-present-btn").click();
      await sameChk.check();
      // r36: village parts are required even when mirroring permanent.
      await p1.locator("#present-village-bn").fill("মূল স্থায়ী গ্রাম");
      await p1.locator("#present-village-en").fill("Original Permanent Village");
      await p1.locator("#present-post-office").fill("মূল ডাকঘর");
      assert.equal(await p1.locator("#present-road-bn").isDisabled(), true);
      assert.equal(await p1.locator("#present-road-bn").inputValue(), "মূল স্থায়ী গ্রাম, সাভার");
      await p1.locator(".cp-modal-foot").getByRole("button", { name: "Save changes", exact: true }).click();
      await p1.locator(".cp-modal").waitFor({ state: "hidden" });
      await p1.getByTestId("present-same-status").getByText(/same \(mirrored/i).waitFor();
      await p1.getByText("মূল স্থায়ী গ্রাম, সাভার").first().waitFor();
      await p1.screenshot({ path: path.join(proofDir, "issue7-present-same-as-permanent.png"), fullPage: true });
      await ctx1.close();

      // =========================================================================
      // TEST 6: Wrong mobile number on OTP page -> "Wrong number? Change number" ->
      //         preserves fields, focuses mobile, invalidates old OTP, registers ONLY correct number
      // =========================================================================
      const ctx6 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      await ctx6.addInitScript(() => localStorage.setItem("astra.language", "en"));
      const p6 = await ctx6.newPage();
      p6.on("pageerror", (e) => errors.push(`otp-change: ${e.message}`));

      const wrongMob = `0161${uniq1}`;
      const rightMob = `0191${uniq1}`;
      const pass6 = `Pass6_${randomBytes(6).toString("base64url")}`;
      const email6 = `otp-change-${uniq1}@synthetic.test`;

      await p6.goto(`${origin}/register`);
      await p6.locator("#signup-name").fill("Otp Change Citizen");
      await p6.locator("#signup-mobile").fill(wrongMob);
      await p6.locator("#signup-password").fill(pass6);
      await p6.locator("#signup-email").fill(email6);
      await p6.locator("#signup-photo").setInputFiles({
        name: "avatar.jpeg",
        mimeType: "image/jpeg",
        buffer: DIRTY_JPEG,
      });

      const sentWrongAt = Date.now();
      await p6.getByRole("button", { name: "Create account", exact: true }).click();
      await p6.locator("#signup-verify-title").waitFor();
      const oldCode = await readOtpCode(wrongMob.slice(-8), sentWrongAt);

      // Clear visible "Wrong number? Change number" button next to/under mobile
      const changeBtn = p6.getByTestId("signup-change-number");
      await changeBtn.waitFor();
      await p6.screenshot({ path: path.join(proofDir, "issue6-otp-change-number.png"), fullPage: true });
      await changeBtn.click();

      // Returned to form with all fields preserved & mobile focused!
      await p6.locator("#signup-mobile").waitFor();
      assert.equal(await p6.evaluate(() => document.activeElement?.id), "signup-mobile", "mobile input must be focused");
      assert.equal(await p6.locator("#signup-name").inputValue(), "Otp Change Citizen");
      assert.equal(await p6.locator("#signup-email").inputValue(), email6);
      assert.equal(await p6.locator(".du-signup-photo img").count(), 1, "photo preserved across change-number");

      // Correct the mobile number and submit -> sends NEW OTP
      await p6.locator("#signup-mobile").fill(rightMob);
      const sentRightAt = Date.now();
      await p6.getByRole("button", { name: "Create account", exact: true }).click();
      await p6.locator("#signup-verify-title").waitFor();
      await p6.getByText(rightMob).waitFor();
      const newCode = await readOtpCode(rightMob.slice(-8), sentRightAt);

      // Old OTP code is rejected on the new challenge (when different; deterministic guard)
      if (oldCode !== newCode) {
        await p6.locator("#signup-verify-code").fill(oldCode);
        await p6.getByRole("button", { name: "Verify and create account", exact: true }).click();
        await p6.getByTestId("signup-otp-error").waitFor();
        await p6.screenshot({ path: path.join(proofDir, "issue6-otp-old-code-rejected.png"), fullPage: true });
      }

      // New code verifies & lands signed in with CORRECT mobile
      await p6.locator("#signup-verify-code").fill(newCode);
      await p6.getByRole("button", { name: "Verify and create account", exact: true }).click();
      await p6.getByTestId("citizen-service-grid").waitFor({ timeout: 20000 });
      await goToWorkspacePage(p6, "My profile");
      await p6.getByText(rightMob).first().waitFor();
      await ctx6.close();

      // =========================================================================
      // TEST 3 & 4: Fresh incomplete-profile citizen (no NID) in isolated policy-configured
      //             office -> svc42 draft saves on Step 1 -> complete & submit ->
      //             approve & issue with NO chairman signature asset -> download PDF!
      // =========================================================================
      const owner = await nodeLogin({ email: "owner@astra.demo.test", password: "Demo-Phase1!" });
      const slug3 = `nosig42-${randomUUID().slice(0, 6)}`;
      const officePass = `Off_${randomBytes(6).toString("base64url")}`;
      const adminEmail = `admin@${slug3}.test`;
      const approverEmail = `chair@${slug3}.test`;
      const financeEmail = `fin@${slug3}.test`;
      const createdOffice = await apiJson("POST", "/owner/tenants", {
        slug: slug3,
        nameBn: "স্বাক্ষরবিহীন ও ট্রেড অফিস",
        nameEn: `Trade & NoSig Office ${slug3}`,
        division: "Dhaka Division",
        district: "Dhaka District",
        upazila: "Savar",
        officeType: "UNION",
        adminEmail,
        adminName: "Office Admin",
        adminPassword: officePass,
      }, owner);
      assert.equal(createdOffice.status, 201, JSON.stringify(createdOffice.body));
      const tid3 = createdOffice.body.id as string;

      const adm = await nodeLogin({ email: adminEmail, password: officePass });
      const appUser = await apiJson("POST", "/admin/users", { email: approverEmail, password: officePass, displayName: "Md Chairman Nosig", role: "approver" }, adm);
      assert.equal(appUser.status, 201, JSON.stringify(appUser.body));
      const finUser = await apiJson("POST", "/admin/users", { email: financeEmail, password: officePass, displayName: "Finance Nosig", role: "finance" }, adm);
      assert.equal(finUser.status, 201, JSON.stringify(finUser.body));
      const fin = await nodeLogin({ email: financeEmail, password: officePass });
      const subOrder = await apiJson("POST", "/billing/orders", { kind: "subscription", planId: "standard-monthly" }, fin);
      assert.equal(subOrder.status, 201);
      assert.equal((await apiJson("POST", `/billing/orders/${subOrder.body.id}/demo-settle`, {}, fin)).status, 200);

      assert.equal((await apiJson("PATCH", "/admin/services/42", { enabled: true }, adm)).status, 200);
      assert.equal((await apiJson("PUT", `/admin/authorizations/${appUser.body.id}/42`, {
        active: true,
        authorityNote: "Browser QA no-signature authorization",
      }, adm)).status, 200);
      assert.equal((await apiJson("POST", "/admin/services/42/order-policies", {
        expectedVersion: 0,
        reason: "Zero-fee policy for fresh citizen svc42 E2E test",
        statutoryFeeMinor: 0,
        processingFeeMinor: 0,
        emergencySurchargeMinor: 0,
        deliveryFeesMinor: { office_collection: 0, digital_copy: 0 },
        deliveryModes: ["office_collection", "digital_copy"],
        urgencies: ["normal"],
        charterDays: 3,
        requiredDocuments: [],
      }, adm)).status, 201);

      // Register fresh incomplete-profile citizen (no NID, no DOB, no address) on this policy-configured office
      const mob3 = `0151${uniq1}`;
      const pass3 = `Trade_${randomBytes(6).toString("base64url")}`;
      const otp3 = await apiJson("POST", "/auth/otp/signup", { mobile: mob3 });
      assert.equal(otp3.status, 202);
      const code3 = await readOtpCode(mob3.slice(-8), Date.now() - 5000);
      assert.equal((await apiJson("POST", "/auth/otp/verify", { challengeToken: otp3.body.challengeToken, code: code3 })).status, 200);
      assert.equal((await apiJson("POST", "/auth/signup", {
        tenantId: tid3,
        name: "Md Incomplete Trade Citizen",
        mobile: mob3,
        password: pass3,
        otpToken: otp3.body.challengeToken,
      })).status, 201);

      const ctx3 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      await ctx3.addInitScript(() => localStorage.setItem("astra.language", "en"));
      const p3 = await ctx3.newPage();
      p3.on("pageerror", (e) => errors.push(`svc42: ${e.message}`));

      await p3.goto(`${origin}/login`);
      await p3.locator('input[name="login-account-type"][value="citizen"]').click();
      await p3.getByLabel("Email or mobile number", { exact: true }).fill(mob3);
      await p3.getByLabel("Password", { exact: true }).fill(pass3);
      await p3.locator(".login-form").getByRole("button", { name: "Sign in", exact: true }).click();
      await p3.getByTestId("citizen-service-grid").waitFor();

      await p3.locator('[data-testid="citizen-service-grid"] .svc-card[data-service="42"]').click();
      await p3.getByRole("button", { name: "Proceed to apply →", exact: true }).click();

      // Complete minimal ProfileCompletionCard ONLY (no NID!) — r36 gate
      // also asks parents/village/post office; helper fills what is shown.
      await p3.locator("#pc-nameBn").waitFor();
      await p3.locator("#pc-nameBn").fill("মোঃ ট্রেড নাগরিক");
      await p3.locator("#pc-dateOfBirth").fill("1993-04-12");
      await p3.locator("#pc-addressBn").fill("গ্রাম: সাভার, ডাকঘর: সাভার");
      await p3.locator("#pc-addressEn").fill("Village Savar, Post Savar");
      await completeProfileCardIfPresent(p3);
      await p3.getByTestId("service-application-form").waitFor();

      // Verify "Save incomplete draft" IS visible on Step 1 despite orderPolicyConfigured=true!
      const draftBtn = p3.getByRole("button", { name: "Save incomplete draft", exact: true });
      await draftBtn.waitFor();
      // Fill just 1 field + upload a JPEG attachment with trailing bytes (pending scan) -> save draft MUST succeed!
      await p3.getByRole("tab", { name: /2\. Institution information/ }).click();
      await p3.locator('[id$="-business_name_bn"]').fill("খসড়া পরীক্ষা স্টোর");
      const evidenceBuf = Buffer.concat([DIRTY_JPEG, Buffer.from(slug3)]);
      await p3.locator('[data-field-type="attachment"] input[type="file"]').setInputFiles({
        name: "evidence.jpeg",
        mimeType: "image/jpeg",
        buffer: evidenceBuf,
      });
      await p3.locator('[data-testid="attachment-status"]').waitFor({ timeout: 10000 });
      await draftBtn.click();
      await p3.getByText(/Incomplete draft saved/i).waitFor({ timeout: 10000 });
      await p3.screenshot({ path: path.join(proofDir, "issue3-svc42-draft-saved.png"), fullPage: true });

      // Open the saved draft -> complete remaining required fields -> scan clean -> submit!
      await p3.getByRole("button", { name: "Open application", exact: true }).click();
      const formScope = p3.locator(".dynamic-form");
      await formScope.waitFor();
      await scanAttachmentClean(evidenceBuf);
      const svc42Full = { ...demoPayloads[42] } as Record<string, unknown>;
      delete svc42Full.nid_number; // Citizen has no NID; readOnly/blank must NOT block!
      await fillApplicationForm(p3, svc42Full, formScope);
      await p3.getByRole("button", { name: "Save changes", exact: true }).click();
      await p3.getByText(/Changes saved\./).waitFor({ timeout: 10000 });
      await p3.getByRole("button", { name: "Submit application", exact: true }).click();
      await p3.locator(".ax-status").getByText("Submitted", { exact: true }).first().waitFor({ timeout: 15000 });
      await p3.screenshot({ path: path.join(proofDir, "issue3-svc42-submitted.png"), fullPage: true });

      // Read latest application ID & reference via citizen API
      const appsRes = await p3.evaluate(async () => (await fetch("/api/v1/applications", { credentials: "include" })).json());
      const appId = appsRes.items[0].id as string;
      const appRef = appsRes.items[0].reference as string;
      await ctx3.close();

      // Approver logs in -> approves & issues svc42 WITHOUT any chairman signature asset uploaded!
      const ctxChair = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      await ctxChair.addInitScript(() => localStorage.setItem("astra.language", "en"));
      const pChair = await ctxChair.newPage();
      pChair.on("pageerror", (e) => errors.push(`nosig-chair: ${e.message}`));
      await pChair.goto(`${origin}/login`);
      await pChair.locator('input[name="login-account-type"][value="administrative"]').click();
      await pChair.getByLabel("Email or mobile number", { exact: true }).fill(approverEmail);
      await pChair.getByLabel("Password", { exact: true }).fill(officePass);
      await pChair.locator(".login-form").getByRole("button", { name: "Sign in", exact: true }).click();
      await pChair.getByRole("button", { name: "Sign out", exact: true }).waitFor();

      await pChair.goto(`${origin}/#/pending`);
      await pChair.reload();
      const card = pChair.locator("article.ax-card, tr").filter({ hasText: appRef }).first();
      await card.waitFor({ timeout: 15000 });
      await card.getByRole("button", { name: "Open", exact: true }).click();
      await pChair.getByRole("button", { name: "Approve and issue certificate", exact: true }).click();
      const dlg = pChair.getByRole("dialog");
      await dlg.waitFor();
      await dlg.getByRole("button", { name: "Confirm approval", exact: true }).click();
      await pChair.getByText(/Approved — the certificate has been issued\./).first().waitFor({ timeout: 15000 });
      await pChair.getByRole("link", { name: "Download PDF", exact: true }).first().waitFor();
      await pChair.screenshot({ path: path.join(proofDir, "issue4-no-sig-issued.png"), fullPage: true });

      // Download generated PDF directly via authenticated fetch inside browser context
      const pdfBytesOk = await pChair.evaluate(async (id) => {
        const d = await (await fetch(`/api/v1/applications/${id}`, { credentials: "include" })).json();
        const certId = d.certificate?.id;
        if (!certId) return { ok: false, reason: "no certificate row" };
        const pdfRes = await fetch(`/api/v1/certificates/${certId}/pdf?lang=bn`, { credentials: "include" });
        const buf = new Uint8Array(await pdfRes.arrayBuffer());
        const head = String.fromCharCode(...buf.slice(0, 5));
        return { ok: pdfRes.status === 200 && head === "%PDF-" && buf.length > 5000, status: pdfRes.status, head, length: buf.length };
      }, appId);
      assert.equal(pdfBytesOk.ok, true, JSON.stringify(pdfBytesOk));
      await ctxChair.close();

      // =========================================================================
      // TEST 5: Render official certificates with derived seal watermark (0.18 normal,
      //         0.15 trade) under print media and save PNG screenshots for visual proof
      // =========================================================================
      const sealUrl = `data:image/png;base64,${fs.readFileSync(path.resolve("apps/api/assets/offices/belabo-up/seal.png")).toString("base64")}`;
      const prevMode = process.env.ISSUANCE_MODE;
      process.env.ISSUANCE_MODE = "official";
      try {
        const mkInput = (serviceNo: number): PdfInput => ({
          number: "2026120300000999",
          verificationUrl: "http://127.0.0.1:5173/verify/proof",
          tenant: {
            id: `proof-${slug3}`,
            name_bn: "বেলাব ইউনিয়ন পরিষদ",
            name_en: "Belabo Union Parishad",
          },
          service: {
            service_no: serviceNo,
            name_bn: serviceNo === 42 ? "ট্রেড লাইসেন্স" : "চারিত্রিক সনদ",
            name_en: serviceNo === 42 ? "Trade Licence" : "Character Certificate",
          },
          citizen: {
            full_name_bn: "মোঃ পরীক্ষা নাগরিক",
            full_name_en: "Md Test Citizen",
            address_bn: "গ্রাম: বেলাব, নরসিংদী",
            address_en: "Village Belabo, Narsingdi",
            synthetic_reference: "2026120312345678",
          },
          payload: demoPayloads[serviceNo],
          language: "bn",
          issuedAt: "2026-12-03T06:00:00.000Z",
          issuer: { nameBn: "মোঃ চেয়ারম্যান সাহেব", nameEn: "Md Chairman", accountType: "up_chairman" },
          assets: { logo: null, seal: sealUrl, signature: null },
        } as PdfInput);

        const ctxWm = await browser.newContext({ viewport: { width: 794, height: 1123 } });
        const pWm = await ctxWm.newPage();
        await pWm.emulateMedia({ media: "print" });

        const normalHtml = renderCertificateHtml(mkInput(12), "data:image/png;base64,AAAA");
        assert.ok(normalHtml.includes('style="opacity:0.25"')); // R30 BUG-10: watermark deepened 0.18 -> 0.25
        await pWm.setContent(normalHtml, { waitUntil: "load" });
        await pWm.screenshot({ path: path.join(proofDir, "issue5-watermark-normal-025.png"), fullPage: true });

        const tradeHtml = renderCertificateHtml(mkInput(42), "data:image/png;base64,AAAA");
        assert.ok(tradeHtml.includes('style="opacity:0.20"')); // R30 BUG-10: watermark deepened 0.15 -> 0.20
        await pWm.setContent(tradeHtml, { waitUntil: "load" });
        await pWm.screenshot({ path: path.join(proofDir, "issue5-watermark-trade-020.png"), fullPage: true });
        await ctxWm.close();
      } finally {
        if (prevMode === undefined) delete process.env.ISSUANCE_MODE;
        else process.env.ISSUANCE_MODE = prevMode;
      }

      assert.deepEqual(errors, [], `Uncaught browser page errors: ${errors.join(" | ")}`);
    } finally {
      await browser.close();
    }
  },
);
