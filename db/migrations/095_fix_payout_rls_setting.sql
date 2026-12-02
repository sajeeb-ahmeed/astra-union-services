-- Append-only: fix RLS setting name to astra.tenant_id (matches db.ts).
DROP POLICY IF EXISTS tenant_union_payout_isolation ON tenant_union_payout_accounts;
CREATE POLICY tenant_union_payout_isolation ON tenant_union_payout_accounts
  USING (tenant_id = nullif(current_setting('astra.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('astra.tenant_id', true), '')::uuid);
