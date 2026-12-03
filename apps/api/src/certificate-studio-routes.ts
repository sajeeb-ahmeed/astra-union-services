import express from "express";
import QRCode from "qrcode";
import { z } from "zod";
import { serviceCatalog } from "@astra/shared-schemas";
import { pool } from "./db.js";
import { ApiError, fail } from "./models.js";
import { generatePdf } from "./pdf.js";
import { logPlatformSecurityEvent } from "./security-audit.js";
import { buildSamplePdfInput } from "./part-c-phase3-routes.js";
import { checkDesign, renderStudioHtml, starterDesign, type StudioDesign } from "./certificate-studio.js";
import type { Auth } from "./app.js";

/**
 * Owner certificate design studio API (Md add-on 2, 3 Dec 2026). Owner only;
 * every change is audited (OWNER_TEMPLATE_UPDATED). Versions are append-only;
 * an issued certificate keeps the version it was issued with.
 */
type Req = express.Request & { auth?: Auth };
const wrap =
  (fn: (req: Req, res: express.Response) => Promise<unknown>) =>
  (req: Req, res: express.Response, next: express.NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);
function owner(req: Req) {
  const a = req.auth ?? fail(401, "LOGIN_REQUIRED", "Sign in required.");
  if (a.role !== "owner") fail(403, "ROLE_DENIED", "Only the platform owner designs certificates.");
  return a;
}
const uuid = z.string().uuid();
const scopeSchema = z.string().regex(/^(global|service:([1-9]|[1-3][0-9]|4[0-7]))$/);

function guarded(design: unknown): StudioDesign {
  const checked = checkDesign(design);
  if (!checked.ok)
    throw new ApiError(
      422,
      "DESIGN_GUARDRAIL",
      "The design breaks a certificate rule (QR code, certificate number and verify line must stay present and readable). / নকশাটি সনদের নিয়ম ভাঙছে।",
      checked.issues,
    );
  return checked.design;
}

const formatRow = (r: any) => ({
  id: r.id,
  name: r.name,
  description: r.description ?? null,
  serviceNo: r.service_no ?? null,
  latestVersion: r.latest_version != null ? Number(r.latest_version) : null,
  versions: r.versions != null ? Number(r.versions) : null,
  assignedTo: r.assigned_to ?? [],
  issuedCount: r.issued_count != null ? Number(r.issued_count) : 0,
  createdAt: r.created_at,
  updatedAt: r.updated_at ?? r.created_at,
});

export const certificateStudioRouter = express.Router();

/** The starter design (a clean, guardrail-passing layout to build from). */
certificateStudioRouter.get(
  "/owner/certificate-studio/starter",
  wrap(async (req, res) => {
    owner(req);
    res.json({ design: starterDesign() });
  }),
);

certificateStudioRouter.get(
  "/owner/certificate-formats",
  wrap(async (req, res) => {
    owner(req);
    const items = (
      await pool.query(
        `SELECT f.*,
           (SELECT max(version) FROM certificate_format_versions v WHERE v.format_id = f.id) AS latest_version,
           (SELECT count(*) FROM certificate_format_versions v WHERE v.format_id = f.id) AS versions,
           (SELECT max(created_at) FROM certificate_format_versions v WHERE v.format_id = f.id) AS updated_at,
           (SELECT coalesce(array_agg(scope ORDER BY scope), '{}') FROM certificate_format_assignments a WHERE a.format_id = f.id) AS assigned_to,
           (SELECT coalesce(sum(u.issued),0) FROM owner_certificate_format_usage() u WHERE u.format_id = f.id) AS issued_count
         FROM certificate_formats f WHERE f.archived_at IS NULL ORDER BY f.created_at DESC`,
      )
    ).rows.map(formatRow);
    const assignments = (
      await pool.query(
        `SELECT a.scope, a.format_id, f.name FROM certificate_format_assignments a JOIN certificate_formats f ON f.id = a.format_id ORDER BY a.scope`,
      )
    ).rows.map((r) => ({ scope: r.scope, formatId: r.format_id, formatName: r.name }));
    res.json({
      items,
      assignments,
      services: serviceCatalog.map((s) => ({ serviceNo: s.service_no, nameBn: s.name_bn, nameEn: s.name_en })),
    });
  }),
);

certificateStudioRouter.get(
  "/owner/certificate-formats/:id",
  wrap(async (req, res) => {
    owner(req);
    const id = uuid.parse(req.params.id);
    const f = (await pool.query("SELECT * FROM certificate_formats WHERE id=$1", [id])).rows[0];
    if (!f) fail(404, "FORMAT_NOT_FOUND", "Certificate format not found.");
    const versions = (
      await pool.query(
        `SELECT v.version, v.note, v.created_at, u.display_name AS created_by_name,
           (SELECT coalesce(sum(u.issued),0) FROM owner_certificate_format_usage() u WHERE u.format_id = v.format_id AND u.format_version = v.version) AS issued
         FROM certificate_format_versions v LEFT JOIN platform_users u ON u.id = v.created_by
         WHERE v.format_id=$1 ORDER BY v.version DESC`,
        [id],
      )
    ).rows.map((r) => ({ version: Number(r.version), note: r.note, createdAt: r.created_at, createdBy: r.created_by_name, issued: Number(r.issued) }));
    const wanted = req.query.version ? Number(req.query.version) : versions[0]?.version;
    const design = (
      await pool.query("SELECT design FROM certificate_format_versions WHERE format_id=$1 AND version=$2", [id, wanted])
    ).rows[0]?.design;
    res.json({ ...formatRow(f), versions, version: wanted ?? null, design: design ?? null });
  }),
);

certificateStudioRouter.post(
  "/owner/certificate-formats",
  wrap(async (req, res) => {
    const a = owner(req);
    const d = z
      .object({
        name: z.string().trim().min(1).max(120),
        description: z.string().trim().max(500).nullable().optional(),
        serviceNo: z.number().int().min(1).max(47).nullable().optional(),
        design: z.unknown().optional(),
        note: z.string().trim().max(300).optional(),
      })
      .strict()
      .parse(req.body);
    const design = guarded(d.design ?? starterDesign());
    const client = await pool.connect();
    let created: any;
    try {
      await client.query("BEGIN");
      created = (
        await client.query(
          "INSERT INTO certificate_formats(name, description, service_no, created_by) VALUES($1,$2,$3,$4) RETURNING *",
          [d.name, d.description ?? null, d.serviceNo ?? null, a.userId],
        )
      ).rows[0];
      await client.query(
        "INSERT INTO certificate_format_versions(format_id, version, design, note, created_by) VALUES($1,1,$2,$3,$4)",
        [created.id, JSON.stringify(design), d.note ?? "Created", a.userId],
      );
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "OWNER_TEMPLATE_UPDATED",
      metadata: { kind: "studio_format_created", formatId: created.id, name: d.name },
    });
    res.status(201).json({ ...formatRow({ ...created, latest_version: 1, versions: 1 }), version: 1, design });
  }),
);

/** Saving an edit = a NEW version; earlier versions (and certificates issued with them) never change. */
certificateStudioRouter.post(
  "/owner/certificate-formats/:id/versions",
  wrap(async (req, res) => {
    const a = owner(req);
    const id = uuid.parse(req.params.id);
    const d = z.object({ design: z.unknown(), note: z.string().trim().max(300).optional() }).strict().parse(req.body);
    const design = guarded(d.design);
    const client = await pool.connect();
    let version = 0;
    try {
      await client.query("BEGIN");
      const f = (await client.query("SELECT id FROM certificate_formats WHERE id=$1 AND archived_at IS NULL FOR UPDATE", [id])).rows[0];
      if (!f) fail(404, "FORMAT_NOT_FOUND", "Certificate format not found.");
      version =
        Number((await client.query("SELECT coalesce(max(version),0) AS v FROM certificate_format_versions WHERE format_id=$1", [id])).rows[0].v) + 1;
      await client.query(
        "INSERT INTO certificate_format_versions(format_id, version, design, note, created_by) VALUES($1,$2,$3,$4,$5)",
        [id, version, JSON.stringify(design), d.note ?? null, a.userId],
      );
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "OWNER_TEMPLATE_UPDATED",
      metadata: { kind: "studio_format_version", formatId: id, version },
    });
    res.status(201).json({ id, version, design });
  }),
);

certificateStudioRouter.patch(
  "/owner/certificate-formats/:id",
  wrap(async (req, res) => {
    const a = owner(req);
    const id = uuid.parse(req.params.id);
    const d = z
      .object({ name: z.string().trim().min(1).max(120).optional(), description: z.string().trim().max(500).nullable().optional(), archived: z.boolean().optional() })
      .strict()
      .parse(req.body);
    if (d.archived) {
      const used = (await pool.query("SELECT 1 FROM certificate_format_assignments WHERE format_id=$1", [id])).rowCount;
      if (used) fail(409, "FORMAT_IN_USE", "Unassign this format from every service before archiving it.");
    }
    const row = (
      await pool.query(
        `UPDATE certificate_formats SET name=coalesce($2,name), description=CASE WHEN $3::boolean THEN $4 ELSE description END,
           archived_at=CASE WHEN $5::boolean IS NULL THEN archived_at WHEN $5 THEN now() ELSE NULL END
         WHERE id=$1 RETURNING *`,
        [id, d.name ?? null, d.description !== undefined, d.description ?? null, d.archived ?? null],
      )
    ).rows[0];
    if (!row) fail(404, "FORMAT_NOT_FOUND", "Certificate format not found.");
    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "OWNER_TEMPLATE_UPDATED",
      metadata: { kind: "studio_format_updated", formatId: id, ...d },
    });
    res.json(formatRow(row));
  }),
);

/** Which format a service (or every service without its own) issues with. formatId null = Template v7. */
certificateStudioRouter.put(
  "/owner/certificate-format-assignments/:scope",
  wrap(async (req, res) => {
    const a = owner(req);
    const scope = scopeSchema.parse(req.params.scope);
    const d = z.object({ formatId: uuid.nullable() }).strict().parse(req.body);
    if (d.formatId === null) await pool.query("DELETE FROM certificate_format_assignments WHERE scope=$1", [scope]);
    else {
      const ok = (
        await pool.query(
          `SELECT 1 FROM certificate_formats f WHERE f.id=$1 AND f.archived_at IS NULL
             AND EXISTS (SELECT 1 FROM certificate_format_versions v WHERE v.format_id=f.id)`,
          [d.formatId],
        )
      ).rowCount;
      if (!ok) fail(404, "FORMAT_NOT_FOUND", "Certificate format not found.");
      await pool.query(
        `INSERT INTO certificate_format_assignments(scope, format_id, assigned_by) VALUES($1,$2,$3)
         ON CONFLICT (scope) DO UPDATE SET format_id=EXCLUDED.format_id, assigned_by=EXCLUDED.assigned_by, assigned_at=now()`,
        [scope, d.formatId, a.userId],
      );
    }
    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "OWNER_TEMPLATE_UPDATED",
      metadata: { kind: "studio_format_assigned", scope, formatId: d.formatId },
    });
    res.json({ scope, formatId: d.formatId });
  }),
);

/** Live preview with sample data — the same renderer issuance uses. */
certificateStudioRouter.post(
  "/owner/certificate-studio/preview",
  wrap(async (req, res) => {
    owner(req);
    const d = z
      .object({
        design: z.unknown(),
        serviceNo: z.number().int().min(1).max(47).default(35),
        lang: z.enum(["bn", "en"]).default("bn"),
        format: z.enum(["html", "pdf-base64"]).default("html"),
      })
      .strict()
      .parse(req.body);
    const checked = checkDesign(d.design);
    if (!checked.ok) return res.status(422).json({ error: { code: "DESIGN_GUARDRAIL", message: "Design guardrail", issues: checked.issues } });
    const origin = `${req.protocol}://${req.get("host") ?? "localhost"}`;
    const input = buildSamplePdfInput(d.serviceNo, d.lang, {}, origin);
    const studioInput = { ...input, studioFormat: { formatId: "preview", version: 0, design: checked.design } };
    if (d.format === "pdf-base64") {
      const pdf = await generatePdf(studioInput);
      return res.json({ pdfBase64: pdf.toString("base64") });
    }
    const qr = await QRCode.toDataURL(`${origin}/verify?searchText=${input.number}`, {
      width: 360,
      errorCorrectionLevel: "H",
      margin: 2,
    });
    res.json({ html: renderStudioHtml(checked.design, studioInput, qr) });
  }),
);
