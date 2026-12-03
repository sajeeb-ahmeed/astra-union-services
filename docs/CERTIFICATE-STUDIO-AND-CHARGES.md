# Certificate design studio and owner-managed charges (3 Dec 2026)

## Certificate design studio (add-on 2)

Owner dashboard → সনদ ফি ও অফিস যাচাই → **সনদ ডিজাইন স্টুডিও**.

- **New format from scratch** starts from a clean layout that already passes
  every certificate rule; **New from this one** copies the open format.
- Edit page size/orientation, background colour or image, border, font, and
  every element: drag to move, drag the green corner to resize, or type exact
  millimetres in the panel. Text blocks use `{tokens}` (`{applicantName}`,
  `{fatherName}`, `{address}`, `{officeName}`, `{issueDate}`, … and any form
  field id such as `{marital_status}`), in Bangla and English.
- The **live preview** is the same renderer issuance uses, with sample data;
  **PDF preview** downloads the real PDF.
- **Save as new version**: every save is a new, append-only version. A
  certificate records the format version it was issued with and keeps its
  stored PDF, so editing a format never changes an issued certificate.
- **Use this format for**: one or more services, or all services without their
  own format. Removing an assignment returns that service to Template v7.
- Rules the studio enforces (server-side, cannot be bypassed): the QR code, the
  14-digit certificate number and the verify line must each appear exactly once,
  sit fully on the page, keep a minimum size (QR ≥ 20 mm and square; number
  ≥ 9 pt; verify line ≥ 7 pt), stay readable on the background (contrast ≥ 4.5),
  and nothing may cover the QR. Outside official mode every format carries the
  "নমুনা সনদ — DEMO CERTIFICATE" mark; in official mode it never appears.
- Code: `apps/api/src/certificate-studio.ts` (rules + renderer),
  `certificate-studio-routes.ts`, `apps/web/src/OwnerCertificateStudio.tsx`;
  migration 106.

## Kalpurush (Part D #4)

`apps/api/assets/fonts/Kalpurush.ttf` (supplied by Md) is the certificate Bangla
font in both engines and in studio formats. `CERTIFICATE_BENGALI_FONT=noto`
switches back to Noto Sans Bengali.

## Both charges, owner-managed (add-on 3)

Owner dashboard → সনদ ফি ও অফিস যাচাই → **দুটি চার্জ — চালু/বন্ধ, পরিমাণ ও নাম**.

| | Citizen platform fee | Office credit charge |
|---|---|---|
| Who pays | the citizen, at submit | the office's credit wallet, at submit (or the subscription allowance) |
| Global amount | ৳ per language (প্রতি সনদের প্ল্যাটফর্ম ফি; ৳15 until set) | credits per application (1 until set); a service's own credit price comes first |
| On/off | global switch, and per union | global switch, and per union |
| Per-union override | ৳ per language, or off | credits, or off |
| Citizen-facing name | owner-editable (default ডিজিটাল সেবা ফি) | owner-editable (default অফিস সেবা ক্রেডিট) |

The two names must differ (the server refuses identical names). The fee step,
the submit charge and the AI assistant read the same resolvers
(`platform-fee.ts`, `charge-settings.ts`), so they always show the same numbers.
Coupons and subscription codes reduce the platform fee only. Migrations 104 and 107.
