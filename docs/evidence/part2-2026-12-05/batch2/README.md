# Part 2 — Batch 2 review sheet (for Md's approval)

**Nothing on this sheet is built.** It covers the next pages in list order
(P1 Home still waits for Md's D/E/F pick). Each page shows the current
local-demo page next to a design picture (HTML mockup) at 1440 and 390. Office
names, times and other values in the pictures are samples or demo data and
never go into the code as facts. Search boxes, filters and their fields,
options and order stay exactly as they are.

Please answer per page: **APPROVE / CHANGE (what) / SKIP**.

---

## P2 — Services (`/services`)

| | Desktop 1440 | Mobile 390 |
| - | - | - |
| Current | ![](current/P2-services-1440.png) | ![](current/P2-services-390.png) ([full page](current/P2-services-390-full.png)) |
| Proposed | ![](proposed/P2-services-1440.png) | ![](proposed/P2-services-390.png) |

Seen on the current page:
- The 11 category buttons wrap to 2 rows on desktop and 4 on phones.
- On phones the 47 cards make a ~7,200 px page with cramped card text.

Plan (look only):
1. The search box and button in one bordered bar.
2. Categories become one row of scrollable chips (the same 11, same order); the "সব বিভাগ" chip shows the count.
3. Cards get equal height. Fee, time and document count become small tags (the same values the card shows today).
4. Phones: one card per row, compact, tags kept.

Md: ☐ APPROVE ☐ CHANGE ☐ SKIP

---

## P3 — Service detail (`/services/:slug`, shown: নাগরিকত্ব সনদ)

| | Desktop 1440 | Mobile 390 |
| - | - | - |
| Current | ![](current/P3-service-detail-1440.png) ([full](current/P3-service-detail-1440-full.png)) | ![](current/P3-service-detail-390.png) |
| Proposed | ![](proposed/P3-service-detail-1440.png) | ![](proposed/P3-service-detail-390.png) |

Seen on the current page:
- **Overlap:** on desktop, the sticky "লগইন করে আবেদন করুন" bar sits on top of the next section heading ("কোন অফিসে পাবেন…"). On phones it covers a large block of text.
- "কোন অফিসে পাবেন" lists **every** office one after another: 44+ lines in the local demo, and it grows with each union.

Plan (look only, same texts):
1. Desktop: the apply box moves to a right-hand side panel that stays in view and never covers text.
2. Phones: a slim two-button bar above the bottom navigation.
3. "এক নজরে" facts as one compact panel, placed right under the description, before "কারা আবেদন করতে পারবেন". **This changes the section order; please confirm.**
4. Offices: a single office picker (type or choose your union). It then shows only that office's fee, time and documents. **The information is the same; only how it's shown changes. Please confirm.**

Md: ☐ APPROVE ☐ CHANGE ☐ SKIP

---

## P4 — Service not found (`/services/<unknown>`)

| | Desktop 1440 | Mobile 390 |
| - | - | - |
| Current | ![](current/P4-service-not-found-1440.png) | ![](current/P4-service-not-found-390.png) |
| Proposed | ![](proposed/P4-service-not-found-1440.png) | ![](proposed/P4-service-not-found-390.png) |

Seen on the current page: it's clean but a dead end, with only one button.

Plan:
1. A centred card with the same message, plus a search box and "সব ৪৭টি সেবা দেখুন" / "হোম".
2. A "বেশি খোঁজা সেবা" chip row **only if Md wants it**. It needs a real data source; otherwise it's left out.

Md: ☐ APPROVE ☐ CHANGE ☐ SKIP

---

## P5 — Offices (`/offices`)

| | Desktop 1440 | Mobile 390 |
| - | - | - |
| Current | ![](current/P5-offices-1440.png) | ![](current/P5-offices-390.png) |
| Proposed | ![](proposed/P5-offices-1440.png) | ![](proposed/P5-offices-390.png) |

Seen on the current page:
- In the bottom filter row, the "অফিসের নাম" label sits lower than "অফিসের ধরন" and "প্রতি পৃষ্ঠায় অফিস", so the row is misaligned.
- On phones, four area dropdowns fill the first screen before any result.

Plan (the same filters, same order, same options):
1. Desktop: the four area selects in one row; name, type, per-page and the search button aligned in a second row.
2. Phones: the office-name search plus a "ফিল্টার (এলাকা)" button that opens the same four selects. **The fields move behind a button on phones; please confirm.**
3. Result cards: name, area, hours.

Md: ☐ APPROVE ☐ CHANGE ☐ SKIP

---

Mockup sources: `proposed/*.html` (+ `pub.css`, `../proposed/mock.css`). Current
screenshots: `current/` (local demo 127.0.0.1, 5 Dec 2026), with page text in `*.txt`.
