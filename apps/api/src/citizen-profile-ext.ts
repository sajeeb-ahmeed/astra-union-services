import express from "express";
import { z } from "zod";
import { pool, transaction, audit } from "./db.js";
import { camelRow, fail } from "./models.js";
import type { Auth } from "./app.js";

type Req = express.Request & { auth?: Auth };
const wrap =
  (fn: (req: Req, res: express.Response) => Promise<unknown>) =>
  (req: Req, res: express.Response, next: express.NextFunction) => {
    Promise.resolve(fn(req, res)).catch(next);
  };

const scoped = (req: Req, roles?: string[]) => {
  const a = req.auth ?? fail(401, "LOGIN_REQUIRED", "Sign in required.");
  if (!a.tenantId || (roles && !roles.includes(a.role))) {
    fail(403, "ROLE_DENIED", "This action is not available to this role.");
  }
  return a as Auth & { tenantId: string };
};

const uuid = z.string().uuid();
const pageQuery = z
  .object({
    page: z.coerce.number().int().min(1).max(1000).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(10),
  })
  .strict();

async function ensureReachableCitizen(
  db: Pick<typeof pool, "query">,
  a: Auth & { tenantId: string },
  citizenId: string,
) {
  const row = (
    await db.query(
      "SELECT id, tenant_id, user_id FROM citizens WHERE tenant_id=$1 AND id=$2 AND ($3::uuid IS NULL OR user_id=$3)",
      [a.tenantId, citizenId, a.role === "citizen" ? a.userId : null],
    )
  ).rows[0];
  if (!row) fail(404, "NOT_FOUND", "Citizen not found.");
  return row;
}

const educationInput = z
  .object({
    examName: z.string().trim().min(1).max(120),
    boardUniversity: z.string().trim().min(1).max(160),
    passingYear: z
      .string()
      .trim()
      .regex(/^[0-9০-৯]{4}$/, "পাশের সন ৪ সংখ্যার হতে হবে। / Enter a 4-digit passing year."),
    regNo: z.string().trim().max(80).nullable().optional(),
    rollNo: z.string().trim().max(80).nullable().optional(),
    result: z.string().trim().min(1).max(80),
  })
  .strict();

const workInput = z
  .object({
    organizationName: z.string().trim().min(1).max(180),
    designation: z.string().trim().min(1).max(120),
    joiningDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "যোগদানের তারিখ দিন। / Enter a joining date.")
      .refine(
        (v) => Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v,
        "সঠিক তারিখ দিন। / Invalid date.",
      ),
    jobStatus: z.string().trim().min(1).max(80),
  })
  .strict();

const permanentChangeInput = z
  .object({
    divisionCode: z.string().trim().max(30).nullable().optional(),
    districtCode: z.string().trim().max(30).nullable().optional(),
    upazilaCode: z.string().trim().max(30).nullable().optional(),
    thana: z.string().trim().max(120).nullable().optional(),
    postOffice: z.string().trim().max(120).nullable().optional(),
    unionCode: z.string().trim().max(30).nullable().optional(),
    wardCode: z.string().trim().max(30).nullable().optional(),
    addressBn: z.string().trim().min(4).max(500),
  })
  .strict();

export const citizenProfileExtRouter = express.Router();

citizenProfileExtRouter.get(
  "/citizens/:id/educations",
  wrap(async (req, res) => {
    const a = scoped(req, ["citizen", "staff", "admin", "reviewer", "approver"]);
    const citizenId = uuid.parse(req.params.id);
    const q = pageQuery.parse(req.query);
    const data = await transaction(a.tenantId, async (db) => {
      await ensureReachableCitizen(db, a, citizenId);
      const rows = (
        await db.query(
          "SELECT id,exam_name,board_university,passing_year,reg_no,roll_no,result,created_at FROM citizen_educations WHERE tenant_id=$1 AND citizen_id=$2 ORDER BY passing_year DESC, created_at DESC LIMIT $3 OFFSET $4",
          [a.tenantId, citizenId, q.pageSize, (q.page - 1) * q.pageSize],
        )
      ).rows;
      const total = (
        await db.query(
          "SELECT count(*)::int n FROM citizen_educations WHERE tenant_id=$1 AND citizen_id=$2",
          [a.tenantId, citizenId],
        )
      ).rows[0].n;
      return { items: rows.map(camelRow), page: q.page, pageSize: q.pageSize, total };
    });
    res.json(data);
  }),
);

citizenProfileExtRouter.post(
  "/citizens/:id/educations",
  wrap(async (req, res) => {
    const a = scoped(req, ["citizen", "staff", "admin"]);
    const citizenId = uuid.parse(req.params.id);
    const d = educationInput.parse(req.body);
    const created = await transaction(a.tenantId, async (db) => {
      await ensureReachableCitizen(db, a, citizenId);
      const row = (
        await db.query(
          "INSERT INTO citizen_educations(tenant_id,citizen_id,exam_name,board_university,passing_year,reg_no,roll_no,result) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,exam_name,board_university,passing_year,reg_no,roll_no,result,created_at",
          [
            a.tenantId,
            citizenId,
            d.examName,
            d.boardUniversity,
            d.passingYear,
            d.regNo?.trim() || null,
            d.rollNo?.trim() || null,
            d.result,
          ],
        )
      ).rows[0];
      await audit(db, a.tenantId, a.userId, "CITIZEN_EDUCATION_ADDED", row.id, { citizenId });
      return camelRow(row);
    });
    res.status(201).json(created);
  }),
);

citizenProfileExtRouter.patch(
  "/citizens/:id/educations/:eduId",
  wrap(async (req, res) => {
    const a = scoped(req, ["citizen", "staff", "admin"]);
    const citizenId = uuid.parse(req.params.id);
    const eduId = uuid.parse(req.params.eduId);
    const d = educationInput.parse(req.body);
    const updated = await transaction(a.tenantId, async (db) => {
      await ensureReachableCitizen(db, a, citizenId);
      const row = (
        await db.query(
          "UPDATE citizen_educations SET exam_name=$4,board_university=$5,passing_year=$6,reg_no=$7,roll_no=$8,result=$9 WHERE tenant_id=$1 AND citizen_id=$2 AND id=$3 RETURNING id,exam_name,board_university,passing_year,reg_no,roll_no,result,created_at",
          [
            a.tenantId,
            citizenId,
            eduId,
            d.examName,
            d.boardUniversity,
            d.passingYear,
            d.regNo?.trim() || null,
            d.rollNo?.trim() || null,
            d.result,
          ],
        )
      ).rows[0];
      if (!row) fail(404, "NOT_FOUND", "Education record not found.");
      return camelRow(row);
    });
    res.json(updated);
  }),
);

citizenProfileExtRouter.delete(
  "/citizens/:id/educations/:eduId",
  wrap(async (req, res) => {
    const a = scoped(req, ["citizen", "staff", "admin"]);
    const citizenId = uuid.parse(req.params.id);
    const eduId = uuid.parse(req.params.eduId);
    await transaction(a.tenantId, async (db) => {
      await ensureReachableCitizen(db, a, citizenId);
      const count = (
        await db.query(
          "DELETE FROM citizen_educations WHERE tenant_id=$1 AND citizen_id=$2 AND id=$3",
          [a.tenantId, citizenId, eduId],
        )
      ).rowCount;
      if (!count) fail(404, "NOT_FOUND", "Education record not found.");
    });
    res.json({ ok: true });
  }),
);

citizenProfileExtRouter.get(
  "/citizens/:id/work-history",
  wrap(async (req, res) => {
    const a = scoped(req, ["citizen", "staff", "admin", "reviewer", "approver"]);
    const citizenId = uuid.parse(req.params.id);
    const q = pageQuery.parse(req.query);
    const data = await transaction(a.tenantId, async (db) => {
      await ensureReachableCitizen(db, a, citizenId);
      const rows = (
        await db.query(
          "SELECT id,organization_name,designation,joining_date::text AS joining_date,job_status,created_at FROM citizen_work_histories WHERE tenant_id=$1 AND citizen_id=$2 ORDER BY joining_date DESC, created_at DESC LIMIT $3 OFFSET $4",
          [a.tenantId, citizenId, q.pageSize, (q.page - 1) * q.pageSize],
        )
      ).rows;
      const total = (
        await db.query(
          "SELECT count(*)::int n FROM citizen_work_histories WHERE tenant_id=$1 AND citizen_id=$2",
          [a.tenantId, citizenId],
        )
      ).rows[0].n;
      return { items: rows.map(camelRow), page: q.page, pageSize: q.pageSize, total };
    });
    res.json(data);
  }),
);

citizenProfileExtRouter.post(
  "/citizens/:id/work-history",
  wrap(async (req, res) => {
    const a = scoped(req, ["citizen", "staff", "admin"]);
    const citizenId = uuid.parse(req.params.id);
    const d = workInput.parse(req.body);
    const created = await transaction(a.tenantId, async (db) => {
      await ensureReachableCitizen(db, a, citizenId);
      const row = (
        await db.query(
          "INSERT INTO citizen_work_histories(tenant_id,citizen_id,organization_name,designation,joining_date,job_status) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,organization_name,designation,joining_date::text AS joining_date,job_status,created_at",
          [a.tenantId, citizenId, d.organizationName, d.designation, d.joiningDate, d.jobStatus],
        )
      ).rows[0];
      await audit(db, a.tenantId, a.userId, "CITIZEN_WORK_ADDED", row.id, { citizenId });
      return camelRow(row);
    });
    res.status(201).json(created);
  }),
);

citizenProfileExtRouter.patch(
  "/citizens/:id/work-history/:workId",
  wrap(async (req, res) => {
    const a = scoped(req, ["citizen", "staff", "admin"]);
    const citizenId = uuid.parse(req.params.id);
    const workId = uuid.parse(req.params.workId);
    const d = workInput.parse(req.body);
    const updated = await transaction(a.tenantId, async (db) => {
      await ensureReachableCitizen(db, a, citizenId);
      const row = (
        await db.query(
          "UPDATE citizen_work_histories SET organization_name=$4,designation=$5,joining_date=$6,job_status=$7 WHERE tenant_id=$1 AND citizen_id=$2 AND id=$3 RETURNING id,organization_name,designation,joining_date::text AS joining_date,job_status,created_at",
          [
            a.tenantId,
            citizenId,
            workId,
            d.organizationName,
            d.designation,
            d.joiningDate,
            d.jobStatus,
          ],
        )
      ).rows[0];
      if (!row) fail(404, "NOT_FOUND", "Work history record not found.");
      return camelRow(row);
    });
    res.json(updated);
  }),
);

citizenProfileExtRouter.delete(
  "/citizens/:id/work-history/:workId",
  wrap(async (req, res) => {
    const a = scoped(req, ["citizen", "staff", "admin"]);
    const citizenId = uuid.parse(req.params.id);
    const workId = uuid.parse(req.params.workId);
    await transaction(a.tenantId, async (db) => {
      await ensureReachableCitizen(db, a, citizenId);
      const count = (
        await db.query(
          "DELETE FROM citizen_work_histories WHERE tenant_id=$1 AND citizen_id=$2 AND id=$3",
          [a.tenantId, citizenId, workId],
        )
      ).rowCount;
      if (!count) fail(404, "NOT_FOUND", "Work history record not found.");
    });
    res.json({ ok: true });
  }),
);

citizenProfileExtRouter.get(
  "/citizens/:id/permanent-address-requests",
  wrap(async (req, res) => {
    const a = scoped(req, ["citizen", "staff", "admin", "reviewer", "approver"]);
    const citizenId = uuid.parse(req.params.id);
    const q = pageQuery.parse(req.query);
    const data = await transaction(a.tenantId, async (db) => {
      await ensureReachableCitizen(db, a, citizenId);
      const rows = (
        await db.query(
          "SELECT id,division_code,district_code,upazila_code,thana,post_office,union_code,ward_code,address_bn,status,decision_note,created_at,decided_at FROM permanent_address_change_requests WHERE tenant_id=$1 AND citizen_id=$2 ORDER BY created_at DESC LIMIT $3 OFFSET $4",
          [a.tenantId, citizenId, q.pageSize, (q.page - 1) * q.pageSize],
        )
      ).rows;
      const total = (
        await db.query(
          "SELECT count(*)::int n FROM permanent_address_change_requests WHERE tenant_id=$1 AND citizen_id=$2",
          [a.tenantId, citizenId],
        )
      ).rows[0].n;
      return { items: rows.map(camelRow), page: q.page, pageSize: q.pageSize, total };
    });
    res.json(data);
  }),
);

citizenProfileExtRouter.post(
  "/citizens/:id/permanent-address-requests",
  wrap(async (req, res) => {
    const a = scoped(req, ["citizen", "staff", "admin"]);
    const citizenId = uuid.parse(req.params.id);
    const d = permanentChangeInput.parse(req.body);
    const created = await transaction(a.tenantId, async (db) => {
      await ensureReachableCitizen(db, a, citizenId);
      const row = (
        await db.query(
          "INSERT INTO permanent_address_change_requests(tenant_id,citizen_id,user_id,division_code,district_code,upazila_code,thana,post_office,union_code,ward_code,address_bn) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id,division_code,district_code,upazila_code,thana,post_office,union_code,ward_code,address_bn,status,created_at",
          [
            a.tenantId,
            citizenId,
            a.userId,
            d.divisionCode?.trim() || null,
            d.districtCode?.trim() || null,
            d.upazilaCode?.trim() || null,
            d.thana?.trim() || null,
            d.postOffice?.trim() || null,
            d.unionCode?.trim() || null,
            d.wardCode?.trim() || null,
            d.addressBn,
          ],
        )
      ).rows[0];
      await audit(db, a.tenantId, a.userId, "PERMANENT_ADDRESS_CHANGE_REQUESTED", row.id, {
        citizenId,
      });
      return camelRow(row);
    });
    res.status(201).json(created);
  }),
);
