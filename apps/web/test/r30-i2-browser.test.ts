import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";

/**
 * R30 live-QA bugfix (I2, web) — browser proofs:
 * - BUG-8: AI chat keyboard flow — type → Enter → type → Enter with no
 *   mouse; focus must stay in (or return to) the input. Also the
 *   Bengali-input repro: a full Bangla sentence with spaces and "?"
 *   must arrive intact (the live-QA anomaly sent only "ট").
 * - BUG-7b: footer brand lockup — tagline must not overlap the
 *   DIGITALUNION wordmark (desktop + 390px), measured by bounding
 *   boxes, with screenshots.
 * - BUG-7c: service category chips wrap (no horizontal clipping).
 * - BUG-7e: the hero caption "মোহাম্মদপুর ইউনিয়ন পরিষদ, ঢাকা" must
 *   not appear in page text (it is baked into the hero photo —
 *   NOT-FIXED in code; this test pins that the page itself is clean).
 * - BUG-2d: service 45's card shows an honest "no document needed"
 *   line (derived count 0), not a missing line.
 *
 * Harness mirrors ai-assistant-browser.test.ts: a mock OpenAI-compatible
 * LLM + a combined server (Express app for /api/*, built dist for the
 * rest), so the test runs against the production bundle.
 */

const proofDir = path.resolve(
  "execution/qa-2026-12-08/r30-i2",
);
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
  if (filePath.endsWith(".json") || filePath.endsWith(".webmanifest"))
    return "application/json; charset=utf-8";
  if (filePath.endsWith(".woff2")) return "font/woff2";
  if (filePath.endsWith(".webp")) return "image/webp";
  if (filePath.endsWith(".png")) return "image/png";
  if (filePath.endsWith(".svg")) return "image/svg+xml";
  return "application/octet-stream";
}

async function startStack(): Promise<{
  origin: string;
  browser: Browser;
  close: () => Promise<void>;
}> {
  fs.mkdirSync(proofDir, { recursive: true });
  const mockAi = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => {
      body += c;
    });
    req.on("end", () => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                content:
                  "ট্রেড লাইসেন্সের ফি আপনার ইউনিয়ন অফিস নির্ধারণ করে। বিস্তারিত ফি চার্টে দেখুন।",
              },
            },
          ],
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
    let filePath = path.join(
      distDir,
      cleanPath === "/" ? "index.html" : cleanPath,
    );
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(distDir, "index.html");
    }
    res.writeHead(200, { "Content-Type": contentTypeFor(filePath) });
    fs.createReadStream(filePath).pipe(res);
  });
  await new Promise<void>((r) => combinedServer.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${(combinedServer.address() as any).port}`;

  process.env.PUBLIC_ORIGIN = origin;
  process.env.AI_PROVIDER = "openai_compatible";
  process.env.AI_BASE_URL = mockAiBase;
  process.env.AI_API_KEY = "test-mock-key";
  const appMod = await import("../../api/src/app.js");
  apiHandler = appMod.app;

  const browser = await launch();
  return {
    origin,
    browser,
    close: async () => {
      await browser.close();
      await new Promise<void>((r) => combinedServer.close(() => r()));
      await new Promise<void>((r) => mockAi.close(() => r()));
    },
  };
}

const activeTestId = async (page: Page) =>
  page.evaluate(() => document.activeElement?.getAttribute("data-testid"));

test(
  "R30-I2 BUG-8: AI chat keyboard flow — type, Enter, type, Enter, no mouse; Bengali spaces and ? intact",
  { timeout: 120000 },
  async () => {
    const { origin, browser, close } = await startStack();
    const errors: string[] = [];
    try {
      const ctx = await browser.newContext({
        viewport: { width: 1440, height: 900 },
      });
      await ctx.addInitScript(() =>
        localStorage.setItem("astra.language", "bn"),
      );
      const page = await ctx.newPage();
      page.on("pageerror", (e) => errors.push(e.message));

      await page.goto(`${origin}/`);
      await page.getByTestId("ai-chat-launcher-btn").click();
      await page.getByTestId("ai-chat-drawer").waitFor();
      await page.getByTestId("ai-chat-input").waitFor();

      // Opening the drawer focuses the input (data-autofocus / trap).
      await page.waitForFunction(
        () =>
          document.activeElement?.getAttribute("data-testid") ===
          "ai-chat-input",
        undefined,
        { timeout: 5000 },
      );

      // First message, typed key-by-key with NO mouse: Bangla with
      // spaces and "?" — the live-QA anomaly sent only "ট".
      const first = "ট্রেড লাইসেন্সের ফি কত?";
      await page.keyboard.type(first, { delay: 10 });
      assert.equal(
        await page.getByTestId("ai-chat-input").inputValue(),
        first,
        "Bengali input must arrive intact (spaces and ? preserved)",
      );
      await page.keyboard.press("Enter");
      await page
        .locator(".ai-msg.user", { hasText: first })
        .first()
        .waitFor({ timeout: 15000 });
      // After sending, focus is back in the input with no mouse.
      await page.waitForFunction(
        () =>
          document.activeElement?.getAttribute("data-testid") ===
          "ai-chat-input",
        undefined,
        { timeout: 5000 },
      );
      assert.equal(await activeTestId(page), "ai-chat-input");

      // Second message, same flow — no click between messages.
      const second = "আর কী কাগজপত্র লাগবে?";
      await page.keyboard.type(second, { delay: 10 });
      assert.equal(
        await page.getByTestId("ai-chat-input").inputValue(),
        second,
      );
      await page.keyboard.press("Enter");
      await page
        .locator(".ai-msg.user", { hasText: second })
        .first()
        .waitFor({ timeout: 15000 });
      await page.waitForFunction(
        () =>
          document.activeElement?.getAttribute("data-testid") ===
          "ai-chat-input",
        undefined,
        { timeout: 5000 },
      );
      assert.equal(await activeTestId(page), "ai-chat-input");
      assert.deepEqual(errors, []);
      await ctx.close();
    } finally {
      await close();
    }
  },
);

test(
  "R30-I2 BUG-7b/7c/7e + BUG-2d: footer lockup, chips wrap, hero caption, svc45 card",
  { timeout: 120000 },
  async () => {
    const { origin, browser, close } = await startStack();
    const errors: string[] = [];
    try {
      // Desktop 1440: footer lockup geometry + hero caption.
      const desk = await browser.newContext({
        viewport: { width: 1440, height: 900 },
      });
      await desk.addInitScript(() =>
        localStorage.setItem("astra.language", "bn"),
      );
      const page = await desk.newPage();
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(`${origin}/`);
      await page.locator(".du-footer").waitFor();
      const footerOverlap = await page.evaluate(() => {
        const footer = document.querySelector(".du-footer");
        if (!footer) return "no footer";
        const tag = footer.querySelector(".brand-lockup-tag");
        const en = footer.querySelector(".brand-lockup-en");
        const bn = footer.querySelector(".brand-lockup-bn");
        if (!tag || !en || !bn) return "lockup parts missing";
        const t = tag.getBoundingClientRect();
        const e = en.getBoundingClientRect();
        const b = bn.getBoundingClientRect();
        // The tagline must sit below the EN wordmark, not on top of it.
        if (t.top < e.bottom - 0.5) return `tag overlaps EN: tag.top=${t.top} en.bottom=${e.bottom}`;
        if (t.top < b.bottom - 0.5) return `tag overlaps BN: tag.top=${t.top} bn.bottom=${b.bottom}`;
        return null;
      });
      assert.equal(footerOverlap, null, String(footerOverlap));
      await page
        .locator(".du-footer")
        .screenshot({ path: path.join(proofDir, "footer-1440.png") });
      // The hero caption naming Mohammadpur lives only in the photo —
      // the page itself must not contain the string in text.
      const bodyText = await page.locator("body").innerText();
      assert.equal(
        bodyText.includes("মোহাম্মদপুর"),
        false,
        "page text must not name Mohammadpur (only Belabo exists)",
      );
      await desk.close();

      // 390px: same footer check, narrow viewport.
      const mob = await browser.newContext({
        viewport: { width: 390, height: 844 },
      });
      await mob.addInitScript(() =>
        localStorage.setItem("astra.language", "bn"),
      );
      const mpage = await mob.newPage();
      mpage.on("pageerror", (e) => errors.push(e.message));
      await mpage.goto(`${origin}/`);
      await mpage.locator(".du-footer").waitFor();
      const mobOverlap = await mpage.evaluate(() => {
        const footer = document.querySelector(".du-footer");
        if (!footer) return "no footer";
        const tag = footer.querySelector(".brand-lockup-tag");
        const en = footer.querySelector(".brand-lockup-en");
        if (!tag || !en) return "lockup parts missing";
        const t = tag.getBoundingClientRect();
        const e = en.getBoundingClientRect();
        return t.top < e.bottom - 0.5
          ? `tag overlaps EN at 390px: tag.top=${t.top} en.bottom=${e.bottom}`
          : null;
      });
      assert.equal(mobOverlap, null, String(mobOverlap));
      await mpage
        .locator(".du-footer")
        .screenshot({ path: path.join(proofDir, "footer-390.png") });
      await mob.close();

      // /services: chips wrap + svc45 honest docs line.
      const svc = await browser.newContext({
        viewport: { width: 1440, height: 900 },
      });
      await svc.addInitScript(() =>
        localStorage.setItem("astra.language", "bn"),
      );
      const spage = await svc.newPage();
      spage.on("pageerror", (e) => errors.push(e.message));
      await spage.goto(`${origin}/services`);
      await spage.locator(".service-category-filters").waitFor();
      const wrap = await spage.evaluate(
        () =>
          getComputedStyle(
            document.querySelector(".service-category-filters")!,
          ).flexWrap,
      );
      assert.equal(wrap, "wrap", "category chips must wrap, not scroll-clip");
      const card45 = spage.locator(".svc-card", {
        // Read the name from the catalog itself: the catalog spells it
        // with য় (U+09DF); a hand-typed য + ় (U+09AF U+09BC) renders
        // identically but never matches hasText.
        hasText: (
          JSON.parse(
            fs.readFileSync(
              path.resolve("apps/web/src/public-service-catalog.json"),
              "utf8",
            ),
          ) as { service_no: number; name_bn: string }[]
        ).find((row) => row.service_no === 45)!.name_bn,
      });
      await card45.first().waitFor({ timeout: 15000 });
      const card45Text = await card45.first().innerText();
      assert.ok(
        card45Text.includes("লাগবে না"),
        `svc45 card must show the honest no-document line, got: ${card45Text}`,
      );
      await svc.close();
      assert.deepEqual(errors, []);
    } finally {
      await close();
    }
  },
);
