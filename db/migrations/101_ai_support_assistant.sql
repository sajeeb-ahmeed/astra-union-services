-- AI Support Assistant (Phase 1): persistent session memory, message log, and union admin ticket reply helper.

DO $$ BEGIN
 IF current_user = 'astra_app' OR pg_has_role('astra_app', current_user, 'MEMBER') THEN
  RAISE EXCEPTION 'The application role must not be or inherit the migration owner';
 END IF;
END $$;

CREATE TABLE IF NOT EXISTS ai_support_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  tenant_id uuid REFERENCES tenants(id) ON DELETE SET NULL,
  user_role text NOT NULL,
  surface text NOT NULL DEFAULT 'workspace',
  title text NOT NULL DEFAULT 'নতুন কথোপকথন',
  last_service_no integer,
  last_tracking_ref text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_support_sessions_user_idx ON ai_support_sessions (user_id, updated_at DESC);
GRANT SELECT, INSERT, UPDATE ON ai_support_sessions TO astra_app;

CREATE TABLE IF NOT EXISTS ai_support_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES ai_support_sessions(id) ON DELETE CASCADE,
  sender text NOT NULL CHECK (sender IN ('user', 'assistant')),
  content text NOT NULL CHECK (char_length(content) BETWEEN 1 AND 8000),
  context_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  ticket_id uuid REFERENCES helpdesk_tickets(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_support_messages_session_idx ON ai_support_messages (session_id, created_at ASC);
GRANT SELECT, INSERT ON ai_support_messages TO astra_app;

-- Read-only SECURITY DEFINER helper so union office admin / chairman can list tickets belonging to their own union only.
CREATE OR REPLACE FUNCTION tenant_list_helpdesk_tickets(p_tenant_id uuid)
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
SET search_path = public, pg_temp
AS $$
  SELECT t.id, t.ticket_no, t.user_id, t.tenant_id,
         u.display_name, u.email, tn.name_bn,
         t.subject, t.category, t.message, t.priority, t.status, t.admin_reply,
         t.created_at, t.updated_at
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

-- Write helper scoped strictly to p_tenant_id for office admin / chairman ticket replies.
CREATE OR REPLACE FUNCTION tenant_reply_helpdesk_ticket(
  p_ticket_id uuid,
  p_tenant_id uuid,
  p_status text,
  p_reply text,
  p_actor_id uuid
)
RETURNS TABLE (
  id uuid,
  ticket_no text,
  user_id uuid,
  tenant_id uuid,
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
SET search_path = public, pg_temp
AS $$
  UPDATE helpdesk_tickets
  SET status = COALESCE(p_status, helpdesk_tickets.status),
      admin_reply = COALESCE(p_reply, helpdesk_tickets.admin_reply),
      replied_by = p_actor_id,
      updated_at = clock_timestamp()
  WHERE helpdesk_tickets.id = p_ticket_id
    AND helpdesk_tickets.tenant_id = p_tenant_id
  RETURNING helpdesk_tickets.id, helpdesk_tickets.ticket_no, helpdesk_tickets.user_id,
            helpdesk_tickets.tenant_id, helpdesk_tickets.subject, helpdesk_tickets.category,
            helpdesk_tickets.message, helpdesk_tickets.priority, helpdesk_tickets.status,
            helpdesk_tickets.admin_reply, helpdesk_tickets.created_at, helpdesk_tickets.updated_at;
$$;
REVOKE ALL ON FUNCTION tenant_reply_helpdesk_ticket(uuid, uuid, text, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tenant_reply_helpdesk_ticket(uuid, uuid, text, text, uuid) TO astra_app;
