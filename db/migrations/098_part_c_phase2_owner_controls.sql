-- Part C Phase 2: Owner Control Panel (22 controls) — service visibility & charter,
-- runtime/maintenance/banner/commission settings, notification controls & templates,
-- IP blocklist & security limits, full backup audit, and cross-tenant SECURITY DEFINER helpers.

DO $$ BEGIN
 IF current_user = 'astra_app' OR pg_has_role('astra_app', current_user, 'MEMBER') THEN
  RAISE EXCEPTION 'The application role must not be or inherit the migration owner';
 END IF;
END $$;

-- Extend audit actions safely while preserving every existing action.
ALTER TABLE platform_security_events DROP CONSTRAINT platform_security_events_action_check;
ALTER TABLE platform_security_events ADD CONSTRAINT platform_security_events_action_check CHECK (action IN (
  'OWNER_PASSWORD_CHANGED','OWNER_SESSIONS_REVOKED','OWNER_SESSION_REVOKED',
  'TENANT_CREATED','TENANT_STATUS_UPDATED',
  'LOGIN_FAILED','LOGIN_LOCKED_OUT',
  'PUBLIC_DATA_PURGED',
  'TENANT_SELF_REGISTERED','TENANT_VERIFIED','TENANT_VERIFICATION_REFUSED',
  'TENANT_BILLING_MODE_CHANGED','CERTIFICATE_FEES_CHANGED',
  'OWNER_OFFICE_USER_CREATED','OWNER_OFFICE_USER_UPDATED',
  'OWNER_BACKUP_EXPORTED','OWNER_BACKUP_IMPORTED',
  'OWNER_USER_MANAGED','OWNER_USER_CREATED','OWNER_USER_PASSWORD_RESET',
  'OWNER_SERVICE_TOGGLED','OWNER_CHARTER_UPDATED',
  'OWNER_NOTIFICATION_UPDATED','OWNER_SYSTEM_SETTINGS_UPDATED',
  'OWNER_SECURITY_SETTINGS_UPDATED','OWNER_IP_BLOCKED','OWNER_IP_UNBLOCKED',
  'OWNER_FULL_BACKUP_EXPORTED','OWNER_FULL_BACKUP_RESTORED',
  'OWNER_CERTIFICATE_REVOKED','OWNER_PERMISSION_UPDATED'));

CREATE TABLE IF NOT EXISTS platform_runtime_settings (
  key text PRIMARY KEY CHECK (key ~ '^[a-z0-9_]{3,80}$'),
  value_json jsonb NOT NULL,
  updated_by uuid REFERENCES platform_users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON platform_runtime_settings TO astra_app;

INSERT INTO platform_runtime_settings(key, value_json)
VALUES
  ('maintenance', '{"enabled":false,"messageBn":"সিস্টেম রক্ষণাবেক্ষণের কাজ চলছে। কিছুক্ষণ পর আবার চেষ্টা করুন।","messageEn":"The system is undergoing scheduled maintenance. Please try again shortly."}'::jsonb),
  ('banner', '{"enabled":false,"textBn":"","textEn":"","variant":"info"}'::jsonb),
  ('security', '{"maxLoginAttempts":10,"lockMinutes":5,"maxSessionsPerUser":0}'::jsonb),
  ('commission', '{"defaultBps":500}'::jsonb),
  ('site_branding', '{"logoDataUrl":null}'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS service_global_controls (
  service_no integer PRIMARY KEY REFERENCES service_catalog(service_no),
  enabled boolean NOT NULL DEFAULT true,
  default_charter_days integer NOT NULL DEFAULT 7 CHECK (default_charter_days BETWEEN 1 AND 365),
  updated_by uuid REFERENCES platform_users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON service_global_controls TO astra_app;

INSERT INTO service_global_controls(service_no, enabled, default_charter_days)
SELECT service_no, true, 7 FROM service_catalog
ON CONFLICT (service_no) DO NOTHING;

CREATE TABLE IF NOT EXISTS platform_notification_controls (
  channel text PRIMARY KEY CHECK (channel IN ('sms', 'email')),
  enabled boolean NOT NULL DEFAULT true,
  updated_by uuid REFERENCES platform_users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON platform_notification_controls TO astra_app;

INSERT INTO platform_notification_controls(channel, enabled)
VALUES ('sms', true), ('email', true)
ON CONFLICT (channel) DO NOTHING;

CREATE TABLE IF NOT EXISTS platform_notification_templates (
  template_key text PRIMARY KEY CHECK (template_key ~ '^[a-z0-9_]{3,60}$'),
  channel text NOT NULL CHECK (channel IN ('sms', 'email')),
  subject_bn text NOT NULL DEFAULT '',
  subject_en text NOT NULL DEFAULT '',
  body_bn text NOT NULL CHECK (length(btrim(body_bn)) BETWEEN 3 AND 2000),
  body_en text NOT NULL CHECK (length(btrim(body_en)) BETWEEN 3 AND 2000),
  updated_by uuid REFERENCES platform_users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON platform_notification_templates TO astra_app;

INSERT INTO platform_notification_templates(template_key, channel, subject_bn, subject_en, body_bn, body_en)
VALUES
  ('application_submitted', 'sms', 'আবেদন জমা হয়েছে', 'Application submitted', 'আপনার {{service}} আবেদন ({{ref}}) গৃহীত হয়েছে।', 'Your {{service}} application ({{ref}}) has been submitted.'),
  ('certificate_issued', 'email', 'সনদ ইস্যু সম্পন্ন: {{certNo}}', 'Certificate Issued: {{certNo}}', 'আপনার {{service}} সনদ (নং {{certNo}}) ইস্যু হয়েছে।', 'Your {{service}} certificate ({{certNo}}) has been issued.'),
  ('application_rejected', 'email', 'আবেদন বাতিল: {{ref}}', 'Application Rejected: {{ref}}', 'আপনার আবেদন ({{ref}}) অনুমোদিত হয়নি। কারণ: {{reason}}', 'Your application ({{ref}}) was rejected. Reason: {{reason}}'),
  ('correction_required', 'sms', 'সংশোধন প্রয়োজন', 'Correction required', 'আপনার আবেদন ({{ref}})-এ সংশোধন প্রয়োজন: {{reason}}', 'Your application ({{ref}}) requires correction: {{reason}}'),
  ('otp_code', 'sms', 'যাচাইকরণ কোড', 'Verification code', 'আপনার ডিজিটাল ইউনিয়ন যাচাইকরণ কোড: {{code}}', 'Your Digital Union verification code is: {{code}}')
ON CONFLICT (template_key) DO NOTHING;

CREATE TABLE IF NOT EXISTS blocked_ips (
  ip text PRIMARY KEY CHECK (length(btrim(ip)) BETWEEN 3 AND 64),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 300),
  blocked_by uuid REFERENCES platform_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz
);
GRANT SELECT, INSERT, UPDATE, DELETE ON blocked_ips TO astra_app;

CREATE TABLE IF NOT EXISTS platform_backup_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('EXPORT', 'RESTORE')),
  sha256 text NOT NULL,
  summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor_id uuid NOT NULL REFERENCES platform_users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS platform_backup_events_immutable ON platform_backup_events;
CREATE TRIGGER platform_backup_events_immutable BEFORE UPDATE OR DELETE ON platform_backup_events FOR EACH ROW EXECUTE FUNCTION immutable_record();
GRANT SELECT, INSERT ON platform_backup_events TO astra_app;

-- --- Cross-tenant OWNER SECURITY DEFINER helpers ------------------------------

CREATE OR REPLACE FUNCTION owner_list_users(
  p_query text DEFAULT '',
  p_role text DEFAULT '',
  p_status text DEFAULT '',
  p_tenant uuid DEFAULT NULL,
  p_limit integer DEFAULT 100
)
RETURNS TABLE(
  id uuid,
  email text,
  display_name text,
  platform_role text,
  active boolean,
  created_at timestamptz,
  tenant_id uuid,
  tenant_slug text,
  tenant_name_bn text,
  tenant_name_en text,
  office_role text,
  membership_active boolean,
  pending_request_status text
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_q text := coalesce(btrim(p_query), '');
  v_lim integer := greatest(1, least(coalesce(p_limit, 100), 300));
BEGIN
  PERFORM set_config('astra.identity_lookup', 'on', true);
  RETURN QUERY
    SELECT
      u.id,
      u.email,
      u.display_name,
      u.platform_role,
      u.active,
      NULL::timestamptz AS created_at,
      m.tenant_id,
      t.slug AS tenant_slug,
      t.name_bn AS tenant_name_bn,
      t.name_en AS tenant_name_en,
      m.role AS office_role,
      m.active AS membership_active,
      (SELECT r.status FROM office_account_requests r WHERE r.user_id = u.id ORDER BY r.created_at DESC LIMIT 1) AS pending_request_status
    FROM platform_users u
    LEFT JOIN staff_memberships m ON m.user_id = u.id
    LEFT JOIN tenants t ON t.id = m.tenant_id
    WHERE (p_tenant IS NULL OR m.tenant_id = p_tenant)
      AND (coalesce(btrim(p_role), '') = '' OR m.role = p_role OR (p_role = 'owner' AND u.platform_role = 'owner'))
      AND (
        coalesce(btrim(p_status), '') = ''
        OR (p_status = 'active' AND u.active AND coalesce(m.active, true))
        OR (p_status = 'held' AND (NOT u.active OR coalesce(m.active, true) = false))
      )
      AND (
        v_q = ''
        OR u.display_name ILIKE '%' || v_q || '%'
        OR u.email ILIKE '%' || v_q || '%'
        OR coalesce(t.name_en, '') ILIKE '%' || v_q || '%'
        OR coalesce(t.name_bn, '') ILIKE '%' || v_q || '%'
      )
    ORDER BY u.display_name ASC, u.id
    LIMIT v_lim;
  PERFORM set_config('astra.identity_lookup', 'off', true);
END;
$$;

CREATE OR REPLACE FUNCTION owner_manage_user(
  p_target_user uuid,
  p_action text,
  p_password_hash text DEFAULT NULL,
  p_office_role text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_user record;
BEGIN
  PERFORM set_config('astra.identity_lookup', 'on', true);
  PERFORM set_config('astra.user_id', p_target_user::text, true);
  PERFORM set_config('astra.resolve_session', 'on', true);

  SELECT id, email, display_name, platform_role, active INTO v_user
    FROM platform_users WHERE id = p_target_user FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM set_config('astra.identity_lookup', 'off', true);
    PERFORM set_config('astra.resolve_session', 'off', true);
    RETURN NULL;
  END IF;

  IF p_action IN ('hold', 'block') THEN
    UPDATE platform_users SET active = false WHERE id = p_target_user;
    UPDATE staff_memberships SET active = false WHERE user_id = p_target_user;
    UPDATE sessions SET expires_at = clock_timestamp() WHERE user_id = p_target_user AND expires_at > clock_timestamp();
  ELSIF p_action IN ('resume', 'approve') THEN
    UPDATE platform_users SET active = true WHERE id = p_target_user;
    UPDATE staff_memberships SET active = true WHERE user_id = p_target_user;
    IF p_action = 'approve' THEN
      UPDATE office_account_requests SET status = 'APPROVED', decided_at = now() WHERE user_id = p_target_user AND status = 'PENDING';
    END IF;
  ELSIF p_action = 'reset_password' AND p_password_hash IS NOT NULL THEN
    UPDATE platform_users SET password_hash = p_password_hash WHERE id = p_target_user;
    UPDATE sessions SET expires_at = clock_timestamp() WHERE user_id = p_target_user AND expires_at > clock_timestamp();
  ELSIF p_action = 'set_role' AND p_office_role IN ('staff', 'admin', 'reviewer', 'approver', 'finance', 'citizen') THEN
    UPDATE staff_memberships SET role = p_office_role WHERE user_id = p_target_user;
  END IF;

  SELECT id, email, display_name, platform_role, active INTO v_user FROM platform_users WHERE id = p_target_user;
  PERFORM set_config('astra.identity_lookup', 'off', true);
  PERFORM set_config('astra.resolve_session', 'off', true);
  RETURN jsonb_build_object(
    'id', v_user.id,
    'email', v_user.email,
    'displayName', v_user.display_name,
    'platformRole', v_user.platform_role,
    'active', v_user.active
  );
END;
$$;

CREATE OR REPLACE FUNCTION owner_create_user(
  p_new_id uuid,
  p_email text,
  p_display_name text,
  p_password_hash text,
  p_platform_role text,
  p_tenant uuid,
  p_office_role text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM set_config('astra.new_user_id', p_new_id::text, true);
  PERFORM set_config('astra.identity_lookup', 'on', true);

  INSERT INTO platform_users(id, email, display_name, password_hash, platform_role, active)
  VALUES (p_new_id, lower(btrim(p_email)), btrim(p_display_name), p_password_hash, CASE WHEN p_platform_role = 'owner' THEN 'owner' ELSE NULL END, true);

  IF p_tenant IS NOT NULL AND p_office_role IS NOT NULL THEN
    INSERT INTO staff_memberships(tenant_id, user_id, role, active)
    VALUES (p_tenant, p_new_id, p_office_role, true);
  END IF;

  PERFORM set_config('astra.identity_lookup', 'off', true);
  PERFORM set_config('astra.new_user_id', '', true);

  RETURN jsonb_build_object(
    'id', p_new_id,
    'email', lower(btrim(p_email)),
    'displayName', btrim(p_display_name),
    'platformRole', p_platform_role,
    'tenantId', p_tenant,
    'officeRole', p_office_role,
    'active', true
  );
END;
$$;

CREATE OR REPLACE FUNCTION owner_list_active_sessions(p_limit integer DEFAULT 100)
RETURNS TABLE(
  session_prefix text,
  user_id uuid,
  email text,
  display_name text,
  tenant_id uuid,
  tenant_slug text,
  created_at timestamptz,
  last_seen_at timestamptz,
  expires_at timestamptz
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM set_config('astra.resolve_session', 'on', true);
  PERFORM set_config('astra.identity_lookup', 'on', true);
  RETURN QUERY
    SELECT
      left(s.token_hash, 12) AS session_prefix,
      s.user_id,
      u.email,
      u.display_name,
      s.tenant_id,
      t.slug AS tenant_slug,
      s.created_at,
      s.last_seen_at,
      s.expires_at
    FROM sessions s
    JOIN platform_users u ON u.id = s.user_id
    LEFT JOIN tenants t ON t.id = s.tenant_id
    WHERE s.expires_at > now()
    ORDER BY s.last_seen_at DESC NULLS LAST, s.created_at DESC
    LIMIT greatest(1, least(coalesce(p_limit, 100), 250));
  PERFORM set_config('astra.resolve_session', 'off', true);
  PERFORM set_config('astra.identity_lookup', 'off', true);
END;
$$;

CREATE OR REPLACE FUNCTION owner_revoke_session(p_user uuid, p_prefix text DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_count integer := 0;
BEGIN
  PERFORM set_config('astra.user_id', p_user::text, true);
  PERFORM set_config('astra.resolve_session', 'on', true);
  IF p_prefix IS NULL OR btrim(p_prefix) = '' THEN
    UPDATE sessions SET expires_at = clock_timestamp() WHERE user_id = p_user AND expires_at > clock_timestamp();
  ELSE
    UPDATE sessions SET expires_at = clock_timestamp() WHERE user_id = p_user AND left(token_hash, 12) = btrim(p_prefix) AND expires_at > clock_timestamp();
  END IF;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  PERFORM set_config('astra.resolve_session', 'off', true);
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION owner_live_counters()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_sessions integer;
  v_users integer;
  v_citizens integer;
  v_apps integer;
  v_pending_apps integer;
  v_certs integer;
  v_today_apps integer;
  v_today_certs integer;
  v_unions integer;
  v_active_unions integer;
  v_pending_recharges integer;
  v_pending_accounts integer;
  v_apply_total bigint;
  v_comm_total bigint;
BEGIN
  PERFORM set_config('astra.resolve_session', 'on', true);
  PERFORM set_config('astra.identity_lookup', 'on', true);

  SELECT count(*)::int INTO v_sessions FROM sessions WHERE expires_at > now();
  SELECT count(*)::int INTO v_users FROM platform_users WHERE active;
  SELECT count(*)::int INTO v_citizens FROM citizens;
  SELECT count(*)::int INTO v_apps FROM applications;
  SELECT count(*)::int INTO v_pending_apps FROM applications WHERE state IN ('SUBMITTED','RESUBMITTED','UNDER_REVIEW');
  SELECT count(*)::int INTO v_certs FROM certificates WHERE status = 'ISSUED';
  SELECT count(*)::int INTO v_today_apps FROM applications WHERE created_at >= date_trunc('day', now());
  SELECT count(*)::int INTO v_today_certs FROM certificates WHERE issued_at >= date_trunc('day', now());
  SELECT count(*)::int INTO v_unions FROM tenants;
  SELECT count(*)::int INTO v_active_unions FROM tenants WHERE status = 'ACTIVE';
  SELECT count(*)::int INTO v_pending_recharges FROM point_wallet_topups WHERE status = 'PENDING';
  SELECT count(*)::int INTO v_pending_accounts FROM office_account_requests WHERE status = 'PENDING';
  SELECT coalesce(sum(total_minor), 0)::bigint, coalesce(sum(commission_minor), 0)::bigint
    INTO v_apply_total, v_comm_total
    FROM application_apply_payments;

  PERFORM set_config('astra.resolve_session', 'off', true);
  PERFORM set_config('astra.identity_lookup', 'off', true);

  RETURN jsonb_build_object(
    'activeSessions', v_sessions,
    'activeUsers', v_users,
    'totalCitizens', v_citizens,
    'totalApplications', v_apps,
    'pendingApplications', v_pending_apps,
    'issuedCertificates', v_certs,
    'todayApplications', v_today_apps,
    'todayCertificates', v_today_certs,
    'totalUnions', v_unions,
    'activeUnions', v_active_unions,
    'pendingRecharges', v_pending_recharges,
    'pendingAccounts', v_pending_accounts,
    'applyPaymentsTotalMinor', v_apply_total,
    'totalCommissionMinor', v_comm_total,
    'serverTime', now()
  );
END;
$$;

CREATE OR REPLACE FUNCTION owner_money_report(p_from date DEFAULT NULL, p_to date DEFAULT NULL, p_tenant uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_from timestamptz := CASE WHEN p_from IS NULL THEN '-infinity'::timestamptz ELSE p_from::timestamptz END;
  v_to timestamptz := CASE WHEN p_to IS NULL THEN 'infinity'::timestamptz ELSE (p_to + INTERVAL '1 day')::timestamptz END;
  v_recharges jsonb;
  v_apply jsonb;
  v_by_gateway jsonb;
  v_withdrawals jsonb;
  v_refunds jsonb;
  v_by_tenant jsonb;
BEGIN
  SELECT jsonb_build_object(
    'pendingCount', count(*) FILTER (WHERE status = 'PENDING')::int,
    'pendingMinor', coalesce(sum(amount_minor) FILTER (WHERE status = 'PENDING'), 0)::bigint,
    'approvedCount', count(*) FILTER (WHERE status = 'APPROVED')::int,
    'approvedMinor', coalesce(sum(amount_minor) FILTER (WHERE status = 'APPROVED'), 0)::bigint,
    'rejectedCount', count(*) FILTER (WHERE status = 'REJECTED')::int,
    'rejectedMinor', coalesce(sum(amount_minor) FILTER (WHERE status = 'REJECTED'), 0)::bigint
  ) INTO v_recharges
  FROM point_wallet_topups
  WHERE created_at >= v_from AND created_at < v_to AND (p_tenant IS NULL OR tenant_id = p_tenant);

  SELECT jsonb_build_object(
    'totalCount', count(*)::int,
    'totalMinor', coalesce(sum(total_minor), 0)::bigint,
    'baseFeeMinor', coalesce(sum(base_fee_minor), 0)::bigint,
    'facilitationMinor', coalesce(sum(facilitation_minor), 0)::bigint,
    'extraMinor', coalesce(sum(extra_minor), 0)::bigint,
    'commissionMinor', coalesce(sum(commission_minor), 0)::bigint
  ) INTO v_apply
  FROM application_apply_payments
  WHERE created_at >= v_from AND created_at < v_to AND (p_tenant IS NULL OR tenant_id = p_tenant);

  SELECT coalesce(jsonb_agg(row_to_json(g)), '[]'::jsonb) INTO v_by_gateway
  FROM (
    SELECT gateway, count(*)::int AS count, coalesce(sum(total_minor), 0)::bigint AS "totalMinor", coalesce(sum(commission_minor), 0)::bigint AS "commissionMinor"
    FROM application_apply_payments
    WHERE created_at >= v_from AND created_at < v_to AND (p_tenant IS NULL OR tenant_id = p_tenant)
    GROUP BY gateway ORDER BY "totalMinor" DESC
  ) g;

  SELECT jsonb_build_object(
    'pendingCount', count(*) FILTER (WHERE status = 'PENDING')::int,
    'pendingMinor', coalesce(sum(amount_minor) FILTER (WHERE status = 'PENDING'), 0)::bigint,
    'approvedCount', count(*) FILTER (WHERE status = 'APPROVED')::int,
    'approvedMinor', coalesce(sum(amount_minor) FILTER (WHERE status = 'APPROVED'), 0)::bigint
  ) INTO v_withdrawals
  FROM point_withdrawal_requests
  WHERE created_at >= v_from AND created_at < v_to AND (p_tenant IS NULL OR tenant_id = p_tenant);

  SELECT jsonb_build_object(
    'requestedCount', count(*) FILTER (WHERE status = 'REQUESTED')::int,
    'settledCount', count(*) FILTER (WHERE status = 'SETTLED')::int,
    'settledMinor', coalesce(sum(amount_minor) FILTER (WHERE status = 'SETTLED'), 0)::bigint,
    'rejectedCount', count(*) FILTER (WHERE status = 'REJECTED')::int
  ) INTO v_refunds
  FROM application_refunds
  WHERE requested_at >= v_from AND requested_at < v_to AND (p_tenant IS NULL OR tenant_id = p_tenant);

  SELECT coalesce(jsonb_agg(row_to_json(bt)), '[]'::jsonb) INTO v_by_tenant
  FROM (
    SELECT
      t.id AS "tenantId",
      t.slug,
      t.name_bn AS "nameBn",
      t.name_en AS "nameEn",
      coalesce(pw.balance_minor, 0)::bigint AS "walletBalanceMinor",
      coalesce(ap.cnt, 0)::int AS "applyPaymentsCount",
      coalesce(ap.tot, 0)::bigint AS "applyPaymentsMinor",
      coalesce(ap.comm, 0)::bigint AS "commissionMinor",
      coalesce(top.appr, 0)::bigint AS "rechargesApprovedMinor"
    FROM tenants t
    LEFT JOIN point_wallets pw ON pw.tenant_id = t.id
    LEFT JOIN (
      SELECT tenant_id, count(*)::int cnt, coalesce(sum(total_minor), 0)::bigint tot, coalesce(sum(commission_minor), 0)::bigint comm
      FROM application_apply_payments
      WHERE created_at >= v_from AND created_at < v_to
      GROUP BY tenant_id
    ) ap ON ap.tenant_id = t.id
    LEFT JOIN (
      SELECT tenant_id, coalesce(sum(amount_minor), 0)::bigint appr
      FROM point_wallet_topups
      WHERE status = 'APPROVED' AND created_at >= v_from AND created_at < v_to
      GROUP BY tenant_id
    ) top ON top.tenant_id = t.id
    WHERE p_tenant IS NULL OR t.id = p_tenant
    ORDER BY "applyPaymentsMinor" DESC, t.slug ASC
  ) bt;

  RETURN jsonb_build_object(
    'from', p_from,
    'to', p_to,
    'tenantId', p_tenant,
    'recharges', v_recharges,
    'applyPayments', v_apply,
    'byGateway', v_by_gateway,
    'withdrawals', v_withdrawals,
    'refunds', v_refunds,
    'byTenant', v_by_tenant
  );
END;
$$;

CREATE OR REPLACE FUNCTION owner_global_search(p_query text, p_limit integer DEFAULT 10)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_q text := btrim(coalesce(p_query, ''));
  v_lim integer := greatest(1, least(coalesce(p_limit, 10), 25));
  v_tenants jsonb;
  v_users jsonb;
  v_apps jsonb;
  v_certs jsonb;
  v_citizens jsonb;
BEGIN
  IF length(v_q) < 1 THEN
    RETURN jsonb_build_object('tenants','[]'::jsonb,'users','[]'::jsonb,'applications','[]'::jsonb,'certificates','[]'::jsonb,'citizens','[]'::jsonb);
  END IF;
  PERFORM set_config('astra.identity_lookup', 'on', true);

  SELECT coalesce(jsonb_agg(row_to_json(x)), '[]'::jsonb) INTO v_tenants FROM (
    SELECT id, slug, name_bn AS "nameBn", name_en AS "nameEn", status
    FROM tenants WHERE slug ILIKE '%' || v_q || '%' OR name_en ILIKE '%' || v_q || '%' OR name_bn ILIKE '%' || v_q || '%'
    ORDER BY created_at DESC LIMIT v_lim
  ) x;

  SELECT coalesce(jsonb_agg(row_to_json(x)), '[]'::jsonb) INTO v_users FROM (
    SELECT id, email, display_name AS "displayName", platform_role AS "platformRole", active
    FROM platform_users WHERE email ILIKE '%' || v_q || '%' OR display_name ILIKE '%' || v_q || '%'
    ORDER BY display_name ASC LIMIT v_lim
  ) x;

  SELECT coalesce(jsonb_agg(row_to_json(x)), '[]'::jsonb) INTO v_apps FROM (
    SELECT a.id, a.reference, a.service_no AS "serviceNo", a.state, a.tenant_id AS "tenantId", t.slug AS "tenantSlug", a.created_at AS "createdAt"
    FROM applications a JOIN tenants t ON t.id = a.tenant_id
    WHERE a.reference ILIKE '%' || v_q || '%' OR a.id::text ILIKE '%' || v_q || '%'
    ORDER BY a.created_at DESC LIMIT v_lim
  ) x;

  SELECT coalesce(jsonb_agg(row_to_json(x)), '[]'::jsonb) INTO v_certs FROM (
    SELECT c.id, c.number, c.service_no AS "serviceNo", c.status, c.tenant_id AS "tenantId", t.slug AS "tenantSlug", c.issued_at AS "issuedAt"
    FROM certificates c JOIN tenants t ON t.id = c.tenant_id
    WHERE c.number ILIKE '%' || v_q || '%' OR c.id::text ILIKE '%' || v_q || '%'
    ORDER BY c.issued_at DESC LIMIT v_lim
  ) x;

  SELECT coalesce(jsonb_agg(row_to_json(x)), '[]'::jsonb) INTO v_citizens FROM (
    SELECT ci.id, ci.synthetic_reference AS "syntheticReference", ci.full_name_bn AS "fullNameBn", ci.full_name_en AS "fullNameEn", ci.tenant_id AS "tenantId", t.slug AS "tenantSlug"
    FROM citizens ci JOIN tenants t ON t.id = ci.tenant_id
    WHERE ci.full_name_en ILIKE '%' || v_q || '%' OR ci.full_name_bn ILIKE '%' || v_q || '%' OR coalesce(ci.synthetic_reference, '') ILIKE '%' || v_q || '%'
    ORDER BY ci.created_at DESC LIMIT v_lim
  ) x;

  PERFORM set_config('astra.identity_lookup', 'off', true);
  RETURN jsonb_build_object(
    'tenants', v_tenants,
    'users', v_users,
    'applications', v_apps,
    'certificates', v_certs,
    'citizens', v_citizens
  );
END;
$$;

CREATE OR REPLACE FUNCTION owner_cross_tenant_view(p_kind text, p_tenant uuid DEFAULT NULL, p_query text DEFAULT '', p_limit integer DEFAULT 40)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_q text := btrim(coalesce(p_query, ''));
  v_lim integer := greatest(1, least(coalesce(p_limit, 40), 100));
  v_rows jsonb := '[]'::jsonb;
BEGIN
  IF p_kind = 'applications' THEN
    SELECT coalesce(jsonb_agg(row_to_json(r)), '[]'::jsonb) INTO v_rows FROM (
      SELECT a.id, a.reference, a.service_no AS "serviceNo", a.state, a.tenant_id AS "tenantId", t.slug AS "tenantSlug", t.name_en AS "tenantNameEn",
             c.full_name_bn AS "citizenNameBn", c.full_name_en AS "citizenNameEn", a.created_at AS "createdAt"
      FROM applications a
      JOIN tenants t ON t.id = a.tenant_id
      JOIN citizens c ON c.id = a.citizen_id AND c.tenant_id = a.tenant_id
      WHERE (p_tenant IS NULL OR a.tenant_id = p_tenant)
        AND (v_q = '' OR a.reference ILIKE '%' || v_q || '%' OR c.full_name_en ILIKE '%' || v_q || '%' OR c.full_name_bn ILIKE '%' || v_q || '%')
      ORDER BY a.created_at DESC LIMIT v_lim
    ) r;
  ELSIF p_kind = 'certificates' THEN
    SELECT coalesce(jsonb_agg(row_to_json(r)), '[]'::jsonb) INTO v_rows FROM (
      SELECT ce.id, ce.number, ce.service_no AS "serviceNo", ce.status, ce.tenant_id AS "tenantId", t.slug AS "tenantSlug", t.name_en AS "tenantNameEn",
             ce.issued_at AS "issuedAt", ce.revoked_at AS "revokedAt", ce.revocation_reason AS "revocationReason"
      FROM certificates ce
      JOIN tenants t ON t.id = ce.tenant_id
      WHERE (p_tenant IS NULL OR ce.tenant_id = p_tenant)
        AND (v_q = '' OR ce.number ILIKE '%' || v_q || '%' OR ce.id::text ILIKE '%' || v_q || '%')
      ORDER BY ce.issued_at DESC LIMIT v_lim
    ) r;
  ELSIF p_kind = 'citizens' THEN
    SELECT coalesce(jsonb_agg(row_to_json(r)), '[]'::jsonb) INTO v_rows FROM (
      SELECT c.id, c.synthetic_reference AS "syntheticReference", c.full_name_bn AS "fullNameBn", c.full_name_en AS "fullNameEn",
             c.tenant_id AS "tenantId", t.slug AS "tenantSlug", t.name_en AS "tenantNameEn", c.created_at AS "createdAt"
      FROM citizens c
      JOIN tenants t ON t.id = c.tenant_id
      WHERE (p_tenant IS NULL OR c.tenant_id = p_tenant)
        AND (v_q = '' OR c.full_name_en ILIKE '%' || v_q || '%' OR c.full_name_bn ILIKE '%' || v_q || '%' OR coalesce(c.synthetic_reference, '') ILIKE '%' || v_q || '%')
      ORDER BY c.created_at DESC LIMIT v_lim
    ) r;
  END IF;
  RETURN v_rows;
END;
$$;

CREATE OR REPLACE FUNCTION owner_locate_certificate_tenant(p_cert uuid)
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT tenant_id FROM certificates WHERE id = p_cert LIMIT 1;
$$;

REVOKE ALL ON FUNCTION owner_list_users(text, text, text, uuid, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION owner_manage_user(uuid, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION owner_create_user(uuid, text, text, text, text, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION owner_list_active_sessions(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION owner_revoke_session(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION owner_live_counters() FROM PUBLIC;
REVOKE ALL ON FUNCTION owner_money_report(date, date, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION owner_global_search(text, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION owner_cross_tenant_view(text, uuid, text, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION owner_locate_certificate_tenant(uuid) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION owner_list_users(text, text, text, uuid, integer) TO astra_app;
GRANT EXECUTE ON FUNCTION owner_manage_user(uuid, text, text, text) TO astra_app;
GRANT EXECUTE ON FUNCTION owner_create_user(uuid, text, text, text, text, uuid, text) TO astra_app;
GRANT EXECUTE ON FUNCTION owner_list_active_sessions(integer) TO astra_app;
GRANT EXECUTE ON FUNCTION owner_revoke_session(uuid, text) TO astra_app;
GRANT EXECUTE ON FUNCTION owner_live_counters() TO astra_app;
GRANT EXECUTE ON FUNCTION owner_money_report(date, date, uuid) TO astra_app;
GRANT EXECUTE ON FUNCTION owner_global_search(text, integer) TO astra_app;
GRANT EXECUTE ON FUNCTION owner_cross_tenant_view(text, uuid, text, integer) TO astra_app;
GRANT EXECUTE ON FUNCTION owner_locate_certificate_tenant(uuid) TO astra_app;
