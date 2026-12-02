-- Part C Phase 3: Certificate Builder (47 services, Owner-only, locked V7 layout chrome).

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
  'OWNER_TEMPLATE_UPDATED'));

CREATE TABLE IF NOT EXISTS certificate_templates (
  service_no integer PRIMARY KEY CHECK (service_no BETWEEN 1 AND 47),
  header_bn text NOT NULL DEFAULT '',
  header_en text NOT NULL DEFAULT '',
  address_bn text NOT NULL DEFAULT '',
  address_en text NOT NULL DEFAULT '',
  title_bn text NOT NULL DEFAULT '',
  title_en text NOT NULL DEFAULT '',
  body_bn text NOT NULL DEFAULT '',
  body_en text NOT NULL DEFAULT '',
  footer_bn text NOT NULL DEFAULT '',
  footer_en text NOT NULL DEFAULT '',
  selected_fields jsonb NOT NULL DEFAULT '[]'::jsonb,
  bilingual_enabled boolean NOT NULL DEFAULT true,
  enabled boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  updated_by uuid REFERENCES platform_users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON certificate_templates TO astra_app;

INSERT INTO certificate_templates (service_no)
SELECT gs FROM generate_series(1, 47) AS gs
ON CONFLICT (service_no) DO NOTHING;

CREATE TABLE IF NOT EXISTS certificate_template_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_no integer NOT NULL REFERENCES certificate_templates(service_no) ON DELETE CASCADE,
  action text NOT NULL CHECK (action IN ('update','copy','toggle','reset')),
  previous_data jsonb,
  next_data jsonb,
  actor_user_id uuid REFERENCES platform_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS certificate_template_changes_svc_idx
  ON certificate_template_changes (service_no, created_at DESC);
GRANT SELECT, INSERT ON certificate_template_changes TO astra_app;
