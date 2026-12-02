-- G-P2: optional address parts on citizen records (village BN/EN, post office,
-- post code) so My Profile Section 3 can save them and prefill licence forms
-- (services 36, 41, 42) without altering any service form schema.
ALTER TABLE citizens
  ADD COLUMN village_bn text CHECK (length(village_bn) <= 150),
  ADD COLUMN village_en text CHECK (length(village_en) <= 150),
  ADD COLUMN post_office text CHECK (length(post_office) <= 80),
  ADD COLUMN post_code text CHECK (length(post_code) <= 20);
