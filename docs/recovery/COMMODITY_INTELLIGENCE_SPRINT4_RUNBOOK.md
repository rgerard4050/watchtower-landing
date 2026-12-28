# Watchtower Commodity Intelligence — Sprint 4 staging runbook

**Proposal only.** Feature branch `feature/watchtower-scale-ticket-ingestion`. Do not merge, deploy, run hosted migrations, change hosted environment variables, activate wallets or payments. Vercel deployment is disabled for this branch; commits use `[skip ci]`. No production or Business Index change. This runbook is for a separate, explicitly authorized staging window, not permission to execute one now.

## Surfaces and gates

- `/commodity-index`: standalone regional evidence index and embedded canonical scanner. Default off: `WATCHTOWER_PUBLIC_COMMODITY_INDEX_ENABLED=true` **and** `WATCHTOWER_SCALE_TICKETS_ENABLED=true`, exact staging Supabase project/URL, nonproduction. A disabled/unavailable index does not initialize the embedded scanner. No DNS or hosting changes are included; an eventual dedicated `prices.ocalaassetsecurity.com` origin must serve both this page and its same-origin APIs (do not point it at production or add cross-origin credentials). The page is noindex until an approved release.
- `/commodity-review`: existing operator/admin authorization via `operator-auth.js` and bearer token; additional `WATCHTOWER_COMMODITY_REVIEW_ENABLED=true` and exact staging gates for all five actions, including duplicate clearance and settlement confirmation. Review queue covers opted-in flagged and awaiting-corroboration tickets; private-only records remain private. False near-duplicate clearance is not settlement confirmation. Arithmetic mismatch remains held; a user acknowledgement cannot publish it. Operators cannot approve their own receipts.
- `/api/resident?resource=commodity-index` GET: fixed current 30-day historical window, five counties, existing `ticket_region_benchmark` only; no raw tickets or individual payouts and no arbitrary date/grade drilling. Counts and median are emitted only when three active independent yard groups and three contributors (plus existing dominance/outlier rules) survive screening. Up to 500 candidate grade groups and 500 approved facility links; no suggested price, acquisition override, or live quote. Directory links require canonical UUID, explicit operator approval, active status and export evidence; no direct Business Index writes.
- `/api/resident?resource=tickets` POST `action:bookkeeping` or `export`, `from` and `to` inclusive (max 367 days). Owner/guest authorization reused. Exact printed line totals grouped by month and material, separate review subtotal, receipt total counted once. Unreadable values flagged; no tax classification, mixed-unit weight totals or invented values. Guest session expires in 24 hours: export promptly. Existing formula-safe CSV exporter reused.
- `/api/marketplace?resource=valuation` POST: `ticket_list_review` (offset 0/50/100…), `ticket_review_facility`, `ticket_review_bounds` (approve/deactivate), existing `ticket_clear_near_duplicate` and `ticket_confirm_settlement`. All mutation actions require independent evidence reference and explicit confirmation. Review RPCs use existing database operator authorization; append-only configuration audit is not publicly readable. Facility group/county/grade mappings with historic observations are locked against silent reassignment. No raw seller PII in references or review output.

## 1. Verify before approval

Run locally from the Recovery repository. These commands do not access hosted databases:

```bash
git branch --show-current
git rev-parse HEAD
git status --short
node -e 'if(require("./vercel.json").git.deploymentEnabled["feature/watchtower-scale-ticket-ingestion"]!==false)process.exit(1)'
npm run test:commodity-index
npm run test:rc1
npm run test:commercial-intelligence
```

Verify the staging-only SQL remains absent from `supabase/migrations/`. The legacy `20261127181026_operator_saved_asset_revaluation.sql` dependency (including `operators`, `operator_require_valuation_access`, and `buyer_rate_import_batches`) must already exist in the approved staging target. The three staging proposals are a fresh install sequence, not an in-place upgrade of previously applied Sprint 1–3 proposals. If any already exist, stop and obtain a reviewed reconciliation migration; never reapply over data.

## 2. Explicitly approved STAGING ONLY migration apply

Not executed during this sprint. Separate human approval, verified backup and a reviewed staging database diff are mandatory. Supply the connection URL only through an approved secret injection mechanism; do not paste credentials into chat, history or source files. Require **direct** staging database hostname and verified TLS; do not permit a pooler/production target without a separately reviewed guard. `psql` must be installed. Avoid shell tracing. The approved staging database CA must already be configured for libpq certificate validation (e.g. via `PGSSLROOTCERT`). The URL must have exactly one query parameter, `sslmode=verify-full`.

```bash
set -euo pipefail
test "$(git branch --show-current)" = feature/watchtower-scale-ticket-ingestion
test "${WATCHTOWER_APPROVE_STAGING_MIGRATIONS:-}" = YES
test "${WATCHTOWER_STAGING_BACKUP_VERIFIED:-}" = YES
node -e 'const u=new URL(process.env.WATCHTOWER_STAGING_DATABASE_URL||"");if(!["postgres:","postgresql:"].includes(u.protocol)||u.hostname!=="db.mxfpeayghriqoctjzqlz.supabase.co"||u.searchParams.get("sslmode")!=="verify-full"||[...u.searchParams].length!==1||(u.port&&u.port!=="5432")||u.hash||process.env.PGHOSTADDR||process.env.PGSERVICE||process.env.PGOPTIONS||u.pathname!=="/postgres"||u.username!=="postgres")throw Error("Refusing non-approved direct staging DB target");'
psql -X "$WATCHTOWER_STAGING_DATABASE_URL" -v ON_ERROR_STOP=1 -c   "DO \$\$ BEGIN IF to_regclass('public.operators') IS NULL OR to_regclass('public.buyer_rate_import_batches') IS NULL OR to_regprocedure('public.operator_require_valuation_access(uuid)') IS NULL OR to_regclass('public.ticket_ingestions') IS NOT NULL OR to_regclass('public.ticket_upload_usage') IS NOT NULL OR to_regclass('public.ticket_operator_config_audit') IS NOT NULL THEN RAISE EXCEPTION 'Missing prerequisite or proposal already installed; stop'; END IF; END \$\$;"
psql -X "$WATCHTOWER_STAGING_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/staging-only/20261228090000_private_ticket_intelligence.sql
psql -X "$WATCHTOWER_STAGING_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/staging-only/20261228100000_commodity_evidence_import.sql
psql -X "$WATCHTOWER_STAGING_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/staging-only/20261228110000_ticket_guest_review.sql
```

Each migration is transactional; stop on any error and inspect before continuing. Do not use `supabase db push`. No bounds or canonical facilities are automatically activated. Review `docs/recovery/evidence/material-price-bounds.proposed.json`: limits intentionally null until independent evidence supports an operator decision. Use actual authorized Sentinel export records and corroborate operating ownership group and grade mappings; no fixture record enters staging or live systems.

### Non-destructive rollback/suspension (reverse order)

Separately approve the suspension, disable the ticket, index, review, guest and commodity-evidence flags in the authorized staging environment first, and run the same target verification. These rollback files revoke feature access while retaining all evidence/audit data; they deliberately do not drop schema or erase data. A rollback is not authorization to reapply the install scripts.

```bash
set -euo pipefail
test "$(git branch --show-current)" = feature/watchtower-scale-ticket-ingestion
test "${WATCHTOWER_APPROVE_STAGING_ROLLBACK:-}" = YES
node -e 'const u=new URL(process.env.WATCHTOWER_STAGING_DATABASE_URL||"");if(!["postgres:","postgresql:"].includes(u.protocol)||u.hostname!=="db.mxfpeayghriqoctjzqlz.supabase.co"||u.searchParams.get("sslmode")!=="verify-full"||[...u.searchParams].length!==1||(u.port&&u.port!=="5432")||u.hash||process.env.PGHOSTADDR||process.env.PGSERVICE||process.env.PGOPTIONS||u.pathname!=="/postgres"||u.username!=="postgres")throw Error("Refusing non-approved direct staging DB target");'
psql -X "$WATCHTOWER_STAGING_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/rollbacks/20261228110000_ticket_guest_review.rollback.sql
psql -X "$WATCHTOWER_STAGING_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/rollbacks/20261228100000_commodity_evidence_import.rollback.sql
psql -X "$WATCHTOWER_STAGING_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/rollbacks/20261228090000_private_ticket_intelligence.rollback.sql
```

## 3. Explicitly gated real-model OCR smoke

Only after separate consent, processor privacy/retention review and cost approval. Use a user-provided real receipt with seller PII and payment details physically covered or redacted before upload, not a synthetic receipt. Use approved credentials already supplied by the secure runtime. Configure `WATCHTOWER_TICKET_OCR_PROVIDER=vertex` (existing Vertex project/credential configuration) or `anthropic` (approved ANTHROPIC_API_KEY and explicit model). No hard-coded secrets. See Sprint 3 provider config. The script logs schema pass/fail and line count, never OCR responses or amounts.

```bash
test -n "${WATCHTOWER_TICKET_OCR_PROVIDER:-}"
test "${WATCHTOWER_TICKET_DOCUMENT_PROVIDER_APPROVED:-}" = true
test -f "${WATCHTOWER_REDACTED_RECEIPT_PATH:?select an authorized redacted receipt}"
WATCHTOWER_RUN_REAL_TICKET_OCR=true npm run smoke:ticket-ocr -- "$WATCHTOWER_REDACTED_RECEIPT_PATH"
```

## 4. Mobile and operator verification

Local browser acceptance uses explicitly test-only response fixtures, never live data:

```bash
# Ensure an approved locally installed Playwright Chromium binary is available.
# If absent, install/download only through an authorized environment.
npm run test:ticket-mobile
npm run test:commodity-index
```

After **separate** staging authorization, configure the existing guest feature flag, exact HTTPS staging origin, signed cookie secret, and Turnstile site/secret keys as specified in Sprint 3. On an actual phone, navigate to the approved staging `/commodity-index`. Verify:
1. Disabled flag shows no index or scanner; enabling only the authorized staging flags reveals the real aggregate table or a clearly empty baseline. No numbers below threshold or unapproved directory links.
2. Complete guest security check, take a standard phone JPEG, select a second redacted receipt/PDF, and separately opt into publication. Camera opens, resize strips EXIF, upload progresses, and OCR errors give a retake message. Do not claim a 10-second service-level guarantee.
3. Review cards show actual printed amounts, grade guidance, eligible comparison or baseline, and dry-run-only rewards. Acknowledge a held ticket; it stays held. Historical backfill remains private and ineligible.
4. Select date range, compare printed receipt and line totals, verify reviewed/held subtotal, export CSV and open in spreadsheet as text-safe cells. Reload in same session, then verify a different session cannot access the records. Export before guest expiry.
5. Sign in as existing operator at `/commodity-review`; reject unauthorized access and self-approval; inspect an opted-in false duplicate and corroborate independently. Confirm that deactivation of a verified facility or bound suppresses affected benchmark eligibility immediately, and audit records remain private. No actual payment/wallet actions.

## 5. Evidence fixtures and remaining verification

Marion 25B-048 and Lake 24-913 terms are repository-documented public formula evidence in `docs/recovery/evidence/county-contract-formulas.json`, including flagged Lake bid discrepancies; not licensed index values, actual settlement prices or acquisition quotes. GovDeals/GSA test fixture payloads in `tests/fixtures/commodity-evidence-sprint4.json` are explicitly synthetic adapter validation only, not confirmed auction transactions. Actual authorized sold records, real independent ticket evidence, approved local facility export and price-screening bounds must be obtained separately. Hosted staging SQL, provider OCR, actual phone camera, DNS and public release require separate verification/approval.

## Guest retention and transfer

A guest can transfer the session before its 24-hour expiry. From the configured HTTPS scanner origin, send a same-origin JSON POST to `/api/resident?resource=tickets` with the signed guest cookie, a signed-in Resident bearer token and `{"action":"guest_claim","confirm":true}`. The server derives both identities and returns `{"claimed":N}`. It clears the cookie on success. Anonymous users cannot claim. If records conflict, the transaction leaves both owners unchanged. A claim transfers bookkeeping and acknowledgements without changing publication consent or verification status.

The scanner reserves up to three new sessions and 30 attempted scans per client IP per UTC day, in addition to session and global limits. On Vercel the server uses `x-vercel-forwarded-for`. The database receives a date-scoped HMAC. Missing trusted IP information blocks guest issuance and uploads.

The staging proposal schedules `ticket-guest-expiry` every minute through pg_cron. Verify that the scheduler and job are running before enabling guests. Access ends at 24 hours. Cleanup removes unclaimed receipts, dependent observations and reviews, preserves other owners' copies as private records, and removes stale daily counters. Local PGlite tests invoke the cleanup function directly.
