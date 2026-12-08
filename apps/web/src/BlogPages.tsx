import React from "react";
import { choose, useLanguage } from "./i18n.js";
import { formatDate } from "./ui/fmt.js";
import { getServiceSchema } from "@astra/shared-schemas/web";
import {
  BLOG_ARTICLES,
  BLOG_SEO,
  FEE_HONESTY,
  articleServiceLink,
  blogArticle,
  blogPath,
  composeArticle,
  type BlogArticle,
} from "./seo/blog-articles.js";
import {
  serviceFormFacts,
  type ServiceFormFacts,
} from "./seo/service-seo.js";

/**
 * SEO-R1: the /blog guide pages. Content composes from the SEO
 * registry (seo/blog-articles.ts) — the same data the prerendered
 * static copies render — so the client page and the crawler copy
 * can never drift apart. Fees, times and document lists are never
 * invented here: documents come from the service's own form schema,
 * fees stay per-office facts (FEE_HONESTY).
 */

function factsFor(article: BlogArticle): ServiceFormFacts | undefined {
  if (article.serviceNo === null) return undefined;
  try {
    return serviceFormFacts(getServiceSchema(article.serviceNo));
  } catch {
    return undefined;
  }
}

export function BlogIndex({
  onOpenArticle,
}: {
  onOpenArticle: (slug: string) => void;
}) {
  const [language] = useLanguage();
  return (
    <section className="panel blog-index">
      <h1>{choose({ bn: "সনদ গাইড", en: "Certificate guides" })}</h1>
      <p>{choose(BLOG_SEO.description)}</p>
      <div className="blog-card-grid">
        {BLOG_ARTICLES.map((article) => (
          <article key={article.slug} className="blog-card">
            <h2>
              <a
                href={blogPath(article.slug)}
                onClick={(e) => {
                  e.preventDefault();
                  onOpenArticle(article.slug);
                }}
              >
                {choose(article.title)}
              </a>
            </h2>
            {/* R30 (MINOR 7f): the publish date, from the article data —
                rendered in the reader's locale (long month name, never a
                bare DD/MM). No author field exists in BlogArticle data,
                and none is invented — author is an OWNER STEP. */}
            <p className="blog-card-date">
              <time dateTime={article.datePublished}>
                {formatDate(article.datePublished, language)}
              </time>
            </p>
            <p>{choose(article.description)}</p>
          </article>
        ))}
      </div>
    </section>
  );
}

export function BlogArticleView({
  slug,
  onOpenArticle,
  onOpenService,
  onBackToIndex,
}: {
  slug: string;
  onOpenArticle: (slug: string) => void;
  onOpenService: (no: number) => void;
  onBackToIndex: () => void;
}) {
  const [language] = useLanguage();
  const article = blogArticle(slug);
  if (!article) {
    return (
      <section className="panel">
        <h1>{choose({ bn: "গাইডটি পাওয়া যায়নি", en: "Guide not found" })}</h1>
        <p>
          {choose({
            bn: "এই ঠিকানায় কোনো গাইড নেই। সব গাইডের তালিকা থেকে বেছে নিন।",
            en: "There is no guide at this address. Choose from the full list of guides.",
          })}
        </p>
        <button onClick={onBackToIndex}>
          {choose({ bn: "সব গাইড দেখুন", en: "See all guides" })}
        </button>
      </section>
    );
  }
  const composed = composeArticle(article, factsFor(article));
  const serviceLink = articleServiceLink(article);
  const related = article.relatedArticles
    .map((s) => blogArticle(s))
    .filter((a): a is BlogArticle => !!a);
  return (
    <article className="service-detail blog-article">
      <nav className="service-breadcrumb" aria-label="breadcrumb">
        <ol>
          <li>
            <a href="/" onClick={(e) => e.preventDefault()}>
              {choose({ bn: "হোম", en: "Home" })}
            </a>
          </li>
          <li>
            <a
              href="/blog"
              onClick={(e) => {
                e.preventDefault();
                onBackToIndex();
              }}
            >
              {choose({ bn: "সনদ গাইড", en: "Certificate guides" })}
            </a>
          </li>
          <li aria-current="page">{choose(article.title)}</li>
        </ol>
      </nav>
      <h1>{choose(article.title)}</h1>
      {/* R30 (MINOR 7f): same publish date as the cards. */}
      <p className="blog-card-date">
        <time dateTime={article.datePublished}>
          {formatDate(article.datePublished, language)}
        </time>
      </p>
      <p className="service-detail-intro">{choose(composed.intro)}</p>
      {(composed.documents.length > 0 || composed.infoFields.length > 0) && (
        <section className="service-info-needed">
          <h2>{choose({ bn: "কী কী লাগবে", en: "What you will need" })}</h2>
          {composed.documents.length > 0 && (
            <>
              <p>
                {choose({
                  bn: "ফরমে নিচের নথি যুক্ত করতে হয়:",
                  en: "The form asks you to attach:",
                })}
              </p>
              <ul>
                {composed.documents.map((doc, i) => (
                  <li key={i}>
                    {choose(doc.label)}
                    {choose({
                      bn: doc.required ? " (বাধ্যতামূলক)" : " (ঐচ্ছিক)",
                      en: doc.required ? " (required)" : " (optional)",
                    })}
                    {doc.description && <> — {choose(doc.description)}</>}
                  </li>
                ))}
              </ul>
            </>
          )}
          {composed.infoFields.length > 0 && (
            <p>
              {choose({
                bn: `ফরমে নিচের তথ্যগুলো লিখতে হবে: ${composed.infoFields.map((f) => f.bn).join(", ")}।${composed.attachmentsAsked ? " ফরমে চাওয়া হলে প্রয়োজনীয় নথির স্ক্যান বা ছবি যুক্ত করতে হবে।" : ""}`,
                en: `The form asks for: ${composed.infoFields.map((f) => f.en).join(", ")}.${composed.attachmentsAsked ? " Where the form asks, attach a scan or photo of the required document." : ""}`,
              })}
            </p>
          )}
          <p>
            {choose({
              bn: "এছাড়া প্রতিটি অফিস নিজের প্রয়োজনীয় কাগজপত্রের তালিকা সেবার পেজে প্রকাশ করে — আবেদনের আগে আপনার অফিসের তালিকা দেখে নিন।",
              en: "Each office also publishes its own document list on the service page — check your office's list before applying.",
            })}
          </p>
        </section>
      )}
      {composed.steps.length > 0 && (
        <section className="service-steps">
          <h2>{choose({ bn: "ধাপে ধাপে আবেদনের নিয়ম", en: "How to apply, step by step" })}</h2>
          <ol>
            {composed.steps.map((step, i) => (
              <li key={i}>{choose(step)}</li>
            ))}
          </ol>
        </section>
      )}
      <section>
        <h2>{choose({ bn: "ফি কত?", en: "What is the fee?" })}</h2>
        <p>{choose(FEE_HONESTY)}</p>
      </section>
      {(article.extraSections ?? []).map((section, i) => (
        <section key={i}>
          <h2>{choose(section.heading)}</h2>
          {section.paragraphs.map((p, j) => (
            <p key={j}>{choose(p)}</p>
          ))}
        </section>
      ))}
      {composed.faq.length > 0 && (
        <section className="service-faq">
          <h2>{choose({ bn: "সাধারণ জিজ্ঞাসা", en: "Frequently asked questions" })}</h2>
          {composed.faq.map((item) => (
            <details key={item.q.en} className="home-faq-item">
              <summary>{choose(item.q)}</summary>
              <p>{choose(item.a)}</p>
            </details>
          ))}
        </section>
      )}
      {serviceLink && article.serviceNo !== null && (
        <div className="service-apply-bar">
          <span>
            {choose({
              bn: "এই সেবার জন্য আবেদন করতে লগইন করুন — নতুন হলে নিবন্ধন ফ্রি।",
              en: "Sign in to apply for this service — registration is free.",
            })}
          </span>
          <span className="service-apply-actions">
            <button onClick={() => onOpenService(article.serviceNo as number)}>
              {choose(serviceLink.label)}
            </button>
          </span>
        </div>
      )}
      {related.length > 0 && (
        <section className="service-siblings">
          <h2>{choose({ bn: "আরও গাইড", en: "More guides" })}</h2>
          <ul>
            {related.map((rel) => (
              <li key={rel.slug}>
                <a
                  href={blogPath(rel.slug)}
                  onClick={(e) => {
                    e.preventDefault();
                    onOpenArticle(rel.slug);
                  }}
                >
                  {choose(rel.title)}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p lang={language === "bn" ? "en" : "bn"} className="blog-alt-title">
        {language === "bn" ? article.title.en : article.title.bn}
      </p>
    </article>
  );
}
