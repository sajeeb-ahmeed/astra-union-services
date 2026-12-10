import express from "express";
import { z } from "zod";
import type { Auth } from "./app.js";
import { ApiError, fail } from "./models.js";
import { checkPassword } from "./security.js";
import { accountActionLimiter, accountTransaction } from "./account-security.js";
import { securityAudit } from "./security-audit.js";
import {
  identifierDigest,
  identifierHint,
  identifierKinds,
  identifiersAvailable,
  normalizeIdentifier,
  type IdentifierKind,
} from "./identifiers.js";
import { consumeSignupOtp, sendMobileOtpChallenge, verifyMobileOtpCodeOrFail } from "./otp.js";

type Request = express.Request & { auth?: Auth };
const wrap =
  (fn: (req: Request, res: express.Response) => Promise<unknown>) =>
  (req: Request, res: express.Response, next: express.NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);
const kindParam = z.enum(["mobile", "nid", "birth_reg"]);
const passwordInput = z.string().min(1).max(200);
function requireAvailable() {
  if (!identifiersAvailable())
    fail(
      503,
      "IDENTIFIERS_UNAVAILABLE",
      "Sign-in with mobile, NID or birth registration is not configured on this server.",
    );
}

/** Phase 2b: an account holder manages their own extra sign-in identifiers (current password required). */
export const identifierRouter = express.Router();
identifierRouter.get(
  "/account/identifiers",
  wrap(async (req, res) => {
    const actor = req.auth!;
    const rows = await accountTransaction(actor, async (db) =>
      (
        await db.query(
          "SELECT kind,hint,created_at,verified_at FROM account_identifiers WHERE user_id=$1 ORDER BY kind",
          [actor.userId],
        )
      ).rows,
    );
    res.json({
      available: identifiersAvailable(),
      email: actor.email,
      items: identifierKinds.map((kind) => {
        const row = rows.find((r: any) => r.kind === kind);
        return {
          kind,
          set: !!row,
          hint: row?.hint ?? null,
          setAt: row?.created_at ?? null,
          // S-001: only a verified mobile signs in. NID / birth
          // registration carry no verification state (verified null).
          verified: kind === "mobile" ? !!row?.verified_at : null,
          verifiedAt: row?.verified_at ?? null,
        };
      }),
    });
  }),
);
identifierRouter.put(
  "/account/identifiers/:kind",
  accountActionLimiter,
  wrap(async (req, res) => {
    requireAvailable();
    const kind = kindParam.parse(req.params.kind) as IdentifierKind;
    const input = z
      .object({
        value: z.string().min(1).max(40),
        currentPassword: passwordInput,
        // S-001: changing the mobile needs a code proven for the NEW number
        // (POST /auth/otp/signup + /auth/otp/verify first). A password alone
        // never binds a mobile — otherwise anyone holding a session could
        // squat someone else's number as their sign-in identifier.
        otpToken: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .optional(),
      })
      .strict()
      .parse(req.body);
    const normalized = normalizeIdentifier(kind, input.value);
    if (!normalized)
      fail(422, "IDENTIFIER_INVALID", {
        mobile: "Enter an 11-digit Bangladeshi mobile number starting with 01.",
        nid: "Enter a 10, 13 or 17 digit NID number.",
        birth_reg: "Enter a 17-digit birth registration number.",
      }[kind]);
    const actor = req.auth!;
    const hint = identifierHint(kind, normalized);
    await accountTransaction(actor, async (db, user) => {
      if (!checkPassword(input.currentPassword, user.password_hash))
        fail(422, "PASSWORD_MISMATCH", "Current password is incorrect.");
      if (kind === "mobile" && !input.otpToken)
        fail(
          422,
          "OTP_REQUIRED",
          "Verify this mobile number with a fresh code before adding it. / এই মোবাইল নম্বরটি যোগ করার আগে একটি নতুন কোড দিয়ে যাচাই করুন।",
        );
      if (kind === "mobile") {
        // The duplicate check runs BEFORE the code is consumed, so a taken
        // number never spends the caller's fresh code.
        if (
          (
            await db.query(
              "SELECT 1 FROM account_identifiers WHERE kind='mobile' AND digest=$1 AND user_id<>$2",
              [identifierDigest(kind, normalized), actor.userId],
            )
          ).rowCount
        )
          fail(409, "IDENTIFIER_TAKEN", "This number is already used by another account.");
        await consumeSignupOtp(db, input.otpToken!, normalized);
      }
      try {
        await db.query("SAVEPOINT identifier");
        await db.query(
          kind === "mobile"
            ? `INSERT INTO account_identifiers(user_id,kind,digest,hint,self_declared,verified_at) VALUES($1,$2,$3,$4,false,clock_timestamp())
               ON CONFLICT (user_id,kind) DO UPDATE SET digest=excluded.digest,hint=excluded.hint,self_declared=false,verified_at=clock_timestamp(),created_at=clock_timestamp()`
            : `INSERT INTO account_identifiers(user_id,kind,digest,hint) VALUES($1,$2,$3,$4)
               ON CONFLICT (user_id,kind) DO UPDATE SET digest=excluded.digest,hint=excluded.hint,created_at=clock_timestamp()`,
          [actor.userId, kind, identifierDigest(kind, normalized), hint],
        );
      } catch (error: any) {
        if (error?.code !== "23505") throw error;
        await db.query("ROLLBACK TO SAVEPOINT identifier");
        fail(409, "IDENTIFIER_TAKEN", "This number is already used by another account.");
      }
      await securityAudit(db, actor.userId, "SIGN_IN_IDENTIFIER_SET");
    });
    res.json({ kind, set: true, hint, verified: kind === "mobile" ? true : null });
  }),
);
identifierRouter.delete(
  "/account/identifiers/:kind",
  accountActionLimiter,
  wrap(async (req, res) => {
    const kind = kindParam.parse(req.params.kind);
    const input = z.object({ currentPassword: passwordInput }).strict().parse(req.body ?? {});
    const actor = req.auth!;
    const removed = await accountTransaction(actor, async (db, user) => {
      if (!checkPassword(input.currentPassword, user.password_hash))
        fail(422, "PASSWORD_MISMATCH", "Current password is incorrect.");
      const result = await db.query(
        "DELETE FROM account_identifiers WHERE user_id=$1 AND kind=$2",
        [actor.userId, kind],
      );
      if (result.rowCount) await securityAudit(db, actor.userId, "SIGN_IN_IDENTIFIER_REMOVED");
      return result.rowCount ?? 0;
    });
    if (!removed) throw new ApiError(404, "NOT_FOUND", "This identifier is not set.");
    res.json({ kind, set: false });
  }),
);

/**
 * R36 mobile verify-and-save for every signed-in role (owner, chairman/
 * approver, citizen, staff): one authenticated flow that sends a code,
 * verifies it, and saves the number to the login-lookup field
 * (account_identifiers kind='mobile', verified) — plus the profile
 * mirrors (platform_users.phone and, for a citizen, citizens.contact_mobile)
 * so profile and login can never disagree. The existing fragmented
 * signup-OTP + PUT /account/identifiers/mobile path is unchanged.
 */
identifierRouter.post(
  "/account/mobile/send-code",
  accountActionLimiter,
  wrap(async (req, res) => {
    requireAvailable();
    const input = z
      .object({
        mobile: z.string().min(1).max(40),
        previousChallengeToken: z.string().regex(/^[a-f0-9]{64}$/).optional(),
      })
      .strict()
      .parse(req.body);
    const mobile = normalizeIdentifier("mobile", input.mobile);
    if (!mobile)
      fail(422, "IDENTIFIER_INVALID", "Enter an 11-digit Bangladeshi mobile number starting with 01.");
    const issued = await sendMobileOtpChallenge(mobile, {
      previousChallengeToken: input.previousChallengeToken,
    });
    res.status(202).json({ ...issued, hint: identifierHint("mobile", mobile) });
  }),
);

identifierRouter.post(
  "/account/mobile/verify-and-save",
  accountActionLimiter,
  wrap(async (req, res) => {
    requireAvailable();
    const input = z
      .object({
        mobile: z.string().min(1).max(40),
        challengeToken: z.string().regex(/^[a-f0-9]{64}$/),
        code: z.string().regex(/^\d{6}$/),
        // Optional: when supplied it must match (same rule as
        // PUT /account/identifiers/:kind); session + fresh OTP is the
        // baseline proof for this flow.
        currentPassword: passwordInput.optional(),
      })
      .strict()
      .parse(req.body);
    const mobile = normalizeIdentifier("mobile", input.mobile);
    if (!mobile)
      fail(422, "IDENTIFIER_INVALID", "Enter an 11-digit Bangladeshi mobile number starting with 01.");
    const actor = req.auth!;
    const hint = identifierHint("mobile", mobile);
    // Duplicate check before spending the code.
    const taken = await accountTransaction(actor, async (db, user) => {
      if (input.currentPassword && !checkPassword(input.currentPassword, user.password_hash))
        fail(422, "PASSWORD_MISMATCH", "Current password is incorrect.");
      return (
        await db.query(
          "SELECT 1 FROM account_identifiers WHERE kind='mobile' AND digest=$1 AND user_id<>$2",
          [identifierDigest("mobile", mobile), actor.userId],
        )
      ).rowCount;
    });
    if (taken) fail(409, "IDENTIFIER_TAKEN", "This number is already used by another account.");
    await verifyMobileOtpCodeOrFail(input.challengeToken, input.code, mobile);
    await accountTransaction(actor, async (db) => {
      // Consume the verified challenge inside the save transaction:
      // one code saves one number, exactly once.
      await consumeSignupOtp(db, input.challengeToken, mobile);
      try {
        await db.query("SAVEPOINT mobile_save");
        await db.query(
          `INSERT INTO account_identifiers(user_id,kind,digest,hint,self_declared,verified_at)
           VALUES($1,'mobile',$2,$3,false,clock_timestamp())
           ON CONFLICT (user_id,kind) DO UPDATE
             SET digest=excluded.digest,hint=excluded.hint,self_declared=false,
                 verified_at=clock_timestamp(),created_at=clock_timestamp()`,
          [actor.userId, identifierDigest("mobile", mobile), hint],
        );
      } catch (error: any) {
        if (error?.code !== "23505") throw error;
        await db.query("ROLLBACK TO SAVEPOINT mobile_save");
        fail(409, "IDENTIFIER_TAKEN", "This number is already used by another account.");
      }
      await db.query("UPDATE platform_users SET phone=$2 WHERE id=$1", [actor.userId, mobile]);
      if (actor.tenantId) {
        await db.query("SELECT set_config('astra.tenant_id',$1,true)", [actor.tenantId]);
        await db.query(
          "UPDATE citizens SET contact_mobile=$3, no_mobile=false WHERE tenant_id=$1 AND user_id=$2",
          [actor.tenantId, actor.userId, mobile],
        );
      }
      await securityAudit(db, actor.userId, "SIGN_IN_IDENTIFIER_SET");
    });
    res.json({ kind: "mobile", set: true, verified: true, hint, mobileMasked: hint });
  }),
);
