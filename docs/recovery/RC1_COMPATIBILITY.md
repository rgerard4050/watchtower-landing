# Watchtower RC1 ? 2026-12-16

**Production blocked.** Codex owns the isolated D:/Watchtower/watchtower-prod-rc1 worktree on release/watchtower-prod-rc1. Keep it for validation until founder-authorized retirement after remote coverage and clean-state checks. RC1_MANIFEST.json identifies the tested code and SHA-256 values over Git blobs. The subsequent record commit contains documentation only.

## Reconciliation

All five remote tips matched the supplied revisions at recovery. The cutover base 20b9814 already included camera activation, frame readiness, install positioning, signed capture and valuation separation, secondary review, pickup comparison and SQL through angle uniqueness. Retained those scanner files. The production main tip 6e02cb4 has one separate navigation change since the common ancestor 12e7a2f. Its Business Index link is absent from cutover. Preserve main's navigation during any future approved integration. No Business Index or Adreama edits.

- From 5ff3186, recovered verified pickup counts, Operator comparison, classification eligibility feedback, canonical bounty filtering and provider tests. Kept the Jobs dashboard and exceptions, with a missing-view fallback. The driver response replaces activeLoad with verifiedPickups. Release the matching client and server together. The separate dirty commodity checkout and its unpublished Active Load migration were excluded.
- From 875e8a2, deferred Coinbase import. The catalog cold-start test blocks payment SDK imports. The paid gate and HTTP paths return 403. No paid SDK execution tested.
- From 45f7733, isolated business checkout and the signed raw webhook in server-only test modules. Local WATCHTOWER_BUSINESS_BILLING=test also requires a test key and staging project selection. The public handlers, including resident checkout, remain denied. One-time commercial assessment billing is separate and was not integrated or tested as a subscription. No Stripe traffic or SQL execution.
- Legacy calls remain in console.html, pickup-photo.html, operator.html, operator-scanner.html and the inert job.html script. These historical screens cannot run grading, listing or pickup AI in RC1. Use authenticated scanner and terminal flows. Both URL forms and direct handlers deny access. The operator scan alias had no active caller found.

## Read-only database compatibility

Supabase metadata inspection covered 48 staging and 93 production migration records plus public table and column definitions. Migration names and timestamps diverge. Presence does not verify function bodies, effective grants, policies, storage contents or trigger behavior. No SQL was submitted. No row reads or changes.

| Dependency and local migration reference | Staging mxfpeayghriqoctjzqlz | Production eypovuxuddiqgncjdpkq |
| --- | --- | --- |
| Scanner authorization and private offers, 20260828103952, 20260828132440, 20261125115814 | Scanner history, scan_capture_analyses and scan_offer_estimates_private present. Verify resident_capture_analysis_begin and lock grants. | Collections present. Both analysis and private offer tables absent. Blocked. |
| Reviews and quote authority, 20261127050629, 20261127181026, 20261127191523, 20261201031734 through 20261201035308 | Operator review, valuation audit and classification tables present. Verify approval and version checks. | Required review, audit and classification tables absent. |
| Secondary review and staging verification, 20261127203351, 20261127204558, 20261128015241 | History and review evidence tables present. Worker configuration and grants unverified. | resident_secondary_reviews and revision history absent. |
| Pickup, 20260809191836, 20261202032217, 20261202032841, 20261202034347, 20261202050833, 20261204090000 | pilot_authorizations and job_pickup_evidence present with angle, path, hash and comparison. Verify private bucket policies, unique index and revoked single-photo verifier. | jobs.pickup_verified_at exists. Both required tables absent despite older custody history. |
| Passports, 20260720 series and 20260728120000 | Jobs carries intake_id and passport_id. Base passports and intakes exist. Full evidence and marketplace bridge parity unproven. | Passport evidence, events and marketplace tables exist. Cannot infer compatible custody or permission to settle. |
| Business subscriptions, docs/recovery/BILLING_ATOMIC_EVENT_CANDIDATE.sql | businesses and stripe_webhook_events absent. Requires a separately reviewed base and atomic RPCs. | businesses has Stripe customer and subscription IDs. Event ledger absent. Existing columns alone cannot establish idempotency. |
| Nonpayable custody, 20261202032352 | pilot_nonpayable_settlements present. Source grants complete_pilot_job_custody to service_role only. No execution or matching end-to-end proof. | Pilot settlement table absent. Verify historical WTWR and payout triggers before any cutover. |

The billing SQL candidate uses row locks, a reserved attempt, event ID conflict handling and transactional entitlement updates. API fixtures verify server-derived checkout keys, signature rejection, live-event refusal, invoice status and mocked duplicate handling. Database concurrency, rollback and real webhook replay remain unverified. Keep the payout proposal, marketplace settlement and x402 disabled.

## Validation and rollback

Node 26.5.0 used existing dependencies. Final local runs passed 161 RC1 tests, 57 commercial tests and 92 desktop/mobile Chromium cases. Initial message-contract failures were corrected. Browser sessions, providers, GPS, cameras, billing and database transports used fixtures. No hosted acceptance, physical camera or live checkout. Legacy payment-enabled suites remain separate.

~~~powershell
Set-Location D:\Watchtower\watchtower-prod-rc1
$env:NODE_PATH = "$HOME\wt-pilot-staging\node_modules"
npm.cmd run test:rc1
node --test tests/commercial-intelligence.test.js tests/business-inquiry.test.js
node "$HOME\wt-pilot-staging\node_modules\@playwright\test\cli.js" test tests/operations-smoke.spec.js tests/canonical-scanner.spec.js tests/driver-map.spec.js --project=desktop --project=mobile --workers=2
~~~

Preview pins staging. Production requires WATCHTOWER_RELEASE_MODE=rc1-nonpayable, exact project URL and expected ref, matching key types, scanner signing and Anthropic configuration. No live Stripe keys at build time. No production settings changed. These checks cannot validate hosted schema parity.

**Next validation** requires a separately authorized read-only staging inspection of function signatures, grants, RLS, private storage, dashboard views and job triggers against the references above. Then obtain protected Preview authorization. Require a physical Resident scan through collection, request, claim, verified pickup, authoritative Active Load, intake, passport, marketplace and settlement eligibility without funds before payment release. RC1 stops at verified pickup. Do not apply migrations in bulk.

Rollback requires no hosted action. Retain main at its existing release and reject this candidate if validation fails. For a local code rollback, revert the tested commit on a separately authorized branch. No database rollback is needed.
