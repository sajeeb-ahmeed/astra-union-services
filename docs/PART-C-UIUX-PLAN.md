# Part C — whole-site UI/UX refinement: screen list and per-page plan (for Md's approval)

Status: **PLAN ONLY — nothing in this list is implemented.** Md's rule (3 Dec
2026): numbered screen list → per-page improvement plan + design picture beside
the current page → Md approves per page → only then implement. Fields and flows
do not change on any page.

Direction for every page: professional, organised, official-government look
that people trust on sight — the Bangladesh government web convention (green
`#006a4e` / red accent, white cards on a calm grey page, the Government seal
area and office name in the header, clear Bangla-first type, generous
spacing, one primary action per screen, visible help and contact).

Common improvements proposed for all pages (approve once, applies everywhere):

- C0.1 One type scale (Bangla-first: 16 px body, 20/24/30 px headings, 1.7 line
  height for Bangla), one spacing scale (4/8/12/16/24/32), one radius (8 px).
- C0.2 Official header band: office/union name + "গণপ্রজাতন্ত্রী বাংলাদেশ
  সরকার" line, language switch, help; footer with office address, hours,
  hotline and the verify-certificate link.
- C0.3 Buttons: one green primary, outlined secondary, red only for
  destructive; minimum 44 px touch height.
- C0.4 Tables: zebra rows, sticky header, right-aligned money in ৳, Bangla
  digits in Bangla mode, empty states with a next step.
- C0.5 Status pills with one colour per meaning (জমা হয়েছে / যাচাই চলছে /
  অনুমোদিত / ইস্যু হয়েছে / বাতিল) used identically on every page.
- C0.6 Accessibility: 4.5:1 contrast, visible focus ring, form errors next to
  the field, every icon button labelled.

## Numbered screen list

### A. Public site (guests)

| # | Screen | Route | Plan (beyond C0) |
| - | ------ | ----- | ---------------- |
| A1 | Home | `/` | Hero with the three tasks people come for (আবেদন, যাচাই, ট্র্যাক) as large cards; service categories below; notices strip; office finder. |
| A2 | All services | `/services` | Category tabs + search; each card shows fee from (৳), days, documents count; consistent card height. |
| A3 | Service detail | `/services/:slug` | Fee table (office fee + platform fee per language), documents checklist, steps 1–4, "আবেদন করুন" sticky on mobile. |
| A4 | Verify certificate | `/verify` | Single large input (spaces/dashes accepted), result card with seal-style valid/invalid banner, masked applicant. |
| A5 | Track application | `/tracking` | Timeline of states with dates; what happens next. |
| A6 | Offices directory | `/offices` | Division→district→upazila filter, map-free list with hours and contact. |
| A7 | Notices | `/notices` | Dated list, category pill, PDF icon. |
| A8 | Help / guide | `/help`, `/guide` | FAQ accordion, video guides grid, contact block. |
| A9 | Login | `/login` | Split screen kept (r21 Design C); add government header band and trust line. |
| A10 | Citizen registration | `/register` | Stepper (OTP → details → done) with progress; same fields. |
| A11 | Office / union registration | `/register-office`, `/register/union`, `/register/employeer` | Same stepper style as A10. |
| A12 | Email verification | `/verify-email` | Clear success / expired states. |

### B. Citizen dashboard

| # | Screen | Page | Plan (beyond C0) |
| - | ------ | ---- | ---------------- |
| B1 | Dashboard home | `home` | Greeting, profile-completeness meter, my applications (latest 3) with status pills, quick actions. |
| B2 | Apply — service list | `services` | Same cards as A2 with "আবেদন করুন". |
| B3 | Application form flow | `flow` | Stepper header (ফরম → ফি → যাচাই → জমা), section cards, sticky footer with back/next, fee step shows office fee + platform fee + code field as one receipt. |
| B4 | My applications | `applications` | Table/cards with status pill, reference, date, action. |
| B5 | My certificates | `certificates` | Card per certificate with download/verify/QR. |
| B6 | Profile (4 sections) | `profile` | Section cards with edit buttons; masked IDs. |
| B7 | Documents vault | (profile) | Grid of document tiles with scan status. |
| B8 | Notifications | `notifications` | Unread dot, grouped by day. |
| B9 | Account security | `security` | MFA, sessions in cards. |

### C. Office (admin / chairman / staff) workspace

| # | Screen | Page | Plan |
| - | ------ | ---- | ---- |
| C1 | Office dashboard | `home` | KPI tiles (today, pending, issued, revenue), pending queue preview. |
| C2 | Pending queue (5 lists) | `pending` | Tabs with counts, bulk-safe row actions. |
| C3 | Application review | `applications` | Two-column: applicant + form on left, decision panel on right. |
| C4 | Citizens / verify | `citizens` | Search bar with type selector, result cards. |
| C5 | Certificates issued | `certificates` | Filters + table + reprint. |
| C6 | Prints / registers | `prints` | Report cards with date range. |
| C7 | Fee policies | `fee-policies` | Fee table editor with preview receipt. |
| C8 | Wallet (Proshashonik) | `wallet` | Balance card, ledger table, recharge CTA. |
| C9 | Payments | `payments`, `billing` | Reconciliation table with status pills. |
| C10 | Users & permissions | `admin`, `user-approvals` | Role badges, approval queue. |
| C11 | Trade licences / holding | `trade-licenses`, `holding-information` | Register tables. |
| C12 | Office profile & assets | (settings) | Signature/seal upload previews. |

### D. Owner console

| # | Screen | Section | Plan |
| - | ------ | ------- | ---- |
| D1 | Overview | `overview` | Platform KPIs, alerts first. |
| D2 | Offices | `offices` | Table with verification status and billing mode. |
| D3 | Certificate fees & verification | `certificate-fees` | Global fee, union overrides, codes, service matrix as tabs (Part B screens). |
| D4 | Pricing / plans / subscriptions | `pricing`, `subscriptions` | Plan cards + table. |
| D5 | Coupons | `coupons` | Table + create drawer. |
| D6 | Notices | `notices` | Editor with preview. |
| D7 | Demand / statistics | `demand` | Charts with plain-language captions. |
| D8 | Platform health | `health` | Status board: notification providers, AI model chain (Part A2), backups. |
| D9 | Audit | `audit` | Filterable log. |
| D10 | Settings / permissions | `settings`, `permissions` | Grouped setting cards. |
| D11 | Certificate format studio | (add-on 2) | See the studio plan when approved. |

### E. Shared

| # | Screen | Plan |
| - | ------ | ---- |
| E1 | সহায়িকা AI widget (Part A #7) — **BUILT (batch 1)** | Header with name + online dot, message bubbles (Bangla font, 16 px), answer cards (fee / steps / verify / office) in one card style, quick-reply chips, typing indicator, mic + "কথা বলে জিজ্ঞাসা" + upload as one toolbar, clear privacy line ("ফাইল সংরক্ষণ করা হয় না"). |
| E2 | Certificate PDF | Out of UI scope here — covered by add-on 2 (format studio). |

## Approval

For each numbered screen Md answers **approve / change / skip**. A design
picture beside the current page is prepared per batch; the first batch
proposed is **E1 (AI widget), A1 (home), B1 (citizen dashboard), B3 (form
flow)** because Part A #7 and the fee step depend on them.

---

# Part 2 (FULL COMMAND, 5 Dec 2026) — the 65-screen list

This section **extends** the plan above; it does not replace it. Md's
locked process: numbered list → per page an improvement plan **and** a design
picture beside the current page (desktop 1440 + mobile 390) → Md approves per
page → only approved pages are built → before/after screenshots, all suites
green, zero form-field/order changes (diff proof), push + hash.

Fixed for every page: official government look (C0.1–C0.6 above);
**no field, order or flow change** (same-to-same with Prottoyon); certificate
layout untouched; mockup placeholder data (dates, e-mails, hotline numbers,
©year) is illustration only and never enters the code as fact; owner console
gets discoverability only (overview cards + deep links) — no new top-level
navigation without Md's IA approval.

Status key: **PLAN** = plan written, picture not yet made · **PICTURE** =
current screenshot + design picture ready, waiting for Md · **APPROVED** /
**CHANGE** / **SKIP** = Md's answer · **BUILT** = implemented with proof.

## Public (19)

| # | Screen | Where | Improvement plan (look only) | Status |
| - | ------ | ----- | ---------------------------- | ------ |
| P1 | Home | `/` | Waits for Md's concept pick (D classic / E modern / F spacious govt). Not built until he picks. | **WAITING FOR CONCEPT** |
| P2 | Services | `/services` | Category tabs + search on one row; equal-height cards with fee-from, days, document count; Bangla digits in Bangla mode. | **BUILT (batch 2)** |
| P3 | Service detail | `/services/:slug` | Fee table (office fee + platform fee per language, owner's labels), documents only as the office published them, steps 1–4, sticky "আবেদন করুন" on mobile. | **BUILT (batch 2)** |
| P4 | Service not found | `/services/<unknown>` | Plain message, search box, link to the 47-service list (no dead end). | **BUILT (batch 2)** |
| P5 | Offices | `/offices` | Division → district → upazila filter row; list rows with hours and contact; empty state with next step. | **BUILT (batch 2)** |
| P6 | Office detail | `/offices/:id` | Header band with office name and seal area; services offered; hours/contact card. | **PICTURE (batch 3)** |
| P7 | Tracking | `/tracking` | One large input; timeline of states with dates and "what happens next". | **PICTURE (batch 3)** |
| P8 | Verify form | `/verify` | One large input (spaces/dashes accepted), QR hint, 14-digit format hint. | **PICTURE (batch 3)** |
| P9 | Verify result (token) | `/verify/:token` | Seal-style valid/invalid banner, masked applicant, issue date, office. | **PICTURE (batch 3)** |
| P10 | Verify result (number) | `/verify?number=` | Same card as P9 so both paths look identical. | **PICTURE (batch 3)** |
| P11 | Notices | `/notices` | Dated list, category pill, attachment icon, newest first. | PLAN |
| P12 | Help / FAQ | `/help` | Accordion FAQ grouped by task; contact block; AI widget entry. | PLAN |
| P13 | Guide | `/guide` | Step cards with screenshots; video grid where published. | PLAN |
| P14 | Witness | witness generator | Same form, cleaner two-column print preview. | PLAN |
| P15 | Payment-return notice | payment return | One status card (success / pending / failed) with the next action; never a blank page. | PLAN |
| P16 | 404 | any unknown route | Friendly Bangla message, search, home + services links. | PLAN |
| P17 | Policies | `/policies` | Reading layout (max 72 ch), table of contents, last-updated line from data only. | PLAN |
| P18 | Privacy | `/privacy` | Same reading layout as P17. | PLAN |
| P19 | Terms | `/terms` | Same reading layout as P17. | PLAN |

## Auth (8)

| # | Screen | Where | Improvement plan | Status |
| - | ------ | ----- | ---------------- | ------ |
| U1 | Login | `/login` | Split screen kept; government header band + trust line; one primary button. | PLAN |
| U2 | Register | `/register` | Stepper (OTP → details → done) with progress; same fields, same order. | PLAN |
| U3 | Signup-OTP sub-screen | in U2 | Large OTP boxes, resend timer, wrong-number link. | PLAN |
| U4 | Office registration | `/register-office`, `/register/union`, `/register/employeer` | Same stepper style as U2. | PLAN |
| U5 | MFA challenge | after login | Centered card, code input, "use backup code" link. | PLAN |
| U6 | Recover | `/recover` | One field per step; clear success/expired states. | PLAN |
| U7 | MobileOtpField | shared component | One visual style wherever it is used (U2, profile, recover). | PLAN |
| U8 | Verify-email | `/verify-email` | Success / expired / already-verified states as cards. | PLAN |

## Citizen workspace (11)

| # | Screen | Page | Improvement plan | Status |
| - | ------ | ---- | ---------------- | ------ |
| Z1 | Dashboard (home) | `home` | One top bar; notices collapsed to one strip; welcome band + office chip; equal-height service cards with in-card search; mobile 2-column grid, AI button above the bottom nav. **No completeness meter** (Prottoyon has none; a test asserts it). | **BUILT (batch 1)** |
| Z2 | Services | `services` | Same cards as P2 with "আবেদন করুন". | PLAN |
| Z3 | New application flow (5-step) | `flow` | Stepper header; section cards; sticky back/next footer; fee step as one receipt (office fee + platform fee + code). **Fields frozen.** | **BUILT (batch 1)** |
| Z4 | Applications list | `applications` | Cards on mobile / table on desktop; status pill, reference, date, one action. | PLAN |
| Z5 | Application detail | application | Timeline, payment receipt, documents, download when issued. | PLAN |
| Z6 | Prints | `prints` | Card per certificate with download / verify / QR. | PLAN |
| Z7 | Profile (5 tabs) | `profile` | Tab bar kept; section cards with edit buttons; masked IDs. Fields frozen. | PLAN |
| Z8 | Documents vault | vault | Tile grid with scan status and size. | PLAN |
| Z9 | Notifications | `notifications` | Unread dot, grouped by day. | PLAN |
| Z10 | Account settings (security) | `security` | MFA and sessions as cards; sign-out-others as secondary. | PLAN |
| Z11 | Guide | `guide` | Same as P13 inside the workspace. | PLAN |

## Proshashonik — staff / chairman / admin / finance (16)

| # | Screen | Page | Improvement plan | Status |
| - | ------ | ---- | ---------------- | ------ |
| S1 | Dashboard | `home` | KPI tiles (today, pending, issued, collected); pending queue preview. | PLAN |
| S2 | Citizens register | `citizens` | Search with type selector; result cards; masked IDs. | PLAN |
| S3 | Pending applications | `pending` | Tabs with counts; row actions consistent. | PLAN |
| S4 | Applications + detail (decision rail) | `applications` | Two columns: applicant + form left, decision rail right (sticky); chairman approval is the issue step. | PLAN |
| S5 | Payments & receipts | `payments` | Reconciliation table; status pills; receipt drawer. | PLAN |
| S6 | Billing & credits | `billing`, `wallet` | Balance card, ledger table, recharge action. | PLAN |
| S7 | Reports | `prints`, reports | Report cards with date range and export. | PLAN |
| S8 | Office admin — Office profile | settings tab | Section cards; seal/signature previews. | PLAN |
| S9 | Office admin — Staff accounts | settings tab | Role badges; invite drawer. | PLAN |
| S10 | Office admin — Approval authority | settings tab | Clear chain diagram (who approves what). | PLAN |
| S11 | Office admin — Service settings | settings tab | Table with on/off and days; search. | PLAN |
| S12 | Office admin — Application fee policies | `fee-policies` | Fee table editor with live receipt preview (owner's labels). | PLAN |
| S13 | Office admin — Online payments | settings tab | Merchant status card; test/live badge. | PLAN |
| S14 | Office admin — Certificate images | settings tab | Upload tiles with preview and size hint. | PLAN |
| S15 | Office admin — Office notices | settings tab | Editor with preview, same as O7. | PLAN |
| S16 | Office admin — Coupons | settings tab | Table + create drawer. | PLAN |

## Owner dashboard (11)

| # | Screen | Section | Improvement plan (discoverability only — no IA change) | Status |
| - | ------ | ------- | ------------------------------------------------------ | ------ |
| O1 | Overview | `overview` | Alerts first, KPI cards, deep-link cards to fees / studio / AI chain. | PLAN |
| O2 | Offices | `offices` | Table with verification status and billing mode. | PLAN |
| O3 | Registration demand | `demand` | Charts with plain-language captions. | PLAN |
| O4 | Subscriptions | `subscriptions` | Plan cards + table. | PLAN |
| O5 | Pricing | `pricing`, `certificate-fees` | Tabs: global fee, union overrides, codes, both charges with labels. | PLAN |
| O6 | Coupons | `coupons` | Table + create drawer. | PLAN |
| O7 | Notices | `notices` | Editor with preview. | PLAN |
| O8 | Permissions | `permissions` | Grouped permission cards. | PLAN |
| O9 | Audit | `audit` | Filter row + log table. | PLAN |
| O10 | Settings | `settings` | Grouped setting cards. | PLAN |
| O11 | Platform health + Support inbox | `health`, support | Status board (notifications, AI chain, backups) + inbox list. | PLAN |

Count: 19 + 8 + 11 + 16 + 11 = **65**. The সহায়িকা AI widget (E1 above) is
shared by all of them and is in batch 1.

## Batch 3 (5 Dec 2026)

P6 Office detail · P7 Tracking · P8 Verify form · P9 Verify result (token) · P10 Verify result (number). Current vs proposed at 1440/390 are in `docs/evidence/part2-2026-12-05/batch3/`. **Not built**; waiting for Md (P6 layout, P6 price-table grouping and the P7 status line need explicit confirmation).

## Batch 2 (5 Dec 2026)

P2 Services · P3 Service detail · P4 Service not found · P5 Offices — current vs proposed at 1440/390 in `docs/evidence/part2-2026-12-05/batch2/`. Md approved all four (and the P3 order, P3 picker and P5 phone-filter confirmations); **BUILT**, see the batch-2 sheet.

## Batch 1 (proposed in this doc on 3 Dec, confirmed by Md 5 Dec)

E1 AI widget · Z1 citizen dashboard · Z3 form flow. Current screenshots and
design pictures (1440 + 390) are in `docs/evidence/part2-2026-12-05/`. **None
of batch 1 was built before approval.** Md approved all three on 5 Dec 14:12; they are now BUILT (see the review sheet).
