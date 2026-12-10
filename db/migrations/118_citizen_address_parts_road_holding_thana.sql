-- r36 data-gap: structured address parts the certificate/trade-licence
-- print and licence prefill need but the citizen record never held:
-- road / holding / thana for the permanent address, the same parts (plus
-- village, which only existed for permanent) for a separate present
-- address, and the house name / known-as pair (svc42 house fields).
-- Every column is nullable and added IF NOT EXISTS: existing citizens
-- stay valid and simply print/prefill blanks until the parts are saved.
ALTER TABLE citizens
  ADD COLUMN IF NOT EXISTS road_bn text CHECK (road_bn IS NULL OR length(road_bn) <= 150),
  ADD COLUMN IF NOT EXISTS road_en text CHECK (road_en IS NULL OR length(road_en) <= 150),
  ADD COLUMN IF NOT EXISTS holding_bn text CHECK (holding_bn IS NULL OR length(holding_bn) <= 50),
  ADD COLUMN IF NOT EXISTS holding_en text CHECK (holding_en IS NULL OR length(holding_en) <= 50),
  ADD COLUMN IF NOT EXISTS thana text CHECK (thana IS NULL OR length(thana) <= 80),
  ADD COLUMN IF NOT EXISTS house_name text CHECK (house_name IS NULL OR length(house_name) <= 150),
  ADD COLUMN IF NOT EXISTS house_known_as text CHECK (house_known_as IS NULL OR length(house_known_as) <= 150),
  ADD COLUMN IF NOT EXISTS present_village_bn text CHECK (present_village_bn IS NULL OR length(present_village_bn) <= 150),
  ADD COLUMN IF NOT EXISTS present_village_en text CHECK (present_village_en IS NULL OR length(present_village_en) <= 150),
  ADD COLUMN IF NOT EXISTS present_road_bn text CHECK (present_road_bn IS NULL OR length(present_road_bn) <= 150),
  ADD COLUMN IF NOT EXISTS present_road_en text CHECK (present_road_en IS NULL OR length(present_road_en) <= 150),
  ADD COLUMN IF NOT EXISTS present_holding_bn text CHECK (present_holding_bn IS NULL OR length(present_holding_bn) <= 50),
  ADD COLUMN IF NOT EXISTS present_holding_en text CHECK (present_holding_en IS NULL OR length(present_holding_en) <= 50),
  ADD COLUMN IF NOT EXISTS present_thana text CHECK (present_thana IS NULL OR length(present_thana) <= 80);
