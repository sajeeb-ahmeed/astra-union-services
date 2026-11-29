-- CERTASSETS-REASON-OPTIONAL (owner order, 29 Nov 2026): the change reason
-- for office certificate assets (logo / seal / chairman signature) becomes
-- OPTIONAL. Until now migration 050 forced every REPLACED/REMOVED change row
-- to carry a reason of 8-500 chars (CHECK action = 'UPLOADED' OR reason IS
-- NOT NULL, plus the 8-500 length CHECK), and the API mirrored that with
-- 422 REASON_REQUIRED — so the office could not update or remove an asset
-- without typing a reason. The owner ordered that updating simply works:
-- no reason needed.
--
-- The reason column itself is already nullable; this migration only relaxes
-- the two CHECKs: the action/reason NOT NULL rule is dropped, and a reason
-- that IS provided may be any non-empty text up to 500 chars (the min-8 rule
-- is gone). Existing rows are untouched — every historical reason still
-- satisfies the relaxed checks. Constraint names verified from
-- pg_constraint on the dev cluster (29 Nov 2026).

ALTER TABLE office_certificate_asset_changes DROP CONSTRAINT office_certificate_asset_changes_check;
ALTER TABLE office_certificate_asset_changes DROP CONSTRAINT office_certificate_asset_changes_reason_check;
ALTER TABLE office_certificate_asset_changes ADD CONSTRAINT office_certificate_asset_changes_reason_check CHECK (reason IS NULL OR length(btrim(reason)) BETWEEN 1 AND 500);
