-- Part B (1 Dec 2026): Proshashonik wallet top-ups/withdrawals & certificate revocation requests.
-- Strictly append-only; RLS scopes tenant rows via current_setting('astra.tenant_id', true).

-- 1. Proshashonik / UDC wallet top-up requests (supplemental to paused W-016 /recharges)
CREATE TABLE IF NOT EXISTS point_wallet_topups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  requested_by uuid NOT NULL REFERENCES platform_users(id),
  amount_minor bigint NOT NULL CHECK (amount_minor BETWEEN 1000 AND 10000000),
  payment_method text NOT NULL CHECK (payment_method IN ('bank', 'bkash', 'sslcommerz', 'manual')),
  reference_no text NOT NULL CHECK (length(btrim(reference_no)) BETWEEN 3 AND 100),
  note text CHECK (note IS NULL OR length(note) <= 500),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  decision_note text CHECK (decision_note IS NULL OR length(decision_note) BETWEEN 3 AND 500),
  decided_by uuid REFERENCES platform_users(id),
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'PENDING') = (decided_at IS NULL) AND (status = 'PENDING') = (decided_by IS NULL)),
  CHECK (status <> 'REJECTED' OR decision_note IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS point_wallet_topups_tenant_idx ON point_wallet_topups(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS point_wallet_topups_status_idx ON point_wallet_topups(status, created_at);

CREATE FUNCTION point_wallet_topup_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'PENDING' THEN RAISE EXCEPTION 'Decided wallet top-up request is final'; END IF;
  IF (NEW.tenant_id, NEW.requested_by, NEW.amount_minor, NEW.payment_method, NEW.reference_no, NEW.created_at)
     IS DISTINCT FROM (OLD.tenant_id, OLD.requested_by, OLD.amount_minor, OLD.payment_method, OLD.reference_no, OLD.created_at)
  THEN RAISE EXCEPTION 'Only decision columns may change on point_wallet_topups'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER point_wallet_topup_transition BEFORE UPDATE ON point_wallet_topups FOR EACH ROW EXECUTE FUNCTION point_wallet_topup_transition();
CREATE TRIGGER point_wallet_topup_no_delete BEFORE DELETE ON point_wallet_topups FOR EACH ROW EXECUTE FUNCTION immutable_record();

ALTER TABLE point_wallet_topups ENABLE ROW LEVEL SECURITY;
ALTER TABLE point_wallet_topups FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON point_wallet_topups
  USING (tenant_id = nullif(current_setting('astra.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('astra.tenant_id', true), '')::uuid);
REVOKE ALL ON point_wallet_topups FROM PUBLIC, astra_app;
GRANT SELECT, INSERT ON point_wallet_topups TO astra_app;
GRANT UPDATE(status, decision_note, decided_by, decided_at) ON point_wallet_topups TO astra_app;

-- 2. Proshashonik / Chairman wallet withdrawal requests (must be > 3000 BDT = 300000 minor)
CREATE TABLE IF NOT EXISTS point_withdrawal_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  requested_by uuid NOT NULL REFERENCES platform_users(id),
  amount_minor bigint NOT NULL CHECK (amount_minor > 300000 AND amount_minor <= 100000000),
  payout_method text NOT NULL CHECK (payout_method IN ('bank', 'bkash', 'rocket')),
  account_name text NOT NULL CHECK (length(btrim(account_name)) BETWEEN 2 AND 150),
  account_number text NOT NULL CHECK (length(btrim(account_number)) BETWEEN 4 AND 60),
  bank_name text CHECK (bank_name IS NULL OR length(bank_name) <= 150),
  branch_name text CHECK (branch_name IS NULL OR length(branch_name) <= 150),
  routing_no text CHECK (routing_no IS NULL OR length(routing_no) <= 40),
  reason text CHECK (reason IS NULL OR length(reason) <= 500),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  decision_note text CHECK (decision_note IS NULL OR length(decision_note) BETWEEN 3 AND 500),
  decided_by uuid REFERENCES platform_users(id),
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'PENDING') = (decided_at IS NULL) AND (status = 'PENDING') = (decided_by IS NULL)),
  CHECK (status <> 'REJECTED' OR decision_note IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS point_withdrawal_tenant_idx ON point_withdrawal_requests(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS point_withdrawal_status_idx ON point_withdrawal_requests(status, created_at);

CREATE FUNCTION point_withdrawal_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'PENDING' THEN RAISE EXCEPTION 'Decided withdrawal request is final'; END IF;
  IF (NEW.tenant_id, NEW.requested_by, NEW.amount_minor, NEW.payout_method, NEW.account_name, NEW.account_number, NEW.created_at)
     IS DISTINCT FROM (OLD.tenant_id, OLD.requested_by, OLD.amount_minor, OLD.payout_method, OLD.account_name, OLD.account_number, OLD.created_at)
  THEN RAISE EXCEPTION 'Only decision columns may change on point_withdrawal_requests'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER point_withdrawal_transition BEFORE UPDATE ON point_withdrawal_requests FOR EACH ROW EXECUTE FUNCTION point_withdrawal_transition();
CREATE TRIGGER point_withdrawal_no_delete BEFORE DELETE ON point_withdrawal_requests FOR EACH ROW EXECUTE FUNCTION immutable_record();

ALTER TABLE point_withdrawal_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE point_withdrawal_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON point_withdrawal_requests
  USING (tenant_id = nullif(current_setting('astra.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('astra.tenant_id', true), '')::uuid);
REVOKE ALL ON point_withdrawal_requests FROM PUBLIC, astra_app;
GRANT SELECT, INSERT ON point_withdrawal_requests TO astra_app;
GRANT UPDATE(status, decision_note, decided_by, decided_at) ON point_withdrawal_requests TO astra_app;

-- Owner definer queues for wallet topups & withdrawals
CREATE FUNCTION owner_wallet_topup_queue(wanted text) RETURNS TABLE (
  id uuid, tenant_id uuid, office_slug text, office_name_bn text, office_name_en text,
  amount_minor bigint, payment_method text, reference_no text, note text, status text, created_at timestamptz, decided_at timestamptz
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT t.id, t.tenant_id, tn.slug, tn.name_bn, tn.name_en,
         t.amount_minor, t.payment_method, t.reference_no, t.note, t.status, t.created_at, t.decided_at
  FROM point_wallet_topups t JOIN tenants tn ON tn.id = t.tenant_id
  WHERE t.status = wanted ORDER BY t.created_at DESC LIMIT 200
$$;
REVOKE EXECUTE ON FUNCTION owner_wallet_topup_queue(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION owner_wallet_topup_queue(text) TO astra_app;

CREATE FUNCTION owner_wallet_withdrawal_queue(wanted text) RETURNS TABLE (
  id uuid, tenant_id uuid, office_slug text, office_name_bn text, office_name_en text,
  amount_minor bigint, payout_method text, account_name text, account_number text, bank_name text, status text, created_at timestamptz, decided_at timestamptz
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT w.id, w.tenant_id, tn.slug, tn.name_bn, tn.name_en,
         w.amount_minor, w.payout_method, w.account_name, w.account_number, w.bank_name, w.status, w.created_at, w.decided_at
  FROM point_withdrawal_requests w JOIN tenants tn ON tn.id = w.tenant_id
  WHERE w.status = wanted ORDER BY w.created_at DESC LIMIT 200
$$;
REVOKE EXECUTE ON FUNCTION owner_wallet_withdrawal_queue(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION owner_wallet_withdrawal_queue(text) TO astra_app;

-- 3. Certificate revocation (বাতিল) requests: citizen or staff submits -> Chairman approves/rejects
CREATE TABLE IF NOT EXISTS certificate_revocation_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  certificate_id uuid NOT NULL,
  application_id uuid NOT NULL,
  requested_by uuid NOT NULL REFERENCES platform_users(id),
  requester_role text NOT NULL CHECK (requester_role IN ('citizen', 'staff', 'admin', 'approver')),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 500),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  decision_note text CHECK (decision_note IS NULL OR length(decision_note) BETWEEN 3 AND 500),
  decided_by uuid REFERENCES platform_users(id),
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, certificate_id) REFERENCES certificates(tenant_id, id),
  FOREIGN KEY (tenant_id, application_id) REFERENCES applications(tenant_id, id),
  CHECK ((status = 'PENDING') = (decided_at IS NULL) AND (status = 'PENDING') = (decided_by IS NULL)),
  CHECK (status <> 'REJECTED' OR decision_note IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS cert_revoke_req_one_pending
  ON certificate_revocation_requests(tenant_id, certificate_id) WHERE status = 'PENDING';
CREATE INDEX IF NOT EXISTS cert_revoke_req_tenant_idx
  ON certificate_revocation_requests(tenant_id, status, created_at DESC);

CREATE FUNCTION cert_revocation_request_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'PENDING' THEN RAISE EXCEPTION 'Decided certificate revocation request is final'; END IF;
  IF (NEW.tenant_id, NEW.certificate_id, NEW.application_id, NEW.requested_by, NEW.requester_role, NEW.reason, NEW.created_at)
     IS DISTINCT FROM (OLD.tenant_id, OLD.certificate_id, OLD.application_id, OLD.requested_by, OLD.requester_role, OLD.reason, OLD.created_at)
  THEN RAISE EXCEPTION 'Only decision columns may change on certificate_revocation_requests'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER cert_revocation_request_transition BEFORE UPDATE ON certificate_revocation_requests FOR EACH ROW EXECUTE FUNCTION cert_revocation_request_transition();
CREATE TRIGGER cert_revocation_request_no_delete BEFORE DELETE ON certificate_revocation_requests FOR EACH ROW EXECUTE FUNCTION immutable_record();

ALTER TABLE certificate_revocation_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE certificate_revocation_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON certificate_revocation_requests
  USING (tenant_id = nullif(current_setting('astra.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('astra.tenant_id', true), '')::uuid);
REVOKE ALL ON certificate_revocation_requests FROM PUBLIC, astra_app;
GRANT SELECT, INSERT ON certificate_revocation_requests TO astra_app;
GRANT UPDATE(status, decision_note, decided_by, decided_at) ON certificate_revocation_requests TO astra_app;

DO $$ BEGIN
  IF current_user = 'astra_app' OR pg_has_role('astra_app', current_user, 'MEMBER') THEN
    RAISE EXCEPTION 'The application role must not be or inherit the migration owner';
  END IF;
  EXECUTE format('CREATE POLICY definer_topups_read ON point_wallet_topups FOR SELECT TO %I USING (true)', current_user);
  EXECUTE format('CREATE POLICY definer_withdrawals_read ON point_withdrawal_requests FOR SELECT TO %I USING (true)', current_user);
END $$;
