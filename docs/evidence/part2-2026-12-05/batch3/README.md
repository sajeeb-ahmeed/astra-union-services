# Part 2 — Batch 3 review sheet (for Md's approval)

**Nothing on this sheet is built.** It covers the next pages in list order:
P6 office detail, P7 tracking, P8 verify form, P9 verify result (token),
P10 verify result (number). Each page shows the current local-demo page next
to a design picture (HTML mockup) at 1440 and 390. Names, dates and numbers in
the pictures are local demo data or samples and never go into the code as
facts. Inputs, buttons and texts stay the same.

About the screenshots:
- P9 uses an invalid token, because real verification tokens are stored only as a hash and a valid-token page can't be opened locally.
- P10 uses a demo certificate, so it correctly shows the "এই সনদটি সরকারি নয়" demo banner.

Please answer per page: **APPROVE / CHANGE (what) / SKIP**.

---

## P6 — Office detail (`/offices/:slug`, shown: আলফা ইউনিয়ন)

| | Desktop 1440 | Mobile 390 |
| - | - | - |
| Current | ![](current/P6-office-detail-1440.png) ([full page](current/P6-office-detail-1440-full.png)) | ![](current/P6-office-detail-390.png) |
| Proposed | ![](proposed/P6-office-detail-1440.png) | ![](proposed/P6-office-detail-390.png) |

Seen on the current page:
- Opening an office shows the whole directory first (area filters, 6 office cards, pagination, "নতুন অফিস খুলুন", "অফিস তালিকায় নেই?"). The office's own details are appended at the very bottom, and the page jumps down to them.
- The details list all 47 services as chips, then a 47-row price table where 44 rows say "অফিস এখনও ফি প্রকাশ করেনি".
- "অফিসের বিজ্ঞপ্তি" shows as a heading with nothing under it.
- "সেবা চালু: এই অফিসে ৪৭টি সেবা চালু আছে" repeats the chip count.
- "· সেবা 47" uses a Latin digit in Bangla mode.

Plan:
1. **Confirm: with an office open, show the office on its own, with "← সব অফিস দেখুন" at the top; the directory comes back on that link.** The directory itself (filters, cards, the two office-registration boxes) stays on `/offices`, unchanged.
2. A header card: office name, area, and "৪৭টি সেবা চালু" / "Nটি সেবার ফি প্রকাশিত".
3. **Confirm: the price table lists the published rows first.** The unpublished ones collapse into "বাকি Nটি সেবার ফি অফিস এখনও প্রকাশ করেনি — সেগুলো দেখুন ▾" (they're still all there, one tap away).
4. The service chips show the first 8 plus "+Nটি দেখুন ▾".
5. The officer and the "নিবন্ধন" action move to a side column (below on phones).
6. Fixes:
   - hide "অফিসের বিজ্ঞপ্তি" when there are no notices;
   - drop the repeated "সেবা চালু" block (the count is in the header card);
   - Bangla digits in "সেবা ৪৭".

Md: ☐ APPROVE ☐ CHANGE ☐ SKIP

---

## P7 — Application tracking (`/tracking`)

| | Desktop 1440 | Mobile 390 |
| - | - | - |
| Current (form) | ![](current/P7-tracking-1440.png) | ![](current/P7-tracking-390.png) |
| Current (result) | ![](current/P7-tracking-result-1440.png) | ![](current/P7-tracking-result-390.png) |
| Proposed | ![](proposed/P7-tracking-1440.png) | ![](proposed/P7-tracking-390.png) |

Seen on the current page: it's clear and works. The result is a name, a status pill, the office and the date, with no sense of where the application stands.

Plan:
1. A larger reference input with the button beside it (stacked on phones).
2. The result as a card: service, status pill, office and date on one line.
3. **Confirm:** a four-step line (জমা → যাচাই → অনুমোদন → সনদ ইস্যু) drawn **only from the current status**. No dates, no new data. A "correction needed" or "rejected" status would show at its step in amber or red.
4. The "কী লাগবে" side box stays the same.

Md: ☐ APPROVE ☐ CHANGE ☐ SKIP

---

## P8 — Verify form (`/verify`)

| | Desktop 1440 | Mobile 390 |
| - | - | - |
| Current | ![](current/P8-verify-form-1440.png) | ![](current/P8-verify-form-390.png) |
| Proposed | ![](proposed/P8-verify-form-1440.png) | ![](proposed/P8-verify-form-390.png) |

Seen on the current page:
- It's clean; the input could be larger.
- **Bug (P8–P10):** the public "? সাহায্য" button and the "সহায়িকা AI" button share the bottom-right corner, and on phones they overlap (visible in P10 390).

Plan:
1. A larger input with the button beside it; a green top rule on the card.
2. Two small "ways to verify" tiles under the input: QR code / সনদ নম্বর. They repeat what the "কী লাগবে" box already says, in place.
3. **Bug fix:** the two floating buttons stack (AI above help) and never overlap. On phones they become two round buttons.

Md: ☐ APPROVE ☐ CHANGE ☐ SKIP

---

## P9 — Verify result, token (`/verify/:token`, shown: invalid token)

| | Desktop 1440 | Mobile 390 |
| - | - | - |
| Current | ![](current/P9-verify-token-invalid-1440.png) | ![](current/P9-verify-token-invalid-390.png) |
| Proposed | ![](proposed/P9-verify-token-invalid-1440.png) | ![](proposed/P9-verify-token-invalid-390.png) |

Plan:
1. A seal-style result banner (✕ red for not found / invalid, ✓ green for valid, ! amber for demo or revoked), with the same texts.
2. The same card as P10, so both verify paths look identical.
3. The same "আরেকটি সনদ যাচাই করুন" action.

Md: ☐ APPROVE ☐ CHANGE ☐ SKIP

---

## P10 — Verify result, number (`/verify?searchText=…`, shown: demo certificate)

| | Desktop 1440 | Mobile 390 |
| - | - | - |
| Current | ![](current/P10-verify-number-1440.png) | ![](current/P10-verify-number-390.png) |
| Proposed | ![](proposed/P10-verify-number-1440.png) | ![](proposed/P10-verify-number-390.png) |

Seen on the current page: on phones the label column squeezes the values (the certificate number breaks across two lines), and the floating buttons overlap.

Plan:
1. The same seal banner as P9.
2. The facts table with the same six rows. On phones it shows the label above the value, so the full number fits on one line.
3. The floating-button fix from P8.

Md: ☐ APPROVE ☐ CHANGE ☐ SKIP

---

Mockup sources: `proposed/*.html` (using `../proposed/mock.css` and
`../batch2/proposed/pub.css`). Current screenshots: `current/` (local demo
127.0.0.1, 5 Dec 2026), with full page text in `*.txt`.
