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
| E1 | সহায়িকা AI widget (Part A #7) | Header with name + online dot, message bubbles (Bangla font, 16 px), answer cards (fee / steps / verify / office) in one card style, quick-reply chips, typing indicator, mic + "কথা বলে জিজ্ঞাসা" + upload as one toolbar, clear privacy line ("ফাইল সংরক্ষণ করা হয় না"). |
| E2 | Certificate PDF | Out of UI scope here — covered by add-on 2 (format studio). |

## Approval

For each numbered screen Md answers **approve / change / skip**. A design
picture beside the current page is prepared per batch; the first batch
proposed is **E1 (AI widget), A1 (home), B1 (citizen dashboard), B3 (form
flow)** because Part A #7 and the fee step depend on them.
