import express from "express";
import QRCode from "qrcode";
import { z } from "zod";
import { getServiceSchema, serviceCatalog } from "@astra/shared-schemas";
import type { Auth } from "./app.js";
import type { CustomCertificateTemplate, PdfInput } from "./certificate-template.js";
import { CERT_PAPER_BG, latinDigits, renderCertificateHtmlV7 } from "./certificate-template-v7.js";
import { pool, type DB } from "./db.js";
import { fail } from "./models.js";
import { generatePdf } from "./pdf.js";
import { logPlatformSecurityEvent } from "./security-audit.js";

async function platformTx<T>(fn: (db: DB) => Promise<T>): Promise<T> {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const result = await fn(db);
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    db.release();
  }
}

type Req = express.Request & { auth?: Auth };

const wrap =
  (fn: (req: Req, res: express.Response) => Promise<unknown>) =>
  (req: Req, res: express.Response, next: express.NextFunction) => {
    Promise.resolve(fn(req, res)).catch(next);
  };

function owner(req: Req) {
  if (!req.auth) fail(401, "LOGIN_REQUIRED", "Sign in required.");
  if (req.auth.role !== "owner")
    fail(403, "ROLE_DENIED", "Platform owner access required.");
  return req.auth;
}

const serviceNoSchema = z.coerce.number().int().min(1).max(47);

const STANDARD_TOKENS = [
  { key: "applicantName", bn: "আবেদনকারীর নাম", en: "Applicant Name" },
  { key: "fatherName", bn: "পিতার নাম", en: "Father Name" },
  { key: "motherName", bn: "মাতার নাম", en: "Mother Name" },
  { key: "spouseName", bn: "স্বামী/স্ত্রীর নাম", en: "Spouse Name" },
  { key: "nid", bn: "জাতীয় পরিচয়পত্র নং", en: "NID Number" },
  { key: "birthReg", bn: "জন্ম নিবন্ধন নং", en: "Birth Reg No" },
  { key: "dateOfBirth", bn: "জন্ম তারিখ", en: "Date of Birth" },
  { key: "address", bn: "স্থায়ী ঠিকানা", en: "Permanent Address" },
  { key: "presentAddress", bn: "বর্তমান ঠিকানা", en: "Present Address" },
  { key: "officeName", bn: "ইউনিয়ন/পৌরসভার নাম", en: "Office Name" },
  { key: "officeAddress", bn: "অফিসের ঠিকানা", en: "Office Address" },
  { key: "certificateNo", bn: "১৪ ডিজিট সনদ নং", en: "14-digit Certificate No" },
  { key: "issueDate", bn: "ইস্যুর তারিখ", en: "Issue Date" },
  { key: "serviceName", bn: "সেবার নাম", en: "Service Name" },
] as const;

const templateUpdateSchema = z
  .object({
    headerBn: z.string().trim().max(240).optional(),
    headerEn: z.string().trim().max(240).optional(),
    addressBn: z.string().trim().max(240).optional(),
    addressEn: z.string().trim().max(240).optional(),
    titleBn: z.string().trim().max(200).optional(),
    titleEn: z.string().trim().max(200).optional(),
    bodyBn: z.string().trim().max(6000).optional(),
    bodyEn: z.string().trim().max(6000).optional(),
    footerBn: z.string().trim().max(600).optional(),
    footerEn: z.string().trim().max(600).optional(),
    selectedFields: z.array(z.string().trim().min(1).max(80)).max(40).optional(),
    bilingualEnabled: z.boolean().optional(),
    enabled: z.boolean().optional(),
  })
  .strict();

const previewSchema = z
  .object({
    lang: z.enum(["bn", "en"]).optional(),
    format: z.enum(["html", "pdf", "pdf-base64"]).optional(),
    draft: templateUpdateSchema.optional(),
  })
  .strict();

function rowToTemplateDto(serviceNo: number, row: Record<string, any> | undefined) {
  const catalog = serviceCatalog.find((s) => s.service_no === serviceNo);
  const schema = getServiceSchema(serviceNo);
  const schemaFields = (schema?.sections.flatMap((s) => s.fields) ?? [])
    .filter((f) => !["delivery_language", "language_bn", "language_en", "confirmation"].includes(f.id))
    .map((f) => ({
      key: f.id,
      bn: f.label.bn,
      en: f.label.en,
      type: f.type,
    }));
  const selected = Array.isArray(row?.selected_fields)
    ? row.selected_fields.filter((x: unknown): x is string => typeof x === "string")
    : [];
  const hasCustomContent = Boolean(
    row &&
      (row.header_bn ||
        row.header_en ||
        row.address_bn ||
        row.address_en ||
        row.title_bn ||
        row.title_en ||
        row.body_bn ||
        row.body_en ||
        row.footer_bn ||
        row.footer_en ||
        selected.length > 0),
  );
  return {
    serviceNo,
    nameBn: catalog?.name_bn ?? schema?.title?.bn ?? `সেবা ${serviceNo}`,
    nameEn: catalog?.name_en ?? schema?.title?.en ?? `Service ${serviceNo}`,
    headerBn: String(row?.header_bn ?? ""),
    headerEn: String(row?.header_en ?? ""),
    addressBn: String(row?.address_bn ?? ""),
    addressEn: String(row?.address_en ?? ""),
    titleBn: String(row?.title_bn ?? ""),
    titleEn: String(row?.title_en ?? ""),
    bodyBn: String(row?.body_bn ?? ""),
    bodyEn: String(row?.body_en ?? ""),
    footerBn: String(row?.footer_bn ?? ""),
    footerEn: String(row?.footer_en ?? ""),
    selectedFields: selected,
    bilingualEnabled: row?.bilingual_enabled !== false,
    enabled: row?.enabled !== false,
    hasCustomContent,
    version: Number(row?.version ?? 1),
    updatedAt: row?.updated_at ? new Date(row.updated_at).toISOString() : null,
    availableTokens: STANDARD_TOKENS,
    availableServiceFields: schemaFields,
  };
}

export async function resolveCustomTemplateForService(
  db: DB,
  serviceNo: number,
): Promise<CustomCertificateTemplate | null> {
  await db.query("SAVEPOINT sp_custom_tpl");
  try {
    const res = await db.query(
      `SELECT header_bn, header_en, address_bn, address_en, title_bn, title_en,
              body_bn, body_en, footer_bn, footer_en, selected_fields,
              bilingual_enabled, enabled
       FROM certificate_templates
       WHERE service_no = $1`,
      [serviceNo],
    );
    await db.query("RELEASE SAVEPOINT sp_custom_tpl");
    const row = res.rows[0];
    if (!row || row.enabled === false) return null;
    const selectedFields = Array.isArray(row.selected_fields)
      ? row.selected_fields.filter((x: unknown): x is string => typeof x === "string")
      : [];
    const hasAny =
      Boolean(
        row.header_bn ||
          row.header_en ||
          row.address_bn ||
          row.address_en ||
          row.title_bn ||
          row.title_en ||
          row.body_bn ||
          row.body_en ||
          row.footer_bn ||
          row.footer_en,
      ) || selectedFields.length > 0;
    if (!hasAny) return null;
    return {
      enabled: true,
      headerBn: String(row.header_bn ?? ""),
      headerEn: String(row.header_en ?? ""),
      addressBn: String(row.address_bn ?? ""),
      addressEn: String(row.address_en ?? ""),
      titleBn: String(row.title_bn ?? ""),
      titleEn: String(row.title_en ?? ""),
      bodyBn: String(row.body_bn ?? ""),
      bodyEn: String(row.body_en ?? ""),
      footerBn: String(row.footer_bn ?? ""),
      footerEn: String(row.footer_en ?? ""),
      selectedFields,
      bilingualEnabled: row.bilingual_enabled !== false,
    };
  } catch {
    await db.query("ROLLBACK TO SAVEPOINT sp_custom_tpl");
    await db.query("RELEASE SAVEPOINT sp_custom_tpl");
    return null;
  }
}

export function buildSamplePdfInput(
  serviceNo: number,
  lang: "bn" | "en",
  tpl: CustomCertificateTemplate,
  origin: string,
): PdfInput {
  const catalog = serviceCatalog.find((s) => s.service_no === serviceNo);
  const schema = getServiceSchema(serviceNo) ?? undefined;
  const samplePayload: Record<string, unknown> = {
    delivery_language: lang,
    language_bn: lang === "bn",
    language_en: lang === "en",
  };
  const geographyNames: Record<string, { bn: string; en: string; wardNo?: number | null }> = {};
  for (const field of schema?.sections.flatMap((s) => s.fields) ?? []) {
    if (field.type === "geography") {
      samplePayload[field.id] = "01";
      geographyNames[field.id] = {
        bn: "নমুনা ওয়ার্ড ০১, নমুনা ইউনিয়ন, ঢাকা",
        en: "Sample Ward 01, Sample Union, Dhaka",
        wardNo: 1,
      };
    } else if (field.type === "checkbox") {
      samplePayload[field.id] = true;
    } else if (field.type === "number") {
      samplePayload[field.id] = 1000;
    } else if (field.type === "date") {
      samplePayload[field.id] = "2026-12-02";
    } else if (field.type === "repeatable") {
      samplePayload[field.id] = [];
    } else if (field.id === "ward_no") {
      samplePayload[field.id] = "01";
    } else {
      samplePayload[field.id] = lang === "bn" ? `${field.label.bn} (নমুনা)` : `${field.label.en} (Sample)`;
    }
  }
  const now = new Date().toISOString();
  const demoSonod = "02122600123456";
  // 1x1 cream swatch data URL ONLY for preview wireframe photo indicator if desired; keep null or clean sample SVG avatar
  const sampleAvatarSvg =
    "data:image/svg+xml;base64," +
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="110" viewBox="0 0 90 110"><rect width="90" height="110" fill="#eef1f4" stroke="#7c8798" stroke-width="2"/><circle cx="45" cy="38" r="16" fill="#9aa5b4"/><path d="M18 96c2-18 14-28 27-28s25 10 27 28" fill="#9aa5b4"/></svg>',
    ).toString("base64");

  return {
    number: demoSonod,
    verificationUrl: `${origin}/verify?searchText=${latinDigits(demoSonod)}`,
    tenant: {
      name_bn: tpl.headerBn || "নমুনা ১নং ইউনিয়ন পরিষদ",
      name_en: tpl.headerEn || "Sample Union Parishad No. 1",
      division: "ঢাকা",
      district: "ঢাকা",
      upazila: "সাভার",
    },
    service: {
      service_no: serviceNo,
      name_bn: catalog?.name_bn ?? `সেবা ${serviceNo}`,
      name_en: catalog?.name_en ?? `Service ${serviceNo}`,
    },
    citizen: {
      full_name_bn: "মোঃ করিম উদ্দিন",
      full_name_en: "Md. Karim Uddin",
      father_name_bn: "মোঃ রহিম উদ্দিন",
      father_name_en: "Md. Rahim Uddin",
      mother_name_bn: "মোছাঃ আমেনা বেগম",
      mother_name_en: "Mst. Amena Begum",
      spouse_name_bn: "মোছাঃ ফাতেমা খাতুন",
      spouse_name_en: "Mst. Fatema Khatun",
      date_of_birth: "1992-05-14",
      address_bn: "গ্রাম: পূর্বপাড়া, ওয়ার্ড: ০৩, ডাকঘর: সাভার, জেলা: ঢাকা",
      address_en: "Village: Purbapara, Ward: 03, Post: Savar, District: Dhaka",
      present_same_as_permanent: true,
    },
    payload: samplePayload,
    schema,
    geographyNames,
    issuedAt: now,
    issuer: {
      nameBn: "মোঃ আব্দুল হামিদ (চেয়ারম্যান)",
      nameEn: "Md. Abdul Hamid (Chairman)",
      accountType: "chairman",
    },
    identity: {
      nid: "19922617401000123",
      birthReg: "19922617401000456",
    },
    officeGeography: {
      upazila: { bn: "সাভার", en: "Savar" },
      district: { bn: "ঢাকা", en: "Dhaka" },
    },
    citizenPhoto: sampleAvatarSvg,
    customTemplate: tpl,
  };
}

export const partCPhase3Router = express.Router();

// 1. List all 47 certificate templates with schemas + placeholders
partCPhase3Router.get(
  "/owner/certificate-templates",
  wrap(async (req, res) => {
    owner(req);
    const { rows } = await pool.query(
      `SELECT service_no, header_bn, header_en, address_bn, address_en,
              title_bn, title_en, body_bn, body_en, footer_bn, footer_en,
              selected_fields, bilingual_enabled, enabled, version, updated_at
       FROM certificate_templates
       ORDER BY service_no ASC`,
    );
    const byNo = new Map(rows.map((r) => [Number(r.service_no), r]));
    const templates = Array.from({ length: 47 }, (_, idx) =>
      rowToTemplateDto(idx + 1, byNo.get(idx + 1)),
    );
    res.json({
      templates,
      lockedChrome: {
        paperBackground: CERT_PAPER_BG,
        qrCorner: "top-left",
        photoCorner: "top-right",
        sonodDigits: 14,
        verifyFooterCorner: "bottom-left",
        signatureSealSource: "union-assets",
      },
    });
  }),
);

// 2. Update single service template (1..47)
partCPhase3Router.put(
  "/owner/certificate-templates/:no",
  wrap(async (req, res) => {
    const a = owner(req);
    const serviceNo = serviceNoSchema.parse(req.params.no);
    const body = templateUpdateSchema.parse(req.body);

    const updated = await platformTx(async (db) => {
      const prevRes = await db.query(
        "SELECT * FROM certificate_templates WHERE service_no = $1 FOR UPDATE",
        [serviceNo],
      );
      const prev = prevRes.rows[0];
      const merged = {
        header_bn: body.headerBn ?? prev?.header_bn ?? "",
        header_en: body.headerEn ?? prev?.header_en ?? "",
        address_bn: body.addressBn ?? prev?.address_bn ?? "",
        address_en: body.addressEn ?? prev?.address_en ?? "",
        title_bn: body.titleBn ?? prev?.title_bn ?? "",
        title_en: body.titleEn ?? prev?.title_en ?? "",
        body_bn: body.bodyBn ?? prev?.body_bn ?? "",
        body_en: body.bodyEn ?? prev?.body_en ?? "",
        footer_bn: body.footerBn ?? prev?.footer_bn ?? "",
        footer_en: body.footerEn ?? prev?.footer_en ?? "",
        selected_fields: JSON.stringify(
          body.selectedFields ??
            (Array.isArray(prev?.selected_fields) ? prev.selected_fields : []),
        ),
        bilingual_enabled: body.bilingualEnabled ?? prev?.bilingual_enabled ?? true,
        enabled: body.enabled ?? prev?.enabled ?? true,
      };
      const up = await db.query(
        `INSERT INTO certificate_templates (
           service_no, header_bn, header_en, address_bn, address_en,
           title_bn, title_en, body_bn, body_en, footer_bn, footer_en,
           selected_fields, bilingual_enabled, enabled, version, updated_by, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,1,$15,clock_timestamp())
         ON CONFLICT (service_no) DO UPDATE SET
           header_bn = EXCLUDED.header_bn,
           header_en = EXCLUDED.header_en,
           address_bn = EXCLUDED.address_bn,
           address_en = EXCLUDED.address_en,
           title_bn = EXCLUDED.title_bn,
           title_en = EXCLUDED.title_en,
           body_bn = EXCLUDED.body_bn,
           body_en = EXCLUDED.body_en,
           footer_bn = EXCLUDED.footer_bn,
           footer_en = EXCLUDED.footer_en,
           selected_fields = EXCLUDED.selected_fields,
           bilingual_enabled = EXCLUDED.bilingual_enabled,
           enabled = EXCLUDED.enabled,
           version = certificate_templates.version + 1,
           updated_by = EXCLUDED.updated_by,
           updated_at = clock_timestamp()
         RETURNING *`,
        [
          serviceNo,
          merged.header_bn,
          merged.header_en,
          merged.address_bn,
          merged.address_en,
          merged.title_bn,
          merged.title_en,
          merged.body_bn,
          merged.body_en,
          merged.footer_bn,
          merged.footer_en,
          merged.selected_fields,
          merged.bilingual_enabled,
          merged.enabled,
          a.userId,
        ],
      );
      const next = up.rows[0];
      const action =
        body.enabled !== undefined &&
        Object.keys(body).length === 1
          ? "toggle"
          : "update";
      await db.query(
        `INSERT INTO certificate_template_changes (service_no, action, previous_data, next_data, actor_user_id)
         VALUES ($1, $2, $3::jsonb, $4::jsonb, $5)`,
        [
          serviceNo,
          action,
          JSON.stringify(prev ?? null),
          JSON.stringify(next),
          a.userId,
        ],
      );
      return next as Record<string, any>;
    });

    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "OWNER_TEMPLATE_UPDATED",
      metadata: { serviceNo, version: Number(updated.version), enabled: Boolean(updated.enabled) },
    });

    res.json({ template: rowToTemplateDto(serviceNo, updated) });
  }),
);

// 3. Copy template from another service into target :no
partCPhase3Router.post(
  "/owner/certificate-templates/:no/copy",
  wrap(async (req, res) => {
    const a = owner(req);
    const targetNo = serviceNoSchema.parse(req.params.no);
    const { sourceServiceNo } = z
      .object({ sourceServiceNo: serviceNoSchema })
      .strict()
      .parse(req.body);

    const updated = await platformTx(async (db) => {
      const srcRes = await db.query(
        "SELECT * FROM certificate_templates WHERE service_no = $1",
        [sourceServiceNo],
      );
      const src = srcRes.rows[0];
      if (!src) fail(404, "TEMPLATE_NOT_FOUND", "Source template not found.");
      const prevRes = await db.query(
        "SELECT * FROM certificate_templates WHERE service_no = $1 FOR UPDATE",
        [targetNo],
      );
      const prev = prevRes.rows[0];
      const up = await db.query(
        `UPDATE certificate_templates SET
           header_bn = $2, header_en = $3, address_bn = $4, address_en = $5,
           title_bn = $6, title_en = $7, body_bn = $8, body_en = $9,
           footer_bn = $10, footer_en = $11, selected_fields = $12::jsonb,
           bilingual_enabled = $13, enabled = $14,
           version = version + 1, updated_by = $15, updated_at = clock_timestamp()
         WHERE service_no = $1
         RETURNING *`,
        [
          targetNo,
          src.header_bn,
          src.header_en,
          src.address_bn,
          src.address_en,
          src.title_bn,
          src.title_en,
          src.body_bn,
          src.body_en,
          src.footer_bn,
          src.footer_en,
          JSON.stringify(src.selected_fields ?? []),
          src.bilingual_enabled,
          src.enabled,
          a.userId,
        ],
      );
      await db.query(
        `INSERT INTO certificate_template_changes (service_no, action, previous_data, next_data, actor_user_id)
         VALUES ($1, 'copy', $2::jsonb, $3::jsonb, $4)`,
        [
          targetNo,
          JSON.stringify(prev ?? null),
          JSON.stringify({ sourceServiceNo, copied: up.rows[0] }),
          a.userId,
        ],
      );
      return up.rows[0] as Record<string, any>;
    });

    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "OWNER_TEMPLATE_UPDATED",
      metadata: { serviceNo: targetNo, copiedFrom: sourceServiceNo },
    });

    res.json({ template: rowToTemplateDto(targetNo, updated) });
  }),
);

// 4. Reset service template back to default built-in layout
partCPhase3Router.post(
  "/owner/certificate-templates/:no/reset",
  wrap(async (req, res) => {
    const a = owner(req);
    const serviceNo = serviceNoSchema.parse(req.params.no);
    const updated = await platformTx(async (db) => {
      const prevRes = await db.query(
        "SELECT * FROM certificate_templates WHERE service_no = $1 FOR UPDATE",
        [serviceNo],
      );
      const prev = prevRes.rows[0];
      const up = await db.query(
        `UPDATE certificate_templates SET
           header_bn = '', header_en = '', address_bn = '', address_en = '',
           title_bn = '', title_en = '', body_bn = '', body_en = '',
           footer_bn = '', footer_en = '', selected_fields = '[]'::jsonb,
           bilingual_enabled = true, enabled = true,
           version = version + 1, updated_by = $2, updated_at = clock_timestamp()
         WHERE service_no = $1
         RETURNING *`,
        [serviceNo, a.userId],
      );
      await db.query(
        `INSERT INTO certificate_template_changes (service_no, action, previous_data, next_data, actor_user_id)
         VALUES ($1, 'reset', $2::jsonb, $3::jsonb, $4)`,
        [serviceNo, JSON.stringify(prev ?? null), JSON.stringify(up.rows[0]), a.userId],
      );
      return up.rows[0] as Record<string, any>;
    });
    res.json({ template: rowToTemplateDto(serviceNo, updated) });
  }),
);

// 5. Live preview (HTML or real V7 PDF with sample citizen data + locked chromes)
partCPhase3Router.post(
  "/owner/certificate-templates/:no/preview",
  wrap(async (req, res) => {
    owner(req);
    const serviceNo = serviceNoSchema.parse(req.params.no);
    const parsed = previewSchema.parse(req.body ?? {});
    const lang = parsed.lang ?? "bn";

    const dbRow = (
      await pool.query("SELECT * FROM certificate_templates WHERE service_no = $1", [
        serviceNo,
      ])
    ).rows[0];
    const draft = parsed.draft;
    const customTemplate: CustomCertificateTemplate = {
      enabled: true,
      headerBn: draft?.headerBn ?? dbRow?.header_bn ?? "",
      headerEn: draft?.headerEn ?? dbRow?.header_en ?? "",
      addressBn: draft?.addressBn ?? dbRow?.address_bn ?? "",
      addressEn: draft?.addressEn ?? dbRow?.address_en ?? "",
      titleBn: draft?.titleBn ?? dbRow?.title_bn ?? "",
      titleEn: draft?.titleEn ?? dbRow?.title_en ?? "",
      bodyBn: draft?.bodyBn ?? dbRow?.body_bn ?? "",
      bodyEn: draft?.bodyEn ?? dbRow?.body_en ?? "",
      footerBn: draft?.footerBn ?? dbRow?.footer_bn ?? "",
      footerEn: draft?.footerEn ?? dbRow?.footer_en ?? "",
      selectedFields:
        draft?.selectedFields ??
        (Array.isArray(dbRow?.selected_fields) ? dbRow.selected_fields : []),
      bilingualEnabled: draft?.bilingualEnabled ?? dbRow?.bilingual_enabled ?? true,
    };

    const origin =
      process.env.PUBLIC_APP_ORIGIN ||
      `${req.protocol || "http"}://${req.get("host") || "127.0.0.1:3001"}`;
    const sampleInput = buildSamplePdfInput(serviceNo, lang, customTemplate, origin);

    if (parsed.format === "pdf" || parsed.format === "pdf-base64") {
      const pdf = await generatePdf(sampleInput);
      if (parsed.format === "pdf-base64") {
        return res.json({
          filename: `template-${serviceNo}-${lang}-preview.pdf`,
          pdfBase64: pdf.toString("base64"),
        });
      }
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader(
        "Content-Disposition",
        `inline; filename="template-${serviceNo}-${lang}-preview.pdf"`,
      );
      return res.send(pdf);
    }

    const qrDataUrl = await QRCode.toDataURL(sampleInput.verificationUrl, {
      width: 180,
      errorCorrectionLevel: "H",
      margin: 2,
      color: { dark: "#000000ff", light: `${CERT_PAPER_BG}ff` },
    });
    const html = renderCertificateHtmlV7(sampleInput, qrDataUrl);
    return res.json({
      serviceNo,
      lang,
      html,
      lockedChrome: {
        paperBackground: CERT_PAPER_BG,
        qrCorner: "top-left",
        photoCorner: "top-right",
        sonodDigits: 14,
        verifyFooterCorner: "bottom-left",
        signatureSealSource: "union-assets",
      },
    });
  }),
);

// 6. Change history for a service template
partCPhase3Router.get(
  "/owner/certificate-templates/:no/history",
  wrap(async (req, res) => {
    owner(req);
    const serviceNo = serviceNoSchema.parse(req.params.no);
    const { rows } = await pool.query(
      `SELECT c.id, c.service_no, c.action, c.previous_data, c.next_data,
              c.created_at, u.display_name AS actor_name
       FROM certificate_template_changes c
       LEFT JOIN platform_users u ON u.id = c.actor_user_id
       WHERE c.service_no = $1
       ORDER BY c.created_at DESC
       LIMIT 30`,
      [serviceNo],
    );
    res.json({ history: rows });
  }),
);
