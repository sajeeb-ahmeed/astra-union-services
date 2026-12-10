-- R36: owner delete for platform notices/coupons. The append-only change
-- histories gain a DELETE action with a null after-state (before-state is
-- retained), and the app role gains DELETE on the two parent tables only.
-- Redeemed coupons stay undeletable in the API (order FK history).
ALTER TABLE platform_notice_changes DROP CONSTRAINT platform_notice_changes_action_check;
ALTER TABLE platform_notice_changes
  ADD CONSTRAINT platform_notice_changes_action_check
  CHECK (action IN ('CREATE','UPDATE','PUBLISH','DELETE'));
ALTER TABLE platform_notice_changes ALTER COLUMN after_state DROP NOT NULL;

ALTER TABLE platform_coupon_changes DROP CONSTRAINT platform_coupon_changes_action_check;
ALTER TABLE platform_coupon_changes
  ADD CONSTRAINT platform_coupon_changes_action_check
  CHECK (action IN ('CREATE','UPDATE','ACTIVE','DELETE'));
ALTER TABLE platform_coupon_changes ALTER COLUMN after_state DROP NOT NULL;

GRANT DELETE ON platform_notices, platform_coupons TO astra_app;
