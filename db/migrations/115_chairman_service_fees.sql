-- R30 live-QA bugfix (FEE MODEL, Md's decision 2026-12-08): the chairman's
-- per-service fee store.
--
-- Two separate fee sources with two separate owners:
--   * service / licence fee — the CHAIRMAN of that union sets it, per
--     service per union, from the chairman's profile (new API in
--     apps/api/src/chairman-fees.ts; audit action CHAIRMAN_SERVICE_FEE_SET).
--   * system fee — the OWNER sets one value for the system from the owner
--     dashboard (platform_settings certificate_fee_{bn,en}_minor).
-- Total payable = chairman's service fee + owner's system fee.
--
-- This table is the chairman's source. It deliberately does NOT repurpose
-- service_fee_schedules: that table is owner-managed (the superseded
-- per-service schedule model — "৳10 for all 47") and is kept for owner
-- history only; the citizen path never reads it again.
--
-- Resolution order (apps/api/src/fee-resolver.ts): chairman_service_fees
-- first; if the chairman has not set a fee for a service, the latest
-- VERIFIED service_order_policies row is used ONLY as a migration bridge
-- (Belabo's current ৳0 / 3-day policy lives there); if neither exists the
-- fee is NOT_PUBLISHED — never a hardcoded fallback number.
-- fee_minor is the fee for ONE certificate of this service, in minor units
-- (poisha), language-independent; the owner's per-language system fee is
-- added on top per language choice. fee_minor = 0 is a real published
-- value (a chairman-set free service) and is distinct from "no row".
-- charter_days is the chairman-published processing time for the service;
-- NULL means the chairman has not published a time (never invented).
--
-- RLS follows the tenant-table pattern of migration 011
-- (service_order_policies): FORCE RLS + tenant_scope policy, app role
-- gets SELECT/INSERT/UPDATE (no immutable trigger — a chairman re-sets
-- the fee by upserting the same (tenant_id, service_no) row; every set
-- is written to audit_events by the API).

CREATE TABLE IF NOT EXISTS chairman_service_fees (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  service_no integer NOT NULL CHECK (service_no BETWEEN 1 AND 47),
  fee_minor bigint NOT NULL CHECK (fee_minor >= 0),
  charter_days integer CHECK (charter_days IS NULL OR charter_days > 0),
  updated_by uuid REFERENCES platform_users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, service_no)
);

ALTER TABLE chairman_service_fees ENABLE ROW LEVEL SECURITY;
ALTER TABLE chairman_service_fees FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_scope ON chairman_service_fees;
CREATE POLICY tenant_scope ON chairman_service_fees
  USING (tenant_id = nullif(current_setting('astra.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('astra.tenant_id', true), '')::uuid);
REVOKE ALL ON chairman_service_fees FROM PUBLIC, astra_app;
GRANT SELECT, INSERT, UPDATE ON chairman_service_fees TO astra_app;

-- BUG-3 (HIGH 3): delete the WRONG office_hours seed fact from migration
-- 113. It claimed Union AND municipality (পৌরসভা) offices are open
-- Sun–Thu 9:00–5:00 — that was never published for Belabo (or any Union
-- Parishad on this platform), and the AI quoted it verbatim to citizens.
-- The real Belabo office hours are UNKNOWN: do NOT re-seed invented
-- hours here. OWNER STEP: the owner publishes the real hours via the
-- owner AI-verified-facts UI (POST /owner/ai-verified-facts, topic
-- office_hours) once the office confirms them; until then the AI says
-- it does not know the hours instead of inventing them.
DELETE FROM ai_verified_facts WHERE topic = 'office_hours';

-- BUG-3 review of the other 5 migration-113 facts against the new fee
-- model (kept as seeded — no contradiction found):
--   * office_address: points at the /offices directory; no hours/fee claim.
--   * support_hotline: channels come from platform settings; no fee claim.
--   * fee_note: fees come from the live billing calculator, per language —
--     still true under service fee + system fee (both legs are live data).
--   * verify_method: QR / 14-digit number — unchanged by the fee model.
--   * free_vs_fee_status: fees apply unless a notice/schedule marks a
--     service free, and a notice/schedule conflict is disclosed — still
--     true; the fee-conflict detector (ai-harin-guards.ts) discloses it.
-- No row is changed for these five.
