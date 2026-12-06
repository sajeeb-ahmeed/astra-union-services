-- QA Fix 5 (C-4, 6 Dec 2026): when OTP delivery fails, the API deletes
-- the just-inserted challenge row so the failed send does not consume
-- the hourly/resend budget. Migration 022 granted only SELECT, INSERT,
-- UPDATE — the refund needs DELETE.

GRANT DELETE ON otp_challenges TO astra_app;
