import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const repoDir = "C:\\Users\\USER\\.gemini\\antigravity\\scratch\\astra-union-services";
const require = createRequire(path.join(repoDir, "package.json"));
const { chromium } = require("playwright");
const pg = require("pg");
const { demoPayloads, serviceCatalog, effectiveDeliveryLanguage } = await import(
  pathToFileURL(path.join(repoDir, "packages/shared-schemas/src/index.ts")).href
);

const outDir = path.join(repoDir, "execution/qa-2026-12-01/part-c-screenshots");
fs.mkdirSync(outDir, { recursive: true });

const origin = "http://127.0.0.1:5173";
const runtimePg = JSON.parse(fs.readFileSync(path.join(repoDir, ".runtime/postgres.json"), "utf8"));
const db = new pg.Pool({ connectionString: runtimePg.adminUrl });

const PNG_1X1_BUF = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64",
);
const PNG_1X1_B64 = PNG_1X1_BUF.toString("base64");
const logoFile = path.join(outDir, "tmp_logo.png");
fs.writeFileSync(logoFile, PNG_1X1_BUF);

const outboxPath = path.join(repoDir, ".runtime/otp-outbox.log");
const runStamp = Date.now().toString().slice(-6);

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

function readLatestOtp(mobile) {
  if (!fs.existsSync(outboxPath)) return null;
  const lines = fs.readFileSync(outboxPath, "utf8").trim().split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const row = JSON.parse(lines[i]);
      if (row.mobile === mobile && row.code) return row.code;
    } catch {}
  }
  return null;
}

async function apiJson(pathUrl, method = "GET", body = undefined, session = undefined) {
  const res = await fetch(`${origin}/api/v1${pathUrl}`, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(session ? { Cookie: session.cookie, "X-CSRF-Token": session.csrf } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = { raw: text }; }
  return { status: res.status, body: json, headers: res.headers };
}

async function loginApi(identifierOrEmail, password) {
  const payload = identifierOrEmail.includes("@")
    ? { email: identifierOrEmail, password }
    : { identifierType: "mobile", identifier: identifierOrEmail, password };
  const res = await fetch(`${origin}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const json = await res.json();
  if (res.status !== 200) throw new Error(`Login failed for ${identifierOrEmail}: ${res.status} ${JSON.stringify(json)}`);
  const setCookie = res.headers.get("set-cookie")?.split(";")[0] ?? "";
  return { cookie: setCookie, csrf: json.csrfToken, body: json };
}

async function getVerifiedOtpToken(mobile) {
  let sent;
  for (let attempt = 0; attempt < 5; attempt++) {
    sent = await apiJson("/auth/otp/signup", "POST", { mobile });
    if (sent.status !== 429) break;
    await new Promise((r) => setTimeout(r, 15_000));
  }
  if (sent.status !== 202) throw new Error(`OTP send failed for ${mobile}: ${sent.status} ${JSON.stringify(sent.body)}`);
  let code = null;
  for (let i = 0; i < 20; i++) {
    code = readLatestOtp(mobile);
    if (code) break;
    await new Promise((r) => setTimeout(r, 150));
  }
  if (!code) throw new Error(`OTP not found in outbox for ${mobile}`);
  const ver = await apiJson("/auth/otp/verify", "POST", { challengeToken: sent.body.challengeToken, code });
  if (ver.status !== 200) throw new Error(`OTP verify failed: ${ver.status} ${JSON.stringify(ver.body)}`);
  return sent.body.challengeToken;
}

function buildPayload(no) {
  return structuredClone(demoPayloads[no] ?? {});
}

async function uploadAndScanCleanPdf(citizenId, citSession) {
  const scannerSecret = process.env.ATTACHMENT_SCANNER_SECRET;
  const pdfBuf = Buffer.from(
    `%PDF-1.4\n% part-c synthetic evidence ${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}\n` +
      "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n" +
      "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n" +
      "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>\nendobj\n" +
      "trailer\n<< /Root 1 0 R >>\n%%EOF\n",
  );
  const upRes = await apiJson(
    "/attachments",
    "POST",
    { citizenId, mimeType: "application/pdf", base64: pdfBuf.toString("base64") },
    citSession,
  );
  if (![200, 201].includes(upRes.status)) {
    throw new Error(`Attachment upload failed: ${upRes.status} ${JSON.stringify(upRes.body)}`);
  }
  const att = upRes.body.attachment ?? upRes.body;
  if (scannerSecret) {
    const digest = crypto.createHash("sha256").update(pdfBuf).digest("hex");
    const identity = {
      workerId: "part-c-fixture-scanner",
      engineVersion: "ClamAV test",
      signatureVersion: "synthetic-1",
      signatureUpdatedAt: new Date().toISOString(),
    };
    const headers = { "Content-Type": "application/json", Authorization: `Bearer ${scannerSecret}` };
    for (let attempt = 0; attempt < 500; attempt++) {
      const claimRes = await fetch(`${origin}/api/v1/internal/attachment-scans/claim`, {
        method: "POST",
        headers,
        body: JSON.stringify(identity),
      });
      if (claimRes.status !== 200) break;
      const { job } = await claimRes.json();
      if (!job) break;
      const { workerId: _w, ...versions } = identity;
      await fetch(`${origin}/api/v1/internal/attachment-scans/finish`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          ...versions,
          attachmentId: job.attachmentId,
          tenantId: job.tenantId,
          leaseToken: job.leaseToken,
          sha256: job.sha256,
          verdict: "CLEAN",
          reasonCode: "OK",
        }),
      });
      if (job.sha256 === digest) break;
    }
  }
  return { attachmentId: att.attachmentId, mimeType: att.mimeType, byteLength: att.byteLength };
}

const report = {
  runStamp,
  unions: [],
  citizens: [],
  applicationResults: [],
  summary: {
    unions: 0,
    chairmanAccounts: 0,
    citizens: 0,
    applicationsAttempted: 0,
    applicationsSubmitted: 0,
    applicationsFailedSubmit: 0,
    approved: 0,
    rejected: 0,
    certificatesIssued: 0,
    approvalOrIssuanceFailures: 0,
  },
  screenshots: [],
};

// Ensure scanner fixture can scan supporting docs if any service needs one
const scanToken = process.env.SCANNER_WORKER_SECRET || null;

// Pick 3 distinct real unions not yet owned by an active tenant
const unionGeoRows = (
  await db.query(
    `SELECT d.code division_code, d.name_bn division_bn, d.name_en division_en,
            di.code district_code, di.name_bn district_bn, di.name_en district_en,
            u.code upazila_code, u.name_bn upazila_bn, u.name_en upazila_en,
            n.code union_code, n.name_bn union_bn, n.name_en union_en
       FROM geo_unions n
       JOIN geo_upazilas u ON u.code = n.parent_code
       JOIN geo_districts di ON di.code = u.parent_code
       JOIN geo_divisions d ON d.code = di.parent_code
      WHERE u.code <> 'upa-001'
        AND NOT EXISTS (
        SELECT 1 FROM tenants t WHERE t.union_code = n.code AND t.status='ACTIVE'
      )
      ORDER BY di.code, u.code, n.code
      LIMIT 3`,
  )
).rows;
if (unionGeoRows.length < 3) throw new Error("Need 3 uncovered unions in geo_unions");

const ownerSession = await loginApi("owner@astra.demo.test", "Demo-Phase1!");
const certFeeCfg = (await apiJson("/owner/certificate-fees", "GET", undefined, ownerSession)).body;

const browser = await chromium.launch({ headless: true, executablePath: execPath() });

try {
  // =========================================================================
  // C1: Create 3 Unions via PUBLIC /register/union flow in Playwright UI
  // =========================================================================
  const chairmanPassword = `Chair#${runStamp}!`;
  const payoutMethods = ["bank", "bkash", "rocket"];

  for (let i = 0; i < 3; i++) {
    const g = unionGeoRows[i];
    const uIdx = i + 1;
    const chairMobile = `017${String(Number(runStamp) + 100 + uIdx).padStart(8, "0").slice(-8)}`;
    const chairEmail = `chair.u${uIdx}.${runStamp}@union.local.test`;
    const chairNid = `1985123456789012${uIdx}`;
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.addInitScript(() => localStorage.setItem("astra.language", "bn"));
    await page.goto(`${origin}/register/union`, { waitUntil: "networkidle" });

    // Step 1: Union info + logo + watermark
    await page.locator("#u-district").selectOption(g.district_code);
    await page.locator(`#u-upazila option[value="${g.upazila_code}"]`).waitFor({ state: "attached" });
    await page.locator("#u-upazila").selectOption(g.upazila_code);
    await page.locator(`#u-union option[value="${g.union_code}"]`).waitFor({ state: "attached" });
    await page.locator("#u-union").selectOption(g.union_code);
    await page.locator("#u-logo").setInputFiles(logoFile);
    await page.locator("#u-watermark").setInputFiles(logoFile);
    await page.screenshot({ path: path.join(outDir, `C1_u${uIdx}_step1_1440.png`), fullPage: false });
    if (uIdx === 1) {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({ path: path.join(outDir, "C1_union_wizard_390.png"), fullPage: false });
      await page.setViewportSize({ width: 1440, height: 900 });
    }
    await page.getByRole("button", { name: /পরবর্তী/ }).click();

    // Step 2: Chairman single administrative account
    await page.locator("#uc-name-bn").fill(`চেয়ারম্যান ইউনিয়ন-${uIdx}`);
    await page.locator("#uc-name-en").fill(`Chairman Union ${uIdx}`);
    await page.locator("#uc-mobile").fill(chairMobile);
    await page.locator("#uc-email").fill(chairEmail);
    await page.locator("#uc-nid").fill(chairNid);
    await page.locator("#uc-nid-photo").setInputFiles(logoFile);
    await page.locator("#uc-photo").setInputFiles(logoFile);
    await page.screenshot({ path: path.join(outDir, `C1_u${uIdx}_step2_1440.png`), fullPage: false });
    await page.getByRole("button", { name: /পরবর্তী/ }).click();

    // Step 3: All 47 services + charter days
    await page.locator("#u-master-services").check();
    await page.getByLabel("সিটিজেন চার্টার সেবা 1", { exact: true }).fill("3");
    await page.getByLabel("বাংলা মূল্য সেবা 12", { exact: true }).fill("20");
    await page.getByLabel("ইংরেজি মূল্য সেবা 12", { exact: true }).fill("30");
    await page.screenshot({ path: path.join(outDir, `C1_u${uIdx}_step3_1440.png`), fullPage: false });
    await page.getByRole("button", { name: /পরবর্তী/ }).click();

    // Step 4: Bank / bKash / Rocket
    const pMethod = payoutMethods[i];
    await page.locator("#ub-method").selectOption(pMethod);
    await page.locator("#ub-recipient").fill(`${g.union_en} Union Fund`);
    await page.locator("#ub-email").fill(`accounts.u${uIdx}.${runStamp}@union.local.test`);
    await page.locator("#ub-mobile").fill(chairMobile);
    await page.locator("#ub-acc-name").fill(`${g.union_en} UP`);
    if (pMethod === "bank") {
      await page.locator("#ub-bank-no").fill(`1100223344${uIdx}`);
      await page.locator("#ub-branch").fill(`${g.upazila_en} Branch`);
      await page.locator("#ub-routing").fill("200264151");
    } else {
      await page.locator("#ub-points").fill(chairMobile);
    }
    await page.screenshot({ path: path.join(outDir, `C1_u${uIdx}_step4_1440.png`), fullPage: false });

    let otpSendResp;
    for (let attempt = 0; attempt < 5; attempt++) {
      const [resp] = await Promise.all([
        page.waitForResponse((r) => r.url().includes("/auth/otp/signup") && r.request().method() === "POST"),
        page.getByRole("button", { name: /সম্পূর্ণ করুন/ }).click(),
      ]);
      otpSendResp = resp;
      if (otpSendResp.status() !== 429) break;
      await new Promise((r) => setTimeout(r, 15_000));
    }
    if (otpSendResp.status() !== 202) throw new Error(`Union ${uIdx} OTP send failed: ${otpSendResp.status()}`);
    await page.locator("#u-otp-code").waitFor();

    let otpCode = null;
    for (let k = 0; k < 20; k++) {
      otpCode = readLatestOtp(chairMobile);
      if (otpCode) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    if (!otpCode) throw new Error(`OTP missing for union ${uIdx}`);
    await page.locator("#u-otp-code").fill(otpCode);
    await page.locator("#u-password").fill(chairmanPassword);

    const [unionRegResp] = await Promise.all([
      page.waitForResponse((r) => r.url().includes("/public/union/register") && r.request().method() === "POST"),
      page.getByRole("button", { name: /নিশ্চিত ও সম্পন্ন করুন/ }).click(),
    ]);
    const unionCreated = await unionRegResp.json();
    if (unionRegResp.status() !== 201) throw new Error(`Union ${uIdx} register failed: ${JSON.stringify(unionCreated)}`);
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(outDir, `C1_u${uIdx}_done_1440.png`), fullPage: false });
    await page.close();

    // Owner verifies the newly onboarded union so citizens resolve into it & certificates can issue,
    // and grants point wallet credit for per-certificate platform fees.
    const verResp = await apiJson(
      `/owner/tenants/${unionCreated.id}/verification`,
      "POST",
      { decision: "VERIFIED", note: `Part C QA verification for Union ${uIdx}` },
      ownerSession,
    );
    if (verResp.status !== 200) throw new Error(`Owner verification failed: ${JSON.stringify(verResp.body)}`);

    const ptResp = await apiJson(
      `/owner/tenants/${unionCreated.id}/points/adjust`,
      "POST",
      {
        deltaMinor: 2_000_000,
        reason: `Part C QA initial wallet credit for Union ${uIdx}`,
        requestKey: crypto.randomUUID(),
      },
      ownerSession,
    );
    if (![200, 201].includes(ptResp.status)) throw new Error(`Owner points adjust failed: ${JSON.stringify(ptResp.body)}`);

    // Also fetch the wards under this union so citizens sit inside this union's wards
    const wardsRes = await apiJson(`/geography/wards?parentCode=${encodeURIComponent(g.union_code)}`);
    const wards = wardsRes.body.items ?? [];

    report.unions.push({
      index: uIdx,
      id: unionCreated.id,
      slug: unionCreated.slug,
      nameBn: unionCreated.nameBn,
      nameEn: unionCreated.nameEn,
      referenceId: unionCreated.referenceId,
      payoutMethod: pMethod,
      geography: {
        divisionCode: g.division_code,
        districtCode: g.district_code,
        upazilaCode: g.upazila_code,
        unionCode: g.union_code,
      },
      wards: wards.map((w) => w.code),
      chairman: {
        userId: unionCreated.chairmanUserId,
        mobile: chairMobile,
        email: chairEmail,
        password: chairmanPassword,
      },
      received: 0,
      approved: 0,
      rejected: 0,
      issued: 0,
      failedApproveOrIssue: 0,
      failures: [],
    });
  }
  report.summary.unions = report.unions.length;

  // =========================================================================
  // C2: Verify each Chairman logs in with his single administrative account & uploads Signature
  // =========================================================================
  for (const u of report.unions) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.addInitScript(() => localStorage.setItem("astra.language", "bn"));
    await page.goto(`${origin}/login`, { waitUntil: "networkidle" });
    await page.locator('.login-form input').first().fill(u.chairman.mobile);
    await page.locator('#password').fill(u.chairman.password);
    await page.locator('.login-form button[type="submit"]').click();
    await page.getByRole("button", { name: /লগআউট|Sign out/ }).waitFor({ timeout: 20000 });
    await page.screenshot({ path: path.join(outDir, `C2_chair${u.index}_login_1440.png`), fullPage: false });
    await page.close();

    const chairSess = await loginApi(u.chairman.mobile, u.chairman.password);
    u.chairmanSession = chairSess;
    const sigRes = await apiJson(
      "/office/certificate-assets/signature",
      "PUT",
      { mimeType: "image/png", base64: PNG_1X1_B64, reason: "Chairman signature for Part C QA" },
      chairSess,
    );
    if (![200, 201].includes(sigRes.status)) throw new Error(`Signature upload failed: ${JSON.stringify(sigRes.body)}`);
    report.summary.chairmanAccounts++;
  }

  // =========================================================================
  // C3 + C4: Register 3 citizens per union (9 total) & complete 100% profile + 9 screenshots
  // =========================================================================
  const citizenPassword = `Cit#${runStamp}!`;
  let seq = 0;
  for (const u of report.unions) {
    for (let c = 1; c <= 3; c++) {
      seq++;
      const cMobile = `018${String(Number(runStamp) + 500 + seq).padStart(8, "0").slice(-8)}`;
      const cEmail = `cit.u${u.index}.c${c}.${runStamp}@citizen.local.test`;
      const otpTok = await getVerifiedOtpToken(cMobile);
      const wardCode = u.wards[(c - 1) % u.wards.length] || `${u.geography.unionCode}-w01`;
      const citizenGeo = { ...u.geography, wardCode };
      const nid = `19921234567890${String(seq).padStart(3, "0")}`;

      const signupRes = await apiJson("/auth/signup", "POST", {
        email: cEmail,
        password: citizenPassword,
        displayName: `Citizen U${u.index} C${c}`,
        nameBn: `নাগরিক ই${u.index}-${c}`,
        nameEn: `Citizen U${u.index} C${c}`,
        dateOfBirth: "1994-05-15",
        addressBn: `গ্রাম-${c}, ${u.nameBn}`,
        addressEn: `Village-${c}, ${u.nameEn}`,
        geography: citizenGeo,
        mobile: cMobile,
        otpToken: otpTok,
      });
      if (signupRes.status !== 201) {
        throw new Error(`Citizen signup failed u${u.index} c${c}: ${signupRes.status} ${JSON.stringify(signupRes.body)}`);
      }

      const cSess = await loginApi(cEmail, citizenPassword);
      // Fill 100% profile across PATCH /profile + PATCH /citizens/:id/details + educations + work-history
      const patchRes = await apiJson(
        "/profile",
        "PATCH",
        {
          displayName: `Citizen U${u.index} C${c}`,
          nameBn: `নাগরিক ই${u.index}-${c}`,
          citizenNameEn: `Citizen U${u.index} C${c}`,
          dateOfBirth: "1994-05-15",
          religion: "islam",
          maritalStatus: "married",
          occupation: "Business",
          birthPlaceBn: "ঢাকা",
          birthPlaceEn: "Dhaka",
          weightKg: 68,
          heightCm: 172,
          contactEmail: cEmail,
          permanentAddressBn: `গ্রাম-${c}, ${u.nameBn}`,
          permanentAddressEn: `Village-${c}, ${u.nameEn}`,
          presentAddressType: "UNION",
          presentOwnershipType: "owner",
          presentPostOffice: `${u.nameEn} Bazar`,
          presentPostCode: "1340",
          postOffice: `${u.nameEn} Bazar`,
          postCode: "1340",
          villageBn: `আদর্শ গ্রাম-${c}`,
          villageEn: `Ideal Village ${c}`,
          presentAddress: {
            sameAsPermanent: false,
            addressBn: `আদর্শ গ্রাম-${c}, ${u.nameBn}`,
            addressEn: `Ideal Village ${c}, ${u.nameEn}`,
            geography: citizenGeo,
          },
        },
        cSess,
      );
      if (patchRes.status !== 200) throw new Error(`Citizen profile 100% fill failed: ${patchRes.status} ${JSON.stringify(patchRes.body)}`);

      // Lookup citizen id from /citizens
      const cListRes = await apiJson("/citizens", "GET", undefined, cSess);
      const citId = cListRes.body.items?.[0]?.id;
      if (!citId) throw new Error(`Citizen record not found after login: ${JSON.stringify(cListRes.body)}`);

      const detailsRes = await apiJson(
        `/citizens/${citId}/details`,
        "PATCH",
        {
          fatherNameBn: `পিতা ই${u.index}-${c}`,
          fatherNameEn: `Father U${u.index} C${c}`,
          motherNameBn: `মাতা ই${u.index}-${c}`,
          motherNameEn: `Mother U${u.index} C${c}`,
          spouseNameBn: `স্ত্রী ই${u.index}-${c}`,
          spouseNameEn: `Spouse U${u.index} C${c}`,
          gender: "male",
          bloodGroup: "O+",
          nid,
        },
        cSess,
      );
      if (detailsRes.status !== 200) throw new Error(`Citizen details 100% fill failed: ${detailsRes.status} ${JSON.stringify(detailsRes.body)}`);
      await apiJson(`/citizens/${citId}/educations`, "POST", {
        examName: "HSC",
        boardUniversity: "Dhaka Board",
        passingYear: "2014",
        regNo: `REG-${seq}`,
        rollNo: `ROLL-${seq}`,
        result: "GPA 4.80",
      }, cSess);
      await apiJson(`/citizens/${citId}/work-history`, "POST", {
        organizationName: `Local Enterprise ${u.index}`,
        designation: "Proprietor",
        joiningDate: "2018-01-10",
        jobStatus: "চলমান",
      }, cSess);

      // Browser login + Profile 100% screenshot
      const cPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      await cPage.addInitScript(() => localStorage.setItem("astra.language", "bn"));
      await cPage.goto(`${origin}/login`, { waitUntil: "networkidle" });
      await cPage.locator('.login-form input').first().fill(cEmail);
      await cPage.locator('#password').fill(citizenPassword);
      await cPage.locator('.login-form button[type="submit"]').click();
      await cPage.locator('[data-page="profile"]').waitFor({ timeout: 20000 });
      await cPage.locator('[data-page="profile"]').click();
      await cPage.locator(".cp-tabs").waitFor();
      await cPage.screenshot({ path: path.join(outDir, `C4_u${u.index}_c${c}_profile_1440.png`), fullPage: false });
      await cPage.close();

      report.citizens.push({
        unionIndex: u.index,
        unionId: u.id,
        citizenIndex: c,
        citizenId: citId,
        userId: patchRes.body.id,
        email: cEmail,
        mobile: cMobile,
        password: citizenPassword,
        tenantId: signupRes.body.tenantId ?? u.id,
        officeCoverage: patchRes.body.officeCoverage?.status,
        session: cSess,
        applications: [],
      });
      report.summary.citizens++;
    }
  }

  // =========================================================================
  // C5: Each citizen applies for ALL 47 services (9 x 47 = 423 applications)
  // =========================================================================
  for (const cit of report.citizens) {
    for (const svc of serviceCatalog) {
      const no = svc.service_no;
      report.summary.applicationsAttempted++;
      const payload = buildPayload(no);
      for (const [k, v] of Object.entries(payload)) {
        if (v && typeof v === "object" && "attachmentId" in v) {
          payload[k] = await uploadAndScanCleanPdf(cit.citizenId, cit.session);
        }
      }

      // Check if office has an order policy (e.g. Services 1, 41, 42)
      let orderObj = undefined;
      const polRes = await apiJson(`/services/${no}/order-options`, "GET", undefined, cit.session);
      if (polRes.status === 200 && polRes.body?.configured && polRes.body?.policy) {
        const deliveryLang = effectiveDeliveryLanguage(payload) || "bn";
        orderObj = {
          policyVersion: polRes.body.policy.version,
          preferences: {
            addressBasis: "registered_profile",
            certificateLanguage: deliveryLang,
            deliveryMode: "digital_copy",
            urgency: "normal",
          },
        };
      }

      const createRes = await apiJson(
        "/applications",
        "POST",
        { citizenId: cit.citizenId, serviceNo: no, payload, ...(orderObj ? { order: orderObj } : {}) },
        cit.session,
      );
      if (![200, 201].includes(createRes.status)) {
        report.summary.applicationsFailedSubmit++;
        report.applicationResults.push({
          unionIndex: cit.unionIndex,
          citizenIndex: cit.citizenIndex,
          serviceNo: no,
          phase: "create",
          ok: false,
          status: createRes.status,
          errorCode: createRes.body?.error?.code ?? "CREATE_FAILED",
          errorMessage: createRes.body?.error?.message ?? JSON.stringify(createRes.body),
          issues: createRes.body?.error?.issues ?? createRes.body?.error?.fields ?? null,
        });
        continue;
      }

      const appId = createRes.body.id;
      const subRes = await apiJson(`/applications/${appId}/transition`, "POST", { action: "submit" }, cit.session);
      if (subRes.status !== 200) {
        report.summary.applicationsFailedSubmit++;
        report.applicationResults.push({
          unionIndex: cit.unionIndex,
          citizenIndex: cit.citizenIndex,
          serviceNo: no,
          applicationId: appId,
          phase: "submit",
          ok: false,
          status: subRes.status,
          errorCode: subRes.body?.error?.code ?? "SUBMIT_FAILED",
          errorMessage: subRes.body?.error?.message ?? JSON.stringify(subRes.body),
          issues: subRes.body?.error?.issues ?? subRes.body?.error?.fields ?? null,
        });
        continue;
      }

      report.summary.applicationsSubmitted++;
      const unionRec = report.unions.find((x) => x.index === cit.unionIndex);
      unionRec.received++;
      const entry = {
        unionIndex: cit.unionIndex,
        citizenIndex: cit.citizenIndex,
        serviceNo: no,
        applicationId: appId,
        ok: true,
        submitted: true,
      };
      cit.applications.push(entry);
      report.applicationResults.push(entry);
    }
  }

  // =========================================================================
  // C6: Chairman reviews his union's 141 apps -> rejects >=3 WITH reason, approves & issues rest + PDFs
  // =========================================================================
  for (const u of report.unions) {
    const unionApps = report.applicationResults.filter((r) => r.unionIndex === u.index && r.submitted);
    const issuedSamples = [];

    // Open Chairman logged-in UI screenshot BEFORE decisions (shows 141 pending apps)
    const chPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await chPage.addInitScript(() => localStorage.setItem("astra.language", "bn"));
    await chPage.goto(`${origin}/login`, { waitUntil: "networkidle" });
    await chPage.locator('.login-form input').first().fill(u.chairman.mobile);
    await chPage.locator('#password').fill(u.chairman.password);
    await chPage.locator('.login-form button[type="submit"]').click();
    await chPage.getByRole("button", { name: /লগআউট|Sign out/ }).waitFor({ timeout: 20000 });
    await chPage.waitForTimeout(600);
    await chPage.screenshot({ path: path.join(outDir, `C6_chair${u.index}_queue_1440.png`), fullPage: false });
    await chPage.setViewportSize({ width: 390, height: 844 });
    await chPage.screenshot({ path: path.join(outDir, `C6_chair${u.index}_queue_390.png`), fullPage: false });
    await chPage.close();

    // Reject first 3 applications WITH explicit reason
    const rejectTargets = new Set(unionApps.slice(0, 3).map((a) => a.applicationId));
    for (const appRow of unionApps) {
      if (rejectTargets.has(appRow.applicationId)) {
        const rejRes = await apiJson(
          `/applications/${appRow.applicationId}/transition`,
          "POST",
          {
            action: "reject",
            reason: `তথ্য অসম্পূর্ণ ও যাচাইয়ে অমিল — চেয়ারম্যান প্রত্যাখ্যান (Union ${u.index}, Svc #${appRow.serviceNo})`,
          },
          u.chairmanSession,
        );
        if (rejRes.status === 200 && rejRes.body?.state === "REJECTED") {
          u.rejected++;
          report.summary.rejected++;
          appRow.decision = "REJECTED";
        } else {
          u.failedApproveOrIssue++;
          report.summary.approvalOrIssuanceFailures++;
          u.failures.push({ applicationId: appRow.applicationId, serviceNo: appRow.serviceNo, action: "reject", error: rejRes.body });
        }
        continue;
      }

      const appRes = await apiJson(
        `/applications/${appRow.applicationId}/transition`,
        "POST",
        { action: "approve", certificateLanguages: "bn", paymentMethod: "wallet" },
        u.chairmanSession,
      );
      if (appRes.status === 200 && appRes.body?.certificate?.id) {
        u.approved++;
        u.issued++;
        report.summary.approved++;
        report.summary.certificatesIssued++;
        appRow.decision = "ISSUED";
        appRow.certificateId = appRes.body.certificate.id;
        appRow.certificateNumber = appRes.body.certificate.number;
        if (issuedSamples.length < 3) issuedSamples.push(appRes.body.certificate);
      } else {
        if (appRes.body?.error?.code && appRes.status === 422) {
          // Gate-blocked approvals may record APPROVED state; report exact failure honestly
        }
        u.failedApproveOrIssue++;
        report.summary.approvalOrIssuanceFailures++;
        appRow.decision = "FAILED_APPROVE";
        appRow.approveError = appRes.body?.error ?? appRes.body;
        u.failures.push({ applicationId: appRow.applicationId, serviceNo: appRow.serviceNo, action: "approve", error: appRes.body });
      }
    }

    // Download + verify PDF bytes + render PNG proofs for 3 issued certificates per union
    u.samplePdfChecks = [];
    for (let k = 0; k < issuedSamples.length; k++) {
      const cert = issuedSamples[k];
      const pdfResp = await fetch(`${origin}/api/v1/certificates/${cert.id}/pdf`, {
        headers: { Cookie: u.chairmanSession.cookie },
      });
      const buf = Buffer.from(await pdfResp.arrayBuffer());
      const pdfFile = path.join(outDir, `C6_u${u.index}_cert${k + 1}.pdf`);
      fs.writeFileSync(pdfFile, buf);
      let textPreview = "";
      try {
        textPreview = execFileSync("pdftotext", [pdfFile, "-"], { encoding: "utf8" }).slice(0, 300);
        execFileSync("pdftoppm", ["-png", "-f", "1", "-l", "1", "-singlefile", pdfFile, path.join(outDir, `C6_u${u.index}_cert${k + 1}`)]);
      } catch (e) {
        textPreview = `pdftotext/pdftoppm err: ${e.message}`;
      }
      u.samplePdfChecks.push({
        certificateId: cert.id,
        number: cert.number,
        httpStatus: pdfResp.status,
        pdfBytes: buf.length,
        hasPdfHeader: buf.subarray(0, 5).toString() === "%PDF-",
        pngRendered: fs.existsSync(path.join(outDir, `C6_u${u.index}_cert${k + 1}.png`)),
        textPreview: textPreview.replace(/\s+/g, " ").trim(),
      });
    }
  }
} finally {
  await browser.close();
  await db.end();
}

// Strip session cookies/secrets before writing proof report JSON
const safeReport = {
  ...report,
  unions: report.unions.map(({ chairmanSession, ...rest }) => ({
    ...rest,
    chairman: { mobile: rest.chairman.mobile, email: rest.chairman.email, userId: rest.chairman.userId },
  })),
  citizens: report.citizens.map(({ session, password, applications, ...rest }) => ({
    ...rest,
    submittedCount: applications.length,
  })),
};

fs.writeFileSync(path.join(outDir, "part_c_results.json"), JSON.stringify(safeReport, null, 2));
console.log("PART C SUMMARY:", JSON.stringify(safeReport.summary, null, 2));
console.log("PART C UNIONS:", JSON.stringify(safeReport.unions, null, 2));
