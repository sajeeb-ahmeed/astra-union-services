-- DigitalUnion r29 Phase 3 (Harin-style AI rebuild — H6):
-- Owner-verified facts store with highest grounding precedence over model text
-- and initial system-verified facts seeded idempotently.

DO $$ BEGIN
  IF current_user = 'astra_app' OR pg_has_role('astra_app', current_user, 'MEMBER') THEN
    RAISE EXCEPTION 'The application role must not be or inherit the migration owner';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS ai_verified_facts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  topic text NOT NULL UNIQUE CHECK (length(btrim(topic)) BETWEEN 2 AND 80),
  bn_text text NOT NULL CHECK (length(btrim(bn_text)) BETWEEN 2 AND 2000),
  en_text text NOT NULL CHECK (length(btrim(en_text)) BETWEEN 2 AND 2000),
  banglish_text text NOT NULL DEFAULT '' CHECK (length(banglish_text) <= 2000),
  enabled boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 100 CHECK (sort_order BETWEEN 1 AND 10000),
  created_by uuid REFERENCES platform_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ai_verified_facts_enabled_idx
  ON ai_verified_facts (enabled, sort_order, topic);

REVOKE ALL ON ai_verified_facts FROM PUBLIC, astra_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ai_verified_facts TO astra_app;

INSERT INTO ai_verified_facts (topic, bn_text, en_text, banglish_text, enabled, sort_order)
VALUES
  (
    'office_hours',
    'ইউনিয়ন ও পৌরসভা অফিস রবি–বৃহঃ সকাল ৯:০০ – বিকাল ৫:০০ (সরকারি ছুটির দিন ব্যতীত) খোলা থাকে; অনলাইন আবেদন পোর্টালে ২৪ ঘণ্টা জমা দেওয়া যায়।',
    'Union and municipality offices are open Sun–Thu, 9:00 AM – 5:00 PM (excluding govt. holidays); online applications are accepted 24/7 via the portal.',
    'Office Robi theke Brihospotibar sokal 9ta - bikal 5ta (govt chhuti chara) khola thake; online avedon 24 ghonta kora jay.',
    true,
    10
  ),
  (
    'office_address',
    'সক্রিয় ও যাচাইকৃত অফিসসমূহের ঠিকানা ও তালিকা পোর্টালের /offices পাতায় পাওয়া যাবে (বেলাবো ইউনিয়ন পরিষদ ও নিবন্ধিত অন্যান্য কার্যালয়সহ)।',
    'Verified addresses and active office listings (including Belabo Union Parishad and registered offices) are published on the /offices page.',
    'Sokriyo ebong jachaikrito office-er thikana /offices page-e paben.',
    true,
    20
  ),
  (
    'support_hotline',
    'যাচাইকৃত হটলাইন/হোয়াটসঅ্যাপ ও ইমেইল সাপোর্ট চ্যানেল প্ল্যাটফর্ম সেটিংস থেকে প্রদর্শিত হয়; প্রয়োজনে /offices পাতা বা হেল্পডেস্ক টিকেটের মাধ্যমে যোগাযোগ করা যায়।',
    'Verified hotline/WhatsApp and support email channels are shown from official platform settings; citizens can also reach offices via /offices or a helpdesk ticket.',
    'Official hotline/WhatsApp o support email platform settings theke dekhano hoy; dorkare /offices ba helpdesk ticket babohar korun.',
    true,
    30
  ),
  (
    'fee_note',
    'আবেদন ও সনদ ফি কেবল লাইভ বিলিং ক্যালকুলেটর অনুযায়ী নির্ধারিত হয়; বাংলা, ইংরেজি বা দ্বিভাষিক সনদে নির্ধারিত ফি প্রযোজ্য হতে পারে।',
    'Application and certificate fees are determined strictly by the live billing calculator; separate or bilingual fees apply depending on the chosen certificate language.',
    'Application o sonod fee shudhu live billing calculator onujayi nirdharito hoy; Bangla, English ba dutoi nile alada fee projojjo.',
    true,
    40
  ),
  (
    'verify_method',
    'সনদ বা আবেদন যাচাই করতে সনদের QR কোড স্ক্যান করুন অথবা ১৪ অঙ্কের সনদ নম্বর / আবেদনের রেফারেন্স নম্বর /verify পাতায় বা এই চ্যাটে লিখুন।',
    'To verify a certificate or application, scan the certificate QR code or enter the 14-digit certificate number / application reference on /verify or directly in this chat.',
    'Sonod ba avedon jachai korte QR code scan korun othoba 14 digit sonod number / application reference /verify page ba ei chat-e likhun.',
    true,
    50
  ),
  (
    'free_vs_fee_status',
    'কোনো সেবা নোটিশ বা সরকারি তফসিল অনুযায়ী বিনামূল্যে ঘোষিত না হলে নির্ধারিত ফি প্রযোজ্য; নোটিশ ও তফসিলে ভিন্নতা থাকলে চ্যাট স্পষ্টভাবে তা জানিয়ে দেবে।',
    'Scheduled fees apply unless an official fee policy or published notice marks a service free; if a published notice conflicts with a fee schedule, both figures are disclosed.',
    'Kono sheba official bhabe free ghoshona na thakle nirdharito fee projojjo; notice o schedule-e difference thakle duto-i bola hobe.',
    true,
    60
  )
ON CONFLICT (topic) DO NOTHING;

ALTER TABLE platform_security_events DROP CONSTRAINT platform_security_events_action_check;
ALTER TABLE platform_security_events ADD CONSTRAINT platform_security_events_action_check CHECK (action IN (
  'OWNER_PASSWORD_CHANGED','OWNER_SESSIONS_REVOKED','OWNER_SESSION_REVOKED',
  'TENANT_CREATED','TENANT_STATUS_UPDATED',
  'LOGIN_FAILED','LOGIN_LOCKED_OUT',
  'PUBLIC_DATA_PURGED',
  'TENANT_SELF_REGISTERED','TENANT_VERIFIED','TENANT_VERIFICATION_REFUSED',
  'TENANT_BILLING_MODE_CHANGED','CERTIFICATE_FEES_CHANGED',
  'OWNER_OFFICE_USER_CREATED','OWNER_OFFICE_USER_UPDATED',
  'OWNER_BACKUP_EXPORTED','OWNER_BACKUP_IMPORTED',
  'OWNER_USER_MANAGED','OWNER_USER_CREATED','OWNER_USER_PASSWORD_RESET',
  'OWNER_SERVICE_TOGGLED','OWNER_CHARTER_UPDATED',
  'OWNER_NOTIFICATION_UPDATED','OWNER_SYSTEM_SETTINGS_UPDATED',
  'OWNER_SECURITY_SETTINGS_UPDATED','OWNER_IP_BLOCKED','OWNER_IP_UNBLOCKED',
  'OWNER_FULL_BACKUP_EXPORTED','OWNER_FULL_BACKUP_RESTORED',
  'OWNER_CERTIFICATE_REVOKED','OWNER_PERMISSION_UPDATED',
  'OWNER_TEMPLATE_UPDATED',
  'HELPDESK_TICKET_UPDATED',
  'AI_PROVIDER_CHANGED',
  'AI_VERIFIED_FACT_CHANGED'));
