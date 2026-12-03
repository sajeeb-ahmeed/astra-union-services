-- Part B (Md, 3 Dec 2026): one owner-controlled platform fee.
--
-- The citizen pays the DigitalUnion platform fee at submit, per certificate
-- language (Bangla, English, or both = two). The owner sets it from the
-- OWNER account only:
--   1. union override  (owner_union_fee_overrides, this migration)
--   2. per-service fee (service_fee_schedules, migration 097)
--   3. global default  (platform_settings certificate_fee_{bn,en}_minor;
--                        15 BDT per language when the owner has not set one)
-- and a coupon (discount) or subscription code (free use) the owner issues
-- (platform_fee_codes, this migration) then reduces that amount.
-- Union statutory/office fees (service_order_policies) stay separate lines.
DO $$ BEGIN
 IF current_user = 'astra_app' OR pg_has_role('astra_app', current_user, 'MEMBER') THEN
  RAISE EXCEPTION 'The application role must not be or inherit the migration owner';
 END IF;
END $$;

-- 1. Owner's per-union platform fee override. Not secret (it is shown to
-- citizens), owner-written; offices read only their own row inside their
-- tenant transaction, so no RLS is needed beyond the grants.
CREATE TABLE owner_union_fee_overrides (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id),
  fee_bn_minor bigint NOT NULL CHECK (fee_bn_minor BETWEEN 0 AND 10000000),
  fee_en_minor bigint NOT NULL CHECK (fee_en_minor BETWEEN 0 AND 10000000),
  updated_by uuid NOT NULL REFERENCES platform_users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON owner_union_fee_overrides FROM PUBLIC, astra_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON owner_union_fee_overrides TO astra_app;

CREATE TABLE owner_union_fee_override_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  -- NULL fees = the override was removed (the union falls back to the default).
  fee_bn_minor bigint CHECK (fee_bn_minor IS NULL OR fee_bn_minor BETWEEN 0 AND 10000000),
  fee_en_minor bigint CHECK (fee_en_minor IS NULL OR fee_en_minor BETWEEN 0 AND 10000000),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 500),
  changed_by uuid NOT NULL REFERENCES platform_users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX owner_union_fee_override_changes_idx ON owner_union_fee_override_changes(tenant_id, created_at DESC);
CREATE TRIGGER owner_union_fee_override_changes_immutable BEFORE UPDATE OR DELETE ON owner_union_fee_override_changes
  FOR EACH ROW EXECUTE FUNCTION immutable_record();
REVOKE ALL ON owner_union_fee_override_changes FROM PUBLIC, astra_app;
GRANT SELECT, INSERT ON owner_union_fee_override_changes TO astra_app;

-- 2. Owner-issued codes for the citizen's platform fee.
--    COUPON       : percent / fixed taka off, or FREE.
--    SUBSCRIPTION : always free use (discount_kind = 'free'), typically with an
--                   end date and a use cap, optionally for one union.
CREATE TABLE platform_fee_codes (
  code text PRIMARY KEY CHECK (code ~ '^[A-Z0-9][A-Z0-9-]{2,31}$'),
  kind text NOT NULL CHECK (kind IN ('COUPON', 'SUBSCRIPTION')),
  discount_kind text NOT NULL CHECK (discount_kind IN ('percent', 'fixed', 'free')),
  discount_value integer NOT NULL DEFAULT 0 CHECK (
    (discount_kind = 'free' AND discount_value = 0)
    OR (discount_kind = 'percent' AND discount_value BETWEEN 1 AND 100)
    OR (discount_kind = 'fixed' AND discount_value BETWEEN 1 AND 10000000)
  ),
  tenant_id uuid REFERENCES tenants(id),
  service_no integer REFERENCES service_catalog(service_no),
  valid_from timestamptz NOT NULL DEFAULT now(),
  valid_until timestamptz,
  max_uses integer CHECK (max_uses IS NULL OR max_uses BETWEEN 1 AND 1000000),
  active boolean NOT NULL DEFAULT true,
  note text CHECK (note IS NULL OR length(note) <= 300),
  created_by uuid NOT NULL REFERENCES platform_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (valid_until IS NULL OR valid_until > valid_from),
  CHECK (kind <> 'SUBSCRIPTION' OR discount_kind = 'free')
);
REVOKE ALL ON platform_fee_codes FROM PUBLIC, astra_app;
GRANT SELECT, INSERT, UPDATE ON platform_fee_codes TO astra_app;

-- One redemption per application (a code is spent when the application is
-- submitted). Append-only; holds no citizen data beyond the application id.
CREATE TABLE platform_fee_code_redemptions (
  code text NOT NULL REFERENCES platform_fee_codes(code),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  application_id uuid NOT NULL,
  service_no integer NOT NULL REFERENCES service_catalog(service_no),
  languages text NOT NULL CHECK (languages IN ('bn', 'en', 'bilingual')),
  base_minor bigint NOT NULL CHECK (base_minor >= 0),
  discount_minor bigint NOT NULL CHECK (discount_minor >= 0 AND discount_minor <= base_minor),
  redeemed_by uuid NOT NULL REFERENCES platform_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, application_id),
  FOREIGN KEY (tenant_id, application_id) REFERENCES applications(tenant_id, id)
);
CREATE INDEX platform_fee_code_redemptions_code_idx ON platform_fee_code_redemptions(code, created_at DESC);
CREATE TRIGGER platform_fee_code_redemptions_immutable BEFORE UPDATE OR DELETE ON platform_fee_code_redemptions
  FOR EACH ROW EXECUTE FUNCTION immutable_record();
REVOKE ALL ON platform_fee_code_redemptions FROM PUBLIC, astra_app;
GRANT SELECT, INSERT ON platform_fee_code_redemptions TO astra_app;

-- 3. The submit-time payment row records where its amount came from.
ALTER TABLE application_apply_payments
  ADD COLUMN fee_source text CHECK (fee_source IS NULL OR fee_source IN ('union_override', 'service_schedule', 'global', 'global_default')),
  ADD COLUMN fee_code text,
  ADD COLUMN discount_minor bigint NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
  ADD COLUMN platform_fee_minor bigint CHECK (platform_fee_minor IS NULL OR platform_fee_minor >= 0),
  ADD COLUMN office_fee_minor bigint CHECK (office_fee_minor IS NULL OR office_fee_minor >= 0);
