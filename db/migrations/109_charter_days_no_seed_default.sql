-- QA Fix 2 (C-2, 6 Dec 2026): migration 098 seeded
-- service_global_controls.default_charter_days = 7 for every service and
-- the AI quoted that seed as published fact ("৭ কর্মদিবস") while office
-- pages publish their own days or none. Remove the seed default:
-- the column becomes nullable with no default, and untouched seed rows
-- are cleared. Seed rows are distinguishable from owner-set rows:
-- the 098 seed inserted with updated_by NULL, and every owner write
-- path (part-c-phase2-routes) stamps updated_by with the acting owner.
-- Rows an owner ever touched keep their value.

ALTER TABLE service_global_controls
  ALTER COLUMN default_charter_days DROP DEFAULT,
  ALTER COLUMN default_charter_days DROP NOT NULL;

UPDATE service_global_controls
   SET default_charter_days = NULL
 WHERE default_charter_days = 7
   AND updated_by IS NULL;
