# Part 2 — Batch 1 review sheet (for Md's approval)

**Nothing on this sheet is built.** Each page shows the current local-demo page
beside a design picture (HTML mockup rendered at 1440 and 390). The pictures are
illustrations: names and numbers in them come from the local demo seed (করিম
উদ্দিন, আলফা ইউনিয়ন) and never go into the code as facts. Fields, labels,
options, required flags and order stay exactly as they are (same-to-same).

Please answer per page: **APPROVE / CHANGE (what) / SKIP**.

---

## E1 — সহায়িকা AI widget

| | Desktop 1440 | Mobile 390 |
| - | - | - |
| Current | ![](../part1-2026-12-05/17-failed-send-retry-1440-before-retry.png) | ![](../part1-2026-12-05/17-failed-send-retry-390.png) |
| Proposed | ![](proposed/E1-ai-widget-1440.png) | ![](proposed/E1-ai-widget-390.png) |

Seen on the current page:
- The fee card shows Latin digits (৳15) while the sentence above uses Bangla digits (৳১৫).
- The card repeats the same three figures twice (the table, then a "ডিজিটাল সেবা ফি" line).
- Two header buttons are icon-only (🌙 🔇): their meaning is not visible without hovering.

Plan (look only):
1. Header: name, an online dot and "AI সহকারী — মানুষ নই" on one line; icon buttons get visible text or a tooltip label.
2. One fee table in Bangla digits in Bangla mode. The office-credit line stays as a small note under it, and the duplicate line goes.
3. A failed send shows as an amber-edged bubble with the "আবার পাঠান" button (the behaviour is already built in Part 1).
4. Source label as a small chip; "শুনুন" as a quiet icon on the right.
5. Mobile: full-screen sheet.

Md: ☐ APPROVE ☐ CHANGE ☐ SKIP

---

## Z1 — Citizen dashboard (home)

| | Desktop 1440 | Mobile 390 |
| - | - | - |
| Current | ![](current/Z1-dashboard-1440.png) | ![](current/Z1-dashboard-390.png) |
| Proposed | ![](proposed/Z1-dashboard-1440.png) | ![](proposed/Z1-dashboard-390.png) |

Seen on the current page:
- On mobile the whole first screen is header: logo, union, logout, a cut-off search box, the language switch, bell and avatar. The welcome text and services start below the fold.
- Identical notices stack as separate lines at the top.
- The page title "সেবার সারসংক্ষেপ" doesn't say where you are.
- The sidebar background stops at 900 px on long pages (visible on the form page).

Plan (look only, same sidebar items in the same order, same 47 cards, same emergency rail):
1. One top bar: title "ড্যাশবোর্ড", search, language, bell, avatar.
2. Notices collapse into one strip with "সব নোটিশ (n) →".
3. Welcome band with the office chip; service cards of equal height with a search filter inside the card.
4. Mobile: a compact sticky bar and search below it; services in 2 columns; the AI button becomes a round button above the bottom navigation so it never covers content.
5. **Change from my 3 Dec plan:** no profile-completeness meter. The Prottoyon dashboard has none, and an existing test asserts that.

Md: ☐ APPROVE ☐ CHANGE ☐ SKIP

---

## Z3 — New application flow (step 1 shown; the same frame applies to all 4 steps)

| | Desktop 1440 | Mobile 390 |
| - | - | - |
| Current | ![](current/Z3-flow-1440.png) | ![](current/Z3-flow-390.png) |
| Proposed | ![](proposed/Z3-flow-1440.png) | ![](proposed/Z3-flow-390.png) |

Seen on the current page:
- **Bug (mobile):** the "সহায়িকা AI" button covers the primary "পরবর্তী: ফি ও সরবরাহ" button.
- On mobile, steps 2–4 show only numbers, so there's no hint of what comes next.
- The three AI helper buttons are large and sit between the section title and the first field.

Plan (look only; step 1 of service 12 keeps exactly: group "আবেদন প্রক্রিয়া" → "ঠিকানার ধরণ নির্বাচন করুন *" select → বাংলা and ইংরেজী checkboxes):
1. Desktop: a stepper with a connecting line and labels.
2. Mobile: "ধাপ ১/৪ — আবেদনের তথ্য · পরের ধাপ: ফি ও সরবরাহ" with a progress bar.
3. The AI helpers become one compact row of "সহায়তা (ঐচ্ছিক)" chips: the same three actions in the same order.
4. A sticky footer: primary "পরবর্তী" and secondary "অসম্পূর্ণ খসড়া সংরক্ষণ". On mobile it is full width, with the AI button moved above it (fixes the bug).
5. Zero field changes, proved after the build by `scripts/same-to-same-diff.ts` and the 47-form browser sweep.

Md: ☐ APPROVE ☐ CHANGE ☐ SKIP

---

Mockup sources: `proposed/*.html` (+ `mock.css`). Current screenshots:
`current/` (local demo, 127.0.0.1, 5 Dec 2026).
