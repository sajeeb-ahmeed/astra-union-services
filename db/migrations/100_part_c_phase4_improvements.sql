-- Part C Phase 4: Helpdesk Ticket System, Guide Videos, Analytics Charts & Commission Summary.

DO $$ BEGIN
 IF current_user = 'astra_app' OR pg_has_role('astra_app', current_user, 'MEMBER') THEN
  RAISE EXCEPTION 'The application role must not be or inherit the migration owner';
 END IF;
END $$;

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
  'OWNER_CERTIFICATE_REVOKED','OWNER_PERMISSION_UPDATED',
  'OWNER_TEMPLATE_UPDATED',
  'HELPDESK_TICKET_UPDATED'));

CREATE TABLE IF NOT EXISTS helpdesk_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_no text UNIQUE NOT NULL,
  user_id uuid NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  tenant_id uuid REFERENCES tenants(id) ON DELETE SET NULL,
  subject text NOT NULL CHECK (char_length(subject) BETWEEN 3 AND 160),
  category text NOT NULL CHECK (category IN ('certificate','payment','account','technical','other')),
  message text NOT NULL CHECK (char_length(message) BETWEEN 5 AND 2000),
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high')),
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','IN_PROGRESS','RESOLVED','CLOSED')),
  admin_reply text NOT NULL DEFAULT '',
  replied_by uuid REFERENCES platform_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS helpdesk_tickets_user_idx ON helpdesk_tickets (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS helpdesk_tickets_status_idx ON helpdesk_tickets (status, created_at DESC);
GRANT SELECT, INSERT, UPDATE ON helpdesk_tickets TO astra_app;

CREATE TABLE IF NOT EXISTS guide_videos (
  id serial PRIMARY KEY,
  slug text UNIQUE NOT NULL,
  title_bn text NOT NULL,
  title_en text NOT NULL,
  summary_bn text NOT NULL,
  summary_en text NOT NULL,
  duration_text text NOT NULL,
  target_role text NOT NULL CHECK (target_role IN ('all','citizen','staff','approver','owner')),
  video_url text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0
);
GRANT SELECT ON guide_videos TO astra_app;

INSERT INTO guide_videos (slug, title_bn, title_en, summary_bn, summary_en, duration_text, target_role, video_url, sort_order)
VALUES
  ('citizen-apply', 'নাগরিক আবেদন ও ফি পরিশোধ গাইড', 'Citizen Application & Payment Guide', 'প্রোফাইল তৈরি, ৪৭টি সেবার আবেদন, বিকাশ/নগদ/কার্ডে ফি ও সনদ ডাউনলোড ধাপ।', 'Register profile, apply across 47 services, settle via bKash/Nagad/Card & download PDF.', '03:20', 'citizen', '/guide#guide-citizen', 1),
  ('udc-operator', 'উদ্যোক্তা ও অফিস স্টাফ কর্মপ্রবাহ', 'Entrepreneur & Staff Workflow', 'ওয়াক-ইন নাগরিক নিবন্ধন, এনআইডি স্ক্যান অটো-ফিল, অফলাইন খসড়া ও জমা।', 'Walk-in registration, NID scan auto-fill, offline draft recovery & submission.', '04:10', 'staff', '/guide#guide-staff', 2),
  ('chairman-approval', 'চেয়ারম্যান অনুমোদন ও ডিজিটাল স্বাক্ষর', 'Chairman Approval & Digital Signature', '৫টি পেন্ডিং কিউ পরিচালনা, সংশোধন নির্দেশ, অটো-সিল স্বাক্ষর এবং সনদ ইস্যু।', 'Review queues, request corrections, auto-seal/signature & issue QR certificates.', '03:45', 'approver', '/guide#guide-chairman', 3),
  ('verify-qr', 'QR কোড ও ১৪ ডিজিট সনদ যাচাই', 'QR Code & 14-digit Certificate Verification', 'ক্যামেরা QR স্ক্যান বা সনদ নম্বর দিয়ে ব্যাংক/অফিসে তাৎক্ষণিক সত্যতা যাচাই।', 'Instant verification by QR scan or 14-digit sonod number at any bank or office.', '02:05', 'all', '/verify', 4)
ON CONFLICT (slug) DO NOTHING;

-- SECURITY DEFINER cross-tenant analytics & owner helpdesk helpers (bypassing tenant RLS safely)
CREATE OR REPLACE FUNCTION owner_list_helpdesk_tickets()
RETURNS TABLE (
  id uuid,
  ticket_no text,
  user_id uuid,
  tenant_id uuid,
  user_name text,
  user_email text,
  tenant_name_bn text,
  subject text,
  category text,
  message text,
  priority text,
  status text,
  admin_reply text,
  created_at timestamptz,
  updated_at timestamptz
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT t.id, t.ticket_no, t.user_id, t.tenant_id,
         u.display_name, u.email, tn.name_bn,
         t.subject, t.category, t.message, t.priority, t.status, t.admin_reply,
         t.created_at, t.updated_at
  FROM helpdesk_tickets t
  LEFT JOIN platform_users u ON u.id = t.user_id
  LEFT JOIN tenants tn ON tn.id = t.tenant_id
  ORDER BY CASE t.status WHEN 'OPEN' THEN 0 WHEN 'IN_PROGRESS' THEN 1 WHEN 'RESOLVED' THEN 2 ELSE 3 END,
           t.created_at DESC
  LIMIT 100;
$$;
GRANT EXECUTE ON FUNCTION owner_list_helpdesk_tickets() TO astra_app;

CREATE OR REPLACE FUNCTION owner_analytics_overview()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  daily jsonb;
  top_services jsonb;
  commission_summary jsonb;
  sig_count integer;
  tenant_count integer;
BEGIN
  SELECT COALESCE(jsonb_agg(row_to_json(d)), '[]'::jsonb) INTO daily
  FROM (
    SELECT to_char(day::date, 'YYYY-MM-DD') AS day,
           COALESCE(COUNT(a.id), 0)::int AS applications,
           COALESCE(COUNT(c.id), 0)::int AS issued
    FROM generate_series((CURRENT_DATE - INTERVAL '6 days')::date, CURRENT_DATE, INTERVAL '1 day') AS day
    LEFT JOIN applications a ON a.created_at::date = day::date
    LEFT JOIN certificates c ON c.issued_at::date = day::date
    GROUP BY day
    ORDER BY day ASC
  ) d;

  SELECT COALESCE(jsonb_agg(row_to_json(s)), '[]'::jsonb) INTO top_services
  FROM (
    SELECT a.service_no, COUNT(*)::int AS count
    FROM applications a
    GROUP BY a.service_no
    ORDER BY count DESC, a.service_no ASC
    LIMIT 8
  ) s;

  SELECT jsonb_build_object(
    'totalApplyMinor', COALESCE(SUM(total_minor), 0)::bigint,
    'totalCommissionMinor', COALESCE(SUM(commission_minor), 0)::bigint,
    'paymentCount', COUNT(*)::int
  ) INTO commission_summary
  FROM application_apply_payments;

  SELECT COUNT(DISTINCT tenant_id)::int INTO sig_count
  FROM office_certificate_assets
  WHERE kind = 'SIGNATURE' AND removed = false;

  SELECT COUNT(*)::int INTO tenant_count
  FROM tenants WHERE status = 'ACTIVE';

  RETURN jsonb_build_object(
    'daily', daily,
    'topServices', top_services,
    'commission', commission_summary,
    'signatureOffices', sig_count,
    'activeOffices', tenant_count
  );
END;
$$;
GRANT EXECUTE ON FUNCTION owner_analytics_overview() TO astra_app;
