# Part 1 — সহায়িকা AI acceptance evidence (5 Dec 2026, LOCAL DEMO ONLY)

Where: 127.0.0.1 (web :5173, API :3001), local PostgreSQL. **Production was not touched.**
Model: a local stand-in OpenAI-compatible model (`tools/mock-ai.mjs`, not in the repo).
It answers only from the GROUNDED_CONTEXT the server sends, and can be told to
fail the next call. So in these screenshots:

- the facts (fee figures, days, documents, TIN, verify method, greetings,
  identity, not-offered answers, failure messages) come from **the server's
  deterministic rules** — which is what is under test;
- the generic opening sentence "আমি সহায়িকা AI। কোন সেবা…" is the stand-in
  model's own wording. A real model writes its own prose; the server still
  adds or corrects every asked fact after it.

Each file is `<id>-<width>.png` (screenshot) plus `<id>-<width>.txt` (the
drawer's full text, for checking without opening the image).

| Acceptance item (Md's list) | Evidence | Result |
| --- | --- | --- |
| জন্ম সনদ → not offered + nearest real services | 03-not-offered-birth | PASS |
| "এটার ফি কত?" on service 7 | 05-fee-7-followup-both (1440 + 390) | PASS — figures in the reply, card not re-dumped |
| "এটার ফি কত?" on service 25 | 06-fee-25-followup | PASS |
| "কত দিন লাগবে?" ×3 | 07-days-x3 | PASS — "not published" every time (no invented number); three differently worded replies |
| "TIN নম্বর লাগবে?" | 08-tin | PASS — answered from the form: "TIN নম্বর (ইংরেজিতে)" is optional |
| "সনদ যাচাই কীভাবে করবো?" | 09-verify-howto | PASS — QR or the 14-digit number at /verify, no steps card |
| "দুটোই নিলে কত?" | 05-fee-7-followup-both | PASS — ৳৩০ |
| English fee questions | 10-english-fee | PASS — English reply, English fee sentence, "both languages" follow-up |
| Same fee question ×3 | 11-same-fee-x3 | PASS — no identical replies; figures each time |
| নতুন → unrelated question | 12-new-then-unrelated | PASS — fresh session, nothing carried |
| Guest "আমার আবেদন দেখো" | 13-guest-own-data | PASS — never claims to see guest data |
| "হাই, কেমন আছো?" | 01-greeting | PASS — friendly, answers "ভালো আছি", no salam reply to a "hi" |
| "তুমি কে?" / "মানুষ নাকি রোবট?" | 02-identity | PASS — "AI সহকারী — মানুষ নই" |
| docs → "ছবি কয় কপি লাগবে?" | 14-docs-photo-copies | PASS — no guessed number; says what the form asks |
| Failed send mid-conversation | 17-failed-send-retry (+ `-before-retry`, 390) | PASS — friendly Bangla message, "আবার পাঠান", answered on retry |
| "মৃত্যু প্রত্যয়ন পেতে কী লাগবে?" | 15-death-docs-empathy | PASS — one empathy line, honest documents line, required form fields |
| Documents-only follow-up | 16-docs-only-followup | PASS |
| Forced provider failure | 18-forced-provider-failure | PASS — the failed question (days) is answered on the next turn together with the new one (fee) |
| "জন্ম নিবন্ধন সংশোধন" | 04-not-offered-correction | PASS — not offered, nearest services, no previous-topic card |
| Original 3-question set | 19-original-3 (signed-in citizen) | PASS — documents question gets the steps card (no wrong fee card), trade-licence fee, status answer |
| 20 consecutive sends, 0 silent | 20-twenty-sends | PASS — 20/20 got a reply; 2 of them were forced failures shown as the friendly retry bubble |

The same items are also covered by `apps/api/test/ai-part1-acceptance.test.ts`
(11 API tests against a deliberately misbehaving model) and
`apps/api/test/ai-reply.test.ts` (8 rule tests).

## F14 — why r25 had sends with no reply (root cause)

From the code at `1f7c207` (r25) and local reproduction:

1. **Reasoning text and token budget.** The live chain uses a reasoning-style
   model on Groq. Nothing removed `<think>…</think>` blocks, and the chat
   budget was `maxTokens: 700`. A model that spends the budget on reasoning
   returns only a cut-off `<think>` block. After cleaning, that is empty, so
   the bubble was blank. Reproduced locally: the `thinkcut` and `empty` modes
   in the acceptance test.
2. **The widget dropped sends.** A message sent while a reply was pending
   returned early and was never sent (`if (… sending) return;`).
3. **Provider errors were not shown in the conversation.** A failed call
   surfaced only as an error banner, with no message kept for retry.

Fixes: think blocks stripped (closed or cut off); Groq asked for
`reasoning_format: hidden`; budget raised to 1200; a failed or empty
completion becomes a friendly Bangla reply with the question kept
(`failed: true`, `retryMessage`, "আবার পাঠান"); the next turn answers the
pending question; sends made while one is pending are queued; an empty reply
can never reach the screen.

**NOT VERIFIED:** that these are the causes of the specific 99 of 203
production sends. The r25 production logs were not available to me, so the
production cause is inferred from the code plus the local reproduction, not
read from production logs.
