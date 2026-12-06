import express from "express";
import fs from "node:fs";
import path from "node:path";

/**
 * SEO P8 cache policy for prerendered public HTML (design D6): a short
 * shared-cache lifetime with a long stale-while-revalidate window, so
 * crawlers and citizens get the static page fast and deploys propagate
 * within minutes.
 */
const PRERENDER_CACHE = "public, max-age=300, stale-while-revalidate=86400";
/** Dist-root files the SPA fallback must not swallow (robots, sitemap,
 *  favicons, fonts). seo-slugs.json is deliberately NOT in this list: it
 *  is a server-internal table read from disk, never served. */
const ROOT_FILE_EXTENSIONS = new Set([".txt", ".xml", ".png", ".ico", ".webp", ".svg", ".woff2"]);
/** PERF-R27: exact dist-root paths served despite their extension. The
 *  PWA service worker (sw.js) and web app manifest (manifest.webmanifest)
 *  404'd in production because ".js"/".webmanifest" are not in the
 *  extension set — so the service worker never registered. Exact paths
 *  only; arbitrary .js files stay 404. */
const ROOT_FILE_PATHS = new Set(["/sw.js", "/manifest.webmanifest", "/offline.html"]);
/** PERF-R27: stable-filename root assets (fonts, icons) cache for 30
 *  days. Trade-off: replacing an icon/font at the same URL needs a
 *  rename (or up to 30 days) to reach returning visitors. */
const ROOT_LONG_CACHE = "public, max-age=2592000";

/** BUNDLE06-R5 B5: the SPA's real URL routes. Extensionless paths outside
 *  this set are honest 404s (the shell is still served so the friendly
 *  Bangla not-found view renders, but with a 404 status — no soft-404).
 *  Mirrors the publicPages table in apps/web/src/PublicPortal.tsx plus the
 *  shell routes in main.tsx (/register-office, /payments/return). */
const SPA_EXACT_ROUTES = new Set([
  "/", "/services", "/offices", "/notices", "/help", "/witness", "/guide",
  "/tracking", "/verify", "/verify-email", "/login", "/register",
  // SEO-R1: the guide hub and fee chart.
  "/blog", "/fees",
  "/policies", "/privacy", "/terms", "/recover", "/register-office", "/payments/return",
]);
const SPA_PREFIX_ROUTES = ["/services/", "/offices/", "/verify/", "/blog/"];

/**
 * SEO-R1 GA4 hook: when the GA_MEASUREMENT_ID environment variable is
 * set (and looks like a GA4 measurement ID), every HTML response gets
 * the gtag snippet injected before </head>. No ID is ever hardcoded —
 * with the variable unset the pages are served byte-identical to the
 * build output. Production sets GA_MEASUREMENT_ID at deploy time.
 */
function gaSnippet(): string | null {
  const id = (process.env.GA_MEASUREMENT_ID ?? "").trim();
  if (!/^G-[A-Z0-9]{4,}$/i.test(id)) return null;
  return `<script async src="https://www.googletagmanager.com/gtag/js?id=${id}"></script><script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag('js',new Date());gtag('config','${id}');</script>`;
}
const htmlCache = new Map<string, { mtimeMs: number; body: string; checkedAt: number }>();
/** PERF-R27: re-stat a cached HTML file at most every 5s instead of a
 *  statSync on every request. dist only changes on deploy, which
 *  restarts the process, so a short TTL cannot serve stale HTML in
 *  practice. */
const HTML_STAT_TTL_MS = 5_000;
function sendHtml(res: express.Response, filePath: string) {
  const snippet = gaSnippet();
  if (!snippet) {
    res.sendFile(filePath);
    return;
  }
  try {
    const cached = htmlCache.get(filePath);
    if (cached && Date.now() - cached.checkedAt < HTML_STAT_TTL_MS) {
      res.type("html").send(cached.body);
      return;
    }
    const stat = fs.statSync(filePath);
    if (cached && cached.mtimeMs === stat.mtimeMs) {
      cached.checkedAt = Date.now();
      res.type("html").send(cached.body);
      return;
    }
    const raw = fs.readFileSync(filePath, "utf8");
    const body = raw.includes("</head>") ? raw.replace("</head>", `${snippet}</head>`) : raw;
    htmlCache.set(filePath, { mtimeMs: stat.mtimeMs, body, checkedAt: Date.now() });
    res.type("html").send(body);
  } catch {
    res.sendFile(filePath);
  }
}
/** PERF-R27: index the prerendered pages once at startup (URL path ->
 *  index.html file) instead of an existsSync per request. dist is
 *  immutable for the life of the process. */
function collectPrerenderedPages(directory: string): Map<string, string> {
  const pages = new Map<string, string>();
  const walk = (dir: string, rel: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (rel === "" && entry.name === "assets") continue;
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      const indexFile = path.join(dir, entry.name, "index.html");
      if (fs.existsSync(indexFile)) pages.set(`/${childRel}`, indexFile);
      walk(path.join(dir, entry.name), childRel);
    }
  };
  walk(directory, "");
  return pages;
}
function isKnownSpaRoute(requestPath: string): boolean {
  const normalized =
    requestPath.length > 1 && requestPath.endsWith("/")
      ? requestPath.slice(0, -1)
      : requestPath;
  if (SPA_EXACT_ROUTES.has(normalized)) return true;
  return SPA_PREFIX_ROUTES.some(
    (prefix) => normalized.startsWith(prefix) && normalized.length > prefix.length,
  );
}

/** Same-origin SPA delivery; API misses never fall through to HTML. */
export function mountWeb(app: express.Express, directory = path.resolve("apps/web/dist")) {
  if (!fs.existsSync(path.join(directory, "index.html"))) throw Error("Frontend build missing. Run npm run build before npm start.");

  // SEO P8 / Phase 8 (host hygiene): 301 www -> apex, derived from the
  // configured PUBLIC_ORIGIN. Active only for an HTTPS apex origin, so
  // local and staging hosts are never redirected.
  let apexHost: string | null = null;
  try {
    const origin = new URL(process.env.PUBLIC_ORIGIN ?? "");
    if (origin.protocol === "https:") apexHost = origin.host;
  } catch { /* no PUBLIC_ORIGIN — no redirect */ }
  if (apexHost) {
    app.use((req, res, next) => {
      if ((req.headers.host ?? "") === `www.${apexHost}`) {
        res.redirect(301, `https://${apexHost}${req.originalUrl}`);
        return;
      }
      next();
    });
  }

  // SEO P2: the legacy /services?service=N deep link 301s to the service's
  // slug URL. The number -> slug table is emitted by the prerender step
  // (dist/seo-slugs.json); without a prerendered build this is a no-op and
  // the SPA canonicalises the URL client-side instead.
  let slugByNumber: Record<string, string> = {};
  try {
    slugByNumber = JSON.parse(fs.readFileSync(path.join(directory, "seo-slugs.json"), "utf8"));
  } catch { /* no prerender table — SPA fallback handles it */ }
  // F-019: the set of valid service slugs, for the unknown-slug 404
  // below. Empty when no prerender table exists (dev), which disables
  // the check so local development keeps its client-side not-found view.
  const knownServiceSlugs = new Set(Object.values(slugByNumber));
  // PERF-R27: startup index of prerendered pages (see
  // collectPrerenderedPages); `prerendered` keeps its old meaning —
  // a prerendered build is present (services index exists).
  const prerenderedPages = collectPrerenderedPages(directory);
  const prerendered = prerenderedPages.has("/services");

  app.use("/assets", (req, res, next) => {
    let name: string;
    try { name = decodeURIComponent(req.path); } catch { res.sendStatus(400); return; }
    const full = path.resolve(directory, "assets", `.${name}`);
    const assetRoot = path.resolve(directory, "assets") + path.sep;
    if (!full.startsWith(assetRoot) || !/\.(js|css|svg|woff2)$/.test(full)) { next(); return; }
    const accepted = req.acceptsEncodings('br','gzip');
    const encoding = accepted === 'br' && fs.existsSync(full + ".br") ? "br" : accepted === 'gzip' && fs.existsSync(full + ".gz") ? "gzip" : null;
    res.setHeader("Vary", "Accept-Encoding");
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    if (encoding) {
      res.setHeader("Content-Encoding", encoding);
      res.type(path.extname(full));
      res.sendFile(full + (encoding === "br" ? ".br" : ".gz"));
    } else next();
  }, express.static(path.join(directory, "assets"), { immutable: true, maxAge: "1y", fallthrough: false }));
  app.get(/^(?!\/api(?:\/|$)|\/assets(?:\/|$)).*/, (req, res) => {
    // SEO P2: legacy service deep link -> slug URL (permanent).
    if (req.path === "/services" && typeof req.query.service === "string") {
      const slug = slugByNumber[req.query.service];
      if (slug) { res.redirect(301, `/services/${slug}`); return; }
    }
    const extension = path.extname(req.path);
    if (extension) {
      // Dist-root static files (robots.txt, sitemap.xml, favicons, fonts)
      // plus the exact PWA paths (sw.js, manifest.webmanifest).
      if (!ROOT_FILE_EXTENSIONS.has(extension) && !ROOT_FILE_PATHS.has(req.path)) { res.sendStatus(404); return; }
      const full = path.resolve(directory, `.${req.path}`);
      const root = path.resolve(directory) + path.sep;
      if (!full.startsWith(root) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
        res.sendStatus(404);
        return;
      }
      res.setHeader(
        "Cache-Control",
        // PERF-R27: the service worker script must revalidate so PWA
        // updates propagate; fonts/icons get 30d (stable filenames).
        req.path === "/sw.js"
          ? "no-cache"
          : extension === ".txt" || extension === ".xml"
            ? PRERENDER_CACHE
            : extension === ".woff2" || extension === ".png"
              ? ROOT_LONG_CACHE
              : "public, max-age=86400",
      );
      res.sendFile(full);
      return;
    }
    // SEO P4/P8: a prerendered public page wins over the SPA shell and
    // carries the public cache policy; every other route gets the shell
    // uncached, exactly as before.
    if (prerendered && req.path !== "/") {
      // PERF-R27: startup-index lookup instead of existsSync per request.
      // Pentest F-2: keep the resolve+prefix containment as defence in
      // depth (map values are built inside `directory` at startup, so
      // this can only fail if that invariant ever changes).
      const lookup =
        req.path.length > 1 && req.path.endsWith("/") ? req.path.slice(0, -1) : req.path;
      const candidate = prerenderedPages.get(lookup);
      const root = path.resolve(directory) + path.sep;
      if (candidate && path.resolve(candidate).startsWith(root)) {
        res.setHeader("Cache-Control", PRERENDER_CACHE);
        sendHtml(res, candidate);
        return;
      }
    }
    res.setHeader("Cache-Control", prerendered && req.path === "/" ? PRERENDER_CACHE : "no-store");
    if (!isKnownSpaRoute(req.path)) res.status(404);
    // F-019: a bad /services/<slug> is a client-side "not found" view
    // but the server used to answer HTTP 200 for it. The slug table is
    // server-side already (it reads dist/seo-slugs.json for the 301
    // above), so an unknown single-segment slug gets a real 404 while
    // the shell still serves the friendly not-found view. Skipped when
    // no prerender table exists (dev), where the SPA handles it.
    if (req.path.startsWith("/services/") && knownServiceSlugs.size > 0) {
      const slug = req.path.slice("/services/".length);
      if (slug.includes("/") || !knownServiceSlugs.has(slug)) res.status(404);
    }
    // SEO-R1: same honest-404 rule for blog articles — with a
    // prerendered build present, a /blog/<slug> with no prerendered
    // page is a missing article, not a 200.
    if (prerendered && req.path.startsWith("/blog/") && req.path.length > "/blog/".length) {
      res.status(404);
    }
    sendHtml(res, path.join(directory, "index.html"));
  });
  app.use((error: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(error.status === 404 ? 404 : 500).type("text").send(error.status === 404 ? "File not found." : "Unable to load page.");
  });
}
