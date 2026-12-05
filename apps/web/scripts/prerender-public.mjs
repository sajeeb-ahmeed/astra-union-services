/**
 * SEO-STRATEGY-01, development plan P4 (+ P6 sitemap, P7 JSON-LD):
 * build-time prerender of the public layer.
 *
 * For every public URL (home, services hub, 47 service pages, offices hub,
 * one page per office, verify landing) this writes a complete static HTML
 * document into apps/web/dist/<path>/index.html whose first response
 * already contains the page's title, meta, canonical, Open Graph tags,
 * JSON-LD and full body content (design D3/D4). The same document loads
 * the normal SPA bundle; main.tsx renders with createRoot, so on load the
 * app replaces the static content and takes over — no hydration mismatch.
 *
 * Data sources, in order:
 *   - services: apps/web/src/public-service-catalog.json + the SEO
 *     registry (src/seo/service-seo.ts, imported through the tsx loader);
 *   - offices: SEO_OFFICES_SNAPSHOT (JSON file) -> GET
 *     {SEO_API_BASE}/api/v1/offices?pageSize=100 (default API base
 *     http://127.0.0.1:3041) -> a Belabo-only fallback snapshot (the one
 *     live office). Per-service office availability likewise comes from
 *     /api/v1/services/<no>/office-info when the API answers.
 * The build NEVER fails because an API is absent (CI builds have none):
 * it falls back and says so in its output.
 *
 * Also emits dist/sitemap.xml (P6) and dist/seo-slugs.json (the
 * service-number -> slug table the API uses for the /services?service=N
 * 301 redirect, P2/P8).
 *
 * Run after `vite build`:  node --import tsx apps/web/scripts/prerender-public.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(webRoot, "dist");
if (!fs.existsSync(path.join(dist, "index.html"))) {
  console.error("prerender: apps/web/dist/index.html missing — run vite build first.");
  process.exit(1);
}

const registry = await import("../src/seo/service-seo.ts");
const {
  SERVICE_SEO,
  SITE_ORIGIN,
  SITE_NAME,
  OG_IMAGE_PATH,
  HOME_SEO,
  SERVICES_HUB_SEO,
  OFFICES_HUB_SEO,
  VERIFY_SEO,
  catalogEntry,
  faqFor,
  officeDescription,
  officeTitle,
  serviceDescription,
  serviceFormFacts,
  servicePath,
  serviceTitle,
  stepsFor,
} = registry;
// SEO-R1: blog/guide registry (articles compose from the same registry
// data + the service's own form facts, so prerender and client agree).
const blogRegistry = await import("../src/seo/blog-articles.ts");
const {
  BLOG_ARTICLES,
  BLOG_SEO,
  FEES_SEO,
  TRACKING_SEO,
  STATUS_GUIDE,
  FEE_HONESTY,
  articleForService,
  articleServiceLink,
  blogPath,
  composeArticle,
} = blogRegistry;
// F-004: the FAQ JSON-LD must carry the same schema-derived item the
// client renders — the form facts come from the shared schemas package
// (node-side here, so no bundle cost).
const { getServiceSchema } = await import("@astra/shared-schemas");
const catalog = JSON.parse(
  fs.readFileSync(path.join(webRoot, "src", "public-service-catalog.json"), "utf8"),
);

const esc = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/* The SPA bundle tags, reused verbatim from the built shell so prerendered
 * pages boot the exact same app. */
const shell = fs.readFileSync(path.join(dist, "index.html"), "utf8");
const scriptTags = [...shell.matchAll(/<script type="module"[^>]*><\/script>/g)].map((m) => m[0]);
// F-015: stylesheets belong in <head> (render-blocking). At the end of <body>
// they arrived after #root had already painted the unstyled fallback.
const styleTags = [...shell.matchAll(/<link rel="stylesheet"[^>]*>/g)].map((m) => m[0]);
const bundleTags = [...scriptTags, ...styleTags];
if (!bundleTags.length) {
  console.error("prerender: no bundle tags found in the built shell.");
  process.exit(1);
}

/* ---------------- offices data ---------------- */
const FALLBACK_OFFICES = [
  {
    slug: "belabo-up",
    nameBn: "বেলাবো ইউনিয়ন পরিষদ",
    nameEn: "Belabo Union Parishad",
    upazila: "বেলাবো",
    district: "নরসিংদী",
    division: "ঢাকা",
  },
];
async function loadOffices() {
  const snapshotPath = process.env.SEO_OFFICES_SNAPSHOT;
  if (snapshotPath && fs.existsSync(snapshotPath)) {
    const parsed = JSON.parse(fs.readFileSync(snapshotPath, "utf8"));
    const list = Array.isArray(parsed) ? parsed : parsed.items ?? [];
    console.log(`prerender: offices from snapshot file (${list.length}).`);
    return list;
  }
  const base = process.env.SEO_API_BASE ?? "http://127.0.0.1:3041";
  try {
    const response = await fetch(`${base}/api/v1/offices?pageSize=100`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw Error(`HTTP ${response.status}`);
    const data = await response.json();
    const list = Array.isArray(data) ? data : data.items ?? [];
    console.log(`prerender: offices from API ${base} (${list.length}).`);
    return list;
  } catch {
    console.log("prerender: offices API unreachable — Belabo fallback snapshot.");
    return FALLBACK_OFFICES;
  }
}
async function loadServiceOffices(no) {
  const base = process.env.SEO_API_BASE ?? "http://127.0.0.1:3041";
  try {
    const response = await fetch(`${base}/api/v1/services/${no}/office-info`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    const data = await response.json();
    return Array.isArray(data.offices) ? data.offices : null;
  } catch {
    return null;
  }
}
async function loadOfficeDetail(slug) {
  const base = process.env.SEO_API_BASE ?? "http://127.0.0.1:3041";
  try {
    const response = await fetch(`${base}/api/v1/offices/${encodeURIComponent(slug)}`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}
const officeName = (o) => ({
  bn: o.nameBn ?? o.name_bn ?? "",
  en: o.nameEn ?? o.name_en ?? "",
});
const officeArea = (o) =>
  [o.upazila, o.district, o.division].filter(Boolean).join(" · ");

/* ---------------- document template ---------------- */
function jsonLdScript(data) {
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`;
}
function head({ title, description, canonicalPath, jsonLd = [], robots = "index, follow" }) {
  const canonical = `${SITE_ORIGIN}${canonicalPath}`;
  return `<meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="theme-color" content="#04592c" />
    <meta name="google-site-verification" content="Aas8AcrBXQVY3aMv6Rd1PkLjQtuH_QALIs657PLg7WM" />
    <title>${esc(title)}</title>
    <meta name="description" content="${esc(description)}" />
    <meta name="robots" content="${robots}" />
    <link rel="canonical" href="${canonical}" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="${SITE_NAME}" />
    <meta property="og:title" content="${esc(title)}" />
    <meta property="og:description" content="${esc(description)}" />
    <meta property="og:url" content="${canonical}" />
    <meta property="og:image" content="${SITE_ORIGIN}${OG_IMAGE_PATH}" />
    <meta name="twitter:card" content="summary" />
    <meta name="twitter:title" content="${esc(title)}" />
    <meta name="twitter:description" content="${esc(description)}" />
    <meta name="twitter:image" content="${SITE_ORIGIN}${OG_IMAGE_PATH}" />
    <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png" />
    <link rel="icon" type="image/png" sizes="192x192" href="/favicon-192.png" />
    <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
    <link rel="manifest" href="/manifest.webmanifest" />
    <link rel="preload" href="/fonts/noto-sans-bengali-bengali-400-normal.woff2" as="font" type="font/woff2" crossorigin />
    ${jsonLd.map(jsonLdScript).join("\n    ")}
    ${styleTags.join("\n    ")}`;
}
function page({ title, description, canonicalPath, jsonLd, body }) {
  return `<!doctype html>
<html lang="bn">
  <head>
    ${head({ title, description, canonicalPath, jsonLd })}
  </head>
  <body>
    <div id="root"><div class="seo-fallback">${body}</div></div>
    ${scriptTags.join("\n    ")}
  </body>
</html>
`;
}
const headerHtml = `<header><nav aria-label="প্রধান মেনু">
      <a href="/">${SITE_NAME}</a> ·
      <a href="/services">নাগরিক সেবা</a> ·
      <a href="/offices">ইউনিয়ন অফিস</a> ·
      <a href="/verify">সনদ যাচাই</a> ·
      <a href="/tracking">আবেদনের অবস্থা</a> ·
      <a href="/blog">সনদ গাইড</a> ·
      <a href="/fees">ফি চার্ট</a> ·
      <a href="/register">নিবন্ধন</a> ·
      <a href="/login">লগইন</a> ·
      <a href="/register-office">অফিস অ্যাকাউন্ট</a>
    </nav></header>`;
const footerHtml = `<footer>
      <nav aria-label="সেবা">
        <a href="/services">সব নাগরিক সেবা</a> ·
        <a href="/offices">অংশগ্রহণকারী অফিস</a> ·
        <a href="/verify">সনদ যাচাই</a> ·
        <a href="/blog">সনদ গাইড</a> ·
        <a href="/fees">ফি চার্ট</a>
      </nav>
      <p>© ${new Date().getFullYear()} ${SITE_NAME} · স্মার্ট ইউনিয়ন, স্মার্ট বাংলাদেশ</p>
    </footer>`;

/* SEO-R1: taka formatting identical to the client's ServicePriceList
 * (integer minor units, Bangla digits) for the per-office fee lines. */
const bnDigits = (value) => String(value).replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[Number(d)]);
const taka = (minor) => {
  const n = Number(minor ?? 0);
  const text = `৳${Math.trunc(n / 100).toLocaleString("en-IN")}${n % 100 ? `.${String(n % 100).padStart(2, "0")}` : ""}`;
  return bnDigits(text);
};
/* One office's published policy (fee, time, documents) as the client
 * renders it — only when the office-info API answered at build time. */
function officePolicyHtml(o) {
  if (o.policyVersion == null) return "";
  const delivery = (o.deliveryModes ?? [])
    .map((mode) =>
      mode === "office_collection"
        ? `অফিস থেকে সংগ্রহ ${taka(o.officeCollectionFeeMinor)}`
        : `ডিজিটাল কপি ${taka(o.digitalCopyFeeMinor)}`,
    )
    .join(" · ");
  const urgent = (o.urgencies ?? []).includes("urgent")
    ? ` · জরুরি (অতিরিক্ত) ${taka(o.emergencySurchargeMinor)}`
    : "";
  const docs = (o.requiredDocuments ?? []).map((d) => d.bn ?? d.en ?? "").filter(Boolean);
  return `<p><strong>অফিসের সেবা ফি:</strong> ${taka((o.statutoryFeeMinor ?? 0) + (o.processingFeeMinor ?? 0))}${delivery ? ` · ${esc(delivery)}` : ""}${esc(urgent)}</p>
        <p><strong>সেবা প্রদানের সময়:</strong> ${o.charterDays ? `${bnDigits(o.charterDays)} দিন` : "অফিস সময় উল্লেখ করেনি"}</p>
        ${
          docs.length
            ? `<p><strong>প্রয়োজনীয় কাগজপত্র:</strong></p><ul>${docs.map((d) => `<li>${esc(d)}</li>`).join("")}</ul>`
            : `<p>অফিস আলাদা করে কোনো কাগজপত্রের তালিকা প্রকাশ করেনি।</p>`
        }`;
}
function breadcrumbs(items) {
  return `<nav aria-label="breadcrumb"><ol>${items
    .map((item, i) =>
      item.path
        ? `<li><a href="${item.path}">${esc(item.label)}</a></li>`
        : `<li aria-current="page">${esc(item.label)}</li>`,
    )
    .join("")}</ol></nav>`;
}
function breadcrumbJsonLd(items) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: item.label,
      ...(item.path ? { item: `${SITE_ORIGIN}${item.path}` } : {}),
    })),
  };
}

/* ---------------- pages ---------------- */
const written = [];
function writePage(canonicalPath, html) {
  const target =
    canonicalPath === "/"
      ? path.join(dist, "index.html")
      : path.join(dist, canonicalPath.replace(/^\//, ""), "index.html");
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, html);
  written.push(canonicalPath);
}

const offices = await loadOffices();

/* Home */
writePage(
  "/",
  page({
    title: HOME_SEO.title.bn,
    description: HOME_SEO.description.bn,
    canonicalPath: "/",
    jsonLd: [
      {
        "@context": "https://schema.org",
        "@type": "Organization",
        name: SITE_NAME,
        url: `${SITE_ORIGIN}/`,
        logo: `${SITE_ORIGIN}${OG_IMAGE_PATH}`,
      },
      {
        "@context": "https://schema.org",
        "@type": "WebSite",
        name: SITE_NAME,
        url: `${SITE_ORIGIN}/`,
        inLanguage: "bn",
      },
    ],
    body: `${headerHtml}
    <main>
      <h1>ইউনিয়ন পরিষদ অনলাইন সেবা — ৪৭টি সনদ ও প্রত্যয়ন</h1>
      <p>${esc(HOME_SEO.description.bn)}</p>
      <h2>সব সেবা</h2>
      <ul>
        ${catalog
          .map(
            (s) =>
              `<li><a href="${servicePath(s.service_no)}">${esc(s.name_bn)} — ${esc(s.name_en)}</a></li>`,
          )
          .join("\n        ")}
      </ul>
      <h2>সনদ গাইড</h2>
      <ul>
        ${BLOG_ARTICLES.map(
          (a) => `<li><a href="${blogPath(a.slug)}">${esc(a.title.bn)}</a></li>`,
        ).join("\n        ")}
      </ul>
      <p><a href="/verify">সনদ যাচাই করুন</a> · <a href="/offices">অংশগ্রহণকারী অফিস দেখুন</a> · <a href="/fees">ফি চার্ট দেখুন</a></p>
    </main>
    ${footerHtml}`,
  }),
);

/* Services hub */
const categories = [...new Set(catalog.map((s) => s.category_en))];
writePage(
  "/services",
  page({
    title: SERVICES_HUB_SEO.title.bn,
    description: SERVICES_HUB_SEO.description.bn,
    canonicalPath: "/services",
    jsonLd: [
      breadcrumbJsonLd([
        { label: "হোম", path: "/" },
        { label: "নাগরিক সেবা" },
      ]),
      {
        "@context": "https://schema.org",
        "@type": "ItemList",
        itemListElement: catalog.map((s, i) => ({
          "@type": "ListItem",
          position: i + 1,
          name: s.name_bn,
          url: `${SITE_ORIGIN}${servicePath(s.service_no)}`,
        })),
      },
    ],
    body: `${headerHtml}
    <main>
      ${breadcrumbs([{ label: "হোম", path: "/" }, { label: "নাগরিক সেবা" }])}
      <h1>সব নাগরিক সেবা</h1>
      <p>${esc(SERVICES_HUB_SEO.description.bn)}</p>
      ${categories
        .map(
          (category) => `<h2>${esc(category)}</h2>
      <ul>
        ${catalog
          .filter((s) => s.category_en === category)
          .map(
            (s) =>
              `<li><a href="${servicePath(s.service_no)}">${esc(s.name_bn)} — ${esc(s.name_en)}</a></li>`,
          )
          .join("\n        ")}
      </ul>`,
        )
        .join("\n      ")}
    </main>
    ${footerHtml}`,
  }),
);

/* Service pages (design D4) */
for (const seo of SERVICE_SEO) {
  const entry = catalogEntry(seo.no);
  const canonicalPath = servicePath(seo.no);
  // F-004: same form facts the client page derives, so the FAQPage
  // JSON-LD and the visible FAQ stay the same data.
  let formFacts;
  try {
    formFacts = serviceFormFacts(getServiceSchema(seo.no));
  } catch {
    formFacts = undefined;
  }
  const faq = faqFor(seo, formFacts);
  const serviceOffices = await loadServiceOffices(seo.no);
  const offeringOffices = serviceOffices ?? offices;
  const related = seo.related.map((n) => ({
    entry: catalogEntry(n),
    path: servicePath(n),
  }));
  writePage(
    canonicalPath,
    page({
      title: serviceTitle(seo, "bn"),
      description: serviceDescription(seo, "bn"),
      canonicalPath,
      jsonLd: [
        {
          "@context": "https://schema.org",
          "@type": "GovernmentService",
          name: entry.name_bn,
          alternateName: entry.name_en,
          serviceType: entry.category_en,
          provider: { "@type": "GovernmentOffice", name: "ইউনিয়ন পরিষদ" },
          areaServed: { "@type": "Country", name: "Bangladesh" },
          url: `${SITE_ORIGIN}${canonicalPath}`,
        },
        {
          "@context": "https://schema.org",
          "@type": "FAQPage",
          mainEntity: faq.map((item) => ({
            "@type": "Question",
            name: item.q.bn,
            acceptedAnswer: { "@type": "Answer", text: item.a.bn },
          })),
        },
        breadcrumbJsonLd([
          { label: "হোম", path: "/" },
          { label: "নাগরিক সেবা", path: "/services" },
          { label: entry.name_bn },
        ]),
      ],
      body: `${headerHtml}
    <main>
      ${breadcrumbs([
        { label: "হোম", path: "/" },
        { label: "নাগরিক সেবা", path: "/services" },
        { label: entry.name_bn },
      ])}
      <h1>${esc(entry.name_bn)}</h1>
      <p lang="en">${esc(entry.name_en)} · ${esc(seo.banglish)}</p>
      <p>${esc(seo.introBn)}</p>
      ${seo.noteBn ? `<p><strong>দ্রষ্টব্য:</strong> ${esc(seo.noteBn)}</p>` : ""}
      <h2>এক নজরে</h2>
      <ul>
        <li><strong>ইস্যুকারী:</strong> অংশগ্রহণকারী ইউনিয়ন পরিষদ / পৌরসভা / সিটি কর্পোরেশন অফিস</li>
        <li><strong>সনদের ধরন:</strong> QR কোড দিয়ে অনলাইনে যাচাইযোগ্য ডিজিটাল সনদ</li>
        <li><strong>ফি ও সময়:</strong> প্রতিটি অফিস নিজে নির্ধারণ করে — নিচে অফিসের তালিকায় প্রকাশিত</li>
      </ul>
      <h2>কারা আবেদন করতে পারবেন</h2>
      ${
        seo.eligibilityBn
          ? `<p>${esc(seo.eligibilityBn)}</p>`
          : `<p>এই সেবার জন্য কারা আবেদন করতে পারবেন তা এখনও প্রকাশ করা হয়নি।</p>`
      }
      <h2>প্রয়োজনীয় কাগজপত্র ও তথ্য</h2>
      ${
        formFacts?.documents?.length
          ? `<p>ফরমে নিচের নথি যুক্ত করতে হয়:</p><ul>${formFacts.documents
              .map(
                (d) =>
                  `<li>${esc(d.label.bn)}${d.required ? " (বাধ্যতামূলক)" : " (ঐচ্ছিক)"}${d.description ? ` — ${esc(d.description.bn)}` : ""}</li>`,
              )
              .join("")}</ul>`
          : ""
      }
      ${
        formFacts?.fields?.length
          ? `<p>ফরমে নিচের তথ্যগুলো লিখতে হবে: ${esc(formFacts.fields.map((f) => f.bn).join(", "))}।${formFacts.attachmentsAsked ? " ফরমে চাওয়া হলে প্রয়োজনীয় নথির স্ক্যান বা ছবি যুক্ত করতে হবে।" : ""}</p>`
          : ""
      }
      <p>এছাড়া প্রয়োজনীয় কাগজপত্র প্রতিটি অফিস নিজে নির্ধারণ করে নিচের অফিসভিত্তিক অংশে প্রকাশ করে। আবেদনের আগে আপনার অফিসের প্রকাশিত তালিকা দেখে নিন।</p>
      <h2>কীভাবে আবেদন করবেন</h2>
      <ol>
        ${stepsFor(seo, formFacts)
          .map((step) => `<li>${esc(step.bn)}</li>`)
          .join("\n        ")}
      </ol>
      <h2>কোন অফিসে পাবেন</h2>
      ${
        serviceOffices
          ? offeringOffices
              .map((o) => {
                const name = officeName(o);
                return `<article><h3><a href="/offices/${esc(o.slug)}">${esc(name.bn)}</a>${officeArea(o) ? ` — ${esc(officeArea(o))}` : ""}</h3>${
                  o.policyVersion == null
                    ? `<p>এই অফিস এখনও এই সেবার ফি, সময় ও কাগজপত্র প্রকাশ করেনি।</p>`
                    : officePolicyHtml(o)
                }</article>`;
              })
              .join("\n      ")
          : `<p>অংশগ্রহণকারী অফিসের তালিকা দেখুন: <a href="/offices">ইউনিয়ন অফিস</a>। প্রতিটি অফিস এই সেবার ফি, সময় ও প্রয়োজনীয় কাগজপত্র নিজে প্রকাশ করে।</p>`
      }
      ${
        articleForService(seo.no)
          ? `<p><a href="${blogPath(articleForService(seo.no).slug)}">বিস্তারিত গাইড পড়ুন: ${esc(articleForService(seo.no).title.bn)}</a> · <a href="/fees">সব সেবার ফি চার্ট</a></p>`
          : `<p><a href="/fees">সব সেবার ফি চার্ট</a></p>`
      }
      <h2>সাধারণ প্রশ্ন</h2>
      ${faq
        .map(
          (item) => `<article><h3>${esc(item.q.bn)}</h3><p>${esc(item.a.bn)}</p></article>`,
        )
        .join("\n      ")}
      <h2>সম্পর্কিত সেবা</h2>
      <ul>
        ${related
          .map(
            (r) => `<li><a href="${r.path}">${esc(r.entry.name_bn)} — ${esc(r.entry.name_en)}</a></li>`,
          )
          .join("\n        ")}
      </ul>
      <p><a href="/login">আবেদন করতে লগইন করুন</a> · <a href="/register">নতুন অ্যাকাউন্ট খুলুন</a></p>
    </main>
    ${footerHtml}`,
    }),
  );
}

/* Offices hub */
writePage(
  "/offices",
  page({
    title: OFFICES_HUB_SEO.title.bn,
    description: OFFICES_HUB_SEO.description.bn,
    canonicalPath: "/offices",
    jsonLd: [
      breadcrumbJsonLd([
        { label: "হোম", path: "/" },
        { label: "ইউনিয়ন অফিস" },
      ]),
    ],
    body: `${headerHtml}
    <main>
      ${breadcrumbs([{ label: "হোম", path: "/" }, { label: "ইউনিয়ন অফিস" }])}
      <h1>অংশগ্রহণকারী ইউনিয়ন পরিষদ অফিস</h1>
      <p>${esc(OFFICES_HUB_SEO.description.bn)}</p>
      <ul>
        ${offices
          .map((o) => {
            const name = officeName(o);
            return `<li><a href="/offices/${esc(o.slug)}">${esc(name.bn)} — ${esc(name.en)}</a>${officeArea(o) ? ` · ${esc(officeArea(o))}` : ""}</li>`;
          })
          .join("\n        ")}
      </ul>
    </main>
    ${footerHtml}`,
  }),
);

/* Office pages (P10) */
for (const o of offices) {
  const name = officeName(o);
  const canonicalPath = `/offices/${o.slug}`;
  const detail = await loadOfficeDetail(o.slug);
  const offered = detail?.services
    ? detail.services
        .filter((s) => s.enabled !== false)
        .map((s) => s.serviceNo || s.service_no)
        .filter(Boolean)
    : [];
  writePage(
    canonicalPath,
    page({
      title: officeTitle(name).bn,
      description: officeDescription(name).bn,
      canonicalPath,
      jsonLd: [
        {
          "@context": "https://schema.org",
          "@type": "GovernmentOffice",
          name: name.bn,
          alternateName: name.en,
          url: `${SITE_ORIGIN}${canonicalPath}`,
          address: {
            "@type": "PostalAddress",
            addressLocality: o.upazila ?? undefined,
            addressRegion: o.district ?? undefined,
            addressCountry: "BD",
          },
        },
        breadcrumbJsonLd([
          { label: "হোম", path: "/" },
          { label: "ইউনিয়ন অফিস", path: "/offices" },
          { label: name.bn },
        ]),
      ],
      body: `${headerHtml}
    <main>
      ${breadcrumbs([
        { label: "হোম", path: "/" },
        { label: "ইউনিয়ন অফিস", path: "/offices" },
        { label: name.bn },
      ])}
      <h1>${esc(name.bn)}</h1>
      <p>${esc(officeDescription(name).bn)}</p>
      ${officeArea(o) ? `<p>${esc(officeArea(o))}</p>` : ""}
      <h2>এই অফিসের সেবা</h2>
      ${
        offered.length
          ? `<ul>${offered
              .map((no) => {
                const e = catalogEntry(no);
                return `<li><a href="${servicePath(no)}">${esc(e.name_bn)} — ${esc(e.name_en)}</a></li>`;
              })
              .join("")}</ul>`
          : `<p>সব সেবার তালিকা দেখুন: <a href="/services">নাগরিক সেবা</a>। প্রতিটি সেবার পেজে এই অফিসের ফি, সময় ও প্রয়োজনীয় কাগজপত্র প্রকাশিত থাকে।</p>`
      }
      <p><a href="/register">এই অফিসে অ্যাকাউন্ট খুলুন</a></p>
    </main>
    ${footerHtml}`,
    }),
  );
}

/* Verify landing (indexable; result URLs are noindex by design D1) */
writePage(
  "/verify",
  page({
    title: VERIFY_SEO.title.bn,
    description: VERIFY_SEO.description.bn,
    canonicalPath: "/verify",
    jsonLd: [
      {
        "@context": "https://schema.org",
        "@type": "WebPage",
        name: VERIFY_SEO.title.bn,
        url: `${SITE_ORIGIN}/verify`,
        about: { "@type": "Organization", name: SITE_NAME, url: `${SITE_ORIGIN}/` },
      },
    ],
    body: `${headerHtml}
    <main>
      <h1>সনদ যাচাই</h1>
      <p>${esc(VERIFY_SEO.description.bn)}</p>
      <form action="/verify" method="get">
        <label for="verify-search">সনদ নম্বর</label>
        <input id="verify-search" name="searchText" required />
        <button type="submit">যাচাই করুন</button>
      </form>
      <p>সনদের ওপরের QR কোড স্ক্যান করলেও সরাসরি যাচাই পেজে পৌঁছানো যায়।</p>
      <h2>কীভাবে যাচাই করবেন</h2>
      <ol>
        <li>সনদে ছাপা QR কোডটি মোবাইলের ক্যামেরা দিয়ে স্ক্যান করুন — যাচাই পেজ সরাসরি খুলবে।</li>
        <li>অথবা উপরের বাক্সে সনদের নম্বরটি (১৪ সংখ্যার) লিখে 'যাচাই করুন' চাপুন। বাংলা সংখ্যায় লিখলেও চলবে।</li>
        <li>অথবা QR কোডের লিংক বা যাচাই কোডটি বাক্সে বসান।</li>
      </ol>
      <h2>যাচাই ফলাফলে কী দেখা যায়</h2>
      <p>ফলাফলে সনদধারীর পূর্ণ নাম ও পিতার নাম, সনদ নম্বর, সেবার নাম, ইস্যুকারী অফিস, ইস্যুর তারিখ ও সনদের অবস্থা (বৈধ / বাতিল) দেখা যায়। জাতীয় পরিচয় নম্বর ও মোবাইল নম্বর আংশিক ঢাকা থাকে। অ্যাকাউন্ট ছাড়াই যাচাই করা যায় — লগইন লাগে না।</p>
      <h2>সনদ বাতিল দেখালে</h2>
      <p>কোনো সনদ অফিস প্রত্যাহার করে থাকলে যাচাইয়ে তা 'বাতিল' দেখাবে। এমন সনদ গ্রহণ করবেন না — প্রয়োজনে ইস্যুকারী অফিসে যোগাযোগ করুন। জন্ম নিবন্ধন সনদের যাচাই এই পেজে হয় না — সেটি BDRIS-এর যাচাই পেজে (everify.bdris.gov.bd) করতে হয়।</p>
      <p><a href="/tracking">আবেদনের অবস্থা দেখুন</a> · <a href="/blog">সনদ গাইড পড়ুন</a></p>
    </main>
    ${footerHtml}`,
  }),
);

/* Blog index (SEO-R1) */
writePage(
  "/blog",
  page({
    title: BLOG_SEO.title.bn,
    description: BLOG_SEO.description.bn,
    canonicalPath: "/blog",
    jsonLd: [
      breadcrumbJsonLd([
        { label: "হোম", path: "/" },
        { label: "সনদ গাইড" },
      ]),
      {
        "@context": "https://schema.org",
        "@type": "ItemList",
        itemListElement: BLOG_ARTICLES.map((a, i) => ({
          "@type": "ListItem",
          position: i + 1,
          name: a.title.bn,
          url: `${SITE_ORIGIN}${blogPath(a.slug)}`,
        })),
      },
    ],
    body: `${headerHtml}
    <main>
      ${breadcrumbs([{ label: "হোম", path: "/" }, { label: "সনদ গাইড" }])}
      <h1>সনদ গাইড</h1>
      <p>${esc(BLOG_SEO.description.bn)}</p>
      ${BLOG_ARTICLES.map(
        (a) => `<article><h2><a href="${blogPath(a.slug)}">${esc(a.title.bn)}</a></h2><p>${esc(a.description.bn)}</p></article>`,
      ).join("\n      ")}
    </main>
    ${footerHtml}`,
  }),
);

/* Blog articles (SEO-R1) — composed from the same registry data and
 * form facts the client renders, so both copies agree. */
for (const article of BLOG_ARTICLES) {
  let facts;
  if (article.serviceNo !== null) {
    try {
      facts = serviceFormFacts(getServiceSchema(article.serviceNo));
    } catch {
      facts = undefined;
    }
  }
  const composed = composeArticle(article, facts);
  const serviceLink = articleServiceLink(article);
  const related = article.relatedArticles
    .map((slug) => BLOG_ARTICLES.find((a) => a.slug === slug))
    .filter(Boolean);
  writePage(
    blogPath(article.slug),
    page({
      title: `${article.title.bn} | ${SITE_NAME}`,
      description: article.description.bn,
      canonicalPath: blogPath(article.slug),
      jsonLd: [
        {
          "@context": "https://schema.org",
          "@type": "Article",
          headline: article.title.bn,
          description: article.description.bn,
          inLanguage: "bn",
          datePublished: article.datePublished,
          author: { "@type": "Organization", name: SITE_NAME, url: `${SITE_ORIGIN}/` },
          publisher: { "@type": "Organization", name: SITE_NAME, url: `${SITE_ORIGIN}/` },
          mainEntityOfPage: `${SITE_ORIGIN}${blogPath(article.slug)}`,
        },
        ...(composed.faq.length
          ? [
              {
                "@context": "https://schema.org",
                "@type": "FAQPage",
                mainEntity: composed.faq.map((item) => ({
                  "@type": "Question",
                  name: item.q.bn,
                  acceptedAnswer: { "@type": "Answer", text: item.a.bn },
                })),
              },
            ]
          : []),
        breadcrumbJsonLd([
          { label: "হোম", path: "/" },
          { label: "সনদ গাইড", path: "/blog" },
          { label: article.title.bn },
        ]),
      ],
      body: `${headerHtml}
    <main>
      ${breadcrumbs([
        { label: "হোম", path: "/" },
        { label: "সনদ গাইড", path: "/blog" },
        { label: article.title.bn },
      ])}
      <article>
      <h1>${esc(article.title.bn)}</h1>
      <p lang="en">${esc(article.title.en)}</p>
      <p>${esc(composed.intro.bn)}</p>
      ${
        composed.documents.length || composed.infoFields.length
          ? `<h2>কী কী লাগবে</h2>
      ${
        composed.documents.length
          ? `<p>ফরমে নিচের নথি যুক্ত করতে হয়:</p><ul>${composed.documents
              .map(
                (d) =>
                  `<li>${esc(d.label.bn)}${d.required ? " (বাধ্যতামূলক)" : " (ঐচ্ছিক)"}${d.description ? ` — ${esc(d.description.bn)}` : ""}</li>`,
              )
              .join("")}</ul>`
          : ""
      }
      ${
        composed.infoFields.length
          ? `<p>ফরমে নিচের তথ্যগুলো লিখতে হবে: ${esc(composed.infoFields.map((f) => f.bn).join(", "))}।${composed.attachmentsAsked ? " ফরমে চাওয়া হলে প্রয়োজনীয় নথির স্ক্যান বা ছবি যুক্ত করতে হবে।" : ""}</p>`
          : ""
      }
      <p>এছাড়া প্রতিটি অফিস নিজের প্রয়োজনীয় কাগজপত্রের তালিকা সেবার পেজে প্রকাশ করে — আবেদনের আগে আপনার অফিসের তালিকা দেখে নিন।</p>`
          : ""
      }
      ${
        composed.steps.length
          ? `<h2>ধাপে ধাপে আবেদনের নিয়ম</h2>
      <ol>${composed.steps.map((s) => `<li>${esc(s.bn)}</li>`).join("")}</ol>`
          : ""
      }
      <h2>ফি কত?</h2>
      <p>${esc(FEE_HONESTY.bn)}</p>
      ${(article.extraSections ?? [])
        .map(
          (s) =>
            `<h2>${esc(s.heading.bn)}</h2>${s.paragraphs.map((p) => `<p>${esc(p.bn)}</p>`).join("")}`,
        )
        .join("\n      ")}
      ${
        composed.faq.length
          ? `<h2>সাধারণ প্রশ্ন</h2>
      ${composed.faq
        .map((item) => `<article><h3>${esc(item.q.bn)}</h3><p>${esc(item.a.bn)}</p></article>`)
        .join("\n      ")}`
          : ""
      }
      ${serviceLink ? `<p><a href="${serviceLink.path}">${esc(serviceLink.label.bn)}</a></p>` : ""}
      ${
        related.length
          ? `<h2>আরও গাইড</h2><ul>${related
              .map((a) => `<li><a href="${blogPath(a.slug)}">${esc(a.title.bn)}</a></li>`)
              .join("")}</ul>`
          : ""
      }
      </article>
    </main>
    ${footerHtml}`,
    }),
  );
}

/* Fee chart (SEO-R1): live per-service fee ranges from the summaries
 * endpoint when the API answers at build time; otherwise the honest
 * per-office explanation (the client page loads the same data live). */
async function loadSummaries() {
  const base = process.env.SEO_API_BASE ?? "http://127.0.0.1:3041";
  try {
    const response = await fetch(`${base}/api/v1/services/summaries`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    const data = await response.json();
    const rows = Array.isArray(data) ? data : data.items ?? [];
    const map = new Map();
    for (const row of rows) {
      const no = row.serviceNo ?? row.service_no;
      if (no) map.set(no, row);
    }
    console.log(`prerender: fee summaries from API ${base} (${map.size}).`);
    return map;
  } catch {
    console.log("prerender: fee summaries API unreachable — honest fallback chart.");
    return null;
  }
}
const summaries = await loadSummaries();
writePage(
  "/fees",
  page({
    title: FEES_SEO.title.bn,
    description: FEES_SEO.description.bn,
    canonicalPath: "/fees",
    jsonLd: [
      breadcrumbJsonLd([
        { label: "হোম", path: "/" },
        { label: "ফি চার্ট" },
      ]),
      {
        "@context": "https://schema.org",
        "@type": "ItemList",
        itemListElement: catalog.map((s, i) => ({
          "@type": "ListItem",
          position: i + 1,
          name: s.name_bn,
          url: `${SITE_ORIGIN}${servicePath(s.service_no)}`,
        })),
      },
    ],
    body: `${headerHtml}
    <main>
      ${breadcrumbs([{ label: "হোম", path: "/" }, { label: "ফি চার্ট" }])}
      <h1>সনদ ফি চার্ট</h1>
      <p>${esc(FEE_HONESTY.bn)}</p>
      <table>
        <thead><tr><th>সেবা</th><th>প্রকাশিত ফি</th><th>সেবা প্রদানের সময়</th></tr></thead>
        <tbody>
        ${catalog
          .map((s) => {
            const row = summaries?.get(s.service_no);
            const fee = row
              ? row.feeMinMinor === row.feeMaxMinor
                ? taka(row.feeMinMinor)
                : `${taka(row.feeMinMinor)} – ${taka(row.feeMaxMinor)}`
              : "অফিস এখনও ফি প্রকাশ করেনি";
            const days = row
              ? row.daysMin == null
                ? "—"
                : row.daysMin === row.daysMax
                  ? `${bnDigits(row.daysMin)} দিন`
                  : `${bnDigits(row.daysMin)}–${bnDigits(row.daysMax)} দিন`
              : "—";
            return `<tr><th scope="row"><a href="${servicePath(s.service_no)}">${esc(s.name_bn)}</a></th><td>${esc(fee)}</td><td>${esc(days)}</td></tr>`;
          })
          .join("\n        ")}
        </tbody>
      </table>
      <p>প্রতিটি সেবার পেজে অফিস অনুযায়ী ফি, জরুরি সার্ভিস, বিতরণ ফি ও প্রয়োজনীয় কাগজপত্র দেখা যায়।</p>
    </main>
    ${footerHtml}`,
  }),
);

/* Tracking guide (SEO-R1): the status tool plus what each status means. */
writePage(
  "/tracking",
  page({
    title: TRACKING_SEO.title.bn,
    description: TRACKING_SEO.description.bn,
    canonicalPath: "/tracking",
    jsonLd: [
      {
        "@context": "https://schema.org",
        "@type": "WebPage",
        name: TRACKING_SEO.title.bn,
        url: `${SITE_ORIGIN}/tracking`,
        about: { "@type": "Organization", name: SITE_NAME, url: `${SITE_ORIGIN}/` },
      },
      breadcrumbJsonLd([
        { label: "হোম", path: "/" },
        { label: "আবেদনের অবস্থা" },
      ]),
    ],
    body: `${headerHtml}
    <main>
      ${breadcrumbs([{ label: "হোম", path: "/" }, { label: "আবেদনের অবস্থা" }])}
      <h1>আবেদনের অবস্থা দেখুন</h1>
      <p>${esc(TRACKING_SEO.description.bn)}</p>
      <form action="/tracking" method="get">
        <label for="tracking-search">আবেদনের রেফারেন্স নম্বর</label>
        <input id="tracking-search" name="searchText" required />
        <button type="submit">অবস্থা দেখুন</button>
      </form>
      <p>রেফারেন্স নম্বর জমা দেওয়ার পর প্রাপ্তি ও আপনার অ্যাকাউন্টের আবেদন তালিকায় থাকে। খসড়া আবেদন ট্র্যাক করা যায় না — আগে জমা দিন। ফলাফলে শুধু অবস্থা ও সেবার তথ্য দেখা যায়।</p>
      <h2>অবস্থাগুলোর মানে</h2>
      <dl>
        ${STATUS_GUIDE.map(
          (s) => `<div><dt><strong>${esc(s.label.bn)}</strong></dt><dd>${esc(s.meaning.bn)}</dd></div>`,
        ).join("\n        ")}
      </dl>
      <p>ইস্যু হওয়া সনদ যাচাই করতে <a href="/verify">সনদ যাচাই</a> পেজ ব্যবহার করুন।</p>
    </main>
    ${footerHtml}`,
  }),
);

/* Sitemap (P6) + slug table for the server-side legacy redirect (P2/P8) */
const today = new Date().toISOString().slice(0, 10);
const urls = [
  "/",
  "/services",
  ...SERVICE_SEO.map((s) => servicePath(s.no)),
  "/offices",
  ...offices.map((o) => `/offices/${o.slug}`),
  "/verify",
  "/tracking",
  "/fees",
  "/blog",
  ...BLOG_ARTICLES.map((a) => blogPath(a.slug)),
];
fs.writeFileSync(
  path.join(dist, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
    .map(
      (u) =>
        `  <url><loc>${SITE_ORIGIN}${u}</loc><lastmod>${today}</lastmod></url>`,
    )
    .join("\n")}\n</urlset>\n`,
);
fs.writeFileSync(
  path.join(dist, "seo-slugs.json"),
  JSON.stringify(
    Object.fromEntries(SERVICE_SEO.map((s) => [String(s.no), s.slug])),
    null,
    2,
  ) + "\n",
);
console.log(
  `prerender: wrote ${written.length} pages, sitemap (${urls.length} URLs), seo-slugs.json.`,
);
