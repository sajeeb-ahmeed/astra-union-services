-- DigitalUnion r29 Phase 1 (P0 bugs & data safety):
-- 1. B1: Extend move_citizen_home() to atomically update re-encrypted nid_cipher / birth_reg_cipher
--    when moving a citizen row to a new tenant_id (AAD binds tenantId).
-- 2. B13: Store chairman.nidPhoto and chairman.photo uploaded during union registration.
-- 3. COMB-W012: Evaluate owner_statistics(from, to) calendar day bounds in explicit UTC
--    rather than Postgres session timezone.

DO $$ BEGIN
  IF current_user = 'astra_app' OR pg_has_role('astra_app', current_user, 'MEMBER') THEN
    RAISE EXCEPTION 'The application role must not be or inherit the migration owner';
  END IF;
END $$;

-- 1. B1: Re-encrypted identity fields on home-office move
DROP FUNCTION IF EXISTS move_citizen_home(uuid, uuid, uuid);
CREATE OR REPLACE FUNCTION move_citizen_home(
  p_citizen_id uuid,
  p_from_tenant uuid,
  p_to_tenant uuid,
  p_new_nid_cipher text DEFAULT NULL,
  p_new_birth_reg_cipher text DEFAULT NULL
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  citizen_user uuid;
  v_nid_digest text;
  v_birth_digest text;
  blockers integer;
BEGIN
  SELECT user_id, nid_digest, birth_reg_digest
    INTO citizen_user, v_nid_digest, v_birth_digest
    FROM citizens
   WHERE id = p_citizen_id AND tenant_id = p_from_tenant;
  IF NOT FOUND THEN
    RETURN 'NOT_FOUND';
  END IF;
  IF citizen_user IS NULL THEN
    RETURN 'NO_ACCOUNT';
  END IF;

  SELECT (SELECT count(*) FROM applications
           WHERE tenant_id = p_from_tenant AND citizen_id = p_citizen_id)
       + (SELECT count(*) FROM attachments
           WHERE tenant_id = p_from_tenant AND citizen_id = p_citizen_id)
       + (SELECT count(*) FROM print_requests
           WHERE tenant_id = p_from_tenant AND citizen_id = p_citizen_id)
       + (SELECT count(*) FROM citizen_documents
           WHERE tenant_id = p_from_tenant AND citizen_id = p_citizen_id)
       + (SELECT count(*) FROM citizen_artifact_deletions
           WHERE tenant_id = p_from_tenant AND citizen_id = p_citizen_id)
    INTO blockers;
  IF blockers > 0 THEN
    RETURN 'HAS_HISTORY';
  END IF;

  IF v_nid_digest IS NOT NULL AND EXISTS (
    SELECT 1 FROM citizens
     WHERE tenant_id = p_to_tenant AND nid_digest = v_nid_digest
  ) THEN
    RETURN 'NUMBER_TAKEN';
  END IF;
  IF v_birth_digest IS NOT NULL AND EXISTS (
    SELECT 1 FROM citizens
     WHERE tenant_id = p_to_tenant AND birth_reg_digest = v_birth_digest
  ) THEN
    RETURN 'NUMBER_TAKEN';
  END IF;

  BEGIN
    UPDATE citizens
       SET tenant_id = p_to_tenant,
           nid_cipher = COALESCE(p_new_nid_cipher, nid_cipher),
           birth_reg_cipher = COALESCE(p_new_birth_reg_cipher, birth_reg_cipher)
     WHERE id = p_citizen_id AND tenant_id = p_from_tenant;
  EXCEPTION WHEN unique_violation THEN
    RETURN 'REFERENCE_TAKEN';
  END;
  UPDATE staff_memberships SET tenant_id = p_to_tenant
   WHERE user_id = citizen_user AND tenant_id = p_from_tenant AND role = 'citizen';
  UPDATE sessions SET tenant_id = p_to_tenant
   WHERE user_id = citizen_user AND tenant_id = p_from_tenant;
  RETURN 'MOVED';
END $$;
REVOKE ALL ON FUNCTION move_citizen_home(uuid, uuid, uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION move_citizen_home(uuid, uuid, uuid, text, text) TO astra_app;

-- 2. B13: Persist chairman NID photo & portrait uploaded on /public/union/register
CREATE TABLE IF NOT EXISTS union_chairman_uploads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('nid_photo', 'chairman_photo')),
  mime_type text NOT NULL,
  byte_length integer NOT NULL CHECK (byte_length > 0),
  content_sha256 text NOT NULL,
  bytes bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (tenant_id, user_id, kind)
);
CREATE INDEX IF NOT EXISTS union_chairman_uploads_tenant_idx
  ON union_chairman_uploads (tenant_id, user_id);
REVOKE ALL ON union_chairman_uploads FROM PUBLIC, astra_app;
GRANT SELECT, INSERT, UPDATE ON union_chairman_uploads TO astra_app;
ALTER TABLE union_chairman_uploads ENABLE ROW LEVEL SECURITY;
ALTER TABLE union_chairman_uploads FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_scope ON union_chairman_uploads;
CREATE POLICY tenant_scope ON union_chairman_uploads
  USING (tenant_id = nullif(current_setting('astra.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('astra.tenant_id', true), '')::uuid);

-- 3. COMB-W012: Always resolve owner_statistics() date boundaries in UTC
CREATE OR REPLACE FUNCTION owner_statistics(p_from date, p_to date, p_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $func$
DECLARE
  v_from timestamptz := CASE WHEN p_from IS NULL THEN '-infinity'::timestamptz ELSE (p_from::timestamp AT TIME ZONE 'UTC') END;
  v_to timestamptz := CASE WHEN p_to IS NULL THEN 'infinity'::timestamptz ELSE ((p_to + 1)::timestamp AT TIME ZONE 'UTC') END;
  v_result jsonb;
BEGIN
  SELECT jsonb_build_object(
    'totals', jsonb_build_object(
      'citizens', (SELECT count(*) FROM citizens
        WHERE created_at >= v_from AND created_at < v_to AND (p_tenant IS NULL OR tenant_id = p_tenant)),
      'applications', (SELECT count(*) FROM applications
        WHERE created_at >= v_from AND created_at < v_to AND (p_tenant IS NULL OR tenant_id = p_tenant)),
      'certificates', (SELECT count(*) FROM certificates
        WHERE issued_at >= v_from AND issued_at < v_to AND (p_tenant IS NULL OR tenant_id = p_tenant))
    ),
    'applicationsByState', (
      SELECT jsonb_object_agg(s.state, s.n) FROM (
        SELECT st.state, COALESCE(a.n, 0)::int AS n FROM
          (VALUES ('DRAFT'),('SUBMITTED'),('UNDER_REVIEW'),('CORRECTION_REQUIRED'),('RESUBMITTED'),
                  ('APPROVED'),('ISSUED'),('REJECTED'),('CANCELLED'),('REVOKED')) AS st(state)
          LEFT JOIN (
            SELECT state, count(*)::int AS n FROM applications
            WHERE created_at >= v_from AND created_at < v_to AND (p_tenant IS NULL OR tenant_id = p_tenant)
            GROUP BY state
          ) a ON a.state = st.state
      ) s
    ),
    'certificatesByState', (
      SELECT jsonb_object_agg(s.status, s.n) FROM (
        SELECT st.status, COALESCE(c.n, 0)::int AS n FROM
          (VALUES ('ISSUED'),('REVOKED')) AS st(status)
          LEFT JOIN (
            SELECT status, count(*)::int AS n FROM certificates
            WHERE issued_at >= v_from AND issued_at < v_to AND (p_tenant IS NULL OR tenant_id = p_tenant)
            GROUP BY status
          ) c ON c.status = st.status
      ) s
    ),
    'offices', (
      SELECT COALESCE(jsonb_agg(o ORDER BY o.applications DESC, o."nameEn" ASC), '[]'::jsonb) FROM (
        SELECT
          t.id AS "tenantId", t.slug, t.name_bn AS "nameBn", t.name_en AS "nameEn",
          COALESCE(c.n, 0)::int AS citizens,
          COALESCE(a.n, 0)::int AS applications,
          COALESCE(ce.n, 0)::int AS certificates
        FROM tenants t
        LEFT JOIN (
          SELECT tenant_id, count(*)::int AS n FROM citizens
          WHERE created_at >= v_from AND created_at < v_to GROUP BY tenant_id
        ) c ON c.tenant_id = t.id
        LEFT JOIN (
          SELECT tenant_id, count(*)::int AS n FROM applications
          WHERE created_at >= v_from AND created_at < v_to GROUP BY tenant_id
        ) a ON a.tenant_id = t.id
        LEFT JOIN (
          SELECT tenant_id, count(*)::int AS n FROM certificates
          WHERE issued_at >= v_from AND issued_at < v_to GROUP BY tenant_id
        ) ce ON ce.tenant_id = t.id
        WHERE p_tenant IS NULL OR t.id = p_tenant
      ) o
    ),
    'checkedAt', now()
  ) INTO v_result;
  RETURN v_result;
END;
$func$;
REVOKE EXECUTE ON FUNCTION owner_statistics(date, date, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION owner_statistics(date, date, uuid) TO astra_app;

-- 4. B9: Row-locking read on point_wallets while keeping UPDATE revoked from astra_app
CREATE OR REPLACE FUNCTION lock_point_wallet() RETURNS TABLE(balance_minor bigint)
LANGUAGE sql SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT w.balance_minor FROM point_wallets w
   WHERE w.tenant_id = nullif(current_setting('astra.tenant_id', true), '')::uuid
   FOR UPDATE OF w;
$$;
REVOKE ALL ON FUNCTION lock_point_wallet() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION lock_point_wallet() TO astra_app;
