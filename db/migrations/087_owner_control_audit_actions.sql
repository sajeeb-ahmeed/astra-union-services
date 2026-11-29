-- R19 (Md decisions 29 Nov 2026): owner-dashboard control surfaces write
-- four new actions to the durable platform audit stream — office-user
-- management (incl. reviewer) and union-wise backup export/import.
ALTER TABLE platform_security_events DROP CONSTRAINT platform_security_events_action_check;
ALTER TABLE platform_security_events ADD CONSTRAINT platform_security_events_action_check CHECK (action IN (
  'OWNER_PASSWORD_CHANGED','OWNER_SESSIONS_REVOKED','OWNER_SESSION_REVOKED',
  'TENANT_CREATED','TENANT_STATUS_UPDATED',
  'LOGIN_FAILED','LOGIN_LOCKED_OUT',
  'PUBLIC_DATA_PURGED',
  'TENANT_SELF_REGISTERED','TENANT_VERIFIED','TENANT_VERIFICATION_REFUSED',
  'TENANT_BILLING_MODE_CHANGED','CERTIFICATE_FEES_CHANGED',
  'OWNER_OFFICE_USER_CREATED','OWNER_OFFICE_USER_UPDATED',
  'OWNER_BACKUP_EXPORTED','OWNER_BACKUP_IMPORTED'));
