-- Md 2026-12-09 (never-error rule): when every AI provider fails, the citizen
-- still gets a human deterministic answer — but the owner must SEE it.
-- ai_provider_alerts records each all-providers-down event with the
-- per-provider failure reasons (label/provider/model/kind/detail, never a
-- key) for the owner AI providers panel banner/count. last_error_detail
-- keeps the provider's own error code/message on each slot so "429" no
-- longer hides whether it was TPM, daily quota or a dead model.
-- invalid_request joins last_status for 400/404/413/422 provider rejections
-- (e.g. a decommissioned model id).

ALTER TABLE ai_provider_slots ADD COLUMN IF NOT EXISTS last_error_detail text
  CHECK (last_error_detail IS NULL OR length(last_error_detail) <= 300);

ALTER TABLE ai_provider_slots DROP CONSTRAINT IF EXISTS ai_provider_slots_last_status_check;
ALTER TABLE ai_provider_slots ADD CONSTRAINT ai_provider_slots_last_status_check CHECK (
  last_status IN ('untested', 'ok', 'rate_limited', 'unavailable', 'timeout', 'auth_failed', 'invalid_reply', 'invalid_request')
);

CREATE TABLE IF NOT EXISTS ai_provider_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempts_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  acknowledged_at timestamptz
);
CREATE INDEX IF NOT EXISTS ai_provider_alerts_created_idx ON ai_provider_alerts(created_at DESC);
REVOKE ALL ON ai_provider_alerts FROM PUBLIC, astra_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ai_provider_alerts TO astra_app;
