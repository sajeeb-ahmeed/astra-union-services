-- Prottoyon Admin Flow (Capture #2, 30 Nov 2026):
-- 1) Expand account_types with all 21 Prottoyon employeer account types while
--    preserving existing codes/names and enforce_membership_account_type().
-- 2) Persist Prottoyon /register/employeer metadata on office_account_requests.
-- 3) Store optional /register/union Step 4 payout/bank details per union tenant.

ALTER TABLE account_types
  ADD COLUMN IF NOT EXISTS prottoyon_employeer boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS prottoyon_order integer,
  ADD COLUMN IF NOT EXISTS prottoyon_label text;

INSERT INTO account_types(code,name_bn,name_en,office_types,role,status,sort_order) VALUES
  ('administrator','প্রশাসক','Administrator','{UNION,MUNICIPALITY,CITY_CORPORATION}','approver','confirmed',200),
  ('mayor_it_officer','মেয়র সচিব','IT Officer','{MUNICIPALITY,CITY_CORPORATION}','reviewer','confirmed',205),
  ('municipal_executive_officer','পৌর নির্বাহী কর্মকর্তা','Municipal executive officer','{MUNICIPALITY}','admin','confirmed',208),
  ('councilor','কাউন্সিলর','Councilor','{MUNICIPALITY,CITY_CORPORATION}','staff','confirmed',215),
  ('reserved_female_councilor','সংরক্ষিত কাউন্সিলর','Reserved Female Councilor','{MUNICIPALITY,CITY_CORPORATION}','staff','confirmed',218),
  ('ward_secretary','ওয়ার্ড সচিব','Ward Secretary','{MUNICIPALITY,CITY_CORPORATION}','reviewer','confirmed',222),
  ('reserved_ward_secretary','সংরক্ষিত ওয়ার্ড সচিব','Reserved Ward Secretary','{MUNICIPALITY,CITY_CORPORATION}','reviewer','confirmed',225),
  ('up_acting_chairman','ভারপ্রাপ্ত চেয়ারম্যান','Union Chairman in charge','{UNION}','approver','confirmed',15),
  ('up_ward_secretary','ইউনিয়ন চেয়ারম্যান সচিব','Union Ward Secretary','{UNION}','reviewer','confirmed',35),
  ('panel_mayor','প্যানেল মেয়র','Panel Mayor','{MUNICIPALITY,CITY_CORPORATION}','approver','confirmed',115),
  ('acting_councilor','ভারপ্রাপ্ত কাউন্সিলর','Councilor In Charge','{MUNICIPALITY,CITY_CORPORATION}','staff','confirmed',228),
  ('accounts_assistant','হিসাব সহকারী','Accounts Assistant','{UNION,MUNICIPALITY,CITY_CORPORATION}','finance','confirmed',330),
  ('accounts_assistant_operator','হিসাব সহকারী কাম কম্পিউটার অপারেটর','Accounts Assistant cum Computer Operator','{UNION,MUNICIPALITY,CITY_CORPORATION}','finance','confirmed',335),
  ('data_entry_user','তথ্য ইনপুটকারী ইউজার','Data Entry User','{UNION,MUNICIPALITY,CITY_CORPORATION}','staff','confirmed',340),
  ('data_verifier_user','তথ্য যাচাইকারী ইউজার','Data Verifier User','{UNION,MUNICIPALITY,CITY_CORPORATION}','reviewer','confirmed',345),
  ('data_approve_signatory_user','তথ্য অনুমোদন ও স্বাক্ষরকারী ইউজার','Data Approve & Signatory User','{UNION,MUNICIPALITY,CITY_CORPORATION}','approver','confirmed',350)
ON CONFLICT (code) DO UPDATE SET
  name_bn = EXCLUDED.name_bn,
  name_en = EXCLUDED.name_en,
  office_types = EXCLUDED.office_types,
  role = EXCLUDED.role,
  status = EXCLUDED.status;

UPDATE account_types SET prottoyon_employeer = true, prottoyon_order = v.ord, prottoyon_label = v.lbl
FROM (VALUES
  ('municipality_mayor',           1,  'মেয়র (Mayor)'),
  ('administrator',                2,  'প্রশাসক (Administrator)'),
  ('mayor_it_officer',             3,  'মেয়র সচিব (IT Officer)'),
  ('up_secretary',                 4,  'ইউনিয়ন সচিব (UP Secretary)'),
  ('municipal_executive_officer',  5,  'পৌর নির্বাহী কর্মকর্তা (Municipal executive officer)'),
  ('councilor',                    6,  'কাউন্সিলর (Councilor)'),
  ('reserved_female_councilor',    7,  'সংরক্ষিত কাউন্সিলর (Reserved Female Councilor)'),
  ('ward_secretary',               8,  'ওয়ার্ড সচিব (Ward Secretary)'),
  ('reserved_ward_secretary',      9,  'সংরক্ষিত ওয়ার্ড সচিব (Reserved Ward Secretary)'),
  ('digital_centre_entrepreneur',  10, 'স্মার্ট সেন্টার উদ্যোক্তা (UDC)'),
  ('up_chairman',                  11, 'ইউনিয়ন চেয়ারম্যান (Union Chairman)'),
  ('up_acting_chairman',           12, 'ভারপ্রাপ্ত চেয়ারম্যান (Union Chairman in charge)'),
  ('up_panel_chairman',            13, 'প্যানেল চেয়ারম্যান (Panel Chairman)'),
  ('up_ward_secretary',            14, 'ইউনিয়ন চেয়ারম্যান সচিব (Union Ward Secretary)'),
  ('panel_mayor',                  15, 'প্যানেল মেয়র (Panel Mayor)'),
  ('acting_councilor',             16, 'ভারপ্রাপ্ত কাউন্সিলর (Councilor In Charge)'),
  ('accounts_assistant',           17, 'হিসাব সহকারী (Accounts Assistant)'),
  ('accounts_assistant_operator',  18, 'হিসাব সহকারী কাম কম্পিউটার অপারেটর (Accounts Assistant cum Computer Operator)'),
  ('data_entry_user',              19, 'তথ্য ইনপুটকারী ইউজার (Data Entry User)'),
  ('data_verifier_user',           20, 'তথ্য যাচাইকারী ইউজার (Data Verifier User)'),
  ('data_approve_signatory_user',  21, 'তথ্য অনুমোদন ও স্বাক্ষরকারী ইউজার (Data Approve & Signatory User)')
) AS v(code, ord, lbl)
WHERE account_types.code = v.code;

ALTER TABLE office_account_requests
  ADD COLUMN IF NOT EXISTS applicant_name_bn text,
  ADD COLUMN IF NOT EXISTS applicant_name_en text,
  ADD COLUMN IF NOT EXISTS nid_hint text,
  ADD COLUMN IF NOT EXISTS address_type text,
  ADD COLUMN IF NOT EXISTS division_code text,
  ADD COLUMN IF NOT EXISTS district_code text,
  ADD COLUMN IF NOT EXISTS upazila_code text,
  ADD COLUMN IF NOT EXISTS local_body_code text;

CREATE TABLE IF NOT EXISTS tenant_union_payout_accounts (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  payout_method text NOT NULL CHECK (payout_method IN ('bank','bkash','rocket')),
  recipient_name text,
  email text,
  mobile text,
  account_name text,
  bank_name text,
  branch_name text,
  bank_account_no text,
  routing_no text,
  points_number text,
  reference_id text NOT NULL UNIQUE,
  chairman_nid_hint text,
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE ON tenant_union_payout_accounts TO astra_app;
ALTER TABLE tenant_union_payout_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_union_payout_accounts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_union_payout_isolation ON tenant_union_payout_accounts;
CREATE POLICY tenant_union_payout_isolation ON tenant_union_payout_accounts
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
