# Part B — Flow Gap Development Report (2026-12-01)

**Branch:** `feat/prottoyon-citizen-dashboard`
**Base:** `32428cf1e1bf1a3f3f3df4860e5c139e8c362b82` (Part A)

## Delivered Scope (17 Part B Flow Items + Decision Modal)

1. **Fee payment at apply (`ApplicationOrder.tsx`, `ServiceFlow.tsx`, `part-b-routes.ts`, `app.ts`)**:
   - BN/EN quick toggles synchronized with `#order-language`, payment gateway selector (`Manual / offline`, `Sonali Bank`, `SSLCommerz`, `Proshashonik wallet`), itemized breakdown + `/services/:no/fee-preview` integration (`certificateFee` BN/EN + wallet balance), Service Info & Profile Info Update links.
   - Fee settings remain strictly Owner-only (`fee-policies` visible only to `admin`, platform fees only to `owner`).
2. **Proshashonik wallet / points (`096_part_b_flows.sql`, `part-b-routes.ts`, `payments.ts`, `PartBWorkspace.tsx`)**:
   - Recharge top-up requests (`৳10–৳500+`), Owner top-up approval/rejection queues (`owner_wallet_topup_queue`), insufficient balance `402 WALLET_INSUFFICIENT` block on wallet submit, wallet settlement marked `COLLECTED` on issuance, withdrawal requests strictly `> ৳3,000` with hold + automatic `REVERSAL` refund when rejected by Owner.
3. **Proshashonik ID verify & assisted apply (`part-b-routes.ts`, `PartBWorkspace.tsx`)**:
   - `GET /api/v1/citizens/verify` lookup by mobile, NID, birth registration, or citizen reference + 1-click **"Start application"** launch.
4. **New citizen creation by Proshashonik ID (`app.ts`, `WorkspaceApp.tsx`)**:
   - `approver` permitted on `POST /api/v1/citizens`, citizen profile/details/documents/photo updates, `POST /api/v1/applications`, `POST /api/v1/attachments`, and `reapply`.
5. **Resubmit flow (`পুনরায় জমা`)**:
   - Editable `CORRECTION_REQUIRED` payloads and resubmit transitions enabled across Chairman, staff, and citizen workflows.
6. **`বিবেচনাধীন` status + Chairman 5-list quick view (`app.ts`, `WorkspaceApp.tsx`)**:
   - `UNDER_REVIEW` transition action (`under_review`) + `APPLICATION_UNDER_REVIEW` notification event + Chairman 5-list bar (`Recent`, `Approved & issued`, `Under review`, `Rejected`, `Resubmitted`) with live server counts.
7. **`খসড়া সনদ` Draft preview PDF (`part-b-routes.ts`)**:
   - `GET /api/v1/applications/:id/draft-certificate.pdf` renders `renderCertificateHtml` Template v7 layout with an explicit `DRAFT PREVIEW` watermark banner.
8. **`আবেদন কপি প্রিন্ট` & `চালান প্রিন্ট` (`part-b-routes.ts`, `WorkspaceApp.tsx`)**:
   - `GET /api/v1/applications/:id/application-copy.pdf` and `GET /api/v1/applications/:id/challan.pdf` plus detail toolbar download links.
9. **`ট্রেড লাইসেন্স তথ্য প্রদান` (`part-b-routes.ts`, `PartBWorkspace.tsx`)**:
   - `GET /api/v1/trade-licenses` registry view with business/owner search and 1-click open/renew.
10. **Sonod + trade license renewal (`WorkspaceApp.tsx`, `PartBWorkspace.tsx`)**:
    - Renewal actions accessible across Application detail, Ready Certificates, and Trade License registry.
11. **CV print + holding print module (`portal-tools.ts`, `WorkspaceApp.tsx`)**:
    - `approver` granted full access to `#/prints` UI and `/api/v1/print-requests*`.
12. **Certificate `বাতিল` revocation request flow (`096_part_b_flows.sql`, `part-b-routes.ts`, `PartBWorkspace.tsx`)**:
    - `POST /api/v1/certificates/:id/revocation-requests`, `GET /api/v1/revocation-requests`, `POST /api/v1/revocation-requests/:id/decide` (Chairman approves to revoke atomically or rejects with reason).
13. **Reports (`সনদ ভিত্তিক` + `সনদ প্রদান`) (`portal-tools.ts`, `AdditionalWorkspace.tsx`, `WorkspaceApp.tsx`)**:
    - `GET /api/v1/reports` opened to `approver` and enriched with `byService` and `issuedCertificates` tables alongside CSV/PDF export.
14. **Proshashonik user approval (`part-b-routes.ts`, `PartBWorkspace.tsx`)**:
    - Tenant-scoped `GET /api/v1/office/account-requests` and `POST /api/v1/office/account-requests/:id/decision` for Chairman and office admin.
15. **Notification system (`portal-tools.ts`, `AdditionalWorkspace.tsx`)**:
    - `POST /api/v1/notifications/read-all` + Part B event outcomes (`APPLICATION_UNDER_REVIEW`, `REVOCATION_REQUESTED`, `REVOCATION_REJECTED`).
16. **Digital signature upload (`certificate-assets.ts`, `part-b-flows.test.ts`, `OfficeIdentity.tsx`)**:
    - Chairman digital signature, seal, and logo uploads verified end-to-end before issuance.
17. **Citizen certificate download center (`PartBWorkspace.tsx`, `WorkspaceApp.tsx`)**:
    - Preserves classic 10-item `citizenNavigation` while adding `#/certificates` and **"Downloadable certificates"** access for Bangla/English PDFs, application copy, challan, renewal, and revocation requests.
18. **Decision modal (`WorkspaceApp.tsx`)**:
    - Reject, correction request, summon, cancel, and revoke actions require structured mandatory notes in modal dialogs.

## Verification Tallies (Post-Final-Edit Clean Run)

| Check | Result | Details |
| :--- | :--- | :--- |
| `npm.cmd run lint` | PASS | 0 errors |
| `npm.cmd run build` | PASS | Main bundle `index-Bd1pEJ3b.js` = `395,317 B` (`< 400 kB`), `PartBWorkspace-Bj0jIXe6.js` lazy chunk = `27,609 B` |
| `npm.cmd run test:openapi` | PASS | `281 / 281` ops (`100.0%`, 0 missing, 0 stale) |
| `npm.cmd run test:support` | PASS | `14 / 14` |
| `npm.cmd run test:forms` | PASS | `160 / 160` |
| `npm.cmd run test:scanner` | PASS | `30 / 30` |
| `npm.cmd run test:backup` | PASS | `20 / 20` |
| `npm.cmd run test:api` | PASS | `567 / 567` (0 fail, 0 skipped; includes `part-b-flows.test.ts` `3/3`) |
| `E2E_ALL47=1 npm.cmd run test:web` | PASS | `9 / 9` attachment harness + `160 / 160` main (`169 / 169`, `ALL47-BROWSER 47/47`, `part-b-browser.test.ts` PASS, 0 fail, 0 skipped) |

## Visual & E2E Proofs (`execution/qa-2026-12-01/part-b-proofs/`)
- `chairman-wallet-1440.png` (132,041 B) & `chairman-wallet-390.png` (103,561 B)
- `chairman-citizens-verify-1440.png` (365,816 B)
- `chairman-pending-5lists-1440.png` (155,142 B)
- `chairman-certificates-1440.png` (85,133 B)
- `citizen-certificates-1440.png` (84,783 B)
- `owner-wallet-queues-1440.png` (270,002 B)

**Skipped:** none
