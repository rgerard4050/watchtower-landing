# RC1 staging acceptance ? 2026-12-16

**NO-GO for production.** The target was [protected Preview](https://watchtower-landing-czeaigk29-gerard-2859s-projects.vercel.app/scanner.html), deployment dpl_GX2yqyegb4jAnAC6waonoLtT7hUo, release/watchtower-prod-rc1 at 2f0e5ed43bcab496f71d3cd7d6e33ca9813351a4. Vercel returned READY with a non-production target. The later local compatibility change is b44227d18289681f949c3c6580572585ed5d492e. The old Preview cannot verify the new commit.

## Hosted checks

Direct public scanner access redirected (302). Vercel-authorized requests used the exact Preview hostname without Watchtower credentials. The scanner, job and terminal pages returned 200. Scanner HTML and four scripts (resident-scanner, scanner-camera, supabase-browser and resident-activity) matched the source after text line normalization. Both camera and capture buttons initially disabled. Runtime config selected mxfpeayghriqoctjzqlz. No production ref or live Stripe key appeared in the five checked assets. No production calls were made by the acceptance runner. This is not a network audit of every backend integration.

| Gate | Result | Evidence and unresolved checks |
| --- | --- | --- |
| Hosted scanner | BLOCKED | Shell and sign-in enforcement passed. Authenticated capture, classification, discovery versus approved offer, collection save, history and secondary-review completion unverified. |
| Authentication | BLOCKED | Missing and synthetic invalid sessions returned 401 on scan, collection and activity. No authenticated Resident browser session available. |
| Operator authorization | BLOCKED | Recovery and valuation with empty JSON returned 401 for missing and invalid sessions. Empty body initially gave 400. Authorized and signed-in non-Operator cases pending. |
| Driver pickup | BLOCKED | Map, evidence and verification denied unsigned access. Invalid session rejected for map and verification. No designated Driver or real multi-angle upload exercised. |
| Active Load | FAIL | Hosted public metadata has no driver_active_loads or dispatch substitute. Staging jobs lacks a custody state column. |
| Intake | BLOCKED | Required load-to-intake transition unavailable. No receipt submitted. |
| Passport creation | BLOCKED | Table present, no hosted creation or source lineage proven. |
| Commercial billing readiness | FAIL | Supplied RPC inventory and absent event ledger preclude atomic billing. Public checkout and Stripe webhook denied. |
| Recovery payout isolation | PASS | pay-driver GET and POST returned application 403. |
| Marketplace isolation | PASS | transactions GET, marketplace transactions and offers POST returned 403. |
| Resident checkout isolation | PASS | create-checkout GET and POST returned 403. |
| x402 isolation | PASS | Catalog 200 with execution disabled. Refine, asset and procurement routes denied with 403. |

All four historical inference handlers denied GET and POST with 403. No payment payload, live charge, customer data, staging record, permission change or hosted SQL was used. The history resource probe returned 404. The scanner uses resident_collection_history directly through authenticated Supabase RPC. No history pass inferred.

## Custody reconciliation

Older activeLoad code queried PICKUP_VERIFIED jobs. The staging completion RPC accepts that state directly and cannot establish an intermediate load. The actual implementation is unpublished work in watchtower-commodity-intel-review based on 5ff3186, outside RC1. Its 20261211090000_driver_active_load_custody.sql file had local SHA-256 9f0997b907afc0e61329427a4b8880bf758e6ee3e6f7ab61e1ef021564be0646. Preserve the original worktree. This is an existing implementation missing from the release, not a new entity proposal.

The candidate trigger validates pilot designation, staged material and capture links before creating distinct custody rows and events. The candidate receive_driver_active_load RPC records Intake and Passport and revokes the older direct completion path. It changes privileges and tables and requires separate review, a dedicated rollback and migration approval. No migration or write handler was imported.

The RC1 compatibility change only counts ACTIVE rows via the existing signed-in client under RLS. Driver counts filter the session identity. Receiving removes a load from the count. Missing or denied reads show unavailable. The UI never infers a transfer from verified pickup.

## Local evidence and continuation

- 162 RC1 Node tests, 57 commercial tests and 94 desktop/mobile Playwright cases passed. The eight Driver browser cases passed again after adding positive count coverage. Browser tests used simulated cameras and identities.
- Both worktrees passed their existing offline lifecycle suites on in-memory PGlite 0.6.3, including the existing rollback probes. The separate candidate exercised load creation, evidence matching, duplicate handling, role isolation, Intake transfer and nonpayable custody. The existing rollback probes do not prove a full Active Load rollback.
- Rerun commands are in RC1_COMPATIBILITY.md. For the code-only rollback, revert the compatibility commit on an authorized branch or retain the original Preview. No database rollback is required.
- Next, sign in with a designated staging Resident on a camera-capable device. Use a uniquely labeled synthetic collection with an agreed cleanup path. Verify camera consent, capture, save and history, then review with separate Operator and designated Driver sessions. Do not substitute the older custody completion RPC for the missing Active Load gate. Keep production and payments blocked.
