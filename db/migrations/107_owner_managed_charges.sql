-- Add-on 3 (Md's fee decision, 3 Dec 2026): both charges stay — the office
-- credit charge (billing.ts) and the citizen platform fee (platform-fee.ts) —
-- and both are 100% owner-managed from the owner dashboard: global on/off,
-- global amount, per-union override (custom amount or off) and distinct,
-- owner-editable citizen-facing labels. Global on/off, the office default
-- credit price and the four labels live in platform_settings (no schema
-- change needed); this migration adds the per-union controls.
DO $$ BEGIN
 IF current_user = 'astra_app' OR pg_has_role('astra_app', current_user, 'MEMBER') THEN
  RAISE EXCEPTION 'The application role must not be or inherit the migration owner';
 END IF;
END $$;

-- A union can have the platform fee switched off entirely.
ALTER TABLE owner_union_fee_overrides
  ADD COLUMN platform_enabled boolean NOT NULL DEFAULT true;
ALTER TABLE owner_union_fee_override_changes
  ADD COLUMN platform_enabled boolean;

ALTER TABLE application_apply_payments DROP CONSTRAINT application_apply_payments_fee_source_check;
ALTER TABLE application_apply_payments ADD CONSTRAINT application_apply_payments_fee_source_check
  CHECK (fee_source IS NULL OR fee_source IN ('union_override', 'service_schedule', 'global', 'global_default', 'disabled'));

-- Office credit charge per union: a custom credit price, or off (enabled=false).
CREATE TABLE owner_union_credit_overrides (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id),
  enabled boolean NOT NULL DEFAULT true,
  price_credits integer CHECK (price_credits IS NULL OR price_credits BETWEEN 0 AND 100000),
  updated_by uuid NOT NULL REFERENCES platform_users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON owner_union_credit_overrides FROM PUBLIC, astra_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON owner_union_credit_overrides TO astra_app;

CREATE TABLE owner_union_credit_override_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  enabled boolean,
  price_credits integer,
  removed boolean NOT NULL DEFAULT false,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 500),
  changed_by uuid NOT NULL REFERENCES platform_users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER owner_union_credit_override_changes_immutable BEFORE UPDATE OR DELETE ON owner_union_credit_override_changes
  FOR EACH ROW EXECUTE FUNCTION immutable_record();
REVOKE ALL ON owner_union_credit_override_changes FROM PUBLIC, astra_app;
GRANT SELECT, INSERT ON owner_union_credit_override_changes TO astra_app;
