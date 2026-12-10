import express from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { audit, pool, transaction, type DB } from "./db.js";
import { fail, camelRow } from "./models.js";
import { digest, hashPassword, isCommonPassword } from "./security.js";
import { logPlatformSecurityEvent } from "./security-audit.js";
import { invalidateAiGroundingIndex } from "./ai-index.js";
import { renderHtmlPdf } from "./pdf.js";
import { serviceCatalog } from "@astra/shared-schemas";
import type { Auth } from "./app.js";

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

const uuid = z.string().uuid();
const serviceNoSchema = z.coerce.number().int().min(1).max(47);
const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (v) => !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v,
  );
const reasonSchema = z.string().trim().min(3).max(500);

// --- Runtime helpers (used by app.ts / sms.ts / mailer.ts / mfa.ts) ---------

function normalizeClientIp(req: express.Request): string {
  const raw = req.ip || req.socket?.remoteAddress || "";
  return String(raw).trim().replace(/^::ffff:/i, "");
}

const CACHE_TTL_MS = 2000;
const runtimeCache = new Map<string, { at: number; val: unknown }>();
let notifCache: { at: number; map: Map<string, boolean> } | null = null;
let blockedIpCache: { at: number; map: Map<string, string> } | null = null;

export function invalidatePhase2RuntimeCache() {
  runtimeCache.clear();
  notifCache = null;
  blockedIpCache = null;
}

export async function getRuntimeSetting<T>(key: string, fallback: T): Promise<T> {
  const cached = runtimeCache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return cached.val as T;
  }
  try {
    const res = await pool.query(
      "SELECT value_json FROM platform_runtime_settings WHERE key=$1",
      [key],
    );
    const val =
      res.rowCount && res.rows[0]?.value_json
        ? ({ ...fallback, ...(res.rows[0].value_json as Record<string, unknown>) } as T)
        : fallback;
    runtimeCache.set(key, { at: Date.now(), val });
    return val;
  } catch {
    // Table may not exist before migrations in unit scripts; return safe default.
    return fallback;
  }
}

export async function getMaintenanceState() {
  return getRuntimeSetting("maintenance", {
    enabled: false,
    messageBn: "সিস্টেম রক্ষণাবেক্ষণের কাজ চলছে। কিছুক্ষণ পর আবার চেষ্টা করুন।",
    messageEn: "The system is undergoing scheduled maintenance. Please try again shortly.",
  });
}

export async function getBannerState() {
  return getRuntimeSetting("banner", {
    enabled: false,
    textBn: "",
    textEn: "",
    variant: "info",
  });
}

export async function getSecurityLimits() {
  return getRuntimeSetting("security", {
    maxLoginAttempts: 10,
    lockMinutes: 5,
    maxSessionsPerUser: 0,
  });
}

export async function isNotificationChannelEnabled(channel: "sms" | "email"): Promise<boolean> {
  if (notifCache && Date.now() - notifCache.at < CACHE_TTL_MS) {
    return notifCache.map.get(channel) ?? true;
  }
  try {
    const rows = (
      await pool.query("SELECT channel, enabled FROM platform_notification_controls")
    ).rows;
    const map = new Map<string, boolean>(rows.map((r) => [String(r.channel), Boolean(r.enabled)]));
    notifCache = { at: Date.now(), map };
    return map.get(channel) ?? true;
  } catch {
    return true;
  }
}

export async function isServiceEnabledForApply(
  tenantId: string,
  serviceNo: number,
): Promise<{ enabled: boolean; scope?: "global" | "union"; charterDays: number | null }> {
  try {
    const g = (
      await pool.query(
        "SELECT enabled, default_charter_days FROM service_global_controls WHERE service_no=$1",
        [serviceNo],
      )
    ).rows[0];
    if (g && g.enabled === false) {
      // R30 (2026-12-08): no 7-day fallback — a missing day count is null, never invented.
      return { enabled: false, scope: "global", charterDays: g.default_charter_days == null ? null : Number(g.default_charter_days) };
    }
    const u = await transaction(tenantId, async (db) =>
      (
        await db.query(
          "SELECT enabled, union_charter_days FROM tenant_service_configuration WHERE tenant_id=$1 AND service_no=$2",
          [tenantId, serviceNo],
        )
      ).rows[0],
    );
    const charterDays =
      u?.union_charter_days ?? g?.default_charter_days ?? null;
    if (u && u.enabled === false) {
      return { enabled: false, scope: "union", charterDays: charterDays == null ? null : Number(charterDays) };
    }
    return { enabled: true, charterDays: charterDays == null ? null : Number(charterDays) };
  } catch {
    return { enabled: true, charterDays: null };
  }
}

export async function enforceMaxSessionsOnLogin(db: DB, userId: string): Promise<void> {
  await db.query("SAVEPOINT enforce_sessions");
  try {
    const limits = await getSecurityLimits();
    const max = Number(limits.maxSessionsPerUser ?? 5);
    if (max <= 0) {
      await db.query("RELEASE SAVEPOINT enforce_sessions");
      return;
    }
    await db.query(
      `UPDATE sessions
       SET expires_at = clock_timestamp()
       WHERE id IN (
         SELECT id FROM sessions
         WHERE user_id = $1 AND expires_at > clock_timestamp()
         ORDER BY last_seen_at DESC NULLS LAST, created_at DESC
         OFFSET $2
       )`,
      [userId, Math.max(0, max - 1)],
    );
    await db.query("RELEASE SAVEPOINT enforce_sessions");
  } catch {
    await db.query("ROLLBACK TO SAVEPOINT enforce_sessions");
  }
}

export const ipBlockMiddleware: express.RequestHandler = (req, _res, next) => {
  (async () => {
    const ip = normalizeClientIp(req);
    if (!ip) return next();
    const pathLower = req.path.toLowerCase();
    // Always keep /health readable for platform probes.
    if (pathLower === "/health" || pathLower === "/api/v1/health") return next();
    if (!blockedIpCache || Date.now() - blockedIpCache.at >= CACHE_TTL_MS) {
      try {
        const rows = (
          await pool.query(
            "SELECT ip, reason FROM blocked_ips WHERE expires_at IS NULL OR expires_at > now()",
          )
        ).rows;
        blockedIpCache = {
          at: Date.now(),
          map: new Map(rows.map((r) => [String(r.ip), String(r.reason)])),
        };
      } catch {
        // Ignore transient or pre-migration read failures.
      }
    }
    const reason = blockedIpCache?.map.get(ip);
    if (reason !== undefined) {
      fail(403, "IP_BLOCKED", `Access from this IP address is blocked: ${reason}`);
    }
    next();
  })().catch(next);
};

export const maintenanceMiddleware: express.RequestHandler = (req, _res, next) => {
  (async () => {
    const method = req.method.toUpperCase();
    if (method === "GET" || method === "HEAD" || method === "OPTIONS") return next();
    const p = req.path.toLowerCase();
    if (
      p.startsWith("/auth/") ||
      p.startsWith("/owner/") ||
      p.startsWith("/public/") ||
      p.startsWith("/payments/sslcommerz/callback/") ||
      p.startsWith("/payments/bkash/callback/") ||
      p.startsWith("/internal/attachment-scans/") ||
      p === "/branding"
    ) {
      return next();
    }
    const maint = await getMaintenanceState();
    if (maint.enabled) {
      fail(
        503,
        "MAINTENANCE_MODE",
        `${maint.messageBn} / ${maint.messageEn}`,
      );
    }
    next();
  })().catch(next);
};

// --- Public runtime status ---------------------------------------------------

export const publicPartCPhase2Router = express.Router();

publicPartCPhase2Router.get(
  "/public/system-status",
  wrap(async (_req, res) => {
    const [maintenance, banner, siteBranding] = await Promise.all([
      getMaintenanceState(),
      getBannerState(),
      getRuntimeSetting("site_branding", { logoDataUrl: null as string | null }),
    ]);
    res.setHeader("Cache-Control", "no-store");
    res.json({
      maintenance,
      banner,
      siteLogoDataUrl: siteBranding.logoDataUrl ?? null,
    });
  }),
);

// --- Owner-only Control Panel APIs -------------------------------------------

export const partCPhase2Router = express.Router();

// 1) Controls #11 & #12: Global + Per-Union Service On/Off & Citizen Charter Days
partCPhase2Router.get(
  "/owner/services/controls",
  wrap(async (req, res) => {
    owner(req);
    const tenantId = req.query.tenantId ? uuid.parse(req.query.tenantId) : null;
    const globals = (
      await pool.query(
        "SELECT service_no, enabled, default_charter_days, updated_at FROM service_global_controls ORDER BY service_no",
      )
    ).rows;
    const globalMap = new Map<number, any>(globals.map((g) => [Number(g.service_no), g]));

    let unionMap = new Map<number, any>();
    if (tenantId) {
      const uRows = await transaction(tenantId, async (db) =>
        (
          await db.query(
            "SELECT service_no, enabled, union_charter_days FROM tenant_service_configuration WHERE tenant_id=$1",
            [tenantId],
          )
        ).rows,
      );
      unionMap = new Map(uRows.map((u) => [Number(u.service_no), u]));
    }

    const items = serviceCatalog.map((s) => {
      const no = Number(s.service_no);
      const g = globalMap.get(no);
      const u = unionMap.get(no);
      return {
        serviceNo: no,
        nameBn: s.name_bn,
        nameEn: s.name_en,
        globalEnabled: g ? Boolean(g.enabled) : true,
        defaultCharterDays: Number(g?.default_charter_days ?? 7),
        unionEnabled: u ? Boolean(u.enabled) : null,
        unionCharterDays: u?.union_charter_days != null ? Number(u.union_charter_days) : null,
        effectiveEnabled: (g ? Boolean(g.enabled) : true) && (u ? Boolean(u.enabled) : true),
        effectiveCharterDays: Number(u?.union_charter_days ?? g?.default_charter_days ?? 7),
        updatedAt: g?.updated_at ?? null,
      };
    });
    res.json({ tenantId, items });
  }),
);

partCPhase2Router.put(
  "/owner/services/:no/control",
  wrap(async (req, res) => {
    const a = owner(req);
    const no = serviceNoSchema.parse(req.params.no);
    const body = z
      .object({
        tenantId: uuid.optional(),
        enabled: z.boolean().optional(),
        charterDays: z.number().int().min(1).max(365).optional(),
        reason: reasonSchema,
      })
      .strict()
      .parse(req.body);

    if (body.tenantId) {
      const tenantId = body.tenantId;
      await transaction(tenantId, async (db) => {
        const exists = (await db.query("SELECT id FROM tenants WHERE id=$1", [tenantId])).rowCount;
        if (!exists) fail(404, "NOT_FOUND", "Office not found.");
        await db.query(
          `INSERT INTO tenant_service_configuration(tenant_id, service_no, enabled, credit_cost, union_charter_days)
           VALUES($1, $2, COALESCE($3, true), 1, $4)
           ON CONFLICT (tenant_id, service_no)
           DO UPDATE SET
             enabled = COALESCE($3, tenant_service_configuration.enabled),
             union_charter_days = COALESCE($4, tenant_service_configuration.union_charter_days)`,
          [tenantId, no, body.enabled ?? null, body.charterDays ?? null],
        );
        await audit(db, tenantId, a.userId, "TENANT_SERVICE_CONTROL_UPDATED", String(no), {
          enabled: body.enabled,
          charterDays: body.charterDays,
          reason: body.reason,
        });
      });
    } else {
      await pool.query(
        `INSERT INTO service_global_controls(service_no, enabled, default_charter_days, updated_by, updated_at)
         VALUES($1, COALESCE($2, true), $3, $4, now())
         ON CONFLICT (service_no)
         DO UPDATE SET
           enabled = COALESCE($2, service_global_controls.enabled),
           default_charter_days = COALESCE($3, service_global_controls.default_charter_days),
           updated_by = $4,
           updated_at = now()`,
        [no, body.enabled ?? null, body.charterDays ?? null, a.userId],
      );
    }

    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: body.charterDays !== undefined ? "OWNER_CHARTER_UPDATED" : "OWNER_SERVICE_TOGGLED",
      metadata: { serviceNo: no, ...body },
    });
    invalidateAiGroundingIndex(`service_control_updated:${no}`);
    res.json({ ok: true, serviceNo: no, ...body });
  }),
);

// 2) Controls #2, #5, #14: Global User Control + Proshashonik ID Hold/Resume + Permissions
partCPhase2Router.get(
  "/owner/users",
  wrap(async (req, res) => {
    owner(req);
    const q = typeof req.query.q === "string" ? req.query.q : "";
    const role = typeof req.query.role === "string" ? req.query.role : "";
    const status = typeof req.query.status === "string" ? req.query.status : "";
    const tenantId = req.query.tenantId ? uuid.parse(req.query.tenantId) : null;
    const limit = req.query.limit ? z.coerce.number().int().min(1).max(300).parse(req.query.limit) : 100;
    const rows = (
      await pool.query("SELECT * FROM owner_list_users($1,$2,$3,$4,$5)", [
        q,
        role,
        status,
        tenantId,
        limit,
      ])
    ).rows.map(camelRow);
    res.json({ items: rows });
  }),
);

partCPhase2Router.post(
  "/owner/users",
  wrap(async (req, res) => {
    const a = owner(req);
    const body = z
      .object({
        email: z.string().trim().email().max(150),
        displayName: z.string().trim().min(2).max(120),
        password: z.string().min(10).max(200),
        platformRole: z.enum(["standard", "owner"]).default("standard"),
        tenantId: uuid.optional(),
        officeRole: z.enum(["staff", "admin", "reviewer", "approver", "finance", "citizen"]).optional(),
        reason: reasonSchema,
      })
      .strict()
      .parse(req.body);

    if (isCommonPassword(body.password)) {
      fail(422, "WEAK_PASSWORD", "Choose a stronger password not on the common password list.");
    }
    if (body.platformRole === "standard" && (!body.tenantId || !body.officeRole)) {
      fail(422, "INPUT_INVALID", "Standard accounts require an office and an office role.");
    }
    const taken = (
      await pool.query("SELECT auth_email_taken($1) taken", [body.email.toLowerCase()])
    ).rows[0]?.taken;
    if (taken) fail(409, "EMAIL_EXISTS", "This email is already registered.");

    const newId = randomUUID();
    const created = (
      await pool.query(
        "SELECT owner_create_user($1,$2,$3,$4,$5,$6,$7) u",
        [
          newId,
          body.email,
          body.displayName,
          hashPassword(body.password),
          body.platformRole === "owner" ? "owner" : null,
          body.tenantId ?? null,
          body.officeRole ?? null,
        ],
      )
    ).rows[0].u;

    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "OWNER_USER_CREATED",
      metadata: { targetUserId: newId, platformRole: body.platformRole, tenantId: body.tenantId ?? null, reason: body.reason },
    });
    res.status(201).json(created);
  }),
);

partCPhase2Router.patch(
  "/owner/users/:userId/control",
  wrap(async (req, res) => {
    const a = owner(req);
    const userId = uuid.parse(req.params.userId);
    const body = z
      .object({
        action: z.enum(["hold", "resume", "block", "approve", "set_role"]),
        officeRole: z.enum(["staff", "admin", "reviewer", "approver", "finance", "citizen"]).optional(),
        reason: reasonSchema,
      })
      .strict()
      .parse(req.body);

    if (userId === a.userId && (body.action === "hold" || body.action === "block")) {
      fail(409, "SELF_PROTECTED", "You cannot hold or block your own active owner account.");
    }
    if (body.action === "set_role" && !body.officeRole) {
      fail(422, "INPUT_INVALID", "officeRole is required when action is set_role.");
    }

    const updated = (
      await pool.query("SELECT owner_manage_user($1,$2,$3,$4) u", [
        userId,
        body.action,
        null,
        body.officeRole ?? null,
      ])
    ).rows[0]?.u;
    if (!updated) fail(404, "NOT_FOUND", "User not found.");

    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "OWNER_USER_MANAGED",
      metadata: { targetUserId: userId, controlAction: body.action, officeRole: body.officeRole ?? null, reason: body.reason },
    });
    res.json(updated);
  }),
);

partCPhase2Router.post(
  "/owner/users/:userId/reset-password",
  wrap(async (req, res) => {
    const a = owner(req);
    const userId = uuid.parse(req.params.userId);
    const body = z
      .object({
        newPassword: z.string().min(10).max(200),
        reason: reasonSchema,
      })
      .strict()
      .parse(req.body);

    if (isCommonPassword(body.newPassword)) {
      fail(422, "WEAK_PASSWORD", "Choose a stronger password not on the common password list.");
    }
    const updated = (
      await pool.query("SELECT owner_manage_user($1,$2,$3,$4) u", [
        userId,
        "reset_password",
        hashPassword(body.newPassword),
        null,
      ])
    ).rows[0]?.u;
    if (!updated) fail(404, "NOT_FOUND", "User not found.");

    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "OWNER_USER_PASSWORD_RESET",
      metadata: { targetUserId: userId, reason: body.reason },
    });
    res.json({ ok: true, user: updated });
  }),
);

partCPhase2Router.get(
  "/owner/tenants/:id/staff/:userId/permissions",
  wrap(async (req, res) => {
    owner(req);
    const tenantId = uuid.parse(req.params.id);
    const userId = uuid.parse(req.params.userId);
    const data = await transaction(tenantId, async (db) => {
      const m = (
        await db.query(
          "SELECT role, active FROM staff_memberships WHERE tenant_id=$1 AND user_id=$2",
          [tenantId, userId],
        )
      ).rows[0];
      if (!m) fail(404, "NOT_FOUND", "Membership not found in this office.");
      const auths = (
        await db.query(
          "SELECT service_no, active, authority_note FROM approval_authorizations WHERE tenant_id=$1 AND user_id=$2 ORDER BY service_no",
          [tenantId, userId],
        )
      ).rows.map(camelRow);
      return { role: m.role, active: Boolean(m.active), authorizations: auths };
    });
    res.json(data);
  }),
);

partCPhase2Router.put(
  "/owner/tenants/:id/staff/:userId/permissions",
  wrap(async (req, res) => {
    const a = owner(req);
    const tenantId = uuid.parse(req.params.id);
    const userId = uuid.parse(req.params.userId);
    const body = z
      .object({
        active: z.boolean().optional(),
        role: z.enum(["staff", "admin", "reviewer", "approver", "finance", "citizen"]).optional(),
        authorizedServices: z.array(z.number().int().min(1).max(47)).max(47).optional(),
        authorityNote: z.string().trim().min(2).max(200).optional(),
        reason: reasonSchema,
      })
      .strict()
      .parse(req.body);

    const updated = await transaction(tenantId, async (db) => {
      const m = (
        await db.query(
          "SELECT role, active FROM staff_memberships WHERE tenant_id=$1 AND user_id=$2 FOR UPDATE",
          [tenantId, userId],
        )
      ).rows[0];
      if (!m) fail(404, "NOT_FOUND", "Membership not found in this office.");

      const nextRole = body.role ?? m.role;
      const nextActive = body.active ?? m.active;
      await db.query(
        "UPDATE staff_memberships SET role=$3, active=$4 WHERE tenant_id=$1 AND user_id=$2",
        [tenantId, userId, nextRole, nextActive],
      );

      if (body.authorizedServices !== undefined) {
        const allowSet = new Set(body.authorizedServices);
        const note = body.authorityNote ?? body.reason;
        await db.query(
          "UPDATE approval_authorizations SET active=false WHERE tenant_id=$1 AND user_id=$2",
          [tenantId, userId],
        );
        for (const no of allowSet) {
          await db.query(
            `INSERT INTO approval_authorizations(tenant_id, user_id, service_no, active, authority_note)
             VALUES($1, $2, $3, true, $4)
             ON CONFLICT (tenant_id, user_id, service_no)
             DO UPDATE SET active = true, authority_note = $4`,
            [tenantId, userId, no, note],
          );
        }
      }
      await audit(db, tenantId, a.userId, "OWNER_PERMISSION_UPDATED", userId, body);
      return { role: nextRole, active: nextActive };
    });

    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "OWNER_PERMISSION_UPDATED",
      metadata: { tenantId, userId, reason: body.reason },
    });
    res.json({ ok: true, ...updated });
  }),
);

// 3) Controls #7, #8, #13, #21, #22: Live Counters, Search, View, Audit Explorer, Certificate Revoke
partCPhase2Router.get(
  "/owner/live-counters",
  wrap(async (req, res) => {
    owner(req);
    res.setHeader("Cache-Control", "no-store");
    const row = (await pool.query("SELECT owner_live_counters() c")).rows[0].c;
    res.json(row);
  }),
);

partCPhase2Router.get(
  "/owner/global-search",
  wrap(async (req, res) => {
    owner(req);
    const q = z.string().trim().min(1).max(120).parse(req.query.q);
    const row = (await pool.query("SELECT owner_global_search($1, 10) r", [q])).rows[0].r;
    res.json(row);
  }),
);

partCPhase2Router.get(
  "/owner/view",
  wrap(async (req, res) => {
    owner(req);
    const kind = z.enum(["applications", "citizens", "certificates"]).parse(req.query.kind);
    const tenantId = req.query.tenantId ? uuid.parse(req.query.tenantId) : null;
    const q = typeof req.query.q === "string" ? req.query.q : "";
    const limit = req.query.limit ? z.coerce.number().int().min(1).max(100).parse(req.query.limit) : 40;
    const items = (
      await pool.query("SELECT owner_cross_tenant_view($1,$2,$3,$4) items", [
        kind,
        tenantId,
        q,
        limit,
      ])
    ).rows[0].items;
    res.json({ kind, items });
  }),
);

partCPhase2Router.get(
  "/owner/audit-logs",
  wrap(async (req, res) => {
    owner(req);
    const action = typeof req.query.action === "string" ? req.query.action.trim() : "";
    const limit = req.query.limit ? z.coerce.number().int().min(1).max(200).parse(req.query.limit) : 80;
    const items = (
      await pool.query(
        `SELECT id, actor_id, actor_role, action, identifier_kind, metadata, created_at
         FROM platform_security_events
         WHERE ($1 = '' OR action = $1)
         ORDER BY created_at DESC
         LIMIT $2`,
        [action, limit],
      )
    ).rows.map(camelRow);
    res.json({ items });
  }),
);

partCPhase2Router.post(
  "/owner/certificates/:id/revoke",
  wrap(async (req, res) => {
    const a = owner(req);
    const certId = uuid.parse(req.params.id);
    const body = z.object({ reason: reasonSchema }).strict().parse(req.body);
    const tenantId = (
      await pool.query("SELECT owner_locate_certificate_tenant($1) t", [certId])
    ).rows[0]?.t as string | null;
    if (!tenantId) fail(404, "NOT_FOUND", "Certificate not found.");

    const updated = await transaction(tenantId, async (db) => {
      const cert = (
        await db.query(
          "SELECT id, application_id, number, status FROM certificates WHERE tenant_id=$1 AND id=$2 FOR UPDATE",
          [tenantId, certId],
        )
      ).rows[0];
      if (!cert) fail(404, "NOT_FOUND", "Certificate not found.");
      if (cert.status === "REVOKED") {
        return { ...camelRow(cert), alreadyRevoked: true };
      }
      const next = (
        await db.query(
          "UPDATE certificates SET status='REVOKED', revoked_at=now(), revocation_reason=$3 WHERE tenant_id=$1 AND id=$2 RETURNING id, number, status, revoked_at, revocation_reason",
          [tenantId, certId, body.reason],
        )
      ).rows[0];
      await db.query(
        "UPDATE applications SET state='REVOKED', updated_at=now() WHERE tenant_id=$1 AND id=$2",
        [tenantId, cert.application_id],
      );
      await db.query(
        "INSERT INTO application_events(tenant_id, application_id, actor_id, action, from_state, to_state, reason) VALUES($1,$2,$3,'revoke','ISSUED','REVOKED',$4)",
        [tenantId, cert.application_id, a.userId, body.reason],
      );
      await audit(db, tenantId, a.userId, "OWNER_CERTIFICATE_REVOKED", certId, {
        number: cert.number,
        reason: body.reason,
      });
      return camelRow(next);
    });

    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "OWNER_CERTIFICATE_REVOKED",
      metadata: { tenantId, certificateId: certId, reason: body.reason },
    });
    res.json(updated);
  }),
);

// 4) Controls #15 & #16: Money Report + Commission % + Excel CSV & PDF Report Export
partCPhase2Router.get(
  "/owner/money-report",
  wrap(async (req, res) => {
    owner(req);
    const from = req.query.from ? dateSchema.parse(req.query.from) : null;
    const to = req.query.to ? dateSchema.parse(req.query.to) : null;
    const tenantId = req.query.tenantId ? uuid.parse(req.query.tenantId) : null;
    if (from && to && from > to) fail(422, "INPUT_INVALID", "Invalid date interval.");
    const [report, commission] = await Promise.all([
      pool.query("SELECT owner_money_report($1,$2,$3) r", [from, to, tenantId]),
      getRuntimeSetting("commission", { defaultBps: 0 }) // R36: no invented 5% commission default,
    ]);
    res.setHeader("Cache-Control", "no-store");
    res.json({ ...report.rows[0].r, defaultCommissionBps: commission.defaultBps });
  }),
);

partCPhase2Router.put(
  "/owner/commission",
  wrap(async (req, res) => {
    const a = owner(req);
    const body = z
      .object({
        defaultBps: z.number().int().min(0).max(10000),
        applyToAllServices: z.boolean().optional().default(false),
        reason: reasonSchema,
      })
      .strict()
      .parse(req.body);

    await pool.query(
      `INSERT INTO platform_runtime_settings(key, value_json, updated_by, updated_at)
       VALUES('commission', $1::jsonb, $2, now())
       ON CONFLICT (key) DO UPDATE SET value_json=$1::jsonb, updated_by=$2, updated_at=now()`,
      [JSON.stringify({ defaultBps: body.defaultBps }), a.userId],
    );
    if (body.applyToAllServices) {
      await pool.query(
        "UPDATE service_fee_schedules SET commission_bps=$1, updated_by=$2, updated_at=now()",
        [body.defaultBps, a.userId],
      );
    }
    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "OWNER_SYSTEM_SETTINGS_UPDATED",
      metadata: { setting: "commission", ...body },
    });
    invalidatePhase2RuntimeCache();
    invalidateAiGroundingIndex("commission_updated");
    res.json({ ok: true, defaultBps: body.defaultBps, appliedToAll: body.applyToAllServices });
  }),
);

const csvCell = (v: unknown) => {
  let text = String(v ?? "");
  // Pentest XSS-3: same formula-injection guard as payments.ts csvCell.
  if (/^[\s]*[=+\-@\t\r\n]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
};

partCPhase2Router.get(
  "/owner/reports/export",
  wrap(async (req, res) => {
    owner(req);
    const q = z
      .object({
        type: z.enum(["money", "audit", "users"]).default("money"),
        format: z.enum(["csv", "pdf"]).default("csv"),
        from: dateSchema.optional(),
        to: dateSchema.optional(),
        tenantId: uuid.optional(),
      })
      .strict()
      .parse(req.query);

    let title = "DigitalUnion Owner Report";
    let headers: string[] = [];
    let rows: unknown[][] = [];

    if (q.type === "money") {
      title = "DigitalUnion Financial & Commission Report";
      const report = (
        await pool.query("SELECT owner_money_report($1,$2,$3) r", [
          q.from ?? null,
          q.to ?? null,
          q.tenantId ?? null,
        ])
      ).rows[0].r;
      headers = [
        "Union Slug",
        "Office Name",
        "Wallet Balance (BDT)",
        "Approved Recharges (BDT)",
        "Apply Payments Count",
        "Apply Total (BDT)",
        "Platform Commission (BDT)",
      ];
      rows = (report.byTenant ?? []).map((t: any) => [
        t.slug,
        t.nameEn,
        (Number(t.walletBalanceMinor) / 100).toFixed(2),
        (Number(t.rechargesApprovedMinor) / 100).toFixed(2),
        t.applyPaymentsCount,
        (Number(t.applyPaymentsMinor) / 100).toFixed(2),
        (Number(t.commissionMinor) / 100).toFixed(2),
      ]);
    } else if (q.type === "users") {
      title = "DigitalUnion User Accounts Report";
      const items = (
        await pool.query("SELECT * FROM owner_list_users('', '', '', $1, 300)", [q.tenantId ?? null])
      ).rows;
      headers = ["Display Name", "Email", "Platform Role", "Office Role", "Office Slug", "Active"];
      rows = items.map((u: any) => [
        u.display_name,
        u.email,
        u.platform_role,
        u.office_role ?? "-",
        u.tenant_slug ?? "-",
        u.active ? "YES" : "NO",
      ]);
    } else {
      title = "DigitalUnion Security & Audit Events Report";
      const items = (
        await pool.query(
          "SELECT action, actor_role, created_at, metadata FROM platform_security_events ORDER BY created_at DESC LIMIT 200",
        )
      ).rows;
      headers = ["Timestamp", "Action", "Actor Role", "Details"];
      rows = items.map((r: any) => [
        new Date(r.created_at).toISOString(),
        r.action,
        r.actor_role ?? "-",
        JSON.stringify(r.metadata ?? {}),
      ]);
    }

    if (q.format === "csv") {
      const csvBody =
        "\uFEFF" +
        [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
      res
        .setHeader("Content-Type", "text/csv; charset=utf-8")
        .setHeader("Content-Disposition", `attachment; filename="owner-${q.type}-report.csv"`)
        .send(csvBody);
      return;
    }

    const escapeHtml = (s: unknown) =>
      String(s ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;");
    const html = `<!doctype html><html><head><meta charset="UTF-8"><style>
      body{font-family:'Nirmala UI','Noto Sans Bengali',sans-serif;font-size:12px;color:#111;margin:16mm}
      h1{font-size:18px;margin:0 0 6px} p.meta{color:#555;margin:0 0 12px}
      table{width:100%;border-collapse:collapse}
      th,td{border:1px solid #bbb;padding:5px 7px;text-align:left}
      th{background:#f2f5f3;font-weight:700}
    </style></head><body>
      <h1>${escapeHtml(title)}</h1>
      <p class="meta">Generated: ${new Date().toISOString()} · Rows: ${rows.length}</p>
      <table><thead><tr>${headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr></thead>
      <tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>
    </body></html>`;
    const pdf = await renderHtmlPdf(html);
    res
      .setHeader("Content-Type", "application/pdf")
      .setHeader("Content-Disposition", `attachment; filename="owner-${q.type}-report.pdf"`)
      .send(pdf);
  }),
);

// 5) Control #17: Notification Control (SMS / Email On/Off + Templates)
partCPhase2Router.get(
  "/owner/notifications/settings",
  wrap(async (req, res) => {
    owner(req);
    const [controls, templates] = await Promise.all([
      pool.query("SELECT channel, enabled, updated_at FROM platform_notification_controls ORDER BY channel"),
      pool.query("SELECT template_key, channel, subject_bn, subject_en, body_bn, body_en, updated_at FROM platform_notification_templates ORDER BY template_key"),
    ]);
    res.json({
      channels: controls.rows.map(camelRow),
      templates: templates.rows.map(camelRow),
    });
  }),
);

partCPhase2Router.put(
  "/owner/notifications/settings",
  wrap(async (req, res) => {
    const a = owner(req);
    const body = z
      .object({
        smsEnabled: z.boolean().optional(),
        emailEnabled: z.boolean().optional(),
        reason: reasonSchema,
      })
      .strict()
      .parse(req.body);

    if (body.smsEnabled !== undefined) {
      await pool.query(
        "INSERT INTO platform_notification_controls(channel, enabled, updated_by, updated_at) VALUES('sms',$1,$2,now()) ON CONFLICT (channel) DO UPDATE SET enabled=$1, updated_by=$2, updated_at=now()",
        [body.smsEnabled, a.userId],
      );
    }
    if (body.emailEnabled !== undefined) {
      await pool.query(
        "INSERT INTO platform_notification_controls(channel, enabled, updated_by, updated_at) VALUES('email',$1,$2,now()) ON CONFLICT (channel) DO UPDATE SET enabled=$1, updated_by=$2, updated_at=now()",
        [body.emailEnabled, a.userId],
      );
    }
    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "OWNER_NOTIFICATION_UPDATED",
      metadata: body,
    });
    invalidatePhase2RuntimeCache();
    res.json({ ok: true, smsEnabled: body.smsEnabled, emailEnabled: body.emailEnabled });
  }),
);

partCPhase2Router.put(
  "/owner/notifications/templates/:key",
  wrap(async (req, res) => {
    const a = owner(req);
    const key = z.string().regex(/^[a-z0-9_]{3,60}$/).parse(req.params.key);
    const body = z
      .object({
        channel: z.enum(["sms", "email"]),
        subjectBn: z.string().max(200).optional().default(""),
        subjectEn: z.string().max(200).optional().default(""),
        bodyBn: z.string().trim().min(3).max(2000),
        bodyEn: z.string().trim().min(3).max(2000),
        reason: reasonSchema,
      })
      .strict()
      .parse(req.body);

    const row = (
      await pool.query(
        `INSERT INTO platform_notification_templates(template_key, channel, subject_bn, subject_en, body_bn, body_en, updated_by, updated_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,now())
         ON CONFLICT (template_key) DO UPDATE SET
           channel=$2, subject_bn=$3, subject_en=$4, body_bn=$5, body_en=$6, updated_by=$7, updated_at=now()
         RETURNING template_key, channel, subject_bn, subject_en, body_bn, body_en, updated_at`,
        [key, body.channel, body.subjectBn, body.subjectEn, body.bodyBn, body.bodyEn, a.userId],
      )
    ).rows[0];
    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "OWNER_NOTIFICATION_UPDATED",
      metadata: { templateKey: key, channel: body.channel, reason: body.reason },
    });
    res.json(camelRow(row));
  }),
);

// 6) Control #18: System Settings (Maintenance mode, Top Notice/Banner, Logo upload)
partCPhase2Router.get(
  "/owner/system-settings",
  wrap(async (req, res) => {
    owner(req);
    const [maintenance, banner, siteBranding] = await Promise.all([
      getMaintenanceState(),
      getBannerState(),
      getRuntimeSetting("site_branding", { logoDataUrl: null as string | null }),
    ]);
    res.json({ maintenance, banner, siteLogoDataUrl: siteBranding.logoDataUrl ?? null });
  }),
);

partCPhase2Router.put(
  "/owner/system-settings",
  wrap(async (req, res) => {
    const a = owner(req);
    const body = z
      .object({
        maintenance: z
          .object({
            enabled: z.boolean(),
            messageBn: z.string().trim().min(3).max(400),
            messageEn: z.string().trim().min(3).max(400),
          })
          .optional(),
        banner: z
          .object({
            enabled: z.boolean(),
            textBn: z.string().max(400),
            textEn: z.string().max(400),
            variant: z.enum(["info", "warning", "urgent"]).default("info"),
          })
          .optional(),
        siteLogoDataUrl: z
          .string()
          .max(400000)
          .regex(/^data:image\/(png|jpeg|webp|svg\+xml);base64,/i)
          .nullable()
          .optional(),
        reason: reasonSchema,
      })
      .strict()
      .parse(req.body);

    if (body.maintenance) {
      await pool.query(
        "INSERT INTO platform_runtime_settings(key,value_json,updated_by,updated_at) VALUES('maintenance',$1::jsonb,$2,now()) ON CONFLICT (key) DO UPDATE SET value_json=$1::jsonb,updated_by=$2,updated_at=now()",
        [JSON.stringify(body.maintenance), a.userId],
      );
    }
    if (body.banner) {
      await pool.query(
        "INSERT INTO platform_runtime_settings(key,value_json,updated_by,updated_at) VALUES('banner',$1::jsonb,$2,now()) ON CONFLICT (key) DO UPDATE SET value_json=$1::jsonb,updated_by=$2,updated_at=now()",
        [JSON.stringify(body.banner), a.userId],
      );
    }
    if (body.siteLogoDataUrl !== undefined) {
      await pool.query(
        "INSERT INTO platform_runtime_settings(key,value_json,updated_by,updated_at) VALUES('site_branding',$1::jsonb,$2,now()) ON CONFLICT (key) DO UPDATE SET value_json=$1::jsonb,updated_by=$2,updated_at=now()",
        [JSON.stringify({ logoDataUrl: body.siteLogoDataUrl }), a.userId],
      );
    }
    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "OWNER_SYSTEM_SETTINGS_UPDATED",
      metadata: {
        updatedKeys: [
          body.maintenance ? "maintenance" : null,
          body.banner ? "banner" : null,
          body.siteLogoDataUrl !== undefined ? "siteLogoDataUrl" : null,
        ].filter(Boolean),
        reason: body.reason,
      },
    });
    invalidatePhase2RuntimeCache();
    res.json({ ok: true });
  }),
);

// 7) Control #19: Full Platform Backup + Verified Checksum Restore
const fullBackupPayloadSchema = z
  .object({
    runtimeSettings: z.array(
      z.object({ key: z.string(), valueJson: z.record(z.string(), z.unknown()) }),
    ),
    serviceGlobalControls: z.array(
      z.object({
        serviceNo: z.number().int().min(1).max(47),
        enabled: z.boolean(),
        defaultCharterDays: z.number().int().min(1).max(365),
      }),
    ),
    serviceFeeSchedules: z.array(
      z.object({
        serviceNo: z.number().int().min(1).max(47),
        feeBnMinor: z.number().int().min(0),
        feeEnMinor: z.number().int().min(0),
        facilitationMinor: z.number().int().min(0),
        extraMinor: z.number().int().min(0),
        commissionBps: z.number().int().min(0).max(10000),
      }),
    ),
    notificationControls: z.array(
      z.object({ channel: z.enum(["sms", "email"]), enabled: z.boolean() }),
    ),
    notificationTemplates: z.array(
      z.object({
        templateKey: z.string(),
        channel: z.enum(["sms", "email"]),
        subjectBn: z.string(),
        subjectEn: z.string(),
        bodyBn: z.string(),
        bodyEn: z.string(),
      }),
    ),
  })
  .strict();

partCPhase2Router.get(
  "/owner/backup/full",
  wrap(async (req, res) => {
    const a = owner(req);
    const [rt, sc, sf, nc, nt] = await Promise.all([
      pool.query("SELECT key, value_json FROM platform_runtime_settings ORDER BY key"),
      pool.query("SELECT service_no, enabled, default_charter_days FROM service_global_controls ORDER BY service_no"),
      pool.query("SELECT service_no, fee_bn_minor, fee_en_minor, facilitation_minor, extra_minor, commission_bps FROM service_fee_schedules ORDER BY service_no"),
      pool.query("SELECT channel, enabled FROM platform_notification_controls ORDER BY channel"),
      pool.query("SELECT template_key, channel, subject_bn, subject_en, body_bn, body_en FROM platform_notification_templates ORDER BY template_key"),
    ]);

    const data = {
      runtimeSettings: rt.rows.map((r) => ({ key: r.key, valueJson: r.value_json })),
      serviceGlobalControls: sc.rows.map((r) => ({
        serviceNo: Number(r.service_no),
        enabled: Boolean(r.enabled),
        defaultCharterDays: Number(r.default_charter_days),
      })),
      serviceFeeSchedules: sf.rows.map((r) => ({
        serviceNo: Number(r.service_no),
        feeBnMinor: Number(r.fee_bn_minor),
        feeEnMinor: Number(r.fee_en_minor),
        facilitationMinor: Number(r.facilitation_minor),
        extraMinor: Number(r.extra_minor),
        commissionBps: Number(r.commission_bps),
      })),
      notificationControls: nc.rows.map((r) => ({ channel: r.channel, enabled: Boolean(r.enabled) })),
      notificationTemplates: nt.rows.map((r) => ({
        templateKey: r.template_key,
        channel: r.channel,
        subjectBn: r.subject_bn,
        subjectEn: r.subject_en,
        bodyBn: r.body_bn,
        bodyEn: r.body_en,
      })),
    };
    const checksum = digest(JSON.stringify(data));
    await pool.query(
      "INSERT INTO platform_backup_events(kind, sha256, summary, actor_id) VALUES('EXPORT',$1,$2::jsonb,$3)",
      [checksum, JSON.stringify({ services: data.serviceGlobalControls.length, templates: data.notificationTemplates.length }), a.userId],
    );
    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "OWNER_FULL_BACKUP_EXPORTED",
      metadata: { sha256: checksum },
    });
    res
      .setHeader("Content-Disposition", `attachment; filename="digitalunion-full-backup-${new Date().toISOString().slice(0, 10)}.json"`)
      .json({
        format: "digitalunion-full-backup/1",
        exportedAt: new Date().toISOString(),
        sha256: checksum,
        data,
      });
  }),
);

partCPhase2Router.post(
  "/owner/backup/full/restore",
  wrap(async (req, res) => {
    const a = owner(req);
    const body = z
      .object({
        format: z.literal("digitalunion-full-backup/1"),
        sha256: z.string().regex(/^[a-f0-9]{64}$/),
        data: fullBackupPayloadSchema,
        reason: reasonSchema,
      })
      .strict()
      .parse(req.body);

    const expectedHash = digest(JSON.stringify(body.data));
    if (expectedHash !== body.sha256) {
      fail(422, "BACKUP_CHECKSUM_MISMATCH", "Backup integrity checksum verification failed.");
    }

    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      for (const s of body.data.runtimeSettings) {
        await db.query(
          "INSERT INTO platform_runtime_settings(key,value_json,updated_by,updated_at) VALUES($1,$2::jsonb,$3,now()) ON CONFLICT (key) DO UPDATE SET value_json=$2::jsonb,updated_by=$3,updated_at=now()",
          [s.key, JSON.stringify(s.valueJson), a.userId],
        );
      }
      for (const sc of body.data.serviceGlobalControls) {
        await db.query(
          "INSERT INTO service_global_controls(service_no,enabled,default_charter_days,updated_by,updated_at) VALUES($1,$2,$3,$4,now()) ON CONFLICT (service_no) DO UPDATE SET enabled=$2,default_charter_days=$3,updated_by=$4,updated_at=now()",
          [sc.serviceNo, sc.enabled, sc.defaultCharterDays, a.userId],
        );
      }
      for (const sf of body.data.serviceFeeSchedules) {
        await db.query(
          `INSERT INTO service_fee_schedules(service_no,fee_bn_minor,fee_en_minor,facilitation_minor,extra_minor,commission_bps,updated_by,updated_at)
           VALUES($1,$2,$3,$4,$5,$6,$7,now())
           ON CONFLICT (service_no) DO UPDATE SET fee_bn_minor=$2,fee_en_minor=$3,facilitation_minor=$4,extra_minor=$5,commission_bps=$6,updated_by=$7,updated_at=now()`,
          [sf.serviceNo, sf.feeBnMinor, sf.feeEnMinor, sf.facilitationMinor, sf.extraMinor, sf.commissionBps, a.userId],
        );
      }
      for (const nc of body.data.notificationControls) {
        await db.query(
          "INSERT INTO platform_notification_controls(channel,enabled,updated_by,updated_at) VALUES($1,$2,$3,now()) ON CONFLICT (channel) DO UPDATE SET enabled=$2,updated_by=$3,updated_at=now()",
          [nc.channel, nc.enabled, a.userId],
        );
      }
      for (const nt of body.data.notificationTemplates) {
        await db.query(
          `INSERT INTO platform_notification_templates(template_key,channel,subject_bn,subject_en,body_bn,body_en,updated_by,updated_at)
           VALUES($1,$2,$3,$4,$5,$6,$7,now())
           ON CONFLICT (template_key) DO UPDATE SET channel=$2,subject_bn=$3,subject_en=$4,body_bn=$5,body_en=$6,updated_by=$7,updated_at=now()`,
          [nt.templateKey, nt.channel, nt.subjectBn, nt.subjectEn, nt.bodyBn, nt.bodyEn, a.userId],
        );
      }
      await db.query(
        "INSERT INTO platform_backup_events(kind, sha256, summary, actor_id) VALUES('RESTORE',$1,$2::jsonb,$3)",
        [expectedHash, JSON.stringify({ reason: body.reason }), a.userId],
      );
      await db.query("COMMIT");
    } catch (err) {
      await db.query("ROLLBACK");
      throw err;
    } finally {
      db.release();
    }

    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "OWNER_FULL_BACKUP_RESTORED",
      metadata: { sha256: expectedHash, reason: body.reason },
    });
    invalidatePhase2RuntimeCache();
    res.json({ restored: true, sha256: expectedHash });
  }),
);

// 8) Control #20: Security Controls (Login Limit, Session Limit, IP Blocklist, Active Sessions)
partCPhase2Router.get(
  "/owner/security/settings",
  wrap(async (req, res) => {
    owner(req);
    const [limits, blockedIps, sessions] = await Promise.all([
      getSecurityLimits(),
      pool.query("SELECT ip, reason, created_at, expires_at FROM blocked_ips ORDER BY created_at DESC"),
      pool.query("SELECT * FROM owner_list_active_sessions(100)"),
    ]);
    res.json({
      limits,
      blockedIps: blockedIps.rows.map(camelRow),
      activeSessions: sessions.rows.map(camelRow),
    });
  }),
);

partCPhase2Router.put(
  "/owner/security/settings",
  wrap(async (req, res) => {
    const a = owner(req);
    const body = z
      .object({
        maxLoginAttempts: z.number().int().min(3).max(50),
        lockMinutes: z.number().int().min(1).max(1440),
        maxSessionsPerUser: z.number().int().min(0).max(50),
        reason: reasonSchema,
      })
      .strict()
      .parse(req.body);

    const limits = {
      maxLoginAttempts: body.maxLoginAttempts,
      lockMinutes: body.lockMinutes,
      maxSessionsPerUser: body.maxSessionsPerUser,
    };
    await pool.query(
      "INSERT INTO platform_runtime_settings(key,value_json,updated_by,updated_at) VALUES('security',$1::jsonb,$2,now()) ON CONFLICT (key) DO UPDATE SET value_json=$1::jsonb,updated_by=$2,updated_at=now()",
      [JSON.stringify(limits), a.userId],
    );
    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "OWNER_SECURITY_SETTINGS_UPDATED",
      metadata: body,
    });
    invalidatePhase2RuntimeCache();
    res.json({ ok: true, limits });
  }),
);

partCPhase2Router.post(
  "/owner/security/blocked-ips",
  wrap(async (req, res) => {
    const a = owner(req);
    const body = z
      .object({
        ip: z.string().trim().min(3).max(64).regex(/^[a-fA-F0-9.:-]+$/, "Enter a valid IPv4 or IPv6 address."),
        reason: reasonSchema,
        expiresHours: z.number().int().min(1).max(8760).optional(),
      })
      .strict()
      .parse(req.body);

    const row = (
      await pool.query(
        `INSERT INTO blocked_ips(ip, reason, blocked_by, expires_at)
         VALUES($1, $2, $3, CASE WHEN $4::int IS NULL THEN NULL ELSE now() + ($4::int * interval '1 hour') END)
         ON CONFLICT (ip) DO UPDATE SET reason=$2, blocked_by=$3, expires_at=EXCLUDED.expires_at, created_at=now()
         RETURNING ip, reason, created_at, expires_at`,
        [body.ip, body.reason, a.userId, body.expiresHours ?? null],
      )
    ).rows[0];

    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "OWNER_IP_BLOCKED",
      metadata: { ip: body.ip, reason: body.reason },
    });
    invalidatePhase2RuntimeCache();
    res.status(201).json(camelRow(row));
  }),
);

partCPhase2Router.delete(
  "/owner/security/blocked-ips/:ip",
  wrap(async (req, res) => {
    const a = owner(req);
    const ip = z.string().trim().min(3).max(64).parse(req.params.ip);
    const del = await pool.query("DELETE FROM blocked_ips WHERE ip=$1", [ip]);
    if (!del.rowCount) fail(404, "NOT_FOUND", "Blocked IP not found.");
    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "OWNER_IP_UNBLOCKED",
      metadata: { ip },
    });
    invalidatePhase2RuntimeCache();
    res.json({ ok: true, ip });
  }),
);

partCPhase2Router.post(
  "/owner/security/sessions/revoke",
  wrap(async (req, res) => {
    const a = owner(req);
    const body = z
      .object({
        userId: uuid,
        sessionPrefix: z.string().max(16).optional(),
        reason: reasonSchema,
      })
      .strict()
      .parse(req.body);
    const revoked = (
      await pool.query("SELECT owner_revoke_session($1,$2) n", [
        body.userId,
        body.sessionPrefix ?? null,
      ])
    ).rows[0].n as number;
    await logPlatformSecurityEvent(pool, {
      actorId: a.userId,
      actorRole: a.role,
      action: "OWNER_SESSION_REVOKED",
      metadata: { targetUserId: body.userId, revoked, reason: body.reason },
    });
    res.json({ ok: true, revoked });
  }),
);
