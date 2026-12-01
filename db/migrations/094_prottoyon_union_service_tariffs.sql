-- Append-only: persist Prottoyon /register/union Step 3 per-service BN/EN fees & charter days.
ALTER TABLE tenant_service_configuration
  ADD COLUMN IF NOT EXISTS union_fee_bn_minor integer NOT NULL DEFAULT 0 CHECK (union_fee_bn_minor >= 0),
  ADD COLUMN IF NOT EXISTS union_fee_en_minor integer NOT NULL DEFAULT 0 CHECK (union_fee_en_minor >= 0),
  ADD COLUMN IF NOT EXISTS union_charter_days integer NOT NULL DEFAULT 0 CHECK (union_charter_days >= 0);
