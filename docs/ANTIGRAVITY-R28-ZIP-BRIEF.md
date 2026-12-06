# R28 ZIP BUILD — brief for Antigravity (Md, 6 Dec 2026)

## Task
Pull `codex/initial-deployment` at merged HEAD **`7682ec7aeff348772f6f5ec7b9782d87a9f7b058`** (PR #98 merge, SPARK-verified via ls-remote + fetch/diff 6 Dec ~13:00 Dhaka) and build the r28 cPanel bundle zip from that merged tree. Report exact size + sha256 + all proofs below. Do NOT deploy — Md deploys via cPanel.

## What r28 contains (all merged into codex by SPARK)
- Pentest fixes: stored-XSS High + XSS-2, M-1/M-4, CSV/LIKE injection, prerender containment.
- Server-side attachment scanner (`ATTACHMENT_SCANNER_MODE`; deploy sets `strict-fallback`).
- Perf fixes: `/sw.js` + `/manifest.webmanifest` 404→200, icons 282,437→38,409 B, carousel 538,850→260,176 B, cache 1d→30d, keepAliveTimeout 5s→65s.
- OTP signup bypass fix: short signup without `otpToken` → 422 `OTP_REQUIRED` (production r27 still carries the bug until r28 deploys).
- QA bug fixes 2–7: AI never quotes seed days (**migration 109**), certificate PDF SHA-256 stored + `POST /public/verify-pdf` (**migration 110**), fee-gate auto-seed 0, OTP budget refund on failed send (**migration 111**), payload NIDs encrypted at rest, signed-in CTA deep-link.
- **Binary transport note (Md-approved Option B):** the merged tree has NO raw binaries for 8 assets — they travel as `.b64` twins and `scripts/decode-assets.mjs` materializes them. This is by design; see proof step 3 below.

## Gate status (SPARK, on this VM — full report: `~/workspace/astra-logs/qa-bugs-r28/REPORT.md`)
- On local `27e911d` (the tree merged): typecheck ✓ · lint 0 errors ✓ · forms 160/160 ✓ · PDF 87/87 ✓ · scanner-ss 11/11 ✓ · backup 20/20 ✓ · scanner 30/30 ✓ · support 14/14 ✓ · openapi 100% ✓ · pins 47/47 ✓ · s2s byte-identical to r28 ✓ · era 108→combined ✓ (109/110/111). API 653/656 (3 triaged: 1 intended-change test update, 1 real supersede-semantics bug fixed, 1 timing flake re-run PASS). Web 176/0/1 on re-run.
- Caveats: full API suite not re-run wholesale after the final otp.ts one-liner (OTP-family 32 + integration + cert-hash re-ran green); Fix 2 live AI-chat screenshot NOT VERIFIED (no local provider key).
- Merged-head verify (SPARK, 6 Dec): `git diff` merged tree vs local `351e4bf` = exactly the 8 binary paths absent, `.b64` twins present, nothing else.

## Build rules (proven — do not skip)
1. Checkout the merged HEAD `7682ec7` exactly. Confirm `git rev-parse HEAD` prints it before building.
2. Build (incl. `build:api`) and package in the SAME tree with a REAL `node_modules` — never package from a tree whose node_modules symlinks elsewhere (stale `@astra/shared-schemas` dist ships old schemas silently). Run `npm ci` (or install) in that tree first.
3. **Decode step is mandatory:** a clean GitHub checkout has no raw binaries. `prebuild` runs `scripts/decode-assets.mjs`, and `scripts/package-cpanel.mjs` also invokes it — but verify it actually ran (console line `decode-assets: decoded N, skipped M`). After decode, all 8 binaries below must exist in the tree AND inside the bundle.
4. Zip name: `digitalunion-bundle06-r28.zip`. Never overwrite an existing verified zip.
5. Deploy is Md's step (cPanel: extract over app keeping .env → add `ATTACHMENT_SCANNER_MODE=strict-fallback` → `set -a; source ./.env; set +a` → `npm ci --include=dev` → `mkdir -p node_modules/@astra` + shared-schemas copy → `npm run db:initialize-cpanel` (applies 109/110/111 + fee seed + NID payload rewrite) → Restart). Full commands: `docs/R28-DEPLOY-COMMANDS.md` in this repo. SPARK live-verifies after.

## Required proofs (report ALL of these — no proof = not done)
1. **Zip:** exact byte size + sha256 of `digitalunion-bundle06-r28.zip`.
2. **packageId:** from the bundle's `release.json` (format `digitalunion-7682ec7aeff3-<timestamp>`).
3. **All-8 decoded binaries byte-identical:** sha256 of each decoded file (in the tree after decode, and/or extracted from the bundle) must equal these reference values (from SPARK's local `27e911d` binaries):
   - `apps/web/public/apple-touch-icon.png` — `c75f50ee9ec669757352e8b5c1ad55c388610a3f07f0ecb33fb33ab8f2c89a02`
   - `apps/web/public/favicon-192.png` — `cedd6515e2ccf5373d7e99f80608114425e60f285337e4f59d4081cc62da1d35`
   - `apps/web/public/favicon-512.png` — `924f6ef8b1b4ef3f3dd509d4a3a17c57789891a003727f44f56299c94007ccfe`
   - `apps/web/public/images/carousel/apply-from-home.webp` — `502d82a5f3ff4e506140a8fb409ef92ea494de5c878e1fe79cac9d2a72eaf161`
   - `apps/web/public/images/carousel/certificate-received.webp` — `2d741a616e296ce9916b0b196bafa15c2d00be428410932696f1b7f75a117f95`
   - `apps/web/public/images/carousel/chairman-review.webp` — `e08c6dd780ec209d9062c43ed271a232335dda3ae33a09a731bec3d6fa50cf84`
   - `apps/web/public/images/carousel/digital-centre-help.webp` — `b5fbf21579790da9f6c9eaa36729d3bd421ed50492a5d0267e733dd936b65487`
   - `apps/web/public/images/carousel/union-office.webp` — `ea8246da2e1a29bd8433d5c487d4f63bcfd42d360dc0b4074119d85bb80fdf60`
4. **Schema pins:** bundle's `node_modules/@astra/shared-schemas` `getServiceSchema` pins = 47/47, with svc42 = v11.
5. **Era draft-create smoke:** draft-create succeeds for a newest-layer service (svc42 or svc36) against an era DB (108→111 initialize clean).
6. **Merged HEAD hash** the zip was built from (`7682ec7aeff348772f6f5ec7b9782d87a9f7b058`).

## Report format (return exactly this)
```
R28 ZIP REPORT — Antigravity
Merged HEAD built from: <hash>
Zip: digitalunion-bundle06-r28.zip
Size: <bytes> B
sha256: <hash>
packageId: <from release.json>
Decoded binaries: 8/8 sha256 match (list any mismatch)
Pins: 47/47 (svc42=v11) — PASS/FAIL
Era draft-create smoke (svc__): PASS/FAIL
Skipped: <none, or the actual list>
```
Plain Bangla summary first, then the block above. Never claim a proof you did not run.
