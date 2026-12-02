# Part C — Phase 3 Verification Report (Certificate Builder — 47 Services, Owner-Only)

- **Branch:** `feat/prottoyon-citizen-dashboard`
- **Date:** 2026-12-02
- **Scope:** Owner-only Certificate Template Builder covering all `47` certificate services (`header_bn`, `header_en`, `address_bn`, `address_en`, `title_bn`, `title_en`, `{field}` placeholder body editor, selectable applicant/service fields, footer note, bilingual toggle, template On/Off toggle, template copy across services, reset to built-in default, immutable change history, live HTML `<iframe srcDoc>` + PDF preview) while keeping all V7 government layout chrome locked (`#FCF9EC` cream paper, top-left QR with emblem overlay, top-right citizen photo, 14-digit auto sonod + issue date, union signature & seal watermark, and bottom-left verification line).

## 1. Delivered Changes

1. **Database Migration (`db/migrations/099_part_c_phase3_cert_builder.sql`)**
   - Added `certificate_templates` pre-seeded for all `47` services (`1..47`).
   - Added `certificate_template_changes` (`update`, `copy`, `toggle`, `reset`) audit table and extended `platform_security_events_action_check` with `OWNER_TEMPLATE_UPDATED`.
2. **Backend Template Engine & API (`apps/api/src/part-c-phase3-routes.ts`, `certificate-template.ts`, `certificate-template-v7.ts`, `app.ts`, `security-audit.ts`)**
   - Added `resolveCustomTemplateForService` (`SAVEPOINT`-protected) wired cleanly into `pdfExtras` in `app.ts`.
   - Updated `renderCertificateHtmlV7` with HTML-escaped `{field}` token interpolation and `selectedFields` table rendering whenever an enabled custom template is configured, leaving untouched services byte-identical and preserving `#FCF9EC`, QR corner, photo corner, 14-digit sonod, signature/seal, and bottom-left verification URL.
   - Exposed 6 Owner-only endpoints (`GET /owner/certificate-templates`, `PUT /owner/certificate-templates/:no`, `POST /owner/certificate-templates/:no/copy`, `POST /owner/certificate-templates/:no/reset`, `POST /owner/certificate-templates/:no/preview`, `GET /owner/certificate-templates/:no/history`) synced into `apps/api/openapi.json`.
3. **Frontend Builder & Tests (`apps/web/src/PartCCertificateBuilder.tsx`, `WorkspaceApp.tsx`, `apps/api/test/part-c-phase3.test.ts`, `apps/web/test/part-c-phase3-browser.test.ts`)**
   - Lazy-loaded `PartCCertificateBuilder` (`PartCCertificateBuilder-aiu95mTH.js = 16.37 kB`, keeping initial bundle at `397.93 kB < 400 kB`).
   - Verified in Chromium + API integration tests; proof screenshot saved at `execution/qa-2026-12-01/part-b-proofs/owner-cert-builder-1440.png`.

## 2. Full Suite Verification Results

| Check / Suite | Result | Details |
| :--- | :--- | :--- |
| `npm.cmd run lint` | **PASS** | `0 errors` (`1406` warnings) |
| `npm.cmd run build` | **PASS** | `index-DJaUuOt5.js = 397.93 kB` (`< 400 kB`); `PartCCertificateBuilder-aiu95mTH.js = 16.37 kB` |
| `npm.cmd run test:openapi` | **PASS** | `321 operations / 282 paths`, `100.0%` coverage (`0` missing, `0` stale) |
| `npm.cmd run test:support` | **PASS** | `14 / 14` passed, `0` failed, `0` skipped |
| `npm.cmd run test:forms` | **PASS** | `160 / 160` passed, `0` failed, `0` skipped |
| `npm.cmd run test:scanner` | **PASS** | `30 / 30` passed, `0` failed, `0` skipped |
| `npm.cmd run test:backup` | **PASS** | `20 / 20` passed, `0` failed, `0` skipped |
| `npm.cmd run test:api` | **PASS** | `575 / 575` passed, `0` failed, `0` skipped (`incl. part-c-phase3.test.ts 2/2`) |
| `E2E_ALL47=1 npm.cmd run test:web` (attachment) | **PASS** | `9 / 9` passed, `0` failed, `0` skipped |
| `E2E_ALL47=1 npm.cmd run test:web` (main) | **PASS** | `162 / 162` passed, `0` failed, `0` skipped (`ALL47-BROWSER 47/47`, incl. `Part C Phase 3 Browser`) |

**Skipped:** None (`0` skipped across all suites).
