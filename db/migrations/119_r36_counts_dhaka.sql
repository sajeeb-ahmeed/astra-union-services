-- R36 counts consistency (dashboard/owner):
--  * owner_statistics() date bounds and "today" are Asia/Dhaka calendar
--    days (supersedes the UTC bounds of migration 112 — every other
--    dashboard surface already counts Dhaka days, so the owner figures
--    disagreed with the chairman queue for six hours a day).
--  * totals.applications is the same partition as applicationsByState
--    (identical WHERE), and totals.pending / pending name the
--    office-waiting states (SUBMITTED/RESUBMITTED/UNDER_REVIEW/APPROVED),
--    matching /applications/counts.
--  * today counters (Dhaka date, total + pending + by-state) are always
--    reported for the current Dhaka day, independent of the range.
--  * categoryCounts partitions the 47-service catalog by category, so
--    its counts sum to totalServices (47).
CREATE OR REPLACE FUNCTION owner_statistics(p_from date, p_to date, p_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $func$
DECLARE
  v_from timestamptz := CASE WHEN p_from IS NULL THEN '-infinity'::timestamptz ELSE (p_from::timestamp AT TIME ZONE 'Asia/Dhaka') END;
  v_to timestamptz := CASE WHEN p_to IS NULL THEN 'infinity'::timestamptz ELSE ((p_to + 1)::timestamp AT TIME ZONE 'Asia/Dhaka') END;
  v_today date := (now() AT TIME ZONE 'Asia/Dhaka')::date;
  v_result jsonb;
BEGIN
  SELECT jsonb_build_object(
    'totals', jsonb_build_object(
      'citizens', (SELECT count(*) FROM citizens
        WHERE created_at >= v_from AND created_at < v_to AND (p_tenant IS NULL OR tenant_id = p_tenant)),
      'applications', (SELECT count(*) FROM applications
        WHERE created_at >= v_from AND created_at < v_to AND (p_tenant IS NULL OR tenant_id = p_tenant)),
      'certificates', (SELECT count(*) FROM certificates
        WHERE issued_at >= v_from AND issued_at < v_to AND (p_tenant IS NULL OR tenant_id = p_tenant)),
      'pending', (SELECT count(*) FROM applications
        WHERE created_at >= v_from AND created_at < v_to AND (p_tenant IS NULL OR tenant_id = p_tenant)
          AND state IN ('SUBMITTED','RESUBMITTED','UNDER_REVIEW','APPROVED'))
    ),
    'pending', (SELECT count(*) FROM applications
      WHERE created_at >= v_from AND created_at < v_to AND (p_tenant IS NULL OR tenant_id = p_tenant)
        AND state IN ('SUBMITTED','RESUBMITTED','UNDER_REVIEW','APPROVED')),
    'today', jsonb_build_object(
      'date', v_today,
      'timezone', 'Asia/Dhaka',
      'total', (SELECT count(*) FROM applications
        WHERE (created_at AT TIME ZONE 'Asia/Dhaka')::date = v_today
          AND (p_tenant IS NULL OR tenant_id = p_tenant)),
      'pending', (SELECT count(*) FROM applications
        WHERE (created_at AT TIME ZONE 'Asia/Dhaka')::date = v_today
          AND (p_tenant IS NULL OR tenant_id = p_tenant)
          AND state IN ('SUBMITTED','RESUBMITTED','UNDER_REVIEW','APPROVED')),
      'counts', (
        SELECT jsonb_object_agg(s.state, s.n) FROM (
          SELECT st.state, COALESCE(a.n, 0)::int AS n FROM
            (VALUES ('DRAFT'),('SUBMITTED'),('UNDER_REVIEW'),('CORRECTION_REQUIRED'),('RESUBMITTED'),
                    ('APPROVED'),('ISSUED'),('REJECTED'),('CANCELLED'),('REVOKED')) AS st(state)
            LEFT JOIN (
              SELECT state, count(*)::int AS n FROM applications
              WHERE (created_at AT TIME ZONE 'Asia/Dhaka')::date = v_today
                AND (p_tenant IS NULL OR tenant_id = p_tenant)
              GROUP BY state
            ) a ON a.state = st.state
        ) s
      )
    ),
    'categoryCounts', (
      SELECT COALESCE(jsonb_agg(c ORDER BY c.count DESC, c."categoryEn" ASC), '[]'::jsonb) FROM (
        SELECT category AS "categoryEn", count(*)::int AS count
        FROM service_catalog GROUP BY category
      ) c
    ),
    'totalServices', (SELECT count(*)::int FROM service_catalog),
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
