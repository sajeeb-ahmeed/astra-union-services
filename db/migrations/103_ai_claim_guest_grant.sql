-- Allow claim-guest re-encryption of ai_support_messages ciphertext into the signed-in user's scope.
DO $$ BEGIN
 IF current_user = 'astra_app' OR pg_has_role('astra_app', current_user, 'MEMBER') THEN
  RAISE EXCEPTION 'The application role must not be or inherit the migration owner';
 END IF;
END $$;

GRANT UPDATE (content, content_cipher) ON ai_support_messages TO astra_app;
