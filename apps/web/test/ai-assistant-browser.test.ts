import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { chromium, type Browser, type Page } from "playwright";

const proofDir = path.resolve("execution/qa-2026-12-01/part-c-proofs");
const distDir = path.resolve("apps/web/dist");

function buildBrowserSamplePngBuffer(width = 400, height = 260): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const rowSize = 1 + width * 3;
  const raw = Buffer.alloc(rowSize * height);
  for (let y = 0; y < height; y++) {
    raw[y * rowSize] = 0;
    for (let x = 0; x < width; x++) {
      const idx = y * rowSize + 1 + x * 3;
      raw[idx] = (x * 19 + y * 29) & 0xff;
      raw[idx + 1] = (x * 37 + y * 11) & 0xff;
      raw[idx + 2] = (x * 7 + y * 53) & 0xff;
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    return Buffer.concat([len, Buffer.from(type, "ascii"), data, Buffer.alloc(4)]);
  };
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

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

function contentTypeFor(filePath: string): string {
  if (filePath.endsWith(".html")) return "text/html; charset=utf-8";
  if (filePath.endsWith(".js")) return "application/javascript; charset=utf-8";
  if (filePath.endsWith(".css")) return "text/css; charset=utf-8";
  if (filePath.endsWith(".json") || filePath.endsWith(".webmanifest")) return "application/json; charset=utf-8";
  if (filePath.endsWith(".woff2")) return "font/woff2";
  if (filePath.endsWith(".webp")) return "image/webp";
  if (filePath.endsWith(".png")) return "image/png";
  if (filePath.endsWith(".svg")) return "image/svg+xml";
  return "application/octet-stream";
}

async function signIn(
  page: Page,
  origin: string,
  accountType: "citizen" | "administrative",
  identifier: string,
) {
  await page.goto(`${origin}/login`);
  await page.locator(`input[name="login-account-type"][value="${accountType}"]`).click();
  await page.getByLabel("ইমেইল বা মোবাইল নম্বর", { exact: true }).fill(identifier);
  await page.getByLabel("পাসওয়ার্ড", { exact: true }).fill("Demo-Phase1!");
  await page.locator(".login-form button[type='submit']").click();
  await page.waitForURL((u) => !u.pathname.endsWith("/login"));
  await page.getByTestId("ai-chat-launcher-btn").waitFor();
}

test(
  "AI Support Assistant Phase 1 E2E: never-error open chat with no provider, live Bangla chat across public/citizen/admin, escalation ticket + admin reply & citizen-confirmed AI auto-fill",
  { timeout: 120000 },
  async () => {
    fs.mkdirSync(proofDir, { recursive: true });
    const errors: string[] = [];

    // Spin up temporary OpenAI-compatible mock LLM + combined API/dist host on 127.0.0.1:0
    const mockAi = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => {
        body += c;
      });
      req.on("end", () => {
        const parsed = JSON.parse(body || "{}");
        const msgs = parsed.messages ?? [];
        const sys = String(msgs.find((m: any) => m.role === "system")?.content ?? "");
        const last = String(msgs[msgs.length - 1]?.content ?? "");
        let reply =
          "জ্বি বলুন, আপনাকে কীভাবে সাহায্য করতে পারি? সনদের ফি, আবেদন ট্র্যাকিং বা ফরম পূরণের ব্যাপারে যেকোনো প্রশ্ন করতে পারেন।";
        if (sys.includes("Return ONLY a raw JSON array")) {
          reply = JSON.stringify([
            { fieldId: "reason_bn", value: "পাসপোর্ট ও দাপ্তরিক কাজের জন্য" },
          ]);
        } else if (last.includes("ওয়ারিশ") || last.includes("ওয়ারিশ") || last.toLowerCase().includes("warish")) {
          reply =
            "ওয়ারিশ সনদের জন্য আপনার ইউনিয়ন অফিসের নির্ধারিত ফি ও মৃত ব্যক্তির মৃত্যু সনদসহ ওয়ারিশদের তথ্য প্রয়োজন হয়। আবেদন শুরু করলে আমি প্রতিটি ঘর ধাপে ধাপে বুঝিয়ে দেবো।";
        } else if (last.includes("রিপোর্ট") || last.includes("পেন্ডিং") || last.includes("আয়")) {
          reply =
            "আজকের অফিস ও প্ল্যাটফর্ম রিপোর্টের সারসংক্ষেপ নিচের কার্ডে সংযুক্ত করা হয়েছে।";
        } else if (last.includes("সমাধান") || last.includes("টিকেট") || last.includes("অ্যাডমিন")) {
          reply =
            "আপনার বিষয়টি সরাসরি ইউনিয়ন অ্যাডমিনের দেখা প্রয়োজন। আমি নিচে একটি হেল্পডেস্ক টিকেট খোলার ব্যবস্থা করে দিচ্ছি — শুধু পাঠান চাপুন!\n[[ESCALATE_TICKET:certificate|নাগরিক সনদের তথ্য সহায়তা]]";
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { content: reply } }] }));
      });
    });
    await new Promise<void>((r) => mockAi.listen(0, "127.0.0.1", r));
    const mockAiBase = `http://127.0.0.1:${(mockAi.address() as any).port}/v1`;

    // Combined host serving /api/* via dynamically loaded Express `app` after PUBLIC_ORIGIN is bound
    let apiHandler: any = null;
    const combinedServer = http.createServer((req, res) => {
      const reqUrl = req.url || "/";
      if (reqUrl.startsWith("/api/") && apiHandler) {
        apiHandler(req, res);
        return;
      }
      const cleanPath = reqUrl.split("?")[0];
      let filePath = path.join(distDir, cleanPath === "/" ? "index.html" : cleanPath);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(distDir, "index.html");
      }
      res.writeHead(200, { "Content-Type": contentTypeFor(filePath) });
      fs.createReadStream(filePath).pipe(res);
    });
    await new Promise<void>((r) => combinedServer.listen(0, "127.0.0.1", r));
    const localOrigin = `http://127.0.0.1:${(combinedServer.address() as any).port}`;

    const origEnv = {
      AI_PROVIDER: process.env.AI_PROVIDER,
      AI_API_KEY: process.env.AI_API_KEY,
      AI_BASE_URL: process.env.AI_BASE_URL,
      PUBLIC_ORIGIN: process.env.PUBLIC_ORIGIN,
    };
    process.env.PUBLIC_ORIGIN = localOrigin;
    const appMod = await import("../../api/src/app.js");
    apiHandler = appMod.app;

    const browser = await launch();
    try {
      // A. Never-error (Md 2026-12-09): no provider configured -> chat stays
      // open and answers deterministically, no disabled notice.
      delete process.env.AI_PROVIDER;
      delete process.env.AI_API_KEY;
      delete process.env.AI_BASE_URL;
      process.env.PUBLIC_ORIGIN = localOrigin;

      const disCtx = await browser.newContext({ viewport: { width: 390, height: 640 } });
      await disCtx.addInitScript(() => localStorage.setItem("astra.language", "bn"));
      const disPage = await disCtx.newPage();
      disPage.on("pageerror", (e) => errors.push(`disabled: ${e.message}`));

      await signIn(disPage, localOrigin, "citizen", "citizen@alpha.local.test");
      await disPage.getByTestId("ai-chat-launcher-btn").click();
      await disPage.getByTestId("ai-chat-drawer").waitFor();
      assert.equal(await disPage.getByTestId("ai-disabled-notice").count(), 0);
      await disPage.getByTestId("ai-chat-input").fill("mair dimu");
      assert.equal(await disPage.getByTestId("ai-chat-send-btn").isDisabled(), false);
      await disPage.getByTestId("ai-chat-send-btn").click();
      await disPage.waitForFunction(() => /moja bujhlam|hashi pailo|hoop! Ami achi/.test(document.body.innerText));
      await disPage.screenshot({ path: path.join(proofDir, "ai-never-error-citizen-390.png") });
      await disCtx.close();

      // B. Enable AI provider env and verify FULL public + citizen + form autofill + proshashonik admin flow
      process.env.AI_PROVIDER = "openai_compatible";
      process.env.AI_BASE_URL = mockAiBase;
      process.env.AI_API_KEY = "e2e-local-ai-key";

      // B1. Public home page (1440x900): Dark mode, Banglish fee card, source badges & document clarity check
      const pubCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await pubCtx.addInitScript(() => localStorage.setItem("astra.language", "bn"));
      const pubPage = await pubCtx.newPage();
      pubPage.on("pageerror", (e) => errors.push(`public: ${e.message}`));

      await pubPage.goto(`${localOrigin}/`);
      await pubPage.getByTestId("ai-chat-launcher-btn").click();
      await pubPage.getByTestId("ai-chat-drawer").waitFor();
      await pubPage.getByTestId("ai-theme-toggle-btn").click();
      assert.equal(await pubPage.getByTestId("ai-chat-drawer").getAttribute("data-theme"), "dark");

      await pubPage.getByTestId("ai-chat-input").fill("warish sonoder fee koto taka Bangla ar English e?");
      await pubPage.getByTestId("ai-chat-send-btn").click();
      await pubPage.getByTestId("ai-card-fee").waitFor();
      await pubPage.getByTestId("ai-sources-list").waitFor();
      assert.equal(
        await pubPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        true,
      );
      await pubPage.screenshot({ path: path.join(proofDir, "ai-partc-dark-fee-1440.png") });

      // Upload a clean synthetic PNG in memory for Document Clarity Check (Feature #10, Security #15)
      await pubPage.getByTestId("ai-theme-toggle-btn").click();
      assert.equal(await pubPage.getByTestId("ai-chat-drawer").getAttribute("data-theme"), "light");
      const samplePngPath = path.join(proofDir, "_tmp-sample-nid.png");
      fs.writeFileSync(samplePngPath, buildBrowserSamplePngBuffer(480, 300));
      await pubPage.getByTestId("ai-doc-check-input").setInputFiles(samplePngPath);
      await pubPage.getByTestId("ai-card-clarity").waitFor();
      await pubPage.screenshot({ path: path.join(proofDir, "ai-partc-clarity-1440.png") });
      fs.rmSync(samplePngPath, { force: true });
      await pubCtx.close();

      // B2. Citizen mobile (390x640) escalation + Desktop form AI Auto-Fill confirmation
      const citCtx = await browser.newContext({ viewport: { width: 390, height: 640 } });
      await citCtx.addInitScript(() => localStorage.setItem("astra.language", "bn"));
      const citPage = await citCtx.newPage();
      citPage.on("pageerror", (e) => errors.push(`citizen: ${e.message}`));

      await signIn(citPage, localOrigin, "citizen", "citizen@alpha.local.test");
      await citPage.getByTestId("ai-chat-launcher-btn").click();
      await citPage.getByTestId("ai-chat-drawer").waitFor();
      await citPage.getByTestId("ai-chat-input").fill("আমার সমস্যার সমাধান হচ্ছে না, অ্যাডমিনের কাছে টিকেট খুলতে চাই");
      await citPage.getByTestId("ai-chat-send-btn").click();
      await citPage.getByTestId("ai-ticket-form").waitFor();
      await citPage.getByTestId("ai-ticket-submit-btn").click();
      const ticketConfirmation = citPage.locator(".ai-status-banner", { hasText: "HLP-" });
      await ticketConfirmation.waitFor();
      const confirmTxt = await ticketConfirmation.innerText();
      const matchNo = confirmTxt.match(/#(HLP-[A-Z0-9]+)/);
      assert.ok(matchNo, `Expected ticket number in ${confirmTxt}`);
      const ticketNo = matchNo[1];
      assert.equal(
        await citPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        true,
      );
      await citPage.screenshot({ path: path.join(proofDir, "ai-citizen-chat-escalate-390.png") });
      await citCtx.close();

      // B3. Citizen Desktop (1440x900) Service #2 Form -> AI Auto-Fill Suggestion + citizen check
      const formCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await formCtx.addInitScript(() => localStorage.setItem("astra.language", "bn"));
      const formPage = await formCtx.newPage();
      formPage.on("pageerror", (e) => errors.push(`form: ${e.message}`));

      await signIn(formPage, localOrigin, "citizen", "citizen@alpha.local.test");
      await formPage.getByTestId("citizen-service-grid").waitFor();
      await formPage.locator('[data-testid="citizen-service-grid"] .svc-card[data-service="2"]').click();
      await formPage.locator(".cd-modal-foot button:not(.secondary)").click();
      await formPage.getByTestId("serviceflow-assist-bar").waitFor();

      await formPage.getByTestId("nid-scan-toggle-btn").click();
      await formPage
        .getByTestId("nid-scan-input")
        .fill("Name: মোঃ আরিফ হোসেন\nFather: আব্দুল করিম\n19922617401000123");
      await formPage.getByTestId("ai-autofill-suggest-btn").click();
      await formPage.getByTestId("ai-autofill-review").waitFor();
      await formPage.screenshot({ path: path.join(proofDir, "ai-autofill-review-1440.png") });
      await formPage.getByTestId("ai-autofill-apply-btn").click();
      await formPage.locator('[data-testid="serviceflow-assist-bar"]').getByText(/বসানো হয়েছে/).waitFor();
      await formCtx.close();

      // B4. Proshashonik Admin (1440x900): Admin AI report card + sees chat transcript + replies to escalated ticket #HLP-...
      const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await adminCtx.addInitScript(() => localStorage.setItem("astra.language", "bn"));
      const adminPage = await adminCtx.newPage();
      adminPage.on("pageerror", (e) => errors.push(`admin: ${e.message}`));

      await signIn(adminPage, localOrigin, "administrative", "admin@alpha.local.test");
      await adminPage.getByTestId("ai-chat-launcher-btn").click();
      await adminPage.getByTestId("ai-chat-input").fill("আজকের পেন্ডিং ও দৈনিক অফিস রিপোর্ট দিন");
      await adminPage.getByTestId("ai-chat-send-btn").click();
      await adminPage.getByTestId("ai-card-report").last().waitFor();
      await adminPage.screenshot({ path: path.join(proofDir, "ai-partc-admin-report-1440.png") });
      await adminPage.locator('.ai-chat-header button[aria-label="বন্ধ করুন"]').click();

      await adminPage.getByRole("button", { name: "অফিস ব্যবস্থাপনা", exact: true }).click();
      await adminPage.getByTestId(`admin-ticket-${ticketNo}`).waitFor();
      await adminPage.getByTestId(`admin-ticket-transcript-${ticketNo}`).waitFor();
      await adminPage
        .getByTestId(`admin-ticket-reply-${ticketNo}`)
        .fill("আপনার বিষয়টি যাচাই করা হয়েছে, অনুগ্রহ করে সংশোধিত আবেদন জমা দিন।");
      await adminPage.getByTestId(`admin-ticket-resolve-${ticketNo}`).click();
      await adminPage.locator('[data-testid="admin-helpdesk-panel"]').getByText("RESOLVED").first().waitFor();
      await adminPage.screenshot({ path: path.join(proofDir, "ai-admin-reply-1440.png") });
      await adminCtx.close();

      // B5. Platform Owner (1440x900): Owner AI report card + Owner AI Audit Panel
      const ownerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await ownerCtx.addInitScript(() => localStorage.setItem("astra.language", "bn"));
      const ownerPage = await ownerCtx.newPage();
      ownerPage.on("pageerror", (e) => errors.push(`owner: ${e.message}`));

      await signIn(ownerPage, localOrigin, "administrative", "owner@astra.demo.test");
      await ownerPage.getByTestId("owner-ai-audit-panel").waitFor();
      await ownerPage.getByTestId("ai-chat-launcher-btn").click();
      await ownerPage.getByTestId("ai-chat-input").fill("ওনার রিপোর্ট — মোট আবেদন ও আয় কত?");
      await ownerPage.getByTestId("ai-chat-send-btn").click();
      await ownerPage.getByTestId("ai-card-report").last().waitFor();
      await ownerPage.screenshot({ path: path.join(proofDir, "ai-partc-owner-report-1440.png") });
      await ownerCtx.close();

      assert.deepEqual(errors, []);
    } finally {
      for (const [k, v] of Object.entries(origEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      await browser.close();
      await new Promise<void>((r) => combinedServer.close(() => r()));
      await new Promise<void>((r) => mockAi.close(() => r()));
    }
  },
);
