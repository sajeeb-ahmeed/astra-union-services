# r28 deploy — paste-ready terminal commands (Md)

Zip: `digitalunion-bundle06-r28.zip` — size/sha256/packageId: **(Antigravity fills in when the zip is built — see `docs/ANTIGRAVITY-R28-ZIP-BRIEF.md`)**
Commit: merged HEAD `7682ec7aeff348772f6f5ec7b9782d87a9f7b058` (PR #98, SPARK-verified) · Migrations: **109, 110, 111** (new — initialize applies them)

What's in r28: server-side scanner + pentest fixes + perf fixes + OTP signup fix + QA Fix 2–7
(AI "৭ কর্মদিবস" fix, certificate PDF hash, fee auto-seed 0, OTP budget refund, NID payload
encryption, signed-in CTA).

## Steps

1. cPanel → File Manager → `/home/cebaposc/digitalunion-app` → upload the zip → Extract (overwrite; `.env` stays).
2. Open `.env` and check/add these lines:
   ```
   ATTACHMENT_SCANNER_MODE=strict-fallback
   ```
   - `ATTACHMENT_SCANNER_MODE=strict-fallback` — **must add** (turns on the server-side document scanner; without it, document applications stay blocked).
   - `CITIZEN_DATA_KEY` — **must already be present** (Fix 6 NID encryption only works where this key is set). If it's missing, tell SPARK before deploying — do not invent a value.
   - `GA_MEASUREMENT_ID=G-XSZ7P71X9T` — already set at r27, just confirm it's still there.
3. cPanel → Advanced → Terminal, paste this block:
   ```
   source /home/cebaposc/nodevenv/digitalunion-app/24/bin/activate
   cd /home/cebaposc/digitalunion-app
   set -a; source ./.env; set +a
   npm ci --include=dev
   mkdir -p node_modules/@astra
   cp -r packages/shared-schemas node_modules/@astra/shared-schemas
   npm run db:initialize-cpanel
   ```
   (initialize applies migrations 109/110/111, seeds both fee keys as 0, and rewrites stored NID payloads to encrypted form.)
4. cPanel → Setup Node.js App → Restart.
5. Tell SPARK "deploy hoise" — SPARK then live-verifies: health commit + migration 111, scanner mode active, OTP signup without token → 422, AI fee/days answers, service worker registers, perf re-measure.

## After deploy (Md's owner steps, when ready)

- Owner dashboard: set the ৳15 global fee (+ labels/overrides) — fees stay 0 until then, and the free-service notice stays live; change the notice when fees are set.
- cPanel → Domains → Force HTTPS Redirect (still pending from before).
- Restart-cause check: cPanel Cron Jobs + error log (checklist already delivered).

## If something fails

- `npm`/`tsx` shim error → use `node node_modules/tsx/dist/cli.mjs scripts/<script>.ts` directly.
- App stopped (LiteSpeed 404) → Setup Node.js App → Start.
- Do NOT delete `.env` or the database. Rollback zip = r27 (`digitalunion-bundle06-r27.zip`, 54,030,236 B, sha256 `261476191d80d173f813b7f33ab12edfd1ba7a9f3863d0bcbd661ecffcc6d3f0`).
