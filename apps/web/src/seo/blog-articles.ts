import {
  SITE_NAME,
  catalogEntry,
  faqFor,
  servicePath,
  serviceSeo,
  stepsFor,
  type SeoText,
  type ServiceFaq,
  type ServiceFormFacts,
} from "./service-seo.js";

/**
 * SEO-R1: the blog/guide registry.
 *
 * One entry per guide article under /blog/<slug>. Articles are composed
 * from the same registry data the service pages render (intro, steps,
 * FAQ) plus the service's own form facts (information fields and named
 * documents from the real schema), so an article can never drift from
 * the service page it explains — and nothing here invents a fee, a
 * processing time or a document list. Fees and times stay per-office
 * facts, published by each office and shown before submission.
 *
 * The birth-registration guide has no serviceNo: birth registration is
 * the statutory service of BDRIS (bdris.gov.bd), not a DigitalUnion
 * service. The article explains that honestly and routes readers to
 * the related Union Parishad certificates.
 */

export interface BlogSection {
  heading: SeoText;
  paragraphs: SeoText[];
}

export interface BlogArticle {
  slug: string;
  /** The service this guide explains, or null for cross-cutting guides. */
  serviceNo: number | null;
  title: SeoText;
  description: SeoText;
  /** ISO date (YYYY-MM-DD) the article was first published. */
  datePublished: string;
  /** Only for guides without a service; service guides reuse the registry intro. */
  intro?: SeoText;
  extraSections?: BlogSection[];
  extraFaq?: ServiceFaq[];
  /** Related article slugs, in display order. */
  relatedArticles: string[];
}

export const BLOG_ARTICLES: BlogArticle[] = [
  {
    slug: "nagorikotto-sonod-guide",
    serviceNo: 12,
    title: {
      bn: "নাগরিকত্ব সনদ পাওয়ার নিয়ম — অনলাইন আবেদন, কাগজপত্র ও ফি",
      en: "How to Get a Citizenship Certificate — Online Application, Documents & Fees",
    },
    description: {
      bn: "নাগরিকত্ব সনদ (চেয়ারম্যান সার্টিফিকেট) অনলাইনে আবেদন করার সম্পূর্ণ নিয়ম — কী তথ্য লাগবে, ফি কীভাবে নির্ধারিত হয়, ধাপে ধাপে আবেদন ও সনদ যাচাই।",
      en: "The complete guide to applying online for a citizenship certificate (chairman certificate) — what information you need, how fees are set, step-by-step application and verification.",
    },
    datePublished: "2026-12-05",
    extraSections: [
      {
        heading: {
          bn: "নাগরিক সনদ, নাগরিকত্ব সনদ, চেয়ারম্যান সার্টিফিকেট — একই সনদ?",
          en: "Citizen certificate, citizenship certificate, chairman certificate — the same document?",
        },
        paragraphs: [
          {
            bn: "হ্যাঁ — ইউনিয়ন পরিষদ থেকে পাওয়া এই সনদটিকেই এলাকাভেদে নাগরিক সনদ, নাগরিকত্ব সনদ বা চেয়ারম্যান সার্টিফিকেট বলা হয়। DigitalUnion-এ এটি সেবা নম্বর ১২ (নাগরিকত্ব সনদ)। তবে জাতীয়তা সনদ (সেবা ১১) আলাদা একটি সেবা — আপনার কাজে কোনটি লাগবে, যে প্রতিষ্ঠান সনদটি চাইছে তাদের কাছে নিশ্চিত হয়ে আবেদন করুন।",
            en: "Yes — the certificate issued by a Union Parishad is called a citizen certificate, citizenship certificate or chairman certificate in different areas. On DigitalUnion it is service 12 (Citizenship certificate). The nationality certificate (service 11) is a separate service — confirm with the institution asking for it which one you need.",
          },
        ],
      },
    ],
    relatedArticles: ["charitrik-sonod-guide", "warish-sonod-guide", "jonmo-nibondhon-guide"],
  },
  {
    slug: "warish-sonod-guide",
    serviceNo: 3,
    title: {
      bn: "ওয়ারিশ সনদ পাওয়ার নিয়ম — কী কী লাগে, ফি ও যাচাই",
      en: "How to Get a Warish (Heir) Certificate — Requirements, Fees & Verification",
    },
    description: {
      bn: "ওয়ারিশ সনদ অনলাইনে আবেদন করার নিয়ম — মৃত ব্যক্তি ও ওয়ারিশদের কোন তথ্য লাগবে, ফি কীভাবে নির্ধারিত হয়, নামজারিতে এর ব্যবহার ও সনদ যাচাই।",
      en: "How to apply online for a warish (legal heirs) certificate — what information about the deceased and the heirs you need, how fees are set, using it for namjari, and verification.",
    },
    datePublished: "2026-12-05",
    extraSections: [
      {
        heading: {
          bn: "ইউনিয়ন পরিষদের ওয়ারিশ সনদ বনাম আদালতের উত্তরাধিকার সনদ",
          en: "Union Parishad warish certificate vs court succession certificate",
        },
        paragraphs: [
          {
            bn: "ইউনিয়ন পরিষদের ওয়ারিশ সনদ স্থানীয় যাচাইয়ের ভিত্তিতে ইস্যু হয় এবং নামজারি, ব্যাংক হিসাব, পেনশনসহ বেশিরভাগ কাজে এটিই লাগে। তবে বড় অঙ্কের সম্পত্তি বা উত্তরাধিকার নিয়ে বিরোধ থাকলে আদালত থেকে উত্তরাধিকার সনদ (Succession Certificate) নিতে হয়। আপনার ক্ষেত্রে কোনটি লাগবে, আবেদনের আগে অফিসে জেনে নিন।",
            en: "The Union Parishad warish certificate is issued after local verification and is what most purposes — namjari (mutation), bank accounts, pensions — require. For large estates or disputed inheritance, a succession certificate must come from a court. Check with the office which one your case needs before applying.",
          },
        ],
      },
    ],
    relatedArticles: ["nagorikotto-sonod-guide", "jonmo-nibondhon-guide"],
  },
  {
    slug: "charitrik-sonod-guide",
    serviceNo: 35,
    title: {
      bn: "চারিত্রিক সনদ অনলাইন আবেদন — কোথা থেকে নেবেন, কী লাগবে",
      en: "Character Certificate Online Application — Where to Get It & What You Need",
    },
    description: {
      bn: "চারিত্রিক সনদ অনলাইনে আবেদন করার নিয়ম — ইউনিয়ন পরিষদের চারিত্রিক সনদ কোথায় লাগে, স্কুল-কলেজের প্রশংসাপত্রের সঙ্গে পার্থক্য, ফি ও আবেদনের ধাপ।",
      en: "How to apply online for a character certificate — where the Union Parishad character certificate is used, how it differs from a school or college testimonial, fees and application steps.",
    },
    datePublished: "2026-12-05",
    extraSections: [
      {
        heading: {
          bn: "ইউনিয়ন পরিষদের চারিত্রিক সনদ বনাম স্কুল-কলেজের প্রশংসাপত্র",
          en: "Union Parishad character certificate vs school/college testimonial",
        },
        paragraphs: [
          {
            bn: "দুটো আলাদা কাগজ। স্কুল বা কলেজের প্রশংসাপত্র (টেস্টিমোনিয়াল) শিক্ষাপ্রতিষ্ঠান দেয়; ইউনিয়ন পরিষদের চারিত্রিক সনদ চেয়ারম্যান ইস্যু করেন এবং চাকরি, ভিসা ও পুলিশ যাচাইয়ে সাধারণত এটিই চাওয়া হয়। কোনটি লাগবে তা যেখানে জমা দেবেন সেই প্রতিষ্ঠানের নির্দেশনায় দেখে নিন।",
            en: "They are different documents. A school or college testimonial comes from the educational institution; the Union Parishad character certificate is issued by the chairman and is what jobs, visas and police verification usually ask for. Check the instructions of the place you will submit it to.",
          },
        ],
      },
    ],
    relatedArticles: ["nagorikotto-sonod-guide", "obibahito-sonod-guide"],
  },
  {
    slug: "trade-licence-guide",
    serviceNo: 42,
    title: {
      bn: "ট্রেড লাইসেন্স অনলাইন আবেদন ও নবায়ন — ফি ও কাগজপত্র",
      en: "Trade Licence Online Application & Renewal — Fees & Documents",
    },
    description: {
      bn: "ইউনিয়ন পরিষদ এলাকায় ট্রেড লাইসেন্স অনলাইনে আবেদন করার নিয়ম — ফরমে কোন তথ্য লাগবে, লাইসেন্সের ধরন, ফি কীভাবে নির্ধারিত হয় ও সনদ যাচাই।",
      en: "How to apply online for a trade licence in a Union Parishad area — what information the form asks for, licence types, how fees are set, and verification.",
    },
    datePublished: "2026-12-05",
    extraSections: [
      {
        heading: {
          bn: "নতুন লাইসেন্স ও নবায়ন — একই ফরমে",
          en: "New licence and renewal — the same form",
        },
        paragraphs: [
          {
            bn: "ট্রেড লাইসেন্সের ফরমে 'ট্রেড লাইসেন্স এর ধরণ' বেছে নিতে হয় — নতুন লাইসেন্সের আবেদন হোক বা বিদ্যমান লাইসেন্সের নবায়ন, একই অনলাইন ফরমেই আবেদন করা যায়। ফরমে প্রতিষ্ঠানের নাম, ধরণ ও প্রকৃতি, স্বত্বাধিকারীর তথ্য, জাতীয় পরিচয়পত্র/জন্ম নিবন্ধন নম্বর এবং ঠিকানা লিখতে হয়; TIN ও BIN নম্বর থাকলে তাও দেওয়া যায়।",
            en: "The trade licence form asks you to choose the licence type — a new licence and a renewal of an existing one use the same online form. The form asks for the business name, type and nature, the proprietor's details, NID/birth-registration number and address; TIN and BIN numbers can be given where you have them.",
          },
        ],
      },
    ],
    relatedArticles: ["ayer-sonod-guide", "nagorikotto-sonod-guide"],
  },
  {
    slug: "obibahito-sonod-guide",
    serviceNo: 22,
    title: {
      bn: "অবিবাহিত সনদ পাওয়ার নিয়ম — অনলাইন আবেদন ও ফি",
      en: "How to Get an Unmarried Certificate — Online Application & Fees",
    },
    description: {
      bn: "অবিবাহিত সনদ অনলাইনে আবেদন করার নিয়ম — অভিভাবকের সম্মতিপত্রসহ ফরমে যা যা লাগবে, ফি কীভাবে নির্ধারিত হয় ও সনদ যাচাই।",
      en: "How to apply online for an unmarried certificate — what the form requires including the guardian's consent letter, how fees are set, and verification.",
    },
    datePublished: "2026-12-05",
    extraSections: [
      {
        heading: {
          bn: "অভিভাবকের সম্মতিপত্র লাগবে",
          en: "A guardian's consent letter is required",
        },
        paragraphs: [
          {
            bn: "অবিবাহিত সনদের ফরমে অভিভাবকের সম্মতিপত্র যুক্ত করা বাধ্যতামূলক — ফরম শুরু করার আগে সম্মতিপত্রটি তৈরি করে স্ক্যান বা পরিষ্কার ছবি হাতের কাছে রাখুন। সম্মতিপত্র ছাড়া আবেদন জমা দেওয়া যাবে না।",
            en: "The unmarried certificate form requires a guardian's consent letter to be attached — prepare the letter and keep a scan or clear photo ready before you start the form. The application cannot be submitted without it.",
          },
        ],
      },
    ],
    relatedArticles: ["charitrik-sonod-guide", "nagorikotto-sonod-guide"],
  },
  {
    slug: "ayer-sonod-guide",
    serviceNo: 23,
    title: {
      bn: "আয়ের সনদ করার নিয়ম — বার্ষিক ও মাসিক আয়ের সনদ",
      en: "How to Get an Income Certificate — Annual & Monthly Income Certificates",
    },
    description: {
      bn: "আয়ের সনদ অনলাইনে আবেদন করার নিয়ম — বার্ষিক আয়ের সনদ ও মাসিক আয়ের সনদের পার্থক্য, ফরমে কোন তথ্য লাগবে, ফি ও আবেদনের ধাপ।",
      en: "How to apply online for an income certificate — the difference between annual and monthly income certificates, what the form asks for, fees and application steps.",
    },
    datePublished: "2026-12-05",
    extraSections: [
      {
        heading: {
          bn: "বার্ষিক আয়ের সনদ নাকি মাসিক আয়ের সনদ?",
          en: "Annual or monthly income certificate?",
        },
        paragraphs: [
          {
            bn: "বার্ষিক আয়ের সনদে (সেবা ২৩) এক বছরের আয় উল্লেখ থাকে — ব্যাংক ঋণ, ভিসা, বিদেশে ভর্তি ও ছাত্রবৃত্তিতে সাধারণত এটিই লাগে। মাসিক আয়ের সনদে (সেবা ২৯) প্রতি মাসের আয় থাকে — ভাড়া, ঋণের কিস্তি ও মাসিক আয় যাচাইয়ে এটি লাগে। যে প্রতিষ্ঠান সনদটি চাইছে, তাদের নির্দেশনা অনুযায়ী বেছে নিন।",
            en: "The annual income certificate (service 23) states one year's income — it is what bank loans, visas, foreign admissions and scholarships usually ask for. The monthly income certificate (service 29) states income per month — used for rent, loan instalments and monthly income checks. Follow the instructions of the institution asking for it.",
          },
        ],
      },
    ],
    relatedArticles: ["trade-licence-guide", "nagorikotto-sonod-guide"],
  },
  {
    slug: "jonmo-nibondhon-guide",
    serviceNo: null,
    title: {
      bn: "জন্ম নিবন্ধন অনলাইন — BDRIS-এ আবেদন করার নিয়ম",
      en: "Birth Registration Online — How to Apply on BDRIS",
    },
    description: {
      bn: "জন্ম নিবন্ধন কোথায় ও কীভাবে করবেন — সরকারি BDRIS পোর্টালে অনলাইন আবেদন, জন্ম নিবন্ধন যাচাই, আর কোন ইউনিয়ন পরিষদ সনদগুলো জন্ম নিবন্ধনের সঙ্গে লাগে।",
      en: "Where and how to register a birth — applying online on the government BDRIS portal, verifying a birth registration, and which Union Parishad certificates are related.",
    },
    datePublished: "2026-12-05",
    intro: {
      bn: "জন্ম নিবন্ধন ইউনিয়ন পরিষদের সনদ নয় — এটি সরকারের জন্ম ও মৃত্যু নিবন্ধন ব্যবস্থা BDRIS-এর আইনগত সেবা। DigitalUnion জন্ম নিবন্ধন করে না। এই গাইডে BDRIS-এ আবেদনের সঠিক ঠিকানা ও নিয়ম, আর জন্ম নিবন্ধনের সঙ্গে সম্পর্কিত ইউনিয়ন পরিষদ সনদগুলোর তথ্য দেওয়া হলো।",
      en: "Birth registration is not a Union Parishad certificate — it is the statutory service of BDRIS, the government's birth and death registration system. DigitalUnion does not register births. This guide gives the correct BDRIS address and process, plus the related Union Parishad certificates.",
    },
    extraSections: [
      {
        heading: {
          bn: "BDRIS-এ জন্ম নিবন্ধনের আবেদন",
          en: "Applying for birth registration on BDRIS",
        },
        paragraphs: [
          {
            bn: "জন্ম নিবন্ধনের অনলাইন আবেদন সরকারি BDRIS পোর্টালে করা হয়: bdris.gov.bd/br/application — আবেদনের পর প্রাপ্ত আবেদন নম্বর দিয়ে অবস্থা দেখা যায়। জন্ম নিবন্ধন সনদ যাচাই করা যায় everify.bdris.gov.bd ঠিকানায়। জন্ম নিবন্ধনের সরকারি ফি ও প্রয়োজনীয় কাগজপত্র BDRIS ওয়েবসাইটে প্রকাশিত আছে — আবেদনের আগে সেখানে দেখে নিন।",
            en: "Birth registration applications are made on the government BDRIS portal: bdris.gov.bd/br/application — after applying, the application number lets you follow its status. A birth registration can be verified at everify.bdris.gov.bd. The government fee and required documents are published on the BDRIS website — check them there before applying.",
          },
          {
            bn: "মৃত্যু নিবন্ধনও একই BDRIS ব্যবস্থার সেবা (bdris.gov.bd/dr/application)। মনে রাখুন: ইউনিয়ন পরিষদের 'মৃত্যু প্রত্যয়ন' (DigitalUnion সেবা ৭) আর BDRIS-এর 'মৃত্যু নিবন্ধন' এক নয় — আপনার কাজে কোনটি লাগবে নিশ্চিত হয়ে আবেদন করুন।",
            en: "Death registration is also a BDRIS service (bdris.gov.bd/dr/application). Note: the Union Parishad 'death attestation' (DigitalUnion service 7) and BDRIS 'death registration' are not the same document — confirm which one your purpose requires.",
          },
        ],
      },
      {
        heading: {
          bn: "জন্ম নিবন্ধনের সঙ্গে সম্পর্কিত ইউনিয়ন পরিষদ সনদ",
          en: "Union Parishad certificates related to birth registration",
        },
        paragraphs: [
          {
            bn: "জন্ম নিবন্ধন নম্বর অনেক ইউনিয়ন পরিষদ সেবার ফরমে তথ্য হিসেবে লাগে — যেমন ট্রেড লাইসেন্সের ফরমে জাতীয় পরিচয়পত্র/জন্ম নিবন্ধন নম্বর চাওয়া হয়। এছাড়া নাগরিকত্ব সনদ, চারিত্রিক সনদ ও ওয়ারিশ সনদের মতো সনদগুলো ইউনিয়ন পরিষদ থেকেই পাওয়া যায় — এগুলোর আবেদন DigitalUnion-এ অনলাইনে করা যায়।",
            en: "A birth registration number is asked for as information in many Union Parishad service forms — for example the trade licence form asks for an NID/birth-registration number. Certificates such as citizenship, character and warish certificates come from the Union Parishad — those applications can be made online on DigitalUnion.",
          },
        ],
      },
    ],
    extraFaq: [
      {
        q: {
          bn: "DigitalUnion থেকে কি জন্ম নিবন্ধন করা যায়?",
          en: "Can I register a birth through DigitalUnion?",
        },
        a: {
          bn: "না। জন্ম নিবন্ধন BDRIS-এর (bdris.gov.bd) আইনগত সেবা — DigitalUnion জন্ম নিবন্ধন করে না। DigitalUnion থেকে ইউনিয়ন পরিষদের ৪৭টি সনদ ও প্রত্যয়নের আবেদন করা যায়।",
          en: "No. Birth registration is the statutory service of BDRIS (bdris.gov.bd) — DigitalUnion does not register births. DigitalUnion covers applications for the 47 Union Parishad certificates and attestations.",
        },
      },
      {
        q: {
          bn: "জন্ম নিবন্ধন সনদ আসল কিনা কীভাবে যাচাই করব?",
          en: "How do I verify a birth registration certificate?",
        },
        a: {
          bn: "BDRIS-এর যাচাই পেজে (everify.bdris.gov.bd) জন্ম নিবন্ধন নম্বর দিয়ে যাচাই করা যায়। DigitalUnion-এর সনদ যাচাই পেজ শুধু DigitalUnion থেকে ইস্যু করা ইউনিয়ন পরিষদ সনদের জন্য।",
          en: "Use the BDRIS verification page (everify.bdris.gov.bd) with the birth registration number. DigitalUnion's verification page is only for Union Parishad certificates issued through DigitalUnion.",
        },
      },
    ],
    relatedArticles: ["nagorikotto-sonod-guide", "warish-sonod-guide"],
  },
];

const bySlug = new Map(BLOG_ARTICLES.map((a) => [a.slug, a]));
const byService = new Map(
  BLOG_ARTICLES.filter((a) => a.serviceNo !== null).map((a) => [a.serviceNo as number, a]),
);

export function blogArticle(slug: string): BlogArticle | undefined {
  return bySlug.get(slug);
}
export function articleForService(no: number): BlogArticle | undefined {
  return byService.get(no);
}
export function blogPath(slug: string): string {
  return `/blog/${slug}`;
}

/** The composed article body parts, shared by the client page and the prerender. */
export interface ComposedArticle {
  intro: SeoText;
  /** Schema-named documents + information fields (service guides only). */
  documents: ServiceFormFacts["documents"];
  infoFields: { bn: string; en: string }[];
  attachmentsAsked: boolean;
  steps: SeoText[];
  faq: ServiceFaq[];
}

export function composeArticle(
  article: BlogArticle,
  facts?: ServiceFormFacts,
): ComposedArticle {
  if (article.serviceNo === null) {
    return {
      intro: article.intro ?? { bn: "", en: "" },
      documents: [],
      infoFields: [],
      attachmentsAsked: false,
      steps: [],
      faq: article.extraFaq ?? [],
    };
  }
  const seo = serviceSeo(article.serviceNo);
  return {
    intro: { bn: seo.introBn, en: seo.introEn },
    documents: facts?.documents ?? [],
    infoFields: facts?.fields ?? [],
    attachmentsAsked: facts?.attachmentsAsked ?? false,
    steps: stepsFor(seo, facts),
    faq: [...faqFor(seo, facts), ...(article.extraFaq ?? [])],
  };
}

/** Honest fee explanation shared by every guide (no invented numbers). */
export const FEE_HONESTY: SeoText = {
  bn: "সনদের ফি প্রতিটি অফিস নিজে নির্ধারণ করে প্রকাশ করে — কোনো একক জাতীয় ফি নেই। আপনার অফিসের প্রকাশিত ফি সেবার পেজে ও ফি চার্টে দেখা যাবে, আর আবেদন জমা দেওয়ার আগেই মোট ফি দেখানো হয়। কোনো অফিস ফি প্রকাশ না করে থাকলে সনদ ইস্যুর আগেই অফিস থেকে জেনে নিন।",
  en: "Each office sets and publishes its own fee — there is no single national fee. Your office's published fee appears on the service page and the fee chart, and the total is shown before you submit. If an office has not published a fee, ask the office before your certificate is issued.",
};

export function articleServiceLink(article: BlogArticle): { path: string; label: SeoText } | null {
  if (article.serviceNo === null) return null;
  const entry = catalogEntry(article.serviceNo);
  return {
    path: servicePath(article.serviceNo),
    label: {
      bn: `${entry.name_bn} — অনলাইনে আবেদন করুন`,
      en: `${entry.name_en} — apply online`,
    },
  };
}

/*
 * SEO-R1 hub metadata + status guide live here (not in service-seo.ts)
 * so the initial public bundle stays under its 400 KB budget: this
 * module is only reached through the lazy PublicPortal chunk, while
 * service-seo.ts is imported by the entry.
 */
/* SEO-R1: hub metadata for the guide pages added in the SEO round. */
export const BLOG_SEO = {
  title: {
    bn: `সনদ গাইড — কীভাবে আবেদন করবেন, ফি ও কাগজপত্র | ${SITE_NAME}`,
    en: `Certificate Guides — How to Apply, Fees & Documents | ${SITE_NAME}`,
  } as SeoText,
  description: {
    bn: "ইউনিয়ন পরিষদের সনদ পাওয়ার ধাপে ধাপে গাইড — নাগরিকত্ব সনদ, ওয়ারিশ সনদ, চারিত্রিক সনদ, ট্রেড লাইসেন্সসহ প্রতিটি সেবার আবেদনের নিয়ম, প্রয়োজনীয় কাগজপত্র ও ফি সম্পর্কে সঠিক তথ্য।",
    en: "Step-by-step guides to Union Parishad certificates — how to apply, the documents you need and how fees work for citizenship, heir and character certificates, trade licences and more.",
  } as SeoText,
};

export const FEES_SEO = {
  title: {
    bn: `সনদ ফি চার্ট — সব সেবার ফি এক জায়গায় | ${SITE_NAME}`,
    en: `Certificate Fee Chart — All Service Fees in One Place | ${SITE_NAME}`,
  } as SeoText,
  description: {
    bn: "ইউনিয়ন পরিষদের ৪৭টি সেবার ফি — প্রতিটি অফিস নিজে ফি নির্ধারণ করে প্রকাশ করে। আপনার অফিসের প্রকাশিত ফি, জরুরি সার্ভিস ও বিতরণ ফি দেখুন।",
    en: "Fees for all 47 Union Parishad services — each office sets and publishes its own fees. See your office's published fee, urgent surcharge and delivery charges.",
  } as SeoText,
};

export const TRACKING_SEO = {
  title: {
    bn: `আবেদনের অবস্থা দেখুন — রেফারেন্স নম্বর দিয়ে স্ট্যাটাস চেক | ${SITE_NAME}`,
    en: `Track Application — Check Status with Your Reference Number | ${SITE_NAME}`,
  } as SeoText,
  description: {
    bn: "জমা দেওয়া আবেদনের অবস্থা অনলাইনে দেখুন — রেফারেন্স নম্বর লিখলেই জমা, পর্যালোচনা, অনুমোদন বা সনদ ইস্যুর বর্তমান অবস্থা জানা যাবে।",
    en: "Check your submitted application's status online — enter the reference number to see whether it is submitted, under review, approved or issued.",
  } as SeoText,
};

/**
 * SEO-R1: what each application status means, for the tracking guide
 * (client page + prerendered copy render the same list). Labels match
 * the APPLICATION_STATUS map in ui/kit.tsx; the meanings describe the
 * real workflow (citizen submits → chairman reviews → approves and the
 * certificate is issued immediately; correction returns the same
 * application to the citizen).
 */
export const STATUS_GUIDE: { label: SeoText; meaning: SeoText }[] = [
  {
    label: { bn: "খসড়া", en: "Draft" },
    meaning: {
      bn: "আবেদনটি এখনো জমা হয়নি — শুধু আপনার অ্যাকাউন্টে আছে। খসড়া ট্র্যাক করা যায় না; জমা দিলেই রেফারেন্স নম্বর পাবেন।",
      en: "The application is not submitted yet — it exists only in your account. Drafts cannot be tracked; you get a reference number when you submit.",
    },
  },
  {
    label: { bn: "জমা দেওয়া", en: "Submitted" },
    meaning: {
      bn: "আবেদন অফিসে পৌঁছেছে এবং যাচাইয়ের অপেক্ষায় আছে।",
      en: "The application has reached the office and is waiting for review.",
    },
  },
  {
    label: { bn: "পর্যালোচনাধীন", en: "Under review" },
    meaning: {
      bn: "চেয়ারম্যান বা দায়িত্বপ্রাপ্ত কর্মকর্তা আপনার আবেদন ও কাগজপত্র যাচাই করছেন।",
      en: "The chairman or designated officer is checking your application and documents.",
    },
  },
  {
    label: { bn: "সংশোধন প্রয়োজন", en: "Correction needed" },
    meaning: {
      bn: "কোনো তথ্য বা কাগজে সমস্যা থাকায় আবেদনটি আপনার কাছে ফেরত এসেছে। অ্যাকাউন্টে ঢুকে ঠিক করে একই আবেদন আবার জমা দিন — নতুন আবেদন লাগবে না।",
      en: "Something in the information or documents needs fixing, so the application came back to you. Sign in, correct it and resubmit the same application — no new application is needed.",
    },
  },
  {
    label: { bn: "পুনরায় জমা দেওয়া", en: "Resubmitted" },
    meaning: {
      bn: "সংশোধনের পর আবেদনটি আবার অফিসের যাচাইয়ের অপেক্ষায় আছে।",
      en: "After correction, the application is waiting for office review again.",
    },
  },
  {
    label: { bn: "অনুমোদিত", en: "Approved" },
    meaning: {
      bn: "চেয়ারম্যান আবেদন অনুমোদন করেছেন। অনুমোদনের সঙ্গে সঙ্গেই সনদ ইস্যু হয়।",
      en: "The chairman has approved the application. The certificate is issued as soon as it is approved.",
    },
  },
  {
    label: { bn: "সনদ ইস্যু হয়েছে", en: "Certificate issued" },
    meaning: {
      bn: "সনদ তৈরি — আপনার অ্যাকাউন্ট থেকে ডাউনলোড করুন। সনদের QR কোড বা নম্বর দিয়ে যে কেউ অনলাইনে সত্যতা যাচাই করতে পারে।",
      en: "The certificate is ready — download it from your account. Anyone can verify it online with its QR code or number.",
    },
  },
  {
    label: { bn: "প্রত্যাখ্যাত", en: "Rejected" },
    meaning: {
      bn: "অফিস আবেদনটি অনুমোদন করেনি। কারণ অ্যাকাউন্টে দেখা যাবে; প্রয়োজন হলে অফিসে যোগাযোগ করুন।",
      en: "The office did not approve the application. The reason is shown in your account; contact the office if needed.",
    },
  },
  {
    label: { bn: "বাতিল", en: "Cancelled" },
    meaning: {
      bn: "আবেদনটি বাতিল করা হয়েছে এবং আর প্রক্রিয়াকরণ হবে না।",
      en: "The application was cancelled and will not be processed further.",
    },
  },
  {
    label: { bn: "প্রত্যাহৃত", en: "Revoked" },
    meaning: {
      bn: "ইস্যু করা সনদটি অফিস প্রত্যাহার করেছে — যাচাই করলে তা 'বাতিল' হিসেবে দেখাবে।",
      en: "The office has revoked an issued certificate — verification will show it as cancelled.",
    },
  },
];
