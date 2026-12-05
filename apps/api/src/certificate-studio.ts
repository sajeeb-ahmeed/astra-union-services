import { DEMO_BANNER_BN, DEMO_BANNER_EN, demoMarksOnDocuments } from "./demo-notice.js";
import { z } from "zod";
import { effectiveDeliveryLanguage } from "@astra/shared-schemas";
import type { PdfInput } from "./certificate-template.js";
import { bnDigits, latinDigits } from "./certificate-template-v7.js";
import { certificateBengaliFont, certificateBengaliFontFace } from "./certificate-fonts.js";

/**
 * Owner certificate design studio (Md add-on 2, 3 Dec 2026).
 *
 * A certificate FORMAT is a free-layout design the owner builds in the owner
 * dashboard: page size/orientation, background (colour or image), border,
 * font, and positioned elements (text with {tokens}, logo, seal, signature,
 * citizen photo, custom image, line, field table, QR, certificate number,
 * verify line). Every save is a new immutable VERSION; a certificate records
 * the format version it was issued with and keeps its stored PDF forever.
 *
 * Guardrail (non-negotiable): the QR code, the 14-digit certificate number
 * and the verify line must each exist exactly once, sit fully on the page,
 * meet a minimum size and contrast, and nothing may cover the QR — so every
 * certificate stays scannable and verifiable wherever the owner puts them.
 * Demo-mode "DEMO CERTIFICATE" wording is added here only outside official
 * mode and can never be removed by a design.
 */

export const PAGE_SIZES = {
  A4: { w: 210, h: 297 },
  Letter: { w: 216, h: 279 },
  Legal: { w: 216, h: 356 },
} as const;

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a #RRGGBB colour.");
const mm = z.number().finite().min(0).max(400);
const imageDataUrl = z
  .string()
  .max(2_000_000, "Images must be under ~1.5 MB.")
  .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, "Use a PNG, JPEG or WEBP image.");
const localized = z.object({ bn: z.string().max(3000), en: z.string().max(3000) }).strict();

const box = {
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,40}$/),
  x: mm,
  y: mm,
  w: mm.refine((v) => v >= 1, "Too small."),
  h: mm.refine((v) => v >= 1, "Too small."),
};
const textStyle = {
  fontSize: z.number().min(5).max(72).default(12),
  bold: z.boolean().default(false),
  italic: z.boolean().default(false),
  color: color.default("#111111"),
  align: z.enum(["left", "center", "right", "justify"]).default("left"),
  lineHeight: z.number().min(1).max(3).default(1.6),
};

export const elementSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), ...box, ...textStyle, text: localized, background: color.nullable().default(null) }).strict(),
  z.object({ type: z.literal("fields"), ...box, ...textStyle, keys: z.array(z.string().regex(/^[a-zA-Z0-9_]{1,80}$/)).max(30) }).strict(),
  z.object({ type: z.enum(["logo", "seal", "signature", "photo"]), ...box, opacity: z.number().min(0.05).max(1).default(1) }).strict(),
  z.object({ type: z.literal("image"), ...box, src: imageDataUrl, opacity: z.number().min(0.05).max(1).default(1) }).strict(),
  z.object({ type: z.literal("line"), ...box, color: color.default("#111111"), thickness: z.number().min(0.1).max(5).default(0.5) }).strict(),
  z.object({ type: z.literal("qr"), ...box }).strict(),
  z.object({ type: z.literal("number"), ...box, ...textStyle, label: localized }).strict(),
  z.object({ type: z.literal("verifyLine"), ...box, ...textStyle, label: localized }).strict(),
]);
export type StudioElement = z.infer<typeof elementSchema>;

export const designSchema = z
  .object({
    page: z
      .object({
        size: z.enum(["A4", "Letter", "Legal"]).default("A4"),
        orientation: z.enum(["portrait", "landscape"]).default("portrait"),
        background: color.default("#FCF9EC"),
        backgroundImage: imageDataUrl.nullable().default(null),
        backgroundImageOpacity: z.number().min(0.05).max(1).default(1),
        border: z
          .object({
            style: z.enum(["none", "single", "double"]).default("double"),
            width: z.number().min(0.2).max(6).default(1),
            color: color.default("#1a1a1a"),
            inset: z.number().min(0).max(40).default(6),
          })
          .strict()
          .default({ style: "double", width: 1, color: "#1a1a1a", inset: 6 }),
        font: z.enum(["bengali", "serif", "sans"]).default("bengali"),
      })
      .strict(),
    elements: z.array(elementSchema).min(3).max(80),
  })
  .strict();
export type StudioDesign = z.infer<typeof designSchema>;

export function pageDims(page: StudioDesign["page"]) {
  const s = PAGE_SIZES[page.size];
  return page.orientation === "landscape" ? { w: s.h, h: s.w } : { w: s.w, h: s.h };
}

function luminance(hex: string) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
export function contrastRatio(a: string, b: string) {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

const overlaps = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export type GuardrailIssue = { code: string; message: string; elementId?: string };

/**
 * Parse + guardrails. Returns the normalised design or the list of issues
 * (Bangla + English messages are produced by the caller/UI from the codes).
 */
export function checkDesign(raw: unknown): { ok: true; design: StudioDesign } | { ok: false; issues: GuardrailIssue[] } {
  const parsed = designSchema.safeParse(raw);
  if (!parsed.success)
    return {
      ok: false,
      issues: parsed.error.issues.slice(0, 20).map((i) => ({ code: "INVALID", message: `${i.path.join(".")}: ${i.message}` })),
    };
  const design = parsed.data;
  const issues: GuardrailIssue[] = [];
  const { w: pw, h: ph } = pageDims(design.page);
  const ids = new Set<string>();
  for (const e of design.elements) {
    if (ids.has(e.id)) issues.push({ code: "DUPLICATE_ID", message: `Element id ${e.id} is used twice.`, elementId: e.id });
    ids.add(e.id);
  }
  for (const kind of ["qr", "number", "verifyLine"] as const) {
    const n = design.elements.filter((e) => e.type === kind).length;
    if (n !== 1)
      issues.push({
        code: `${kind.toUpperCase()}_REQUIRED_ONCE`,
        message: `The ${kind === "qr" ? "QR code" : kind === "number" ? "certificate number" : "verify line"} must appear exactly once (found ${n}).`,
      });
  }
  const bg = design.page.background;
  for (const e of design.elements) {
    if (!["qr", "number", "verifyLine"].includes(e.type)) continue;
    if (e.x + e.w > pw + 0.01 || e.y + e.h > ph + 0.01)
      issues.push({ code: "OFF_PAGE", message: `The ${e.type} must sit fully on the page.`, elementId: e.id });
    if (e.type === "qr") {
      if (Math.min(e.w, e.h) < 20) issues.push({ code: "QR_TOO_SMALL", message: "The QR code must be at least 20 mm.", elementId: e.id });
      if (Math.abs(e.w - e.h) > 0.5) issues.push({ code: "QR_NOT_SQUARE", message: "The QR code must be square.", elementId: e.id });
      for (const other of design.elements)
        if (other !== e && other.type !== "line" && overlaps(e, other))
          issues.push({ code: "QR_COVERED", message: `"${other.id}" overlaps the QR code; keep the QR clear.`, elementId: other.id });
    }
    if (e.type === "number" || e.type === "verifyLine") {
      const minSize = e.type === "number" ? 9 : 7;
      if (e.fontSize < minSize)
        issues.push({ code: "TEXT_TOO_SMALL", message: `The ${e.type === "number" ? "number" : "verify line"} needs at least ${minSize} pt.`, elementId: e.id });
      if (contrastRatio(e.color, bg) < 4.5)
        issues.push({ code: "LOW_CONTRAST", message: `The ${e.type === "number" ? "number" : "verify line"} colour is too faint on this background.`, elementId: e.id });
      if (e.h < (e.fontSize * 0.3528 * 1.2))
        issues.push({ code: "TEXT_CLIPPED", message: `The ${e.type} box is too short for its text.`, elementId: e.id });
    }
  }
  return issues.length ? { ok: false, issues } : { ok: true, design };
}

/** A clean starting format the owner can build from (passes the guardrails). */
export function starterDesign(): StudioDesign {
  return designSchema.parse({
    page: { size: "A4", orientation: "portrait", background: "#FCF9EC", border: { style: "double", width: 1, color: "#1a1a1a", inset: 6 }, font: "bengali" },
    elements: [
      { type: "logo", id: "logo", x: 92, y: 14, w: 26, h: 26 },
      { type: "text", id: "office", x: 20, y: 42, w: 170, h: 12, fontSize: 18, bold: true, align: "center", text: { bn: "{officeName}", en: "{officeName}" } },
      { type: "text", id: "address", x: 20, y: 54, w: 170, h: 8, fontSize: 11, align: "center", text: { bn: "{officeAddress}", en: "{officeAddress}" } },
      { type: "line", id: "rule", x: 20, y: 64, w: 170, h: 1, thickness: 0.6 },
      { type: "number", id: "number", x: 20, y: 68, w: 110, h: 8, fontSize: 11, label: { bn: "সনদ নং:", en: "Certificate No:" } },
      { type: "text", id: "date", x: 130, y: 68, w: 60, h: 8, fontSize: 11, align: "right", text: { bn: "তারিখ: {issueDate}", en: "Date: {issueDate}" } },
      { type: "photo", id: "photo", x: 165, y: 80, w: 25, h: 30 },
      { type: "text", id: "title", x: 20, y: 84, w: 140, h: 12, fontSize: 20, bold: true, align: "center", text: { bn: "{serviceName}", en: "{serviceName}" } },
      {
        type: "text",
        id: "body",
        x: 20,
        y: 118,
        w: 170,
        h: 70,
        fontSize: 13,
        align: "justify",
        text: {
          bn: "এই মর্মে প্রত্যয়ন করা যাচ্ছে যে, {applicantName}, পিতা/স্বামী: {fatherName}, মাতা: {motherName}, ঠিকানা: {address} — আমার পরিচিত এবং তিনি এই ইউনিয়নের একজন বাসিন্দা।\n\nআমি তাঁর সর্বাঙ্গীন মঙ্গল কামনা করি।",
          en: "This is to certify that {applicantName}, father/husband: {fatherName}, mother: {motherName}, address: {address}, is known to me and is a resident of this union.\n\nI wish them every success.",
        },
      },
      { type: "qr", id: "qr", x: 20, y: 222, w: 32, h: 32 },
      { type: "verifyLine", id: "verify", x: 20, y: 256, w: 110, h: 10, fontSize: 8, label: { bn: "যাচাই করুন:", en: "Verify at:" } },
      { type: "seal", id: "seal", x: 108, y: 212, w: 30, h: 30, opacity: 0.85 },
      { type: "signature", id: "signature", x: 145, y: 222, w: 45, h: 18 },
      { type: "text", id: "signer", x: 140, y: 242, w: 55, h: 16, fontSize: 10, align: "center", text: { bn: "চেয়ারম্যান\n{officeName}", en: "Chairman\n{officeName}" } },
    ],
  });
}

const esc = (s: unknown) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

function dateText(iso: string | undefined, bn: boolean) {
  const d = iso ? new Date(iso) : new Date();
  const s = d.toLocaleDateString("en-GB", { timeZone: "Asia/Dhaka", day: "2-digit", month: "2-digit", year: "numeric" });
  return bn ? bnDigits(s) : s;
}

/** Token values for text blocks — the same keys as the 099 template builder. */
export function studioTokens(input: PdfInput, bn: boolean, verifyUrl: string): Record<string, string> {
  const c = input.citizen;
  const pick = (a?: string | null, b?: string | null) => (bn ? a || b : b || a) || "";
  const digits = (v: unknown) => (bn ? bnDigits(String(v ?? "")) : String(v ?? ""));
  return {
    applicantName: pick(c.full_name_bn, c.full_name_en),
    fatherName: pick(c.father_name_bn, c.father_name_en),
    motherName: pick(c.mother_name_bn, c.mother_name_en),
    spouseName: pick(c.spouse_name_bn, c.spouse_name_en),
    nid: digits(input.identity?.nid ?? ""),
    birthReg: digits(input.identity?.birthReg ?? ""),
    dateOfBirth: digits(c.date_of_birth ?? ""),
    address: pick(c.address_bn, c.address_en),
    presentAddress: pick(c.present_address_bn || c.address_bn, c.present_address_en || c.address_en),
    officeName: pick(input.tenant.name_bn, input.tenant.name_en),
    officeAddress: [
      bn ? input.officeGeography?.upazila?.bn : input.officeGeography?.upazila?.en,
      bn ? input.officeGeography?.district?.bn : input.officeGeography?.district?.en,
    ]
      .filter(Boolean)
      .join(", "),
    certificateNo: bn ? bnDigits(latinDigits(input.number)) : latinDigits(input.number),
    issueDate: dateText(input.issuedAt, bn),
    serviceName: pick(input.service.name_bn, input.service.name_en),
    verifyUrl,
  };
}

function resolveText(template: string, input: PdfInput, bn: boolean, tokens: Record<string, string>) {
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_m, key: string) => {
    if (key in tokens) return tokens[key] || "—";
    const geo = input.geographyNames?.[key]?.[bn ? "bn" : "en"];
    if (geo) return geo;
    const raw = input.payload?.[key];
    if (typeof raw === "boolean") return bn ? (raw ? "হ্যাঁ" : "না") : raw ? "Yes" : "No";
    if (raw == null || Array.isArray(raw) || typeof raw === "object") return "—";
    return bn ? bnDigits(String(raw)) : String(raw);
  });
}

const FIELD_LABELS: Record<string, { bn: string; en: string }> = {
  applicantName: { bn: "আবেদনকারীর নাম", en: "Applicant Name" },
  fatherName: { bn: "পিতা/স্বামীর নাম", en: "Father/Husband" },
  motherName: { bn: "মাতার নাম", en: "Mother's Name" },
  spouseName: { bn: "স্বামী/স্ত্রীর নাম", en: "Spouse" },
  nid: { bn: "জাতীয় পরিচয়পত্র নং", en: "NID No" },
  birthReg: { bn: "জন্ম নিবন্ধন নং", en: "Birth Reg No" },
  dateOfBirth: { bn: "জন্ম তারিখ", en: "Date of Birth" },
  address: { bn: "স্থায়ী ঠিকানা", en: "Permanent Address" },
  presentAddress: { bn: "বর্তমান ঠিকানা", en: "Present Address" },
};

/**
 * Render one language of a studio design to a self-contained HTML page
 * (Chromium prints it). All owner text is escaped; images are data URLs.
 */
export function renderStudioHtml(design: StudioDesign, input: PdfInput, qrDataUrl: string): string {
  const bn = effectiveDeliveryLanguage(input.payload) !== "en";
  const official = process.env.ISSUANCE_MODE === "official";
  const { w: pw, h: ph } = pageDims(design.page);
  const verifyUrl = (() => {
    try {
      return `${new URL(input.verificationUrl).origin}/verify?searchText=${latinDigits(input.number)}`;
    } catch {
      return input.verificationUrl;
    }
  })();
  const tokens = studioTokens(input, bn, verifyUrl);
  const kalpurush = certificateBengaliFont().name === "Kalpurush";
  const family =
    design.page.font === "serif"
      ? "'Noto Serif Bengali','Nirmala UI','Noto Sans Bengali',serif"
      : design.page.font === "sans"
        ? "'Noto Sans Bengali','Nirmala UI',Arial,sans-serif"
        : `${kalpurush ? "'Kalpurush'," : ""}'Nirmala UI','Noto Sans Bengali',sans-serif`;
  const schemaLabels = new Map((input.schema?.sections.flatMap((s) => s.fields) ?? []).map((f) => [f.id, f.label]));
  const pos = (e: { x: number; y: number; w: number; h: number }) =>
    `left:${e.x}mm;top:${e.y}mm;width:${e.w}mm;height:${e.h}mm;`;
  const textCss = (e: { fontSize: number; bold: boolean; italic: boolean; color: string; align: string; lineHeight: number }) =>
    `font-size:${e.fontSize}pt;font-weight:${e.bold ? 700 : 400};font-style:${e.italic ? "italic" : "normal"};color:${e.color};text-align:${e.align};line-height:${e.lineHeight};`;
  const asset = (kind: "logo" | "seal" | "signature" | "photo") =>
    kind === "photo" ? input.citizenPhoto ?? null : input.assets?.[kind] ?? null;
  const parts = design.elements.map((e) => {
    switch (e.type) {
      case "text": {
        const value = resolveText(bn ? e.text.bn : e.text.en, input, bn, tokens);
        const html = value
          .split(/\n{2,}/)
          .map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`)
          .join("");
        return `<div class="el text" style="${pos(e)}${textCss(e)}${e.background ? `background:${e.background};` : ""}">${html}</div>`;
      }
      case "fields": {
        const rows = e.keys
          .map((k) => {
            const label = FIELD_LABELS[k] ?? schemaLabels.get(k);
            const value = resolveText(`{${k}}`, input, bn, tokens);
            if (!label || value === "—") return "";
            return `<tr><td>${esc(bn ? label.bn : label.en)}</td><td>: ${esc(value)}</td></tr>`;
          })
          .join("");
        return `<div class="el" style="${pos(e)}${textCss(e)}"><table>${rows}</table></div>`;
      }
      case "logo":
      case "seal":
      case "signature":
      case "photo": {
        const src = asset(e.type);
        return src ? `<img class="el img" alt="" src="${esc(src)}" style="${pos(e)}opacity:${e.opacity};">` : "";
      }
      case "image":
        return `<img class="el img" alt="" src="${esc(e.src)}" style="${pos(e)}opacity:${e.opacity};">`;
      case "line":
        return `<div class="el" style="left:${e.x}mm;top:${e.y}mm;width:${e.w}mm;border-top:${e.thickness}mm solid ${e.color};"></div>`;
      case "qr":
        return `<img class="el qr" alt="QR" src="${esc(qrDataUrl)}" style="${pos(e)}">`;
      case "number": {
        const digits = bn ? bnDigits(latinDigits(input.number)) : latinDigits(input.number);
        return `<div class="el guard" style="${pos(e)}${textCss(e)}">${esc(bn ? e.label.bn : e.label.en)} <span class="num">${esc(digits)}</span></div>`;
      }
      case "verifyLine":
        return `<div class="el guard" style="${pos(e)}${textCss(e)}">${esc(bn ? e.label.bn : e.label.en)} ${esc(verifyUrl)}</div>`;
    }
  });
  const border = design.page.border;
  const borderCss =
    border.style === "none"
      ? ""
      : `<div class="frame" style="inset:${border.inset}mm;border:${border.style === "double" ? Math.max(border.width * 3, 2) : border.width}mm ${border.style === "double" ? "double" : "solid"} ${border.color};"></div>`;
  // Md 5 Dec 2026: no demo wording on any document, in any mode.
  const demo = demoMarksOnDocuments() && !official ? `<div class="demo">${bn ? DEMO_BANNER_BN : DEMO_BANNER_EN}</div>` : "";
  return `<!doctype html><html lang="${bn ? "bn" : "en"}"><head><meta charset="UTF-8"><style>
${certificateBengaliFontFace()}
@page{size:${pw}mm ${ph}mm;margin:0}
*{box-sizing:border-box}html,body{margin:0;padding:0}
body{width:${pw}mm;height:${ph}mm;position:relative;overflow:hidden;background:${design.page.background};font-family:${family};color:#111}
.bgimg{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:${design.page.backgroundImageOpacity}}
.frame{position:absolute;pointer-events:none}
.el{position:absolute;overflow:hidden}
.el p{margin:0 0 .5em}.el p:last-child{margin-bottom:0}
.img{object-fit:contain}.qr{image-rendering:pixelated;background:#fff}
.el table{border-collapse:collapse;width:100%}.el td{padding:1px 4px;vertical-align:top}.el td:first-child{white-space:nowrap;font-weight:600}
.guard{white-space:nowrap;overflow:visible}.num{font-weight:700;letter-spacing:.3px}
.demo{position:absolute;left:0;right:0;top:46%;text-align:center;transform:rotate(-28deg);font-weight:700;font-size:34pt;color:rgba(179,38,30,.13);pointer-events:none}
</style></head><body>
${design.page.backgroundImage ? `<img class="bgimg" alt="" src="${esc(design.page.backgroundImage)}">` : ""}
${borderCss}
${parts.join("\n")}
${demo}
</body></html>`;
}

export type StudioFormatRef = { formatId: string; version: number; design: StudioDesign };

/**
 * The format a service issues with right now: its own assignment, else the
 * global default, else none (Template v7). Always the LATEST version at the
 * moment of issuance; the certificate then records that version for good.
 * A stored design that no longer passes the guardrails is never used.
 */
export async function resolveStudioFormat(
  db: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> },
  serviceNo: number,
): Promise<StudioFormatRef | null> {
  const row = (
    await db.query(
      `SELECT a.format_id, v.version, v.design
       FROM certificate_format_assignments a
       JOIN certificate_formats f ON f.id = a.format_id AND f.archived_at IS NULL
       JOIN LATERAL (SELECT version, design FROM certificate_format_versions
                     WHERE format_id = a.format_id ORDER BY version DESC LIMIT 1) v ON true
       WHERE a.scope = ANY($1)
       ORDER BY CASE WHEN a.scope = 'global' THEN 1 ELSE 0 END
       LIMIT 1`,
      [[`service:${serviceNo}`, "global"]],
    )
  ).rows[0];
  if (!row) return null;
  const checked = checkDesign(row.design);
  if (!checked.ok) return null;
  return { formatId: row.format_id, version: Number(row.version), design: checked.design };
}
