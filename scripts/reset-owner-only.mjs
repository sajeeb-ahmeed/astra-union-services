#!/usr/bin/env node
// DigitalUnion fresh-start reset (Md decision 2026-12-10).
// Keeps ONLY the owner account + service schemas/catalog + geo + system/AI
// settings + certificate formats/templates. Wipes every other user, office,
// application, certificate, wallet, coupon, notice, ticket, AI conversation
// and audit row. Existing production data was all testing (Md confirmed).
//
// Safety: dry-run by default. Real run requires ALL of:
//   --execute --confirm-owner-only-reset --backup-verified <path-to-backup>
// Run as DB owner/admin (DATABASE_ADMIN_URL or DATABASE_URL) because tenant
// tables have FORCE RLS and append-only triggers (TRUNCATE avoids row triggers).
//
// Production is single-role: the connecting role owns every table but is
// neither superuser nor BYPASSRLS, and platform_users has FORCE RLS
// (migration 083) with no DELETE policy -- a plain SELECT sees 0 users and
// a plain DELETE removes 0 users. So: reads set astra.identity_lookup=on
// (the policy's lookup flag), and inside ONE transaction the script, as
// table owner, temporarily NO FORCEs row security on every forced table it
// touches, does the work, restores FORCE on exactly those tables, then
// commits. Any failure rolls the whole transaction back, DDL included, so
// FORCE RLS can never be left off. Dry-run does the same NO FORCE inside a
// transaction it always rolls back, so reported counts are true counts.
import pg from "pg";
import { existsSync, statSync } from "node:fs";

const WIPE = `account_identifiers account_mfa account_security_events ai_interaction_audit_logs ai_provider_alerts ai_support_messages ai_support_sessions ai_user_memory application_apply_payments application_creation_keys application_events application_order_snapshots application_payload_versions application_refunds applications approval_authorizations attachment_scan_events attachment_scanner_heartbeats attachments audit_events certificate_fees certificate_revocation_requests certificate_template_changes certificates chairman_service_fees citizen_artifact_deletions citizen_documents citizen_educations citizen_work_histories citizens coupon_codes coupon_redemptions credit_ledger email_verification_tokens gateway_payment_confirmations gateway_payment_events gateway_payment_intents gateway_payment_receipts gateway_payment_reconciliations gateway_token_cache helpdesk_tickets invoices mfa_login_challenges notices notification_deliveries notification_receipts office_account_requests office_certificate_asset_changes office_certificate_assets office_inclusion_requests office_payment_merchants order_gateway_events order_gateway_payments order_gateway_reconciliations order_gateway_refunds otp_challenges outbox_events owner_union_credit_override_changes owner_union_credit_overrides owner_union_fee_override_changes owner_union_fee_overrides password_recovery_tokens payment_events payment_orders permanent_address_change_requests platform_backup_events platform_coupon_changes platform_coupon_redemptions platform_coupons platform_fee_code_redemptions platform_fee_codes platform_notice_changes platform_notices platform_registration_demand platform_security_events platform_setting_changes point_ledger point_wallet_topups point_wallets point_withdrawal_requests print_requests rate_limit_buckets recharge_requests renewal_links service_fee_schedule_changes service_order_policies sessions staff_memberships subscription_allowance_consumptions subscription_plan_changes subscriptions_interest support_requests tenant_service_configuration tenant_subscriptions tenant_union_payout_accounts tenant_wallets tenants union_chairman_uploads`.split(" ");
const KEEP = `schema_migrations platform_users service_catalog service_versions account_types geo_divisions geo_districts geo_upazilas geo_unions geo_wards geo_dataset_metadata platform_settings platform_runtime_settings service_global_controls service_fee_schedules service_credit_prices service_point_prices subscription_plans platform_notification_controls platform_notification_templates ai_provider_slots ai_verified_facts certificate_formats certificate_format_versions certificate_format_assignments certificate_templates witness_certificate_types guide_videos recharge_banks blocked_ips`.split(" ");

const args = process.argv.slice(2);
const execute = args.includes("--execute");
const confirmed = args.includes("--confirm-owner-only-reset");
const backupIdx = args.indexOf("--backup-verified");
const backupPath = backupIdx >= 0 ? args[backupIdx + 1] : null;
const url = process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL;
if (!url) { console.error("DATABASE_ADMIN_URL or DATABASE_URL required"); process.exit(2); }
if (execute && (!confirmed || !backupPath || !existsSync(backupPath) || statSync(backupPath).size === 0)) {
  console.error("Refusing: real run needs --confirm-owner-only-reset and --backup-verified <non-empty backup file>. Take backup first: npm run db:backup:offsite (verify sha256 + test-restore).");
  process.exit(2);
}
const client = new pg.Client({ connectionString: url });
await client.connect();
let inTxn = false;
try {
  // platform_users read policy (migration 083) admits this lookup flag.
  await client.query("SELECT set_config('astra.identity_lookup', 'on', false)");
  const existing = new Set((await client.query("SELECT tablename FROM pg_tables WHERE schemaname='public'")).rows.map(r => r.tablename));
  const wipe = WIPE.filter(t => existing.has(t));
  const keep = KEEP.filter(t => existing.has(t));
  const touched = [...new Set([...keep, ...wipe])];
  // Tables where FORCE RLS would hide rows from / block writes by this
  // non-BYPASSRLS role. Only the table owner may NO FORCE them.
  const forced = (await client.query(
    `SELECT c.relname AS name, pg_get_userbyid(c.relowner) AS owner, current_user AS me
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relforcerowsecurity
        AND c.relname = ANY($1)`, [touched])).rows;
  const notOwned = forced.filter(r => r.owner !== r.me);
  if (notOwned.length) {
    console.error(`Refusing: FORCE RLS tables not owned by ${forced[0].me}, cannot NO FORCE safely: ${notOwned.map(r => `${r.name} (owner ${r.owner})`).join(", ")}. Run as the table-owning DB role.`);
    process.exit(3);
  }
  const forcedNames = forced.map(r => r.name);

  await client.query("BEGIN"); inTxn = true;
  for (const t of forcedNames) await client.query(`ALTER TABLE "${t}" NO FORCE ROW LEVEL SECURITY`);

  const counts = {};
  for (const t of touched) counts[t] = Number((await client.query(`SELECT count(*)::bigint c FROM "${t}"`)).rows[0].c);
  const owners = (await client.query("SELECT id,email FROM platform_users WHERE platform_role='owner'")).rows;
  console.log(JSON.stringify({ mode: execute ? "EXECUTE" : "DRY-RUN", owners: owners.map(o => o.email), totalUsers: counts.platform_users, keep: Object.fromEntries(keep.map(t => [t, counts[t]])), wipe: Object.fromEntries(wipe.map(t => [t, counts[t]])), wipeTotal: wipe.reduce((s, t) => s + counts[t], 0) }, null, 2));
  if (owners.length !== 1) {
    await client.query("ROLLBACK"); inTxn = false;
    console.error(`Refusing: expected exactly 1 owner, found ${owners.length}`);
    process.exit(3);
  }
  if (!execute) {
    await client.query("ROLLBACK"); inTxn = false;
    console.log("Dry-run only. Nothing deleted.");
    process.exit(0);
  }
  const ownerId = owners[0].id;
  // Reassign every keep-table FK column referencing platform_users
  // (created_by/updated_by/assigned_by/blocked_by/...) to the owner so
  // deleting the other users cannot fail on a foreign key.
  const fkCols = (await client.query(
    `SELECT DISTINCT src.relname AS table_name, att.attname AS column_name
       FROM pg_constraint con
       JOIN pg_class src ON src.oid = con.conrelid
       JOIN pg_class dst ON dst.oid = con.confrelid
       JOIN pg_namespace n ON n.oid = src.relnamespace
       JOIN pg_attribute att ON att.attrelid = src.oid AND att.attnum = ANY(con.conkey)
      WHERE con.contype = 'f' AND n.nspname = 'public' AND dst.relname = 'platform_users'
        AND src.relname = ANY($1)`, [keep])).rows;
  for (const { table_name, column_name } of fkCols) {
    if (table_name === "platform_users") continue;
    await client.query(`UPDATE "${table_name}" SET "${column_name}"=$1 WHERE "${column_name}" IS DISTINCT FROM $1`, [ownerId]);
  }
  if (wipe.length) await client.query(`TRUNCATE ${wipe.map(t => `"${t}"`).join(", ")}`);
  const deleted = await client.query("DELETE FROM platform_users WHERE platform_role IS DISTINCT FROM 'owner'");
  const after = {};
  for (const t of touched) after[t] = Number((await client.query(`SELECT count(*)::bigint c FROM "${t}"`)).rows[0].c);
  const ownersAfter = Number((await client.query("SELECT count(*)::bigint c FROM platform_users WHERE platform_role='owner'")).rows[0].c);
  if (ownersAfter !== 1 || after.platform_users !== 1 || wipe.some(t => after[t] !== 0)) {
    await client.query("ROLLBACK"); inTxn = false;
    console.error("Verification failed, rolled back", { ownersAfter, totalUsersAfter: after.platform_users });
    process.exit(4);
  }
  // Restore FORCE RLS on exactly the tables we NO FORCEd, before commit.
  for (const t of forcedNames) await client.query(`ALTER TABLE "${t}" FORCE ROW LEVEL SECURITY`);
  const stillOff = Number((await client.query(
    `SELECT count(*)::bigint c FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = ANY($1) AND NOT c.relforcerowsecurity`, [forcedNames])).rows[0].c);
  if (stillOff !== 0) {
    await client.query("ROLLBACK"); inTxn = false;
    console.error("Verification failed: FORCE RLS not restored, rolled back", { stillOff });
    process.exit(4);
  }
  await client.query("COMMIT"); inTxn = false;
  console.log(JSON.stringify({ done: true, ownersAfter, totalUsersAfter: after.platform_users, usersDeleted: deleted.rowCount, forceRlsRestored: forcedNames.length, keepAfter: Object.fromEntries(keep.map(t => [t, after[t]])) }, null, 2));
} catch (err) {
  if (inTxn) { try { await client.query("ROLLBACK"); } catch {} }
  console.error("Reset failed, rolled back:", err.message);
  process.exit(1);
} finally { await client.end(); }
