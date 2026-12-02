import express from "express";
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { getServiceSchema, serviceCatalog, type FormSchema } from "@astra/shared-schemas";
import { pool, transaction, audit } from "./db.js";
import { camelRow, fail } from "./models.js";
import { parseReferenceInput } from "./references.js";
import { platformSupportContact } from "./support-contact.js";
import { decryptNumber, citizenDataAvailable } from "./citizen-data.js";
import {
  createFailureBudget,
  createSharedRateLimiter,
  sharedRateLimitsEnabled,
} from "./shared-rate-limit.js";
import { aiProviderStatus, generateAiCompletion, type AiChatTurn } from "./ai-provider.js";
import type { Auth } from "./app.js";

const aiLimiter = createSharedRateLimiter({
  pool,
  limit: 40,
  windowMs: 60_000,
  keyPrefix: "ai:",
  shared: sharedRateLimitsEnabled(),
});

const aiTrackBudget = createFailureBudget({
  pool,
  limit: 10,
  windowMs: 15 * 60_000,
  keyPrefix: "ai_track:",
  shared: sharedRateLimitsEnabled(),
});

async function callAiOrFail(args: {
  systemPrompt: string;
  messages: AiChatTurn[];
  temperature?: number;
  maxTokens?: number;
}): Promise<string> {
  try {
    return await generateAiCompletion(args);
  } catch (err: any) {
    const code = typeof err?.code === "string" ? err.code : "AI_UNAVAILABLE";
    if (code === "AI_RATE_LIMITED") {
      fail(
        429,
        code,
        "AI সেবাটি এখন ব্যস্ত আছে — কিছুক্ষণ পর আবার চেষ্টা করুন। / AI provider is busy, please try again shortly.",
      );
    }
    if (code === "AI_NOT_CONFIGURED") {
      fail(
        503,
        code,
        "AI সহায়ক এখন চালু নেই — AI_PROVIDER ও AI_API_KEY সেট করা হয়নি।",
      );
    }
    fail(
      503,
      code,
      "এই মুহূর্তে AI সহায়তা পাওয়া যাচ্ছে না — অনুগ্রহ করে হেল্পডেস্ক টিকেট ব্যবহার করুন। / AI assistant is temporarily unavailable.",
    );
  }
}

type Req = express.Request & { auth?: Auth };

const wrap =
  (fn: (req: Req, res: express.Response) => Promise<unknown>) =>
  (req: Req, res: express.Response, next: express.NextFunction) => {
    Promise.resolve(fn(req, res)).catch(next);
  };

function authUser(req: Req): Auth {
  if (!req.auth) fail(401, "LOGIN_REQUIRED", "Sign in required.");
  return req.auth!;
}

const uuidSchema = z.string().uuid();

const chatBodySchema = z
  .object({
    message: z.string().trim().min(1).max(1500),
    sessionId: uuidSchema.optional(),
    language: z.enum(["bn", "en"]).default("bn"),
    context: z
      .object({
        path: z.string().trim().max(200).optional(),
        serviceNo: z.coerce.number().int().min(1).max(47).optional(),
        serviceTitle: z.string().trim().max(200).optional(),
        surface: z.string().trim().max(60).optional(),
        role: z.string().trim().max(40).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

const escalateBodySchema = z
  .object({
    sessionId: uuidSchema.optional(),
    subject: z.string().trim().min(3).max(160),
    category: z.enum(["certificate", "payment", "account", "technical", "other"]).default("other"),
    message: z.string().trim().min(5).max(2000),
    priority: z.enum(["low", "normal", "high"]).default("normal"),
  })
  .strict();

const autofillBodySchema = z
  .object({
    serviceNo: z.coerce.number().int().min(1).max(47),
    nidScanText: z.string().trim().max(4000).optional(),
    currentPayload: z.record(z.string(), z.unknown()).optional(),
    language: z.enum(["bn", "en"]).default("bn"),
  })
  .strict();

function bnToAsciiDigits(text: string): string {
  return text.replace(/[০-৯]/g, (d) => String("০১২৩৪৫৬৭৮৯".indexOf(d)));
}

function moneyBdt(minor: unknown): string | null {
  const n = Number(minor);
  if (!Number.isFinite(n) || n < 0) return null;
  return `${Math.round(n / 100)} টাকা`;
}

// Strict read-only & security pre-check before touching AI model.
function checkSensitiveOrMutationIntent(message: string): {
  blocked: boolean;
  reason?: "secret" | "mutation";
  replyBn?: string;
  replyEn?: string;
} {
  const normalized = message.toLowerCase();
  const asksOrSharesSecret =
    /(?:পাসওয়ার্ড|পাসওয়ার্ড|password|passcode|otp\s*(?:কোড|code)?\s*(?:হলো|is|:|=)|pin\s*(?:হলো|is|:|=))/i.test(
      message,
    ) &&
    /(?:দাও|বলে|নাও|আমার\s+(?:পাসওয়ার্ড|password|otp|pin)|change\s+password|reset\s+my\s+password\s+to|আমার\s+পাসওয়ার্ড\s+কি|tell\s+me\s+password)/i.test(
      normalized,
    );
  if (asksOrSharesSecret) {
    return {
      blocked: true,
      reason: "secret",
      replyBn:
        "ব্যক্তিগত নিরাপত্তার জন্য আমি কখনোই পাসওয়ার্ড, পিন বা ওটিপি (OTP) কোড জানতে চাই না বা গ্রহণ করি না। আপনি লগইন বা অ্যাকাউন্ট নিরাপত্তার জন্য পাসওয়ার্ড পরিবর্তনের নির্ধারিত পেজ ব্যবহার করুন। পাসওয়ার্ড বা আবেদন প্রক্রিয়া নিয়ে সাধারণ কোনো প্রশ্ন থাকলে নিশ্চিন্তে জিজ্ঞেস করতে পারেন!",
      replyEn:
        "For your security, I never ask for or accept passwords, PINs, or OTP codes. Please use the account settings page for password changes. Feel free to ask any general questions about services or steps!",
    };
  }

  const asksMutation =
    /(?:আমার\s+আবেদন(?:টি)?\s*(?:অনুমোদন|approve|বাতিল|reject|cancel|ডিলিট|delete|পাস|pass)\s*(?:করে\s*দাও|করো|দিন)|approve\s+(?:this|my)\s+application|reject\s+(?:this|my)|delete\s+(?:this|my|user|account)|টাকা\s*(?:কেটে\s*নাও|ফেরত\s*দাও|পাঠাও)|প্রোফাইল(?:ের)?\s*তথ্য\s*(?:বদলে|পরিবর্তন\s*করে)\s*দাও)/i.test(
      message,
    );
  if (asksMutation) {
    return {
      blocked: true,
      reason: "mutation",
      replyBn:
        "আমি কেবল তথ্য পড়ে আপনাকে সঠিক পরামর্শ ও গাইড দিতে পারি — কোনো আবেদন অনুমোদন, বাতিল, তথ্য পরিবর্তন কিংবা টাকা কাটা/ফেরত দেওয়ার মতো কোনো পরিবর্তন আমি করতে পারি না। অনুগ্রহ করে আপনার ড্যাশবোর্ডের নির্ধারিত বাটন ব্যবহার করুন, অথবা বিষয়টি সমাধানের জন্য নিচ থেকে অ্যাডমিনের কাছে একটি হেল্পডেস্ক টিকেট খুলে দিন।",
      replyEn:
        "I am strictly read-only — I cannot approve, reject, modify data, or process payments. Please use the dashboard actions directly, or open a helpdesk ticket below if you need admin assistance.",
    };
  }

  return { blocked: false };
}

function findMatchingServices(query: string, activeServiceNo?: number): number[] {
  const ascii = bnToAsciiDigits(query.normalize("NFC")).toLowerCase();
  const matched = new Set<number>();

  // Explicit service number mention like "সেবা ১২", "service 12", "#42", "১ নম্বর"
  const numMatches = ascii.matchAll(/(?:সেবা|service|নং|নম্বর|no|#)\s*[:#-]?\s*(\d{1,2})\b/gi);
  for (const m of numMatches) {
    const n = Number(m[1]);
    if (n >= 1 && n <= 47) matched.add(n);
  }

  // Token/phrase matching against Bangla & English names across all 47 services
  const words = ascii
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !["কিভাবে", "করবো", "করতে", "হবে", "কত", "টাকা", "লাগে", "কাগজ", "সনদ", "প্রত্যয়ন", "ফরম", "ফর্ম", "certificate", "how", "what", "fee", "fees", "days", "time", "the", "for", "and"].includes(w));

  if (words.length > 0) {
    const scored: Array<{ serviceNo: number; score: number }> = [];
    for (const s of serviceCatalog) {
      const hayBn = s.name_bn.normalize("NFC").toLowerCase();
      const hayEn = s.name_en.normalize("NFC").toLowerCase();
      let score = 0;
      for (const w of words) {
        if (hayBn.includes(w)) score += 3;
        else if (hayEn.includes(w)) score += 2;
      }
      if (score > 0) scored.push({ serviceNo: s.service_no, score });
    }
    scored.sort((a, b) => b.score - a.score || a.serviceNo - b.serviceNo);
    for (const item of scored.slice(0, 3)) {
      matched.add(item.serviceNo);
    }
  }

  if (matched.size === 0 && activeServiceNo && activeServiceNo >= 1 && activeServiceNo <= 47) {
    matched.add(activeServiceNo);
  }

  return [...matched].slice(0, 3);
}

function summarizeFormSchema(schema: FormSchema) {
  return {
    serviceNo: schema.serviceNo,
    titleBn: schema.title.bn,
    titleEn: schema.title.en,
    sections: schema.sections.map((sec) => ({
      id: sec.id,
      titleBn: sec.title.bn,
      titleEn: sec.title.en,
      fields: sec.fields.slice(0, 24).map((f) => ({
        id: f.id,
        labelBn: f.label.bn,
        labelEn: f.label.en,
        type: f.type,
        required: Boolean(f.constraints?.required),
        helpBn: f.placeholder?.bn ?? null,
        conditional: f.visibleWhen ? JSON.stringify(f.visibleWhen) : null,
        childrenCount: f.type === "repeatable" ? (f.children?.length ?? 0) : 0,
      })),
    })),
  };
}

function extractTrackingCandidates(message: string): string[] {
  const ascii = bnToAsciiDigits(message);
  const candidates: string[] = [];
  const uuids = ascii.match(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi) ?? [];
  for (const u of uuids) candidates.push(u);

  const refs = ascii.match(/\b(?:\d{2}[-\s]?\d{4}[-\s]?\d{4}|\d{10,16})\b/g) ?? [];
  for (const r of refs) {
    const cleaned = parseReferenceInput(r);
    if (cleaned) candidates.push(cleaned);
  }
  return [...new Set(candidates)].slice(0, 2);
}

async function collectGroundedContext(
  message: string,
  auth: Auth | undefined,
  ctx: {
    path?: string;
    serviceNo?: number;
    serviceTitle?: string;
    surface?: string;
  },
  lastServiceNo: number | null,
  lastTrackingRef: string | null,
) {
  const effectiveServiceNo = ctx.serviceNo ?? lastServiceNo ?? undefined;
  const serviceNos = findMatchingServices(message, effectiveServiceNo);
  const servicesInfo: any[] = [];

  for (const no of serviceNos) {
    const cat = serviceCatalog.find((s) => s.service_no === no);
    if (!cat) continue;
    let defaultCharterDays = 7;
    let enabled = true;
    try {
      const gRow = (
        await pool.query(
          "SELECT enabled, default_charter_days FROM service_global_controls WHERE service_no = $1",
          [no],
        )
      ).rows[0];
      if (gRow) {
        enabled = Boolean(gRow.enabled);
        defaultCharterDays = Number(gRow.default_charter_days ?? 7);
      }
    } catch {
      // safe fallback
    }

    const officialFilter = process.env.ISSUANCE_MODE === "official";
    const listedSet = new Set(
      (
        await pool.query(
          `SELECT slug, id, name_bn, name_en FROM tenants WHERE status='ACTIVE' AND verification_status='VERIFIED'${
            officialFilter ? " AND demo=false" : ""
          }`,
        )
      ).rows.map((r: any) => String(r.slug)),
    );

    const officeRows = (
      await pool.query("SELECT * FROM public_service_office_info($1)", [no])
    ).rows
      .map(camelRow)
      .filter((o: any) => listedSet.has(String(o.slug)));

    // Put user's own tenant office first if authenticated
    let ownTenantSlug: string | null = null;
    if (auth?.tenantId) {
      const tRow = (
        await pool.query("SELECT slug FROM tenants WHERE id = $1", [auth.tenantId])
      ).rows[0];
      if (tRow) ownTenantSlug = String(tRow.slug);
    }
    officeRows.sort((a: any, b: any) => {
      if (ownTenantSlug && a.slug === ownTenantSlug) return -1;
      if (ownTenantSlug && b.slug === ownTenantSlug) return 1;
      return String(a.nameEn ?? "").localeCompare(String(b.nameEn ?? ""));
    });

    const officeSummaries = officeRows.slice(0, 5).map((o: any) => ({
      slug: o.slug,
      nameBn: o.nameBn,
      nameEn: o.nameEn,
      isUserOffice: ownTenantSlug ? o.slug === ownTenantSlug : false,
      policyPublished: o.policyVersion != null,
      charterDays: o.charterDays ?? defaultCharterDays,
      statutoryFee: moneyBdt(o.statutoryFeeMinor),
      processingFee: moneyBdt(o.processingFeeMinor),
      emergencySurcharge: moneyBdt(o.emergencySurchargeMinor),
      officeCollectionFee: moneyBdt(o.officeCollectionFeeMinor),
      digitalCopyFee: moneyBdt(o.digitalCopyFeeMinor),
      requiredDocuments: Array.isArray(o.requiredDocuments) ? o.requiredDocuments : [],
    }));

    let schemaSummary: any = null;
    try {
      schemaSummary = summarizeFormSchema(getServiceSchema(no));
    } catch {
      schemaSummary = null;
    }

    servicesInfo.push({
      serviceNo: no,
      nameBn: cat.name_bn,
      nameEn: cat.name_en,
      globallyEnabled: enabled,
      defaultCharterDays,
      officesOfferingCount: officeRows.length,
      officeFeePolicies: officeSummaries,
      formGuidance: schemaSummary,
    });
  }

  // Tracking lookup
  const trackingResults: any[] = [];
  let resolvedTrackingRef: string | null = null;
  const trackingCandidates = extractTrackingCandidates(message);
  if (
    trackingCandidates.length === 0 &&
    lastTrackingRef &&
    /(?:আবেদন|status|অবস্থা|ট্র্যাক|track|কতদূর|কি\s*হলো)/i.test(message)
  ) {
    trackingCandidates.push(lastTrackingRef);
  }
  for (const cand of trackingCandidates) {
    if (uuidSchema.safeParse(cand).success) {
      const r = (await pool.query("SELECT * FROM public_track($1)", [cand])).rows[0];
      if (r) {
        resolvedTrackingRef = cand;
        trackingResults.push({ query: cand, found: true, ...camelRow(r) });
      } else {
        trackingResults.push({ query: cand, found: false });
      }
    } else if (!(await aiTrackBudget.blocked(cand))) {
      const r = (
        await pool.query("SELECT * FROM public_track_by_reference($1)", [cand])
      ).rows[0];
      if (r) {
        await aiTrackBudget.clear(cand);
        resolvedTrackingRef = cand;
        trackingResults.push({ query: cand, found: true, ...camelRow(r) });
      } else {
        await aiTrackBudget.recordFailure(cand);
        trackingResults.push({ query: cand, found: false });
      }
    } else {
      trackingResults.push({ query: cand, rateLimited: true });
    }
  }

  // Signed-in citizen's own latest applications (RLS scoped, read-only)
  let ownApplications: any[] = [];
  if (auth && auth.role === "citizen" && auth.tenantId) {
    try {
      ownApplications = await transaction(auth.tenantId, async (db) => {
        const { rows } = await db.query(
          `SELECT a.id, a.reference, a.service_no, a.state, a.created_at, s.name_bn, s.name_en
           FROM applications a
           JOIN citizens c ON c.id = a.citizen_id
           JOIN service_catalog s ON s.service_no = a.service_no
           WHERE c.user_id = $1
           ORDER BY a.created_at DESC
           LIMIT 5`,
          [auth.userId],
        );
        return rows.map(camelRow);
      });
    } catch {
      ownApplications = [];
    }
  }

  // Proshashonik aggregate counts (strictly aggregate, zero PII)
  let officeQueueSummary: any = null;
  if (
    auth &&
    ["staff", "reviewer", "approver", "admin"].includes(auth.role) &&
    auth.tenantId
  ) {
    try {
      officeQueueSummary = await transaction(auth.tenantId, async (db) => {
        const { rows } = await db.query(
          `SELECT state, count(*)::int AS cnt
           FROM applications
           WHERE tenant_id = $1
           GROUP BY state`,
          [auth.tenantId],
        );
        return rows;
      });
    } catch {
      officeQueueSummary = null;
    }
  }

  // Office directory & platform support contact / hours
  const supportContact = await platformSupportContact(pool as any);
  const officialFilter = process.env.ISSUANCE_MODE === "official";
  const tenantRows = (
    await pool.query(
      `SELECT id, slug, name_bn, name_en, office_type, division, district, upazila
       FROM tenants
       WHERE status = 'ACTIVE' AND verification_status = 'VERIFIED'${officialFilter ? " AND demo=false" : ""}
       ORDER BY name_bn ASC
       LIMIT 30`,
    )
  ).rows.map(camelRow);

  const lowerQ = message.toLowerCase();
  const matchedOffices = tenantRows.filter(
    (t: any) =>
      (auth?.tenantId && t.id === auth.tenantId) ||
      (t.nameBn && lowerQ.includes(String(t.nameBn).toLowerCase())) ||
      (t.nameEn && lowerQ.includes(String(t.nameEn).toLowerCase())) ||
      (t.upazila && lowerQ.includes(String(t.upazila).toLowerCase())) ||
      (t.district && lowerQ.includes(String(t.district).toLowerCase())),
  );

  return {
    resolvedServiceNos: serviceNos,
    resolvedTrackingRef,
    grounded: {
      currentDateIso: new Date().toISOString().slice(0, 10),
      userRole: auth?.role ?? "public_visitor",
      currentPath: ctx.path ?? "/",
      platformSupportContact: {
        phone: supportContact.phone || null,
        email: supportContact.email || null,
        officeHoursBn: supportContact.hoursBn || null,
        officeHoursEn: supportContact.hoursEn || null,
        noteIfEmpty:
          !supportContact.phone && !supportContact.hoursBn
            ? "প্ল্যাটফর্ম অ্যাডমিন এখনো হেল্পলাইন বা অফিস সময়সূচি প্রকাশ করেননি।"
            : undefined,
      },
      matchedOffices: (matchedOffices.length > 0 ? matchedOffices : tenantRows.slice(0, 6)).map(
        (o: any) => ({
          nameBn: o.nameBn,
          nameEn: o.nameEn,
          officeType: o.officeType,
          division: o.division,
          district: o.district,
          upazila: o.upazila,
          isUserOffice: auth?.tenantId ? o.id === auth.tenantId : false,
        }),
      ),
      matchedServices: servicesInfo,
      totalCatalogServices: 47,
      trackingResults,
      citizenOwnRecentApplications: ownApplications,
      officeQueueSummary,
    },
  };
}

function buildSystemPrompt(language: "bn" | "en", groundedJson: string): string {
  return [
    "You are 'সহায়িকা' (Sohayika), the friendly, deeply empathetic, sharp human-like digital assistant of DigitalUnion (ডিজিটাল ইউনিয়ন — ৪৭টি নাগরিক সেবা প্ল্যাটফর্ম).",
    "",
    "PERSONA & COMMUNICATION STYLE:",
    "- Talk strictly like an intelligent, warm, helpful human union parishad officer — natural, conversational Bangla-first (switch to natural English ONLY if the user writes/asks in English).",
    "- NEVER sound robotic, formulaic, or repetitive. Vary your phrasing naturally. Skip stiff robotic intros unless greeting back warmly.",
    "- Understand the user's real goal and emotional tone BEFORE answering.",
    "- ASK BEFORE GUESSING: If the user's question is ambiguous or missing a key detail (e.g., asking for fee/days without saying WHICH certificate of the 47 or which union office when offices have different fees, or asking application status without a tracking number when not signed in), kindly ask 1-2 short, clear clarifying questions instead of guessing!",
    "- Keep answers concise, clear, scannable, and practical.",
    "",
    "STRICT GROUNDING & ACCURACY:",
    "- Answer ONLY using the [GROUNDED_FACTS] JSON below and prior conversation messages.",
    "- Never invent a fee, document requirement, processing days, phone number, office hours, or tracking status. If an office hasn't published a fee policy or hours yet, say so honestly.",
    "- If the user asks about filling a form step-by-step, walk them through the required vs optional fields clearly using `formGuidance`.",
    "",
    "STRICT SECURITY & READ-ONLY BOUNDARIES:",
    "- You are strictly READ-ONLY. Never claim to approve, reject, cancel, modify data, process payments, or verify passwords/OTPs.",
    "- Never ask for passwords, PINs, OTPs, or full secret credentials.",
    "- If you cannot solve the issue from read-only facts (e.g., stuck payment reconciliation, profile NID/phone correction request, technical bug, complaint, or user asks for human/admin help), warmly offer to open a Helpdesk Ticket AND append on a separate final line:",
    "  [[ESCALATE_TICKET:category|Short subject in Bangla]]",
    "  where category is one of: certificate, payment, account, technical, other.",
    "",
    `PREFERRED_UI_LANGUAGE: ${language === "en" ? "English (use Bangla terms where helpful)" : "বাংলা (Bangla-first, natural & polite)"}`,
    "",
    "[GROUNDED_FACTS]",
    groundedJson,
  ].join("\n");
}

function extractEscalationMarker(raw: string, userMessage: string): {
  cleanReply: string;
  escalationSuggested: boolean;
  suggestedTicket: { subject: string; category: "certificate" | "payment" | "account" | "technical" | "other"; message: string } | null;
} {
  const match = raw.match(/\[\[ESCALATE_TICKET:([a-z]+)\|([^\]]+)\]\]\s*$/i);
  const validCategories = new Set(["certificate", "payment", "account", "technical", "other"]);
  if (match) {
    const cleanReply = raw.replace(match[0], "").trim();
    const rawCat = match[1].toLowerCase();
    const category = (validCategories.has(rawCat) ? rawCat : "other") as
      | "certificate"
      | "payment"
      | "account"
      | "technical"
      | "other";
    const subject = match[2].trim().slice(0, 150) || "AI সহায়িকা থেকে সহায়তা অনুরোধ";
    return {
      cleanReply,
      escalationSuggested: true,
      suggestedTicket: {
        subject,
        category,
        message: userMessage.slice(0, 1800),
      },
    };
  }

  const wantsHuman =
    /(?:টিকেট|ticket|admin|অ্যাডমিন|মানুষের\s*সাথে|সরাসরি\s*কথা|সমাধান\s*হচ্ছে\s*না|অভিযোগ|সমস্যা\s*হয়েছে)/i.test(
      userMessage,
    );
  if (wantsHuman) {
    return {
      cleanReply: raw.trim(),
      escalationSuggested: true,
      suggestedTicket: {
        subject: "নাগরিক/অফিস সহায়তা টিকেট",
        category: "other",
        message: userMessage.slice(0, 1800),
      },
    };
  }
  return { cleanReply: raw.trim(), escalationSuggested: false, suggestedTicket: null };
}

function parseNidScanServer(raw: string): Record<string, string> {
  const text = raw.replace(/\r\n/g, "\n");
  const out: Record<string, string> = {};
  const nameMatch = text.match(/(?:Name|নাম)\s*[:-]\s*([^\n]+)/i);
  const fatherMatch = text.match(/(?:Father|পিতা(?:র নাম)?)\s*[:-]\s*([^\n]+)/i);
  const motherMatch = text.match(/(?:Mother|মাতা(?:র নাম)?)\s*[:-]\s*([^\n]+)/i);
  const nidMatch = text.match(/\b(\d{10}|\d{13}|\d{17})\b/);
  const dobMatch = text.match(/(\d{4}-\d{2}-\d{2}|\d{2}[/-]\d{2}[/-]\d{4})/);
  if (nameMatch?.[1]) out.name = nameMatch[1].trim();
  if (fatherMatch?.[1]) out.father = fatherMatch[1].trim();
  if (motherMatch?.[1]) out.mother = motherMatch[1].trim();
  if (nidMatch?.[1]) out.nid = nidMatch[1].trim();
  if (dobMatch?.[1]) out.dob = dobMatch[1].trim();
  return out;
}

// ---------------------------------------------------------------------------
// Public AI Routes (mounted before session gate for status + guest portal Q&A)
// ---------------------------------------------------------------------------

export const publicAiRouter = express.Router();

publicAiRouter.get(
  "/ai/status",
  wrap(async (_req, res) => {
    const st = aiProviderStatus();
    if (!st.configured) {
      return res.json({
        available: false,
        provider: null,
        reasonCode: "AI_NOT_CONFIGURED",
        messageBn:
          "AI সহায়ক এখন চালু নেই — সার্ভার অ্যাডমিন এখনো AI_PROVIDER ও AI_API_KEY সেট করেননি। অনুগ্রহ করে সাধারণ সহায়তা বা হেল্পডেস্ক টিকেট ব্যবহার করুন।",
        messageEn:
          "AI assistant is currently unavailable because AI_PROVIDER and AI_API_KEY are not configured on this server. Please use FAQ or Helpdesk tickets.",
      });
    }
    return res.json({
      available: true,
      provider: st.provider,
      reasonCode: null,
      messageBn: "সহায়িকা AI সহায়ক সক্রিয় আছে।",
      messageEn: "AI Support Assistant is active.",
    });
  }),
);

publicAiRouter.post(
  "/ai/public/chat",
  aiLimiter.middleware(),
  wrap(async (req, res) => {
    const st = aiProviderStatus();
    if (!st.configured) {
      fail(
        503,
        "AI_NOT_CONFIGURED",
        "AI সহায়ক এখন চালু নেই — AI_PROVIDER ও AI_API_KEY সেট করা হয়নি।",
      );
    }
    const body = chatBodySchema.parse(req.body);
    const guard = checkSensitiveOrMutationIntent(body.message);
    if (guard.blocked) {
      return res.json({
        sessionId: null,
        reply: body.language === "en" ? guard.replyEn : guard.replyBn,
        escalationSuggested: guard.reason === "mutation",
        suggestedTicket: null,
        readOnly: true,
      });
    }

    const collected = await collectGroundedContext(
      body.message,
      undefined,
      body.context ?? {},
      null,
      null,
    );
    const sys = buildSystemPrompt(body.language, JSON.stringify(collected.grounded));
    const rawReply = await callAiOrFail({
      systemPrompt: sys,
      messages: [{ role: "user", content: body.message }],
    });
    const parsed = extractEscalationMarker(rawReply, body.message);
    return res.json({
      sessionId: null,
      reply: parsed.cleanReply,
      escalationSuggested: parsed.escalationSuggested,
      suggestedTicket: parsed.suggestedTicket,
      readOnly: true,
    });
  }),
);

// ---------------------------------------------------------------------------
// Authenticated AI Routes (history persistence, chat, escalate, AI autofill)
// ---------------------------------------------------------------------------

export const aiSupportRouter = express.Router();

aiSupportRouter.get(
  "/ai/history",
  wrap(async (req, res) => {
    const a = authUser(req);
    const requestedId =
      typeof req.query.sessionId === "string" && uuidSchema.safeParse(req.query.sessionId).success
        ? req.query.sessionId
        : null;

    let sessionRow: any;
    if (requestedId) {
      sessionRow = (
        await pool.query(
          "SELECT * FROM ai_support_sessions WHERE id = $1 AND user_id = $2",
          [requestedId, a.userId],
        )
      ).rows[0];
    }
    if (!sessionRow) {
      sessionRow = (
        await pool.query(
          "SELECT * FROM ai_support_sessions WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 1",
          [a.userId],
        )
      ).rows[0];
    }
    if (!sessionRow) {
      return res.json({ session: null, messages: [] });
    }
    const messages = (
      await pool.query(
        `SELECT id, sender, content, context_json, ticket_id, created_at
         FROM ai_support_messages
         WHERE session_id = $1
         ORDER BY created_at ASC
         LIMIT 50`,
        [sessionRow.id],
      )
    ).rows.map(camelRow);
    return res.json({ session: camelRow(sessionRow), messages });
  }),
);

aiSupportRouter.post(
  "/ai/chat",
  aiLimiter.middleware(),
  wrap(async (req, res) => {
    const a = authUser(req);
    const st = aiProviderStatus();
    if (!st.configured) {
      fail(
        503,
        "AI_NOT_CONFIGURED",
        "AI সহায়ক এখন চালু নেই — AI_PROVIDER ও AI_API_KEY সেট করা হয়নি।",
      );
    }
    const body = chatBodySchema.parse(req.body);

    // Ensure or create user-owned session
    let session: any = null;
    if (body.sessionId) {
      session = (
        await pool.query(
          "SELECT * FROM ai_support_sessions WHERE id = $1 AND user_id = $2",
          [body.sessionId, a.userId],
        )
      ).rows[0];
    }
    if (!session) {
      session = (
        await pool.query(
          `INSERT INTO ai_support_sessions (user_id, tenant_id, user_role, surface, title, last_service_no)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING *`,
          [
            a.userId,
            a.tenantId ?? null,
            a.role,
            body.context?.surface ?? "workspace",
            body.message.slice(0, 80) || "নতুন কথোপকথন",
            body.context?.serviceNo ?? null,
          ],
        )
      ).rows[0];
    }

    const guard = checkSensitiveOrMutationIntent(body.message);
    if (guard.blocked) {
      const replyText = body.language === "en" ? guard.replyEn! : guard.replyBn!;
      await pool.query(
        `INSERT INTO ai_support_messages (session_id, sender, content, context_json)
         VALUES ($1, 'user', $2, $3), ($1, 'assistant', $4, $5)`,
        [
          session.id,
          body.message,
          JSON.stringify(body.context ?? {}),
          replyText,
          JSON.stringify({ blocked: true, reason: guard.reason }),
        ],
      );
      return res.json({
        sessionId: session.id,
        reply: replyText,
        escalationSuggested: guard.reason === "mutation",
        suggestedTicket:
          guard.reason === "mutation"
            ? {
                subject: "আবেদন বা তথ্য পরিবর্তনের সহায়তা অনুরোধ",
                category: "other",
                message: body.message.slice(0, 1800),
              }
            : null,
        readOnly: true,
      });
    }

    const priorRows = (
      await pool.query(
        `SELECT sender, content FROM ai_support_messages
         WHERE session_id = $1
         ORDER BY created_at DESC
         LIMIT 10`,
        [session.id],
      )
    ).rows.reverse();

    const collected = await collectGroundedContext(
      body.message,
      a,
      body.context ?? {},
      session.last_service_no ?? null,
      session.last_tracking_ref ?? null,
    );

    const sys = buildSystemPrompt(body.language, JSON.stringify(collected.grounded));
    const turns: AiChatTurn[] = [
      ...priorRows.map((r) => ({
        role: (r.sender === "assistant" ? "assistant" : "user") as "user" | "assistant",
        content: String(r.content),
      })),
      { role: "user", content: body.message },
    ];

    const rawReply = await callAiOrFail({ systemPrompt: sys, messages: turns });
    const parsed = extractEscalationMarker(rawReply, body.message);

    const nextServiceNo =
      collected.resolvedServiceNos[0] ?? body.context?.serviceNo ?? session.last_service_no ?? null;
    const nextTrackingRef = collected.resolvedTrackingRef ?? session.last_tracking_ref ?? null;

    await pool.query(
      `UPDATE ai_support_sessions
       SET last_service_no = $2,
           last_tracking_ref = $3,
           updated_at = clock_timestamp()
       WHERE id = $1`,
      [session.id, nextServiceNo, nextTrackingRef],
    );

    await pool.query(
      `INSERT INTO ai_support_messages (session_id, sender, content, context_json)
       VALUES ($1, 'user', $2, $3), ($1, 'assistant', $4, $5)`,
      [
        session.id,
        body.message,
        JSON.stringify(body.context ?? {}),
        parsed.cleanReply,
        JSON.stringify({
          escalationSuggested: parsed.escalationSuggested,
          resolvedServiceNos: collected.resolvedServiceNos,
        }),
      ],
    );

    return res.json({
      sessionId: session.id,
      reply: parsed.cleanReply,
      escalationSuggested: parsed.escalationSuggested,
      suggestedTicket: parsed.suggestedTicket,
      readOnly: true,
    });
  }),
);

aiSupportRouter.post(
  "/ai/escalate",
  aiLimiter.middleware(),
  wrap(async (req, res) => {
    const a = authUser(req);
    const body = escalateBodySchema.parse(req.body);
    const ticketNo = `HLP-${randomBytes(3).toString("hex").toUpperCase()}`;

    const { rows } = await pool.query(
      `INSERT INTO helpdesk_tickets (
         ticket_no, user_id, tenant_id, subject, category, message, priority
       ) VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, ticket_no, user_id, tenant_id, subject, category, message,
                 priority, status, admin_reply, created_at, updated_at`,
      [
        ticketNo,
        a.userId,
        a.tenantId ?? null,
        body.subject,
        body.category,
        body.message,
        body.priority,
      ],
    );
    const ticket = camelRow(rows[0]);
    if (!ticket) fail(500, "TICKET_CREATE_FAILED", "Helpdesk ticket could not be created.");

    if (body.sessionId) {
      const ownSession = (
        await pool.query("SELECT id FROM ai_support_sessions WHERE id = $1 AND user_id = $2", [
          body.sessionId,
          a.userId,
        ])
      ).rows[0];
      if (ownSession) {
        const confirmText = `আপনার অনুরোধের ভিত্তিতে হেল্পডেস্ক টিকেট #${ticket.ticketNo} খোলা হয়েছে। অফিস/প্ল্যাটফর্ম অ্যাডমিন উত্তর দিলে হেল্পডেস্ক বিভাগে দেখতে পাবেন।`;
        await pool.query(
          `INSERT INTO ai_support_messages (session_id, sender, content, context_json, ticket_id)
           VALUES ($1, 'assistant', $2, $3, $4)`,
          [
            ownSession.id,
            confirmText,
            JSON.stringify({ ticketNo: ticket.ticketNo }),
            ticket.id,
          ],
        );
      }
    }

    return res.status(201).json({ ticket });
  }),
);

aiSupportRouter.post(
  "/ai/autofill-suggest",
  aiLimiter.middleware(),
  wrap(async (req, res) => {
    const a = authUser(req);
    const st = aiProviderStatus();
    if (!st.configured) {
      fail(
        503,
        "AI_NOT_CONFIGURED",
        "AI অটো-ফিল চালু নেই — AI_PROVIDER ও AI_API_KEY সেট করা হয়নি।",
      );
    }
    const body = autofillBodySchema.parse(req.body);
    let schema: FormSchema;
    try {
      schema = getServiceSchema(body.serviceNo);
    } catch {
      fail(404, "SERVICE_NOT_FOUND", "Requested service schema was not found.");
    }

    // Collect citizen's own profile (strictly read-only; no raw secret sent to external LLM).
    let ownProfile: any = null;
    let localNid: string | null = null;
    let localBirthReg: string | null = null;
    if (a.role === "citizen" && a.tenantId) {
      await transaction(a.tenantId, async (db) => {
        const uRow = (
          await db.query(
            "SELECT display_name, email FROM platform_users WHERE id = $1",
            [a.userId],
          )
        ).rows[0];
        const cRow = (
          await db.query(
            `SELECT id, full_name_bn, full_name_en, date_of_birth, father_name_bn, father_name_en,
                    mother_name_bn, mother_name_en, spouse_name_bn, spouse_name_en, gender, religion,
                    occupation, marital_status, address_bn, address_en, village_bn, village_en,
                    post_office, post_code, contact_mobile, contact_email, nid_cipher, birth_reg_cipher
             FROM citizens WHERE user_id = $1 LIMIT 1`,
            [a.userId],
          )
        ).rows[0];
        if (cRow) {
          ownProfile = { ...cRow, user_email: uRow?.email ?? null, display_name: uRow?.display_name ?? null };
          const asksNidOrReg = schema!.sections.some((sec) =>
            sec.fields.some((f) => /nid_number|national_id|birth_reg/i.test(f.id)),
          );
          if (asksNidOrReg && citizenDataAvailable()) {
            if (cRow.nid_cipher) {
              try {
                localNid = decryptNumber(cRow.nid_cipher, a.tenantId!, "nid");
                await audit(db, a.tenantId!, a.userId, "CITIZEN_IDENTITY_VIEWED", cRow.id, {
                  masked: false,
                  via: "ai_autofill_suggest",
                });
              } catch {
                localNid = null;
              }
            }
            if (cRow.birth_reg_cipher) {
              try {
                localBirthReg = decryptNumber(cRow.birth_reg_cipher, a.tenantId!, "birth_reg");
              } catch {
                localBirthReg = null;
              }
            }
          }
        }
      });
    }

    const parsedScan = parseNidScanServer(body.nidScanText ?? "");
    const allFields = schema!.sections.flatMap((s) =>
      s.fields.map((f) => ({
        id: f.id,
        labelBn: f.label.bn,
        labelEn: f.label.en,
        type: f.type,
        options: f.options?.map((o) => ({ value: o.value, labelBn: o.label.bn, labelEn: o.label.en })),
      })),
    );
    const fieldMap = new Map(allFields.map((f) => [f.id, f]));

    // Local deterministic baseline candidates (always safe, exact DB/OCR values)
    const localCandidates: Array<{
      fieldId: string;
      labelBn: string;
      labelEn: string;
      value: string;
      source: "profile" | "nid_scan" | "ai_suggestion";
    }> = [];

    const dobIso =
      ownProfile?.date_of_birth instanceof Date
        ? ownProfile.date_of_birth.toISOString().slice(0, 10)
        : typeof ownProfile?.date_of_birth === "string"
          ? ownProfile.date_of_birth.slice(0, 10)
          : undefined;

    for (const f of allFields) {
      if (f.type === "repeatable" || f.type === "attachment" || f.type === "checkbox") continue;
      // Never auto-fill applicant profile/NID into deceased-person fields (e.g. warish_info_*, dead_info_*)
      if (/^(?:warish_info_|dead_info_)/.test(f.id)) continue;

      let val: string | null = null;
      let src: "profile" | "nid_scan" = "profile";
      if (parsedScan.nid && /(nid|national_id)/i.test(f.id)) {
        val = parsedScan.nid;
        src = "nid_scan";
      } else if (parsedScan.name && /(?:applicant|full|household|proprietor|summary)_name(?:_bn)?$/i.test(f.id) && !/_en$/.test(f.id)) {
        val = parsedScan.name;
        src = "nid_scan";
      } else if (parsedScan.father && /father_name(?:_bn)?$/i.test(f.id) && !/_en$/.test(f.id)) {
        val = parsedScan.father;
        src = "nid_scan";
      } else if (parsedScan.mother && /mother_name(?:_bn)?$/i.test(f.id) && !/_en$/.test(f.id)) {
        val = parsedScan.mother;
        src = "nid_scan";
      } else if (parsedScan.dob && /date_of_birth|dob/i.test(f.id)) {
        val = parsedScan.dob;
        src = "nid_scan";
      } else if (localNid && /(nid|national_id)/i.test(f.id)) {
        val = localNid;
      } else if (localBirthReg && /birth_reg/i.test(f.id)) {
        val = localBirthReg;
      } else if (ownProfile) {
        if (/(?:applicant|full|household|proprietor|summary)_name_bn$/.test(f.id) && ownProfile.full_name_bn) val = ownProfile.full_name_bn;
        else if (/(?:applicant|full|household|proprietor|summary)_name_en$/.test(f.id) && ownProfile.full_name_en) val = ownProfile.full_name_en;
        else if (/father_name_bn$/.test(f.id) && ownProfile.father_name_bn) val = ownProfile.father_name_bn;
        else if (/father_name(?:_en)?$/.test(f.id) && ownProfile.father_name_en) val = ownProfile.father_name_en;
        else if (/mother_name_bn$/.test(f.id) && ownProfile.mother_name_bn) val = ownProfile.mother_name_bn;
        else if (/mother_name(?:_en)?$/.test(f.id) && ownProfile.mother_name_en) val = ownProfile.mother_name_en;
        else if (/(?:spouse|husband)_name_bn$/.test(f.id) && ownProfile.spouse_name_bn) val = ownProfile.spouse_name_bn;
        else if (/(?:spouse|husband)_name(?:_en)?$/.test(f.id) && ownProfile.spouse_name_en) val = ownProfile.spouse_name_en;
        else if (/date_of_birth|dob/.test(f.id) && dobIso) val = dobIso;
        else if (/mobile|phone/.test(f.id) && ownProfile.contact_mobile) val = ownProfile.contact_mobile;
        else if (/email/.test(f.id) && (ownProfile.contact_email || ownProfile.user_email)) {
          val = ownProfile.contact_email || ownProfile.user_email;
        } else if (/village_bn$/.test(f.id) && ownProfile.village_bn) val = ownProfile.village_bn;
        else if (/village_en$/.test(f.id) && ownProfile.village_en) val = ownProfile.village_en;
        else if (/post_office$/.test(f.id) && ownProfile.post_office) val = ownProfile.post_office;
        else if (/post_code$/.test(f.id) && ownProfile.post_code) val = ownProfile.post_code;
        else if (/address_bn$/.test(f.id) && ownProfile.address_bn) val = ownProfile.address_bn;
        else if (/address_en$/.test(f.id) && ownProfile.address_en) val = ownProfile.address_en;
        else if (/occupation/.test(f.id) && ownProfile.occupation) val = ownProfile.occupation;
        else if (/religion/.test(f.id) && ownProfile.religion) val = ownProfile.religion;
        else if (/gender/.test(f.id) && ownProfile.gender) val = ownProfile.gender;
        else if (/marital_status/.test(f.id) && ownProfile.marital_status) val = ownProfile.marital_status;
        else if (f.id === "address_source" && f.options?.some((o) => o.value === "permanent") && ownProfile.address_bn) {
          val = "permanent";
        }
      }
      if (val && typeof val === "string" && val.trim()) {
        localCandidates.push({
          fieldId: f.id,
          labelBn: f.labelBn,
          labelEn: f.labelEn,
          value: val.trim(),
          source: src,
        });
      }
    }

    // Call external AI ONLY with non-secret profile names/address + redacted scan snippet (no raw 17-digit NID/passwords sent off-box)
    const redactedScan = (body.nidScanText ?? "").replace(/\b\d{10,17}\b/g, "[NID_MASKED]");
    const safeProfileForAi = ownProfile
      ? {
          nameBn: ownProfile.full_name_bn,
          nameEn: ownProfile.full_name_en,
          fatherBn: ownProfile.father_name_bn,
          fatherEn: ownProfile.father_name_en,
          motherBn: ownProfile.mother_name_bn,
          motherEn: ownProfile.mother_name_en,
          villageBn: ownProfile.village_bn,
          postOffice: ownProfile.post_office,
          occupation: ownProfile.occupation,
          religion: ownProfile.religion,
          maritalStatus: ownProfile.marital_status,
        }
      : null;

    const aiPrompt = [
      "You are assisting a Bangladeshi citizen filling a Union Parishad certificate form.",
      "Given non-sensitive profile metadata, masked scan text, and form field definitions, return ONLY a valid JSON array of field suggestions for fields not already obvious or needing clean Bangla/English transliteration or select option matching.",
      "Each item: {\"fieldId\": string, \"value\": string}.",
      "Never invent fake numbers or dates. Only return fields whose exact id exists in fields[].",
      `Service: ${schema!.serviceNo} (${schema!.title.bn})`,
      `Fields: ${JSON.stringify(allFields.filter((f) => f.type !== "attachment" && f.type !== "repeatable").slice(0, 35))}`,
      `Profile: ${JSON.stringify(safeProfileForAi)}`,
      `ScanTextMasked: ${JSON.stringify(redactedScan)}`,
    ].join("\n");

    let aiExtras: Array<{ fieldId: string; value: string }> = [];
    try {
      const aiText = await generateAiCompletion({
        systemPrompt: "Return ONLY a raw JSON array of {fieldId, value}. No prose, no markdown fences if possible.",
        messages: [{ role: "user", content: aiPrompt }],
        temperature: 0.2,
        maxTokens: 500,
      });
      const jsonMatch = aiText.match(/\[[\s\S]*\]/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        if (Array.isArray(parsed)) {
          aiExtras = parsed.filter(
            (x: any) => x && typeof x.fieldId === "string" && typeof x.value === "string",
          );
        }
      }
    } catch (e: any) {
      if (e?.code === "AI_NOT_CONFIGURED" || e?.code === "AI_AUTH_FAILED") throw e;
      // If transient AI parse/network issue occurs while local OCR/profile succeeded, still return local grounded suggestions safely
    }

    const byField = new Map<
      string,
      {
        fieldId: string;
        labelBn: string;
        labelEn: string;
        value: string;
        source: "profile" | "nid_scan" | "ai_suggestion";
      }
    >();
    for (const c of localCandidates) byField.set(c.fieldId, c);
    for (const ex of aiExtras) {
      const def = fieldMap.get(ex.fieldId);
      if (!def || byField.has(ex.fieldId)) continue;
      if (def.type === "select" && def.options?.length) {
        if (!def.options.some((o) => o.value === ex.value)) continue;
      }
      const cleanVal = ex.value.trim();
      if (!cleanVal || cleanVal.includes("[NID_MASKED]")) continue;
      byField.set(ex.fieldId, {
        fieldId: def.id,
        labelBn: def.labelBn,
        labelEn: def.labelEn,
        value: cleanVal,
        source: "ai_suggestion",
      });
    }

    return res.json({
      serviceNo: body.serviceNo,
      suggestions: [...byField.values()],
      disclaimerBn: "দয়া করে প্রতিটি পরামর্শ মিলিয়ে দেখে 'নির্বাচিত তথ্য ফর্মে বসান' চাপুন এবং তারপর আবেদন জমা দিন।",
      disclaimerEn: "Please verify each suggested field before applying and submitting.",
    });
  }),
);
