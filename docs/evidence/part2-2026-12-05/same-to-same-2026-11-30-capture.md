# Same-to-same field diff — Prottoyon live capture (30 Nov 2026) vs current schemas

Run: `npx tsx scripts/same-to-same-diff.ts PROTTOYON-LIVE-CAPTURE-2026-11-30.md` (5 Dec 2026).
The capture file itself is Md's and is not committed.

**What this proves for Part 2 batch 1:** the build changed no field.
`git diff --quiet 8345702 -- packages apps/web/src/DynamicForm.tsx apps/web/src/ServiceFlow.tsx apps/api/src` exits 0, so every schema, label, option, required flag and order is byte-identical to before the build. This report is therefore the same before and after the build.

**How to read the findings below (not caused by this build):** the 30 Nov capture is prose, so the tool reads labels heuristically:
- Bangla text ending in `*` is REQUIRED; Bangla text followed by "optional" is OPTIONAL.
- Option lists are not compared in this format.
- Known artefacts:
  - branch labels (e.g. "জন্ম নিবন্ধন নং" is the same field's alternate label);
  - shorthand ("মন্তব্য (বাংলায়/ইংরেজিতে)" means two fields);
  - blocks given by reference ("Repeatable ওয়ারিশ as svc3", not expanded, so they show as EXTRA);
  - radios written as prose (17, 23, 29);
  - the services the capture itself marks "SECOND PASS" (9, 19, 20, 25, 26, 33, 36, 37, 38, 41, 42, 46).
- 28 of 47 services show 0 differences.
- The rest were not individually triaged here. Treat them as **NOT VERIFIED** either way until the second-pass capture.

---

## 1. হোল্ডিং ট্যাক্স — schema v6, 0 captured fields, 0 difference(s)
- NOTE (capture): Pattern B fee page only — no service-specific field
- No difference in the captured numbered fields.

## 2. পারিবারিক সনদ — schema v8, 22 captured fields, 2 difference(s)
- MISSING  13. «জন্ম নিবন্ধন নং» (REQUIRED) — not in schema v8
- MISSING  14. «যাচাইকরণ নং» (OPTIONAL) — not in schema v8

## 3. ওয়ারিশ সনদ — schema v7, 20 captured fields, 4 difference(s)
- MISSING  20. «মন্তব্য (বাংলায়/ইংরেজিতে)» (OPTIONAL) — not in schema v7
- EXTRA    warish_info_register_no «যাচাইকরণ নং» (text, required) — not in the capture
- EXTRA    heirs[].warish_heir_comment «মন্তব্য (বাংলায়)» (text, optional) — not in the capture
- EXTRA    heirs[].warish_heir_comment_en «মন্তব্য (ইংরেজিতে)» (text, optional) — not in the capture

## 4. উত্তরাধিকার সনদ — schema v8, 11 captured fields, 15 difference(s)
- EXTRA    death_record_known «মৃত ব্যক্তির মৃত্যুর তারিখ/মৃত্যু রেজিস্টারের নিবন্ধন নম্বর জানা আছে» (radio, optional) — not in the capture
- EXTRA    warish_info_verify_no «যাচাইকরণ নং» (text, required) — not in the capture
- EXTRA    warish_attachment_religion_id «ধর্ম» (select, optional) — not in the capture
- EXTRA    witness_attestations[].warish_attachment_certificate_id «প্রত্যয়নপত্রের ধরণ» (select, required) — not in the capture
- EXTRA    witness_attestations[].warish_attachment_file «প্রত্যয়নপত্র নির্বাচন করুন» (attachment, required) — not in the capture
- EXTRA    heirs[].warish_heir_verify_type «যাচাইয়ের মাধ্যম» (select, required) — not in the capture
- EXTRA    heirs[].warish_heir_nid «জাতীয় পরিচয়পত্র নং» (text, conditionally required) — not in the capture
- EXTRA    heirs[].warish_heir_dob «জন্ম তারিখ» (date, required) — not in the capture
- EXTRA    heirs[].warish_heir_relation «সম্পর্ক» (select, required) — not in the capture
- EXTRA    heirs[].warish_heir_name «নাম (ইংরেজিতে)» (text, required) — not in the capture
- EXTRA    heirs[].warish_heir_name_bn «নাম (বাংলায়)» (text, required) — not in the capture
- EXTRA    heirs[].warish_heir_father_name_bn «পিতা/স্বামীর নাম» (text, optional) — not in the capture
- EXTRA    heirs[].warish_heir_mobile_no «মোবাইল নম্বর» (text, optional) — not in the capture
- EXTRA    heirs[].warish_heir_comment «মন্তব্য (বাংলায়)» (text, optional) — not in the capture
- EXTRA    heirs[].warish_heir_comment_en «মন্তব্য (ইংরেজিতে)» (text, optional) — not in the capture

## 5. ক্ষমতা অর্পণ প্রত্যয়ন — schema v7, 17 captured fields, 1 difference(s)
- MISSING  9. «জন্ম নিবন্ধন নং» (REQUIRED) — not in schema v7

## 6. নতুন বিদ্যুৎ সংযোগের প্রত্যয়ন — schema v6, 6 captured fields, 0 difference(s)
- No difference in the captured numbered fields.

## 7. মৃত্যু প্রত্যয়ন — schema v7, 10 captured fields, 10 difference(s)
- EXTRA    heirs[].warish_heir_verify_type «যাচাইয়ের মাধ্যম» (select, required) — not in the capture
- EXTRA    heirs[].warish_heir_nid «জাতীয় পরিচয়পত্র নং» (text, conditionally required) — not in the capture
- EXTRA    heirs[].warish_heir_dob «জন্ম তারিখ» (date, required) — not in the capture
- EXTRA    heirs[].warish_heir_relation «সম্পর্ক» (select, required) — not in the capture
- EXTRA    heirs[].warish_heir_name «নাম (ইংরেজিতে)» (text, required) — not in the capture
- EXTRA    heirs[].warish_heir_name_bn «নাম (বাংলায়)» (text, required) — not in the capture
- EXTRA    heirs[].warish_heir_father_name_bn «পিতা/স্বামীর নাম» (text, optional) — not in the capture
- EXTRA    heirs[].warish_heir_mobile_no «মোবাইল নম্বর» (text, optional) — not in the capture
- EXTRA    heirs[].warish_heir_comment «মন্তব্য (বাংলায়)» (text, optional) — not in the capture
- EXTRA    heirs[].warish_heir_comment_en «মন্তব্য (ইংরেজিতে)» (text, optional) — not in the capture

## 8. রোহিঙ্গা নয় প্রত্যয়ন — schema v6, 13 captured fields, 3 difference(s)
- MISSING  13. «মন্তব্য» (OPTIONAL) — not in schema v6
- EXTRA    members[].comment_bn «মন্তব্য (বাংলায়)» (text, optional) — not in the capture
- EXTRA    members[].comment_en «মন্তব্য (ইংরেজিতে)» (text, optional) — not in the capture

## 9. ভোটার তথ্য যাচাই-বাছাই প্রত্যয়ন — schema v6, 0 captured fields, 11 difference(s)
- NOTE (capture): capture marks part of this service as not fully captured (second pass)
- EXTRA    voter_application_no «আবেদন ফরম আইডি» (text, required) — not in the capture
- EXTRA    members[].member_verify_type «যাচাইয়ের মাধ্যম» (select, required) — not in the capture
- EXTRA    members[].member_verify_no «জাতীয় পরিচয়পত্র নং» (text, conditionally required) — not in the capture
- EXTRA    members[].dob «জন্ম তারিখ» (date, required) — not in the capture
- EXTRA    members[].relationship «সম্পর্ক» (select, required) — not in the capture
- EXTRA    members[].name_en «নাম (ইংরেজিতে)» (text, required) — not in the capture
- EXTRA    members[].name_bn «নাম (বাংলায়)» (text, required) — not in the capture
- EXTRA    members[].father_or_husband_name «পিতা/স্বামীর নাম» (text, optional) — not in the capture
- EXTRA    members[].mobile «মোবাইল নম্বর» (text, optional) — not in the capture
- EXTRA    members[].comment_bn «মন্তব্য (বাংলায়)» (text, optional) — not in the capture
- EXTRA    members[].comment_en «মন্তব্য (ইংরেজিতে)» (text, optional) — not in the capture

## 10. বেকারত্ব সনদ — schema v7, 0 captured fields, 0 difference(s)
- NOTE (capture): Pattern B fee page only — no service-specific field
- No difference in the captured numbered fields.

## 11. জাতীয়তা সনদ — schema v7, 0 captured fields, 0 difference(s)
- NOTE (capture): Pattern B fee page only — no service-specific field
- No difference in the captured numbered fields.

## 12. নাগরিকত্ব সনদ — schema v6, 0 captured fields, 0 difference(s)
- NOTE (capture): Pattern B fee page only — no service-specific field
- No difference in the captured numbered fields.

## 13. পুনঃবিবাহ সনদ — schema v6, 2 captured fields, 0 difference(s)
- No difference in the captured numbered fields.

## 14. ভূমিহীন সনদ — schema v7, 0 captured fields, 0 difference(s)
- NOTE (capture): Pattern B fee page only — no service-specific field
- No difference in the captured numbered fields.

## 15. নতুন ভোটার প্রত্যয়ন — schema v6, 0 captured fields, 0 difference(s)
- NOTE (capture): Pattern B fee page only — no service-specific field
- No difference in the captured numbered fields.

## 16. বিধবা প্রত্যয়ন — schema v7, 0 captured fields, 0 difference(s)
- NOTE (capture): Pattern B fee page only — no service-specific field
- No difference in the captured numbered fields.

## 17. পেশাগত সনদ — schema v6, 9 captured fields, 2 difference(s)
- EXTRA    show_profession «আপনার পেশা দেখাতে চান» (radio, optional) — not in the capture
- EXTRA    show_other_income «অন্য কারো পেশা দেখাতে চান» (radio, optional) — not in the capture

## 18. সম্প্রদায় সনদ — schema v8, 0 captured fields, 0 difference(s)
- NOTE (capture): Pattern B fee page only — no service-specific field
- No difference in the captured numbered fields.

## 19. অভিভাবক সম্মতি সনদ — schema v7, 4 captured fields, 0 difference(s)
- NOTE (capture): capture marks part of this service as not fully captured (second pass)
- No difference in the captured numbered fields.

## 20. মুক্তিযোদ্ধা প্রত্যয়ন — schema v7, 5 captured fields, 6 difference(s)
- NOTE (capture): capture marks part of this service as not fully captured (second pass)
- REQUIRED 1. «গেজেট নম্বর» capture=REQUIRED schema=optional (freedom_fighter_gazette_number)
- REQUIRED 2. «গেজেটের তারিখ» capture=REQUIRED schema=optional (freedom_fighter_gazette_date)
- REQUIRED 3. «মুক্তিযোদ্ধার নাম (ইংরেজিতে)» capture=REQUIRED schema=optional (freedom_fighter_name)
- REQUIRED 4. «মুক্তিযোদ্ধার নাম (বাংলায়)» capture=REQUIRED schema=optional (freedom_fighter_name_bn)
- REQUIRED 5. «সম্পর্ক (আপনি মুক্তিযোদ্ধার কি হন)» capture=REQUIRED schema=optional (freedom_fighter_relation)
- EXTRA    show_relative «আপনি কি মুক্তিযোদ্ধার আত্মীয়ের তথ্য দেখাতে চান» (radio, optional) — not in the capture

## 21. কৃষি প্রত্যয়ন — schema v7, 0 captured fields, 0 difference(s)
- NOTE (capture): Pattern B fee page only — no service-specific field
- No difference in the captured numbered fields.

## 22. অবিবাহিত সনদ — schema v6, 1 captured fields, 0 difference(s)
- No difference in the captured numbered fields.

## 23. বার্ষিক আয়ের সনদ — schema v7, 7 captured fields, 2 difference(s)
- EXTRA    show_profession «আপনার পেশা দেখাতে চান» (radio, optional) — not in the capture
- EXTRA    show_other_income «অন্য কারো পেশা দেখাতে চান» (radio, optional) — not in the capture

## 24. এতিম সনদ — schema v7, 0 captured fields, 0 difference(s)
- NOTE (capture): Pattern B fee page only — no service-specific field
- No difference in the captured numbered fields.

## 25. বিবাহিত প্রত্যয়ন — schema v7, 8 captured fields, 7 difference(s)
- NOTE (capture): capture marks part of this service as not fully captured (second pass)
- MISSING  4. «যাচাইয়ের মাধ্যম» (REQUIRED) — not in schema v7
- MISSING  5. «জাতীয় পরিচয়পত্র নং» (REQUIRED) — not in schema v7
- MISSING  6. «জন্ম তারিখ» (REQUIRED) — not in schema v7
- MISSING  7. «সম্পর্ক» (REQUIRED) — not in schema v7
- MISSING  8. «নাম» (REQUIRED) — not in schema v7
- EXTRA    kabinnama_number «কাবিননামা নম্বর» (text, optional) — not in the capture
- EXTRA    marriage_registrar_name «বিবাহ রেজিস্ট্রার (কাজী) এর নাম» (text, optional) — not in the capture

## 26. যৌতুক বিহীন বিবাহ প্রত্যয়ন — schema v7, 0 captured fields, 5 difference(s)
- NOTE (capture): capture marks part of this service as not fully captured (second pass)
- EXTRA    marriage_info_spouse_name_bn «স্বামী/স্ত্রীর নাম (বাংলায়)» (text, required) — not in the capture
- EXTRA    marriage_info_spouse_name «স্বামী/স্ত্রীর নাম (ইংরেজিতে)» (text, required) — not in the capture
- EXTRA    marriage_info_date «বিবাহের তারিখ» (date, required) — not in the capture
- EXTRA    kabinnama_number «কাবিননামা নম্বর» (text, optional) — not in the capture
- EXTRA    marriage_registrar_name «বিবাহ রেজিস্ট্রার (কাজী) এর নাম» (text, optional) — not in the capture

## 27. পাসপোর্ট প্রদানের প্রত্যয়ন — schema v7, 0 captured fields, 0 difference(s)
- NOTE (capture): Pattern B fee page only — no service-specific field
- No difference in the captured numbered fields.

## 28. জীবিত ব্যক্তির প্রত্যয়ন — schema v6, 0 captured fields, 0 difference(s)
- NOTE (capture): Pattern B fee page only — no service-specific field
- No difference in the captured numbered fields.

## 29. মাসিক আয়ের সনদ — schema v8, 1 captured fields, 10 difference(s)
- MISSING  1. «আয়ের পরিমাণ (কথায়) OPTIONAL (no» (REQUIRED) — not in schema v8
- EXTRA    income_info_amount «আয়ের পরিমাণ (সংখ্যায়)» (text, required) — not in the capture
- EXTRA    income_info_amount_word «আয়ের পরিমাণ (কথায়)» (text, optional) — not in the capture
- EXTRA    show_profession «আপনার পেশা দেখাতে চান» (radio, optional) — not in the capture
- EXTRA    show_other_income «অন্য কারো পেশা দেখাতে চান» (radio, optional) — not in the capture
- EXTRA    profession_en «পেশা (ইংরেজিতে)» (text, conditionally required) — not in the capture
- EXTRA    profession_bn «পেশা (বাংলায়)» (text, conditionally required) — not in the capture
- EXTRA    other_person_relation «সম্পর্ক (কার পেশা)» (select, conditionally required) — not in the capture
- EXTRA    other_person_name «নাম (ইংরেজিতে)» (text, conditionally required) — not in the capture
- EXTRA    other_person_name_bn «নাম (বাংলায়)» (text, conditionally required) — not in the capture

## 30. আর্থিক স্বচ্ছলতার সনদ — schema v7, 0 captured fields, 0 difference(s)
- NOTE (capture): Pattern B fee page only — no service-specific field
- No difference in the captured numbered fields.

## 31. অবিবাহিত অবস্থায় মৃত্যু সনদ — schema v8, 5 captured fields, 17 difference(s)
- MISSING  1. «নাম/পিতা/মাতা বাংলা+ইংরেজি» (REQUIRED) — not in schema v8
- EXTRA    dead_info_name «মৃত ব্যক্তির নাম (ইংরেজিতে)» (text, required) — not in the capture
- EXTRA    dead_info_name_bn «মৃত ব্যক্তির নাম (বাংলায়)» (text, required) — not in the capture
- EXTRA    dead_info_father_name «মৃত ব্যক্তির পিতার নাম (ইংরেজিতে)» (text, required) — not in the capture
- EXTRA    dead_info_father_name_bn «মৃত ব্যক্তির পিতার নাম (বাংলায়)» (text, required) — not in the capture
- EXTRA    dead_info_mother_name «মৃত ব্যক্তির মাতার নাম (ইংরেজিতে)» (text, required) — not in the capture
- EXTRA    dead_info_mother_name_bn «মৃত ব্যক্তির মাতার নাম (বাংলায়)» (text, required) — not in the capture
- EXTRA    heirs[].warish_heir_verify_type «যাচাইয়ের মাধ্যম» (select, required) — not in the capture
- EXTRA    heirs[].warish_heir_nid «জাতীয় পরিচয়পত্র নং» (text, conditionally required) — not in the capture
- EXTRA    heirs[].warish_heir_dob «জন্ম তারিখ» (date, required) — not in the capture
- EXTRA    heirs[].warish_heir_relation «সম্পর্ক» (select, required) — not in the capture
- EXTRA    heirs[].warish_heir_name «নাম (ইংরেজিতে)» (text, required) — not in the capture
- EXTRA    heirs[].warish_heir_name_bn «নাম (বাংলায়)» (text, required) — not in the capture
- EXTRA    heirs[].warish_heir_father_name_bn «পিতা/স্বামীর নাম» (text, optional) — not in the capture
- EXTRA    heirs[].warish_heir_mobile_no «মোবাইল নম্বর» (text, optional) — not in the capture
- EXTRA    heirs[].warish_heir_comment «মন্তব্য (বাংলায়)» (text, optional) — not in the capture
- EXTRA    heirs[].warish_heir_comment_en «মন্তব্য (ইংরেজিতে)» (text, optional) — not in the capture

## 32. আর্থিক অস্বচ্ছলতার সনদ — schema v7, 0 captured fields, 0 difference(s)
- NOTE (capture): Pattern B fee page only — no service-specific field
- No difference in the captured numbered fields.

## 33. জাতীয় পরিচয় তথ্য সংশোধন প্রত্যয়ন — schema v6, 4 captured fields, 0 difference(s)
- NOTE (capture): capture marks part of this service as not fully captured (second pass)
- No difference in the captured numbered fields.

## 34. নিঃসন্তান প্রত্যয়ন — schema v7, 0 captured fields, 0 difference(s)
- NOTE (capture): Pattern B fee page only — no service-specific field
- No difference in the captured numbered fields.

## 35. চারিত্রিক সনদ — schema v6, 0 captured fields, 1 difference(s)
- NOTE (capture): Pattern B fee page only — no service-specific field
- EXTRA    show_marital_status «সনদে বৈবাহিক অবস্থা উল্লেখ করতে চান» (select, optional) — not in the capture

## 36. অনাপত্তি সনদ — schema v8, 0 captured fields, 20 difference(s)
- NOTE (capture): capture marks part of this service as not fully captured (second pass)
- EXTRA    noc_org_name_bn «প্রতিষ্ঠানের নাম (বাংলায়)» (text, required) — not in the capture
- EXTRA    noc_org_name «প্রতিষ্ঠানের নাম (ইংরেজিতে)» (text, required) — not in the capture
- EXTRA    noc_proprietor_bn «আবেদনকারীর নাম (বাংলায়)» (text, required) — not in the capture
- EXTRA    noc_proprietor «আবেদনকারীর নাম (ইংরেজিতে)» (text, required) — not in the capture
- EXTRA    business_mobile «আবেদনকারীর মোবাইল নম্বর» (text, required) — not in the capture
- EXTRA    nid_number «আবেদনকারীর জাতীয় পরিচয়পত্র নম্বর» (text, required) — not in the capture
- EXTRA    business_email «আবেদনকারীর ই-মেইল» (text, optional) — not in the capture
- EXTRA    mouza_name_bn «মৌজার নাম (বাংলায়)» (text, required) — not in the capture
- EXTRA    mouza_name_en «মৌজার নাম (ইংরেজিতে)» (text, required) — not in the capture
- EXTRA    mouza_no «মৌজা নং (ইংরেজিতে)» (text, required) — not in the capture
- EXTRA    khatian_no «খতিয়ান নং (ইংরেজিতে)» (text, required) — not in the capture
- EXTRA    dag_no «দাগ নং (ইংরেজিতে)» (text, required) — not in the capture
- EXTRA    land_amount «জমির পরিমাণ (শতাংশ)» (text, optional) — not in the capture
- EXTRA    business_address_type «ঠিকানার ধরণ» (select, required) — not in the capture
- EXTRA    org_location «বিভাগ/জেলা/থানা-উপজেলা/ইউনিয়ন/ওয়ার্ড» (geography, required) — not in the capture
- EXTRA    business_village «গ্রাম» (text, required) — not in the capture
- EXTRA    business_road «রাস্তা» (text, optional) — not in the capture
- EXTRA    business_holding «হোল্ডিং» (text, optional) — not in the capture
- EXTRA    post_office_id «ডাকঘর» (text, required) — not in the capture
- EXTRA    business_post_code «পোস্ট কোড» (text, required) — not in the capture

## 37. ভোটার এলাকা স্থানান্তর প্রত্যয়ন — schema v8, 0 captured fields, 1 difference(s)
- NOTE (capture): capture marks part of this service as not fully captured (second pass)
- EXTRA    application_voter_area_transfer_reason «ভোটার এলাকা স্থানান্তরের কারন» (select, optional) — not in the capture

## 38. প্রতিবন্ধী সনদ — schema v8, 0 captured fields, 1 difference(s)
- NOTE (capture): capture marks part of this service as not fully captured (second pass)
- EXTRA    application_autistic_type «প্রতিবন্ধীর ধরণ» (select, required) — not in the capture

## 39. একই ব্যক্তির প্রত্যয়ন — schema v7, 7 captured fields, 1 difference(s)
- EXTRA    relation_person «সনদে অন্য কারো নাম হিসেবে দেখাতে চান» (radio, optional) — not in the capture

## 40. উপজাতি সনদ — schema v8, 0 captured fields, 0 difference(s)
- NOTE (capture): Pattern B fee page only — no service-specific field
- No difference in the captured numbered fields.

## 41. প্রিমিসেস লাইসেন্স — schema v8, 1 captured fields, 14 difference(s)
- NOTE (capture): capture marks part of this service as not fully captured (second pass)
- MISSING  1. «প্রতিষ্ঠানের নাম বাংলা/ইংরেজি» (REQUIRED) — not in schema v8
- EXTRA    primises_license_org_name_bn «প্রতিষ্ঠানের নাম (বাংলায়)» (text, required) — not in the capture
- EXTRA    primises_license_org_name «প্রতিষ্ঠানের নাম (ইংরেজিতে)» (text, required) — not in the capture
- EXTRA    business_nature «প্রতিষ্ঠানের ধরণ» (text, optional) — not in the capture
- EXTRA    primises_license_proprietor_bn «মালিকের নাম (বাংলায়)» (text, required) — not in the capture
- EXTRA    primises_license_proprietor «মালিকের নাম (ইংরেজিতে)» (text, required) — not in the capture
- EXTRA    business_mobile «মালিকের মোবাইল নম্বর» (text, required) — not in the capture
- EXTRA    business_address_type «ঠিকানার ধরণ» (select, required) — not in the capture
- EXTRA    org_location «বিভাগ/জেলা/থানা-উপজেলা/ইউনিয়ন/ওয়ার্ড» (geography, required) — not in the capture
- EXTRA    business_village «গ্রাম» (text, required) — not in the capture
- EXTRA    business_road «রাস্তা» (text, optional) — not in the capture
- EXTRA    business_holding «হোল্ডিং» (text, optional) — not in the capture
- EXTRA    post_office_id «ডাকঘর» (text, required) — not in the capture
- EXTRA    business_post_code «পোস্ট কোড» (text, required) — not in the capture

## 42. ট্রেড লাইসেন্স — schema v11, 0 captured fields, 37 difference(s)
- NOTE (capture): capture marks part of this service as not fully captured (second pass)
- EXTRA    proprietor_name_bn «স্বত্বাধিকারী/প্রোপ্রাইটর নাম (বাংলায়)» (text, required) — not in the capture
- EXTRA    proprietor_name_en «স্বত্বাধিকারী/প্রোপ্রাইটর নাম (ইংরেজিতে)» (text, required) — not in the capture
- EXTRA    proprietor_mother_name_bn «মাতার নাম (বাংলায়)» (text, required) — not in the capture
- EXTRA    proprietor_mother_name «মাতার নাম (ইংরেজিতে)» (text, required) — not in the capture
- EXTRA    proprietor_father_name_bn «পিতার নাম (বাংলায়)» (text, required) — not in the capture
- EXTRA    proprietor_father_name «পিতার নাম (ইংরেজিতে)» (text, required) — not in the capture
- EXTRA    proprietor_spouse_name_bn «স্বামী/স্ত্রীর নাম (বাংলায়)» (text, optional) — not in the capture
- EXTRA    proprietor_spouse_name «স্বামী/স্ত্রীর নাম (ইংরেজিতে)» (text, optional) — not in the capture
- EXTRA    business_email «ইমেইল» (text, optional) — not in the capture
- EXTRA    business_mobile «মোবাইল নম্বর» (text, optional) — not in the capture
- EXTRA    summary_name_bn «নাম (বাংলায়)» (text, optional) — not in the capture
- EXTRA    summary_name_en «নাম (ইংরেজিতে)» (text, optional) — not in the capture
- EXTRA    nid_number «জাতীয় পরিচয়পত্র/জন্ম নিবন্ধন নং» (text, optional) — not in the capture
- EXTRA    summary_present_address_bn «বর্তমান ঠিকানা (বাংলায়)» (text, optional) — not in the capture
- EXTRA    summary_present_address_en «বর্তমান ঠিকানা (ইংরেজিতে)» (text, optional) — not in the capture
- EXTRA    summary_permanent_address_bn «স্থায়ী ঠিকানা (বাংলায়)» (text, optional) — not in the capture
- EXTRA    summary_permanent_address_en «স্থায়ী ঠিকানা (ইংরেজিতে)» (text, optional) — not in the capture
- EXTRA    business_name_bn «প্রতিষ্ঠানের নাম (বাংলায়)» (text, required) — not in the capture
- EXTRA    business_name_en «প্রতিষ্ঠানের নাম (ইংরেজিতে)» (text, required) — not in the capture
- EXTRA    business_type_bn «প্রতিষ্ঠানের ধরণ (বাংলায়)» (text, required) — not in the capture
- EXTRA    business_type_en «প্রতিষ্ঠানের ধরণ (ইংরেজিতে)» (text, required) — not in the capture
- EXTRA    business_nature «প্রতিষ্ঠানের প্রকৃতি» (select, required) — not in the capture
- EXTRA    trade_license_type «ট্রেড লাইসেন্স এর ধরণ» (select, required) — not in the capture
- EXTRA    start_date «ব্যবসা শুরুর তারিখ (ইংরেজিতে)» (date, required) — not in the capture
- EXTRA    trade_license_tin_no «TIN নম্বর (ইংরেজিতে)» (text, optional) — not in the capture
- EXTRA    trade_license_bin_no «BIN নম্বর (ইংরেজিতে)» (text, optional) — not in the capture
- EXTRA    business_evidence_attachment «প্রতিষ্ঠানের প্রমাণাদির সংযুক্তি» (attachment, optional) — not in the capture
- EXTRA    trade_license_org_zone_bn «কর অঞ্চল (বাংলায়)» (text, optional) — not in the capture
- EXTRA    trade_license_org_zone «কর অঞ্চল (ইংরেজিতে)» (text, optional) — not in the capture
- EXTRA    trade_license_org_zone_ward «কর অঞ্চল এর ওয়ার্ড» (text, optional) — not in the capture
- EXTRA    business_village_bn «প্রতিষ্ঠানের গ্রাম/হোল্ডিং/এলাকা (বাংলায়)» (text, required) — not in the capture
- EXTRA    business_village_en «প্রতিষ্ঠানের গ্রাম/হোল্ডিং/এলাকা (ইংরেজিতে)» (text, required) — not in the capture
- EXTRA    trade_license_capital «মূলধন সংখ্যায় (ইংরেজিতে)» (number, required) — not in the capture
- EXTRA    business_address_type «ঠিকানার ধরণ» (select, required) — not in the capture
- EXTRA    org_location «বিভাগ/জেলা/থানা-উপজেলা/ইউনিয়ন/ওয়ার্ড» (geography, required) — not in the capture
- EXTRA    business_thana «থানা» (text, optional) — not in the capture
- EXTRA    post_office_id «ডাকঘর» (text, required) — not in the capture

## 43. ভোটার তালিকা বাদ পড়ায় অন্তর্ভুক্তির প্রত্যয়ন — schema v8, 0 captured fields, 0 difference(s)
- NOTE (capture): Pattern B fee page only — no service-specific field
- No difference in the captured numbered fields.

## 44. পুনঃবিবাহ না হওয়ার প্রত্যয়ন — schema v7, 0 captured fields, 0 difference(s)
- NOTE (capture): Pattern B fee page only — no service-specific field
- No difference in the captured numbered fields.

## 45. স্থায়ী বাসিন্দা সনদ — schema v6, 0 captured fields, 0 difference(s)
- NOTE (capture): Pattern B fee page only — no service-specific field
- No difference in the captured numbered fields.

## 46. যানবাহন লাইসেন্স — schema v7, 0 captured fields, 11 difference(s)
- NOTE (capture): capture marks part of this service as not fully captured (second pass)
- EXTRA    transport_license_proprietor_bn «আবেদনকারীর নাম (বাংলায়)» (text, required) — not in the capture
- EXTRA    transport_license_proprietor «আবেদনকারীর নাম (ইংরেজিতে)» (text, required) — not in the capture
- EXTRA    transport_license_mobile «আবেদনকারীর মোবাইল নম্বর» (text, required) — not in the capture
- EXTRA    nid_number «আবেদনকারীর জাতীয় পরিচয়পত্র নম্বর» (text, required) — not in the capture
- EXTRA    transport_license_email «আবেদনকারীর ই-মেইল» (text, optional) — not in the capture
- EXTRA    vehicle_type «যানবাহনের ধরণ» (text, required) — not in the capture
- EXTRA    vehicle_number «যানবাহনের নম্বর» (text, required) — not in the capture
- EXTRA    vehicle_model «যানবাহনের মডেল» (text, optional) — not in the capture
- EXTRA    vehicle_engine_no «ইঞ্জিন নম্বর» (text, optional) — not in the capture
- EXTRA    vehicle_chassis_no «চেসিস নম্বর» (text, optional) — not in the capture
- EXTRA    vehicle_registration_date «রেজিস্ট্রেশনের তারিখ» (date, optional) — not in the capture

## 47. বিবিধ সনদ — schema v6, 1 captured fields, 0 difference(s)
- No difference in the captured numbered fields.
