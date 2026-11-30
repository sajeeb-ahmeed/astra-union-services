-- Citizen home-office model (owner decision, 30 Nov 2026): a citizen's office
-- is the union in their PERMANENT address. There is no office selector at
-- registration or on forms; the office resolves from the permanent-address
-- geography. Changing the permanent address to another covered union changes
-- the citizen's office for NEW applications; existing applications and
-- certificates stay with their original office (history never moves).
--
-- A citizen row can only change tenant while NOTHING tenant-scoped references
-- it: applications, attachments, print_requests, citizen_documents and
-- citizen_artifact_deletions all carry composite FKs (tenant_id, citizen_id)
-- -> citizens(tenant_id, id). With history present the move is refused and
-- the API reports the mismatch instead of moving history.
--
-- move_citizen_home is the one narrow SECURITY DEFINER path for the move
-- (the tenant_scope RLS policies make a tenant_id change impossible for the
-- application role: USING needs the old tenant, WITH CHECK the new one).
-- The owner policies below follow the migration-009 guarded pattern and
-- admit ONLY the migration owner, who owns this function; the request role
-- keeps tenant_scope and must never inherit the owner role.
DO $$
DECLARE
  target_table text;
  owner_oid oid := (SELECT oid FROM pg_roles WHERE rolname = current_user);
BEGIN
  IF current_user = 'astra_app'
     OR pg_has_role('astra_app', current_user, 'MEMBER') THEN
    RAISE EXCEPTION 'The application role must not be or inherit the migration owner';
  END IF;

  FOREACH target_table IN ARRAY ARRAY[
    'citizens', 'sessions',
    'attachments', 'print_requests', 'citizen_documents',
    'citizen_artifact_deletions'
  ] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = target_table
        AND c.relowner = owner_oid AND c.relrowsecurity AND c.relforcerowsecurity
    ) THEN
      RAISE EXCEPTION 'Expected a forced-RLS table owned by the migration role: %', target_table;
    END IF;
    EXECUTE format(
      'CREATE POLICY home_move_definer_read ON public.%I FOR SELECT TO %I USING (true)',
      target_table, current_user
    );
  END LOOP;

  FOREACH target_table IN ARRAY ARRAY['citizens', 'sessions'] LOOP
    EXECUTE format(
      'CREATE POLICY home_move_definer_update ON public.%I FOR UPDATE TO %I USING (true) WITH CHECK (true)',
      target_table, current_user
    );
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION move_citizen_home(
  p_citizen_id uuid,
  p_from_tenant uuid,
  p_to_tenant uuid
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
    -- A staff-created record without an account stays with its office.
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

  -- Per-office identity-number uniqueness: another citizen of the target
  -- office already holds this NID / birth-registration number.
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
    UPDATE citizens SET tenant_id = p_to_tenant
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
