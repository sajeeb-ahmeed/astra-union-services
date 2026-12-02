-- Part C Phase 1: Per-service fee schedule (Owner-only 47 services BN/EN + facilitation + extra + commission)
-- and durable apply-time payment ledger (offline manual fallback / gateway / Proshashonik wallet).

CREATE TABLE IF NOT EXISTS service_fee_schedules (
  service_no integer PRIMARY KEY REFERENCES service_catalog(service_no),
  fee_bn_minor bigint NOT NULL DEFAULT 0 CHECK (fee_bn_minor >= 0 AND fee_bn_minor <= 100000000),
  fee_en_minor bigint NOT NULL DEFAULT 0 CHECK (fee_en_minor >= 0 AND fee_en_minor <= 100000000),
  facilitation_minor bigint NOT NULL DEFAULT 1500 CHECK (facilitation_minor >= 0 AND facilitation_minor <= 100000000),
  extra_minor bigint NOT NULL DEFAULT 0 CHECK (extra_minor >= 0 AND extra_minor <= 100000000),
  commission_bps integer NOT NULL DEFAULT 0 CHECK (commission_bps BETWEEN 0 AND 10000),
  updated_by uuid REFERENCES platform_users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON service_fee_schedules TO astra_app;
GRANT INSERT, UPDATE ON service_fee_schedules TO astra_app;

CREATE TABLE IF NOT EXISTS service_fee_schedule_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_no integer NOT NULL REFERENCES service_catalog(service_no),
  fee_bn_minor bigint NOT NULL,
  fee_en_minor bigint NOT NULL,
  facilitation_minor bigint NOT NULL,
  extra_minor bigint NOT NULL,
  commission_bps integer NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 500),
  changed_by uuid NOT NULL REFERENCES platform_users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS service_fee_changes_idx ON service_fee_schedule_changes(service_no, created_at DESC);
CREATE TRIGGER service_fee_changes_immutable BEFORE UPDATE OR DELETE ON service_fee_schedule_changes FOR EACH ROW EXECUTE FUNCTION immutable_record();
GRANT SELECT, INSERT ON service_fee_schedule_changes TO astra_app;

CREATE TABLE IF NOT EXISTS application_apply_payments (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  application_id uuid NOT NULL,
  payer_role text NOT NULL CHECK (payer_role IN ('citizen', 'staff', 'admin', 'approver')),
  gateway text NOT NULL CHECK (gateway IN ('sonali', 'sslcommerz', 'bkash', 'nagad', 'card', 'wallet', 'manual')),
  payment_mode text NOT NULL CHECK (payment_mode IN ('OFFLINE_MANUAL', 'WALLET', 'GATEWAY')),
  languages text NOT NULL CHECK (languages IN ('bn', 'en', 'bilingual')),
  base_fee_minor bigint NOT NULL CHECK (base_fee_minor >= 0),
  facilitation_minor bigint NOT NULL CHECK (facilitation_minor >= 0),
  extra_minor bigint NOT NULL CHECK (extra_minor >= 0),
  commission_minor bigint NOT NULL DEFAULT 0 CHECK (commission_minor >= 0),
  total_minor bigint NOT NULL CHECK (total_minor >= 0),
  status text NOT NULL DEFAULT 'RECORDED' CHECK (status IN ('RECORDED', 'PAID')),
  reference_no text NOT NULL,
  created_by uuid NOT NULL REFERENCES platform_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, application_id),
  FOREIGN KEY (tenant_id, application_id) REFERENCES applications(tenant_id, id)
);
CREATE TRIGGER apply_payments_immutable BEFORE UPDATE OR DELETE ON application_apply_payments FOR EACH ROW EXECUTE FUNCTION immutable_record();

ALTER TABLE application_apply_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE application_apply_payments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON application_apply_payments
  USING (tenant_id = nullif(current_setting('astra.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('astra.tenant_id', true), '')::uuid);
REVOKE ALL ON application_apply_payments FROM PUBLIC, astra_app;
GRANT SELECT, INSERT ON application_apply_payments TO astra_app;
