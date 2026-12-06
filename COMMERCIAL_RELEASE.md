# Ocala Asset Security commercial services release

Updated December 6, 2026 (America/New_York).

## Release identity

- Branch `feat/commercial-services-staging` starts at `12e7a2f42818b6b0c82ab6eaa99758cb9ec3dc4a`, verified against remote main before worktree creation. Use `git rev-parse HEAD` to identify the local acceptance-preflight commit.
- Worktree `C:/Users/rdg83/.codex/worktrees/commercial-services-staging/watchtower-landing`. The founder owns it for commercial release work. Keep it attached until staging acceptance and recoverable Git coverage.
- The original Gemini TSX in Downloads remains intact. SHA-256 `C16DC992F4D88EA23DE0FA907446EC981594A3204E4BD43DB92DAE0AB3130CA1`.
- `apps/commercial-services/` contains the extracted Gemini hero, styling, package data and cards, plus the intake form, private console, isolated API, build and tests.
- `business.html` is identical to the baseline. The separate worktree and the generated preview contain no changes to Scanner, Business Index, Gate Repair, Submittal or subscription billing.

## Services and operations

Website Rescue $99, Verified Business Intelligence $149, and Business Automation Repair $299 preserve the original scope, exclusions and acceptance criteria. Samples display illustrative checklists. Seeded prospects, income targets, CRM outreach, simulated orders and pre-approved quotes were excluded. No prospect issues have been independently established.

Customer intake returns a reference after a successful write. Staff can issue a fixed-price written quote, record external customer approval, record a manual invoice, record independently verified settlement, start work, verify acceptance criteria and record delivery. Every transition records the staff actor, time and supporting reference. Order state, quote and history update atomically with a version filter. There is no payment integration or automatic outreach.

The API requires the exact staging database URL and refuses production execution. Staff requests verify Supabase Auth and an enabled Commercial Services membership on the server. Both new tables enable RLS and deny browser roles direct access. The only order read path requires staff authorization.

## Preview

[Protected preview](https://watchtower-landing-oto0wul67-gerard-2859s-projects.vercel.app/) · [Vercel deployment](https://vercel.com/gerard-2859s-projects/watchtower-landing/5kzuYffoNXt2oHg3Y7JDdDR9Tp81)

Vercel marked `dpl_5kzuYffoNXt2oHg3Y7JDdDR9Tp81` READY. It supersedes the first preview, which had a missing icon import discovered during browser testing. Only the static storefront bundle, configuration, and one commercial API function were uploaded. The artifact is a standalone preview. For rollback, stop using its URL. An approved production integration would need to preserve existing Watchtower routes.

## Verification

- API tests 4/4 passed using simulated HTTP storage responses. Covered invalid intake, duplicate retry, receipt privacy, staff authorization, invoice and delivery gates, stale versions, and rejection of an unexpected database or production environment.
- Local PostgreSQL test 1/1 passed. Applied the exact migration, checked browser-role denial and service-role permissions, rejected stale updates, and reopened the database to verify quote and history persistence.
- Chromium at 320 px passed all three package headings, illustrative sample, service selection, mocked intake receipt, signed-out console and horizontal fit.
- Hosted checks returned 302 to Vercel authentication for anonymous storefront access. The authenticated storefront returned 200 with noindex, malformed intake returned 400, and the orders API returned 401 without a commercial session. Business, Scanner, Business Index, Gate Repair, Submittal and subscription checkout routes each returned 404 in the commercial preview.
- Build passed using existing dependencies. `git diff --check` and the baseline comparison for `business.html` passed.

## Staging acceptance preflight

- The founder authorized this acceptance run on `mxfpeayghriqoctjzqlz` only. Supabase reported Watchtower staging healthy on PostgreSQL 17.11. The migration file is `supabase/migrations/20261206055609_commercial_services_order_ledger.sql` (SHA-256 `1fd34d9b0a2c6181c45d5836c5a36b55e1f402860438109f788cc80b66d2dd7a`).
- Read-only catalog checks found no collisions for the two tables, index, or migration version. The migration is transactional and adds two RLS-enabled tables and their index, with an FK to the existing Auth user identity. The grants affect only the new tables. The hosted service role has the expected RLS bypass attribute. Existing Business Index and Asset Recovery relations were present and RLS-enabled. Readback found 29 Index profiles, 83 Batch 02 observations, and two Asset Recovery plans.
- Rollback boundary: any statement failure before commit rolls back the migration transaction. Before accepting records, an authorized rollback can remove the two empty new tables using their exact qualified names and default RESTRICT behavior. Verify emptiness and dependencies first. Once records exist, stop preview traffic and retain the ledger until an approved archival and rollback decision. No rollback was needed.
- Staging has one active operator linked to a confirmed Auth account with prior sign-in. Its operator name is unset, it does not match the verified repository owner email, and no founder/owner authorization claim was present. This supports existing operator status only. The founder's identity could not be verified. Under the acceptance stop condition, the migration was not applied, no staff membership was granted, and no hosted test records were written.
- Re-ran API and local PostgreSQL tests during preflight. All five passed. Hosted positive intake, operator transitions, and independent signed-in browser sessions remain pending.

## Resume after identity verification

Establish the linkage between the founder and the existing authorized staging operator before any write. Apply only the reviewed migration under the already granted staging authorization. Confirm both tables and grants, enable membership only for that verified account, and conduct the acceptance run using explicitly labeled synthetic records. Verify independent browser sessions, deny access across customer requests, and read back both unaffected domains. Never run a blanket migration push.

## Reproduction

Run from the commercial worktree. Use an empty artifact path. The dependency path below reuses the existing installation without modifying the canonical checkout.

```powershell
$env:OAS_REUSE_DEPENDENCIES = 'C:/Users/rdg83/watchtower-landing'
$previewArtifact = Join-Path ([IO.Path]::GetTempPath()) ('oas-preview-' + [guid]::NewGuid().ToString('N'))
node --test apps/commercial-services/commercial.test.cjs
node apps/commercial-services/build.mjs $previewArtifact
node apps/commercial-services/test-mobile.cjs $previewArtifact
```
