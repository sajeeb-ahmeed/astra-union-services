# Part C — Phase 1 Verification Report (Payment / Fee + Wallet)

- **Branch:** `feat/prottoyon-citizen-dashboard`
- **Date:** 2026-12-02
- **Scope:** Per-service tariff schedules (`47` services: BN, EN, facilitation `৳15`/lang, extra fee, commission `%`), Owner-only tariff control (`403` for non-owners), gateway-selected apply settlement (`sonali`, `sslcommerz`, `bkash`, `nagad`, `card`, `wallet`, `manual`) -> `SUBMITTED` (never auto-issued without Chairman approval), wallet sufficiency check (`402 WALLET_INSUFFICIENT`) + debit at apply, immutable fee change & apply payment tables, challan PDF alignment, and lazy-loaded Owner Matrix UI (`OwnerServiceFeesPanel`).

## 1. Delivered Changes

1. **Database Migration (`db/migrations/097_part_c_phase1.sql`)**
   - `service_fee_schedules` (47 services pre-populated with BN/EN/facilitation/extra/commission bps).
   - `service_fee_schedule_changes` (append-only audit history on every owner edit).
   - `application_apply_payments` (RLS forced, immutable ledger linked to `applications`).
2. **Backend API (`apps/api/src/part-c-phase1-routes.ts`, `app.ts`, `part-b-routes.ts`)**
   - Owner-only endpoints:
     - `GET /owner/service-fees`
     - `PUT /owner/service-fees/:no`
     - `POST /owner/service-fees/bulk`
     - `GET /owner/service-fees/:no/history`
   - Office apply-payment log: `GET /office/apply-payments`
   - Submit transition (`POST /applications/:id/transition` with `action: "submit"`): supports `applyGateway`, settles via `calculateApplyBreakdown`, debits `point_wallets` when wallet-funded (`402 WALLET_INSUFFICIENT` if short), records `application_apply_payments`, keeps state at `SUBMITTED` until Chairman approval.
   - `GET /services/:no/fee-preview` and `GET /applications/:id/challan.pdf` updated to expose and reflect the tariff breakdown and apply payment record.
   - `apps/api/openapi.json` synced via `scripts/update-batch-c-openapi.mjs`.
3. **Frontend UI (`apps/web/src/PartCOwnerFees.tsx`, `ApplicationOrder.tsx`, `WorkspaceApp.tsx`)**
   - Lazy-loaded `OwnerServiceFeesPanel` (`PartCOwnerFees-*.js` `7,384 B`) mounted under Owner Console (`#owner-certificate-fees`) with 47-service fee matrix and bulk update controls.
   - Citizen/office apply screens show itemized fee breakdown and payment gateway choices (`bkash`, `nagad`, `card`, `sonali`, `sslcommerz`, `manual`, `wallet`).
   - Added Playwright browser verification in `apps/web/test/part-b-browser.test.ts` + API test suite `apps/api/test/part-c-phase1.test.ts`.

## 2. Full Suite Verification Results

| Check / Suite | Result | Details |
| :--- | :--- | :--- |
| `npm.cmd run lint` | **PASS** | `0 errors` (`1344` pre-existing warnings) |
| `npm.cmd run build` | **PASS** | `index-DIcmePaH.js = 397,925 B` (`< 400 kB`); `PartCOwnerFees-B7saU4af.js = 7,384 B` |
| `npm.cmd run test:openapi` | **PASS** | `286 operations / 252 paths`, `100.0%` coverage (`0` missing, `0` stale) |
| `npm.cmd run test:support` | **PASS** | `14 / 14` passed, `0` failed, `0` skipped |
| `npm.cmd run test:forms` | **PASS** | `160 / 160` passed, `0` failed, `0` skipped |
| `npm.cmd run test:scanner` | **PASS** | `30 / 30` passed, `0` failed, `0` skipped |
| `npm.cmd run test:backup` | **PASS** | `20 / 20` passed, `0` failed, `0` skipped |
| `npm.cmd run test:api` | **PASS** | `569 / 569` passed, `0` failed, `0` skipped (`incl. part-c-phase1.test.ts 2/2`) |
| `E2E_ALL47=1 npm.cmd run test:web` (attachment) | **PASS** | `9 / 9` passed, `0` failed, `0` skipped |
| `E2E_ALL47=1 npm.cmd run test:web` (main) | **PASS** | `160 / 160` passed, `0` failed, `0` skipped (`ALL47-BROWSER 47/47`) |

**Skipped:** None (`0` skipped across all suites).

## 3. Browser Visual Proof

- [owner-service-fees-matrix-1440.png](file:///C:/Users/USER/.gemini/antigravity/scratch/astra-union-services/execution/qa-2026-12-01/part-b-proofs/owner-service-fees-matrix-1440.png) (`233,676 B`) — Verified clean desktop rendering of the 47-service owner tariff matrix (`data-testid="owner-service-fees-matrix"`).
