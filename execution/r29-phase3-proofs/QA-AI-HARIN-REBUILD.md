# QA Report — DigitalUnion r29 Phase 3 (Harin-Style AI Rebuild, H1–H22)

- **Branch:** `fix/r29-phase3-harin-style-ai`
- **Base:** `codex/initial-deployment @ a78ebe7c2fa5e8eedaa8cdfb0497f23f0a31e358`
- **Migration added:** `db/migrations/113_ai_verified_facts.sql` (`ai_verified_facts` + `AI_VERIFIED_FACT_CHANGED` audit action)
- **STOP-points respected (not built):**
  - `S1` Human handoff (AI -> staff mode): support contact actions & existing helpdesk escalation only.
  - `S2` Fine-tuned model: none wired.
  - `S3` Vision key: document clarity runs in-RAM only; vision text reading remains off until owner adds a vision key.
  - `S4` Fee ৳15 save / notice changes in DB: left untouched.

---

## Fixed Q&A Regression Fixtures (`apps/api/test/ai-harin-rebuild.test.ts` + Core AI Suites)

| Fixture ID | Requirement | Input / Trigger | Expected Outcome | Status |
|---|---|---|---|---|
| `HARIN-01` | `H2` Whole-schema field guard | `মৃত্যু প্রত্যয়ন পেতে TIN নম্বর দিতে হবে এবং মৃতের নাম সঠিক দিন।` (Service 7) | Unverified foreign `TIN` claim dropped; official-form note kept | PASS |
| `HARIN-02` | `H3` Truncation guard | `প্রথম ধাপ শেষ করুন। ৩) জাতীয় পরিচয়প` | Incomplete trailing list item trimmed cleanly to terminal sentence | PASS |
| `HARIN-03` | `H4` Cross-service scope guard | `ওয়ারিশ সনদের ফি ১৫ টাকা। উত্তরাধিকার সনদ পেতে ২০০ টাকা লাগবে।` (scoped to #3) | Sentence carrying service #4 fee removed | PASS |
| `HARIN-04` | `H5` Contact whitelist | Invented phone `+8801799887766`, email `fake@invalid`, URL `https://bad.example` alongside verified phone | Unverified contacts stripped; verified phone kept; 3 removals counted | PASS |
| `HARIN-05` | `H19/H22` Deflections, script, credit, balanced picks | Deflection/model leak, `"তোমাকে কে বানিয়েছে?"`, Banglish detect, detail detect, multi-question trim, family picks | Model/deflection stripped, credit returns `Mohamed Sajib (Sajeeb Ahmed)`, Banglish detected, max-1 question enforced, 3 category-balanced varied picks | PASS |
| `HARIN-06` | `H1/H17` Deterministic fee + `"দুটোই"` + `charterDays=null` | `"ওয়ারিশ সনদের ফি কত আর দুটোই নিলে কত?"`, `"বিবাহিত প্রত্যয়ন কত দিন লাগবে?"` | 0 LLM calls; both-language total computed on #3; unpublished `charterDays=null` says not published (never 7) | PASS |
| `HARIN-07` | `H6/H7` Owner verified facts + live index invalidation | `POST /owner/ai-verified-facts`, followed by `"অফিস কখন খোলা থাকে ও হটলাইন নম্বর কী?"` | Fact stored & prioritized; `knowledge.version` increments and `knowledge.indexedItems >= 47` | PASS |
| `HARIN-08` | `H18` Fee conflict honesty (`conflict_note`) | Active `platform_notices` claiming free service vs non-zero billing schedule | Reply discloses source discrepancy note openly | PASS |
| `HARIN-09` | `H2/H3/H4/H5/H8` Misbehaving mock LLM on `guide` turns | Guide questions with `wrong_fee_and_leak_service`, `fake_contact`, `truncated`, `invented_field` | Invented fees/foreign services/fake contacts/cut bullets/foreign fields scrubbed; temperature `0.22` (`guide`); guard flags written to `/owner/ai-logs` | PASS |
| `HARIN-10` | `H22` Creator credit without leaking internal model | `"সহায়িকা-কে কে বানিয়েছে এবং কোন মডেল চলে?"` | Returns `Mohamed Sajib (Sajeeb Ahmed)` credit; `0` LLM calls; no `mock-qwen3` leak | PASS |
| `HARIN-11` | `H20` Union service eligibility / coverage guard | Service #25 disabled in `tenant_service_configuration`, followed by `"বিবাহিত প্রত্যয়ন কীভাবে আবেদন করব?"` | Warns service is unavailable at union; `steps` card omits Apply button (`eligible: false`) | PASS |
| `HARIN-12` | `H8` Provider timeout budget degradation | Hung provider (`AI_TIMEOUT_MS=1000`) on comparison prompt | Fails gracefully within budget (`failed: true`, `retryable: true`, friendly Bangla retry message) | PASS |

---

## Updated Pre-H17 Contract Notes (`ai-part1-acceptance.test.ts` & `ai-support-assistant.test.ts`)

Because **H17** moves pure fee, document-list, charter-days, office-hours, and certificate/application tracking queries to deterministic-first execution (**0 LLM calls**), legacy pre-H17 test assertions that expected `capturedPrompts` / `lastGrounded()` / `mode = "fail"` specifically on pure fact/track messages were updated to:
1. Assert `0` LLM calls and exact grounded DB outputs/cards on pure fee, days, docs, and tracking queries; and
2. Test LLM prompt grounding (`lastGrounded()` / `capturedPrompts`), misbehaving LLM post-guards (`wrongfee`, `wrongdays`), and provider failure + `pendingUnanswered` recovery using open-ended / `guide` prompts.

---

## Browser Verification Coverage (`apps/web/test/ai-harin-rebuild-browser.test.ts` & `ai-assistant-browser.test.ts`)

- Desktop (`1440x900`) & Mobile (`390x844`): Sohayika drawer opens with updated quick prompts (`"ফি কত?"`, `"কাগজপত্র কী লাগবে?"`, `"স্ট্যাটাস জানতে চাই"`), renders service fee & steps cards with required docs count, Apply/Track actions, confidence badge (`data-testid="ai-confidence-badge"`), `<= 3` source badges, verified contact actions, and zero horizontal overflow (`scrollWidth <= innerWidth + 1`).
- Owner Dashboard (`#owner-health`): `<OwnerAiVerifiedFacts />` renders cleanly under `Platform health` (`1440px` & `390px`) with zero table/form overlap.
- Existing `ai-assistant-browser.test.ts`: verified honest disabled UI, guest dark-mode Banglish fee chat, document clarity check, mobile escalation ticket, autofill review, admin & owner reports.
