import test from "node:test";
import assert from "node:assert/strict";
import {
  SERVICE_SEO,
  faqFor,
  serviceFormFacts,
  stepsFor,
} from "../src/seo/service-seo.js";
import {
  BLOG_ARTICLES,
  FEE_HONESTY,
  articleForService,
  blogArticle,
  composeArticle,
} from "../src/seo/blog-articles.js";
import { getServiceSchema } from "@astra/shared-schemas";

/**
 * F-004: "How to apply" steps, "At a glance" facts and most FAQ answers
 * were identical templates on all 47 service pages. The steps and FAQ
 * now derive from each service's own form schema (serviceFormFacts), so
 * no two pages share identical steps/FAQ text — without inventing
 * per-service copy: the text comes from the real schema.
 */
function factsFor(no: number) {
  try {
    return serviceFormFacts(getServiceSchema(no));
  } catch {
    return undefined;
  }
}

test("F-004: no two service pages share identical steps", () => {
  assert.equal(SERVICE_SEO.length, 47, "registry must cover all 47 services");
  const seen = new Map<string, number>();
  for (const seo of SERVICE_SEO) {
    const steps = stepsFor(seo, factsFor(seo.no));
    assert.equal(steps.length, 4, `service ${seo.no} must have 4 steps`);
    const key = JSON.stringify(steps);
    assert.ok(!seen.has(key), `services ${seen.get(key)} and ${seo.no} share identical steps`);
    seen.set(key, seo.no);
  }
});

test("F-004: no two service pages share identical FAQ text", () => {
  const seen = new Map<string, number>();
  for (const seo of SERVICE_SEO) {
    const faq = faqFor(seo, factsFor(seo.no));
    // The schema-derived item is present wherever the schema has fields.
    const facts = factsFor(seo.no);
    if (facts && facts.fields.length > 0) {
      assert.ok(
        faq.some((item) => item.q.en.startsWith("What information will I need")),
        `service ${seo.no} is missing its schema-derived FAQ item`,
      );
    }
    const key = JSON.stringify(faq);
    assert.ok(!seen.has(key), `services ${seen.get(key)} and ${seo.no} share identical FAQ text`);
    seen.set(key, seo.no);
  }
});

test("F-004: faqFor without facts keeps the four standard items (prerender fallback)", () => {
  const faq = faqFor(SERVICE_SEO[0]);
  assert.equal(faq.length, 4 + (SERVICE_SEO[0].extraFaq?.length ?? 0));
});

test("F-004: stepsFor without facts keeps the generic second step", () => {
  const steps = stepsFor(SERVICE_SEO[0]);
  assert.equal(steps.length, 4);
  assert.match(steps[1].en, /Complete the service form/);
});

/* SEO-R1: schema-named documents + the blog registry. */
test("SEO-R1: form facts name the documents the schema asks for", () => {
  // svc 22's form requires the guardian consent letter by name.
  const svc22 = serviceFormFacts(getServiceSchema(22));
  assert.ok(
    svc22.documents.some((d) => d.label.en === "Guardian's consent letter" && d.required),
    "svc 22 must name the required guardian consent letter",
  );
  // svc 42 names the (optional) institution evidence attachment.
  const svc42 = serviceFormFacts(getServiceSchema(42));
  assert.ok(
    svc42.documents.some((d) => d.label.en === "Attachment of institution evidence" && !d.required),
    "svc 42 must name the optional institution evidence attachment",
  );
  // svc 12's schema names no document — the list stays honestly empty.
  const svc12 = serviceFormFacts(getServiceSchema(12));
  assert.equal(svc12.documents.length, 0);
});

test("SEO-R1: blog registry covers the brief's first batch", () => {
  assert.equal(BLOG_ARTICLES.length, 7);
  const slugs = new Set(BLOG_ARTICLES.map((a) => a.slug));
  assert.equal(slugs.size, 7, "slugs must be unique");
  for (const no of [12, 3, 35, 42, 22, 23]) {
    assert.ok(articleForService(no), `service ${no} must have a guide article`);
  }
  const birth = blogArticle("jonmo-nibondhon-guide");
  assert.ok(birth, "birth-registration guide must exist");
  assert.equal(birth.serviceNo, null, "birth registration is not a DigitalUnion service");
  // The birth guide states plainly that DigitalUnion does not register births.
  assert.ok(
    (birth.extraFaq ?? []).some((f) => /DigitalUnion জন্ম নিবন্ধন করে না/.test(f.a.bn)),
    "birth guide must carry the honest BDRIS boundary",
  );
  for (const article of BLOG_ARTICLES) {
    assert.ok(article.title.bn.length > 0 && article.title.en.length > 0, article.slug);
    assert.ok(article.description.bn.length > 0 && article.description.en.length > 0, article.slug);
    assert.match(article.datePublished, /^\d{4}-\d{2}-\d{2}$/, article.slug);
    for (const rel of article.relatedArticles) {
      assert.ok(blogArticle(rel), `${article.slug} links unknown article ${rel}`);
    }
  }
});

test("SEO-R1: composed service articles carry schema documents and steps", () => {
  const article = articleForService(22)!;
  const composed = composeArticle(article, serviceFormFacts(getServiceSchema(22)));
  assert.ok(composed.documents.some((d) => d.label.en === "Guardian's consent letter"));
  assert.equal(composed.steps.length, 4);
  assert.ok(composed.faq.length >= 4);
  // Fee honesty never names a number.
  assert.ok(!/\d/.test(FEE_HONESTY.bn.replace(/৪৭/g, "")), "fee honesty must not invent amounts");
});
