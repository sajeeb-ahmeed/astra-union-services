-- Part A2 (Md add-on, 3 Dec 2026): owner-configurable AI provider fallback chain.
--
-- The owner adds providers/models by entering an API key (+ provider/model) in
-- the owner dashboard; no code change. The assistant tries them in position
-- order (after the server .env provider, when one is set) and falls back on
-- 429 / quota / 5xx / timeout. Keys are encrypted with the server-side AI key
-- (AI_HISTORY_ENCRYPTION_KEY) and never returned by any API — only a 4-char hint.
DO $$ BEGIN
 IF current_user = 'astra_app' OR pg_has_role('astra_app', current_user, 'MEMBER') THEN
  RAISE EXCEPTION 'The application role must not be or inherit the migration owner';
 END IF;
END $$;

CREATE TABLE ai_provider_slots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  position integer NOT NULL CHECK (position BETWEEN 1 AND 100),
  label text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 60),
  provider text NOT NULL CHECK (provider IN ('gemini', 'openai', 'anthropic', 'openai_compatible')),
  base_url text CHECK (base_url IS NULL OR (length(base_url) <= 300 AND base_url ~ '^https?://')),
  model text NOT NULL CHECK (length(btrim(model)) BETWEEN 1 AND 120),
  key_cipher text NOT NULL,
  key_hint text NOT NULL CHECK (length(key_hint) <= 8),
  supports_vision boolean NOT NULL DEFAULT false,
  enabled boolean NOT NULL DEFAULT true,
  last_status text NOT NULL DEFAULT 'untested'
    CHECK (last_status IN ('untested', 'ok', 'rate_limited', 'unavailable', 'timeout', 'auth_failed', 'invalid_reply')),
  last_error_code text,
  last_latency_ms integer,
  last_checked_at timestamptz,
  last_success_at timestamptz,
  cooldown_until timestamptz,
  success_count bigint NOT NULL DEFAULT 0,
  failure_count bigint NOT NULL DEFAULT 0,
  created_by uuid NOT NULL REFERENCES platform_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_provider_slots_position_idx ON ai_provider_slots(position, created_at);
REVOKE ALL ON ai_provider_slots FROM PUBLIC, astra_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ai_provider_slots TO astra_app;

-- Which model answered each request (label + model, never a key).
ALTER TABLE ai_interaction_audit_logs ADD COLUMN answered_by text CHECK (answered_by IS NULL OR length(answered_by) <= 200);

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
  'HELPDESK_TICKET_UPDATED',
  'AI_PROVIDER_CHANGED'));
