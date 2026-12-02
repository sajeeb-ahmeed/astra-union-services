-- Prottoyon-parity 5-tab citizen profile: general-tab extended details,
-- present-address metadata, permanent-address change requests, education
-- rows, work history rows, and biodata-only marital_status / occupation.
-- Effect on existing data: nullable columns + empty tenant-scoped child tables.

ALTER TABLE citizens
  ADD COLUMN IF NOT EXISTS birth_place_bn text,
  ADD COLUMN IF NOT EXISTS birth_place_en text,
  ADD COLUMN IF NOT EXISTS religion text CHECK (religion IS NULL OR religion IN ('islam','hindu','christian','buddhist','other')),
  ADD COLUMN IF NOT EXISTS weight_kg numeric(5,1) CHECK (weight_kg IS NULL OR (weight_kg >= 1 AND weight_kg <= 400)),
  ADD COLUMN IF NOT EXISTS height_cm numeric(5,1) CHECK (height_cm IS NULL OR (height_cm >= 30 AND height_cm <= 260)),
  ADD COLUMN IF NOT EXISTS contact_email text CHECK (contact_email IS NULL OR contact_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  ADD COLUMN IF NOT EXISTS present_address_type text NOT NULL DEFAULT 'UNION' CHECK (present_address_type IN ('UNION','MUNICIPALITY','CITY_CORPORATION')),
  ADD COLUMN IF NOT EXISTS present_post_office text,
  ADD COLUMN IF NOT EXISTS present_post_code text,
  ADD COLUMN IF NOT EXISTS present_ownership_type text CHECK (present_ownership_type IS NULL OR present_ownership_type IN ('owner','tenant')),
  ADD COLUMN IF NOT EXISTS marital_status text,
  ADD COLUMN IF NOT EXISTS occupation text;

CREATE TABLE IF NOT EXISTS citizen_educations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  citizen_id uuid NOT NULL,
  exam_name text NOT NULL CHECK (length(btrim(exam_name)) BETWEEN 1 AND 120),
  board_university text NOT NULL CHECK (length(btrim(board_university)) BETWEEN 1 AND 160),
  passing_year text NOT NULL CHECK (passing_year ~ '^[0-9০-৯]{4}$'),
  reg_no text CHECK (reg_no IS NULL OR length(btrim(reg_no)) <= 80),
  roll_no text CHECK (roll_no IS NULL OR length(btrim(roll_no)) <= 80),
  result text NOT NULL CHECK (length(btrim(result)) BETWEEN 1 AND 80),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, citizen_id) REFERENCES citizens(tenant_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS citizen_educations_lookup
  ON citizen_educations(tenant_id, citizen_id, created_at DESC);

ALTER TABLE citizen_educations ENABLE ROW LEVEL SECURITY;
ALTER TABLE citizen_educations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_scope ON citizen_educations;
CREATE POLICY tenant_scope ON citizen_educations
  USING (tenant_id = nullif(current_setting('astra.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('astra.tenant_id', true), '')::uuid);
REVOKE ALL ON citizen_educations FROM PUBLIC, astra_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON citizen_educations TO astra_app;

CREATE TABLE IF NOT EXISTS citizen_work_histories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  citizen_id uuid NOT NULL,
  organization_name text NOT NULL CHECK (length(btrim(organization_name)) BETWEEN 1 AND 180),
  designation text NOT NULL CHECK (length(btrim(designation)) BETWEEN 1 AND 120),
  joining_date date NOT NULL,
  job_status text NOT NULL CHECK (length(btrim(job_status)) BETWEEN 1 AND 80),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, citizen_id) REFERENCES citizens(tenant_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS citizen_work_histories_lookup
  ON citizen_work_histories(tenant_id, citizen_id, joining_date DESC, created_at DESC);

ALTER TABLE citizen_work_histories ENABLE ROW LEVEL SECURITY;
ALTER TABLE citizen_work_histories FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_scope ON citizen_work_histories;
CREATE POLICY tenant_scope ON citizen_work_histories
  USING (tenant_id = nullif(current_setting('astra.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('astra.tenant_id', true), '')::uuid);
REVOKE ALL ON citizen_work_histories FROM PUBLIC, astra_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON citizen_work_histories TO astra_app;

CREATE TABLE IF NOT EXISTS permanent_address_change_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  citizen_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES platform_users(id),
  division_code text,
  district_code text,
  upazila_code text,
  thana text,
  post_office text,
  union_code text,
  ward_code text,
  address_bn text NOT NULL CHECK (length(btrim(address_bn)) BETWEEN 4 AND 500),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  decision_note text CHECK (decision_note IS NULL OR length(btrim(decision_note)) <= 500),
  decided_by uuid REFERENCES platform_users(id),
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, citizen_id) REFERENCES citizens(tenant_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS permanent_address_change_requests_lookup
  ON permanent_address_change_requests(tenant_id, citizen_id, created_at DESC);

ALTER TABLE permanent_address_change_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE permanent_address_change_requests FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_scope ON permanent_address_change_requests;
CREATE POLICY tenant_scope ON permanent_address_change_requests
  USING (tenant_id = nullif(current_setting('astra.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('astra.tenant_id', true), '')::uuid);
REVOKE ALL ON permanent_address_change_requests FROM PUBLIC, astra_app;
GRANT SELECT, INSERT, UPDATE ON permanent_address_change_requests TO astra_app;
