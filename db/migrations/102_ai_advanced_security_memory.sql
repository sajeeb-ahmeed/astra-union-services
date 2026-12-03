-- Part C: Advanced AI Support Assistant, 20-Rule Security Hardening, Guest Device Memory & Encrypted History.

DO $$ BEGIN
 IF current_user = 'astra_app' OR pg_has_role('astra_app', current_user, 'MEMBER') THEN
  RAISE EXCEPTION 'The application role must not be or inherit the migration owner';
 END IF;
END $$;

-- 1. Allow guest (signed-out) sessions scoped by guest_device_id and store encrypted user memory & off-topic counter.
ALTER TABLE ai_support_sessions ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE ai_support_sessions ADD COLUMN IF NOT EXISTS guest_device_id text;
ALTER TABLE ai_support_sessions ADD COLUMN IF NOT EXISTS off_topic_streak integer NOT NULL DEFAULT 0;
ALTER TABLE ai_support_sessions ADD COLUMN IF NOT EXISTS user_memory_cipher text NOT NULL DEFAULT '';
ALTER TABLE ai_support_sessions ADD COLUMN IF NOT EXISTS claimed_from_guest_at timestamptz;

ALTER TABLE ai_support_sessions DROP CONSTRAINT IF EXISTS ai_support_sessions_owner_check;
ALTER TABLE ai_support_sessions ADD CONSTRAINT ai_support_sessions_owner_check
  CHECK (user_id IS NOT NULL OR (guest_device_id IS NOT NULL AND char_length(guest_device_id) BETWEEN 12 AND 120));

CREATE INDEX IF NOT EXISTS ai_support_sessions_guest_idx
  ON ai_support_sessions (guest_device_id, updated_at DESC)
  WHERE guest_device_id IS NOT NULL;

-- 2. Durable per-user long-term encrypted AI memory (survives across sessions and devices after sign-in).
CREATE TABLE IF NOT EXISTS ai_user_memory (
  user_id uuid PRIMARY KEY REFERENCES platform_users(id) ON DELETE CASCADE,
  memory_cipher text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON ai_user_memory TO astra_app;

-- 3. Encrypted message ciphertext at rest on ai_support_messages.
ALTER TABLE ai_support_messages ADD COLUMN IF NOT EXISTS content_cipher text NOT NULL DEFAULT '';

-- 4. Owner-visible AI interaction & security audit logs (no raw secrets/PII, redacted summary only).
CREATE TABLE IF NOT EXISTS ai_interaction_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid REFERENCES ai_support_sessions(id) ON DELETE SET NULL,
  user_id uuid REFERENCES platform_users(id) ON DELETE SET NULL,
  guest_device_hash text,
  tenant_id uuid REFERENCES tenants(id) ON DELETE SET NULL,
  user_role text NOT NULL,
  surface text NOT NULL,
  intent_category text NOT NULL,
  redacted_topic text NOT NULL,
  sources_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  security_flag text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_interaction_audit_logs_time_idx
  ON ai_interaction_audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS ai_interaction_audit_logs_flag_idx
  ON ai_interaction_audit_logs (security_flag, created_at DESC)
  WHERE security_flag IS NOT NULL;
GRANT SELECT, INSERT ON ai_interaction_audit_logs TO astra_app;

-- 5. Escalation transcript handoff column on Part C helpdesk_tickets.
ALTER TABLE helpdesk_tickets ADD COLUMN IF NOT EXISTS chat_transcript text NOT NULL DEFAULT '';

DROP FUNCTION IF EXISTS owner_list_helpdesk_tickets();
CREATE FUNCTION owner_list_helpdesk_tickets()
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
  chat_transcript text,
  created_at timestamptz,
  updated_at timestamptz
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT t.id, t.ticket_no, t.user_id, t.tenant_id,
         u.display_name, u.email, tn.name_bn,
         t.subject, t.category, t.message, t.priority, t.status, t.admin_reply,
         t.chat_transcript, t.created_at, t.updated_at
  FROM helpdesk_tickets t
  LEFT JOIN platform_users u ON u.id = t.user_id
  LEFT JOIN tenants tn ON tn.id = t.tenant_id
  ORDER BY CASE t.status WHEN 'OPEN' THEN 0 WHEN 'IN_PROGRESS' THEN 1 WHEN 'RESOLVED' THEN 2 ELSE 3 END,
           t.created_at DESC
  LIMIT 100;
$$;
REVOKE ALL ON FUNCTION owner_list_helpdesk_tickets() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION owner_list_helpdesk_tickets() TO astra_app;

DROP FUNCTION IF EXISTS tenant_list_helpdesk_tickets(uuid);
CREATE FUNCTION tenant_list_helpdesk_tickets(p_tenant_id uuid)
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
  chat_transcript text,
  created_at timestamptz,
  updated_at timestamptz
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT t.id, t.ticket_no, t.user_id, t.tenant_id,
         u.display_name, u.email, tn.name_bn,
         t.subject, t.category, t.message, t.priority, t.status, t.admin_reply,
         t.chat_transcript, t.created_at, t.updated_at
  FROM helpdesk_tickets t
  LEFT JOIN platform_users u ON u.id = t.user_id
  LEFT JOIN tenants tn ON tn.id = t.tenant_id
  WHERE t.tenant_id = p_tenant_id
  ORDER BY CASE t.status WHEN 'OPEN' THEN 0 WHEN 'IN_PROGRESS' THEN 1 WHEN 'RESOLVED' THEN 2 ELSE 3 END,
           t.created_at DESC
  LIMIT 100;
$$;
REVOKE ALL ON FUNCTION tenant_list_helpdesk_tickets(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tenant_list_helpdesk_tickets(uuid) TO astra_app;
