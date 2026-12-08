import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";

const proofDir = path.resolve("execution/r29-phase3-proofs");
const distDir = path.resolve("apps/web/dist");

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
  "H10 & H6 UI E2E: Harin-style AI widget (service card, confidence, <=3 sources, verified actions, quick prompts) & Owner Verified Facts CRUD",
  { timeout: 120000 },
  async () => {
    fs.mkdirSync(proofDir, { recursive: true });
    const errors: string[] = [];

    const mockAi = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            choices: [{ message: { content: "ওয়ারিশ সনদের জন্য ধাপে ধাপে আবেদন করতে পারেন।" } }],
          }),
        );
      });
    });
    await new Promise<void>((r) => mockAi.listen(0, "127.0.0.1", r));
    const mockAiBase = `http://127.0.0.1:${(mockAi.address() as any).port}/v1`;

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
    process.env.AI_PROVIDER = "openai_compatible";
    process.env.AI_BASE_URL = mockAiBase;
    process.env.AI_API_KEY = "harin-browser-key";

    const appMod = await import("../../api/src/app.js");
    apiHandler = appMod.app;

    const browser = await launch();
    try {
      // 1. Citizen Desktop (1440x900): Harin widget card, confidence pill, <=3 sources & contact actions
      const desktopCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await desktopCtx.addInitScript(() => localStorage.setItem("astra.language", "bn"));
      const dPage = await desktopCtx.newPage();
      dPage.on("pageerror", (e) => errors.push(`desktop: ${e.message}`));

      await signIn(dPage, localOrigin, "citizen", "citizen@alpha.local.test");
      await dPage.getByTestId("ai-chat-launcher-btn").click();
      await dPage.getByTestId("ai-chat-drawer").waitFor();
      await dPage.getByTestId("ai-new-chat-btn").click();
      await dPage.getByTestId("ai-quick-replies").waitFor();

      await dPage.getByTestId("ai-chat-input").fill("ওয়ারিশ সনদের ফি কত আর কী কাগজ লাগে?");
      await dPage.getByTestId("ai-chat-send-btn").click();
      await dPage.getByTestId("ai-card-fee").last().waitFor();
      await dPage.getByTestId("ai-card-steps").last().waitFor();
      await dPage.getByTestId("ai-required-docs-count").last().waitFor();
      await dPage.getByTestId("ai-confidence-badge").last().waitFor();
      await dPage.getByTestId("ai-sources-list").last().waitFor();
      await dPage.getByTestId("ai-contact-actions").last().waitFor();
      await dPage.getByTestId("ai-contact-actions").last().scrollIntoViewIfNeeded();

      const sourceChips = await dPage.getByTestId("ai-sources-list").last().locator(".ai-source-chip").count();
      assert.ok(sourceChips >= 1 && sourceChips <= 3, `expected 1..3 sources, got ${sourceChips}`);
      assert.equal(await dPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
      await dPage.screenshot({ path: path.join(proofDir, "harin-widget-desktop-1440.png") });
      await desktopCtx.close();

      // 2. Public Mobile (390x844): Widget responsive layout without overflow
      const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      await mobileCtx.addInitScript(() => localStorage.setItem("astra.language", "bn"));
      const mPage = await mobileCtx.newPage();
      mPage.on("pageerror", (e) => errors.push(`mobile: ${e.message}`));
      await mPage.goto(`${localOrigin}/`);
      await mPage.getByTestId("ai-chat-launcher-btn").click();
      await mPage.getByTestId("ai-chat-input").fill("ওয়ারিশ সনদের ফি কত আর কী কাগজ লাগে?");
      await mPage.getByTestId("ai-chat-send-btn").click();
      await mPage.getByTestId("ai-card-fee").last().waitFor();
      await mPage.getByTestId("ai-confidence-badge").last().waitFor();
      await mPage.getByTestId("ai-confidence-badge").last().scrollIntoViewIfNeeded();
      assert.equal(await mPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
      await mPage.screenshot({ path: path.join(proofDir, "harin-widget-mobile-390.png") });
      await mobileCtx.close();

      // 3. Owner Desktop (1440x900) & Mobile (390x844): #owner-health -> Verified Facts CRUD UI
      const ownerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await ownerCtx.addInitScript(() => localStorage.setItem("astra.language", "bn"));
      const oPage = await ownerCtx.newPage();
      oPage.on("pageerror", (e) => errors.push(`owner: ${e.message}`));

      await signIn(oPage, localOrigin, "administrative", "owner@astra.demo.test");
      await oPage.locator('a[href="#owner-health"]').click();
      const factsPanel = oPage.getByTestId("owner-ai-verified-facts");
      await factsPanel.waitFor();
      await oPage.getByTestId("ai-fact-row-office_address").waitFor();
      // R30 BUG-3: the authored office_hours fact (unpublished Sun-Thu 9-5
      // + পৌরসভা) was deleted by migration 115 — it must not reappear.
      assert.equal(await oPage.getByTestId("ai-fact-row-office_hours").count(), 0);
      await factsPanel.scrollIntoViewIfNeeded();
      await oPage.screenshot({ path: path.join(proofDir, "harin-owner-facts-1440.png") });

      await oPage.setViewportSize({ width: 390, height: 844 });
      await factsPanel.scrollIntoViewIfNeeded();
      assert.equal(await oPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
      await oPage.screenshot({ path: path.join(proofDir, "harin-owner-facts-390.png") });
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
