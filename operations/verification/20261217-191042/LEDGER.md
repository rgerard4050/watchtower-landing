# Watchtower verification ledger

Snapshot: 
20261217-191042
Scope: Business Index only. Adreama excluded.

## Evidence and classification
- Local search regression: 14/14 PASS in prior execution; full archived stdout/stderr not yet established.
- Worker safety: 9/9 PASS in prior execution; full archived stdout/stderr not yet established.
- Staging acquisition scheduler: 72 successful runs / 24h, 0 failures; useful output not verified.
- Staging website scheduler: 48 successful runs / 24h, 0 failures; useful output not verified.
- Publication gate for 3,265 candidate profiles: BLOCKED; do not assume authorized.
- Pilot 25 records: INTERNAL CANDIDATE; access control not verified.
- Cloudflare private data isolation: BLOCKED pending negative tests.
- Staging renderer: requires publication authorization and authentication review; do not enable.
- Production release: NO-GO; staging promotion: NO-GO.

## Independent reviews
- Gemini: preserve working architecture; prioritize verified intake, passport, marketplace and integration contracts.
- Grok: NO-GO; publication rights, isolation, reproducible logs and local state evidence incomplete.

## Safety
- Snapshot only; no commit, reset, stash, deployment or payment activation.
- Working-diff.patch may contain local code; keep this folder private.

## Next
1. Capture reproducible test logs and environment fingerprints.
2. Inspect publication-gate implementation and stage authentication.
3. Prove isolation and reassess release.

## Current verification run
- Worker safety exit code: 0; see worker-safety-test.log.
## Publication and staging access review
- Worker pilot renderer currently checks only verification_status in published/verified/confirmed/reviewed, not complete publication rights gates. FAIL.
- Worker checks staging origin and flags but does not authenticate the viewer. FAIL for private pilot.
- noindex, CSP, and no-store are not access controls.
- No staging renderer enablement or release promotion authorized.
- Proposed remediation: fail-closed disable dynamic pilot rendering until verified publication-gate proof and authenticated operator access are implemented and negative-tested.
- Reviewed source: business-index/milestone3/cloudflare/worker.mjs.
- Source review does not prove the deployed Worker matches this local file.
## Security hold applied
- Disabled dynamic pilot HTML response unconditionally, preserving existing static fallback.
- Replaced obsolete render-success test with negative test that confirms staging flags and verified label cannot expose dynamic HTML.
- No authentication or full publication gate yet; do not re-enable until implemented.
- Latest safety test exit: 
0
## Staging publication-gate read-only database inspection
- Supabase project: mxfpeayghriqoctjzqlz (staging).
- directory_releases: 1, active: 1; directory_release_profiles: 25.
- ingest_review_decisions affirmative labels: 70 (not a per-profile complete-gate count).
- ingest_profile_copy: 0; ingest_profile_links: 0.
- Thus staging cannot demonstrate any profiles meeting the complete linked-profile + approved-copy gate; 3,265 static Overture cohort is separate and not validated by these staging counts.
- CRITICAL: active staging directory release contains 25 profiles. Need confirm route exposure and access restrictions; do not presume private.
- No database writes performed.
- Next: inspect grants, RLS and public route reachability without exposing records.
## Staging database access-control inspection
- Six inspected business_index tables have RLS enabled: directory_releases, directory_release_profiles, ingest_profile_copy, ingest_profile_links, ingest_review, ingest_review_decisions.
- anon and authenticated roles have no direct SELECT grants on those six tables.
- public.wt_bi_directory_read is SECURITY INVOKER (not SECURITY DEFINER); anon and authenticated have no EXECUTE grants.
- pg_policies returned no policies for those six tables.
- This supports direct-role isolation, but does not prove external Worker gateway isolation: server-side credentials and route configuration remain to inspect.
- No production or staging mutation.
- Next: verify externally exposed routes and server-key behavior without printing credentials.
## External endpoint checkpoint
- 2026-12-17 read-only probes: directory canonical /api/v1/businesses/search returned 404; directory fake profile UUID returned 404.
- Pages /api/v1/businesses/search and /business-index/intake returned 404.
- 404 on these routes is not proof all possible pilot paths are inaccessible; test exact deployed route map and access controls.
- No credentials sent and no customer records requested.
- Current conclusion: no direct exposure demonstrated on probed routes; private Worker isolation still BLOCKED pending deployed config evidence.
## Cloudflare account deployment reconciliation — API verified
- Account contains Pages project watchtower-business-index; no Worker script with that name.
- Workers script list contains watchtower-pricing-staging only.
- Pages project custom domain: directory.ocalaassetsecurity.com; Pages subdomain watchtower-business-index.pages.dev.
- Production deployment ID 0822b0ad-560c-44d2-9775-8a7e83885441 created 2026-12-16T01:12:36Z; ad_hoc upload.
- Deployment metadata branch main, commit 8ee1dde7a2576789bd1e505b15815523da112291, commit_dirty false.
- Pages production and preview config report no bindings and no environment variable names.
- The locally tested worker.mjs security hold is NOT deployed on this Pages project. Existing live directory is static and externally accessible; its publication eligibility remains a separate NO-GO concern.
- Cloudflare API access is read-only for this inspection. No deployment performed.
- Review checkpoint: account configuration reconciled; Grok can assess actual deployment metadata plus publication policy separately.
## Publication artifact integrity checkpoint
- production-manifest.json source commit 8ee1dde7a2576789bd1e505b15815523da112291 matches deployed Cloudflare Pages metadata.
- All 13 locally available manifest-listed public assets match their SHA-256 hashes. Evidence: publication-manifest-hashes.txt.
- Release documentation defines publisher-listed eligibility separately from independently verified business status; independent verification timestamps remain null.
- The staging private-review copy/link tables are not necessarily requirements for the separate Overture publisher-listed static directory; prior blanket assertion of publication failure based on these tables was overly broad.
- Publisher license/notice files match local manifest, but legal applicability, source-level rights, and exact per-record eligibility still require evidence-based review.
- No new release or payment activation.
- Review checkpoint ready: independent audit should distinguish publisher-listed from verified profiles and check source-level rights rather than assume staging review gates apply to Overture cohort.
## Grok audit response — live production evidence
- Re-ran live SHA256 comparison for all 13 manifest-listed paths against directory.ocalaassetsecurity.com.
- 11 paths return HTTP 200 with byte-exact SHA256 matches (robots.txt, sitemap, CSS, JS, 2 search shards, 4 license/notice files, sitemap shard).
- business-index/index.html returns 308 canonical redirect; /business-index/ returns HTTP 200 and byte-exact expected SHA256.
- _headers returns HTTP 404 as expected for a Cloudflare Pages deployment configuration file; not intended to be served publicly.
- Thus 12 of 12 publicly intended artifacts were confirmed byte-exact at their effective public URLs; the 13th _headers is deployment config, not a public route.
- Local sitemap shard contains 3959 loc entries; a sampled public profile returns HTTP 200, includes independent-verification-pending text and JSON-LD.
- Evidence: live-asset-hashes.txt; manifest in D:\Watchtower-Data\business-index\national-b04\production-manifest.json.
- Remaining: exhaustive per-record allowlist/eligibility verification and negative private-data checks. No changes to live production.
Approved-downloads rows=3265; basic gate failures=3265; detailed renderer eligibility and live field comparison remain pending.
CORRECTION: approved-downloads.json uses projected public fields (rows), not raw candidate publication_state/source_release fields; previous BASIC_GATE_FAILURES=3265 is an invalid test, NOT evidence of failures.
Projection-only check of 3265 public rows: publisher_listed label, null verified_at, id, canonical_url, sources, website-or-phone; see latest console results. Raw eligibility must be checked against the raw input, not this public projection.
## Exhaustive public projection field scan
- Scanned all 3265 records in approved-downloads.json against explicit 20-field allowlist.
- Unexpected public field names: 0.
- Invalid publisher_listed/null-verified/slug/canonical/sources conditions: 0.
- This is a public projection scan, not raw provenance or proof that no private source was mixed before projection.

## Independent reviewer coordination — Dec 17
Grok: authenticated private chat accessed; message submitted; recommended raw-source re-derivation, negative isolation, clean reproducible artifact build. Release remains conditional.
Gemini: authenticated new chat created; recommended versioned cross-module event/passport contracts (CONNECT), Business Index commercial/private boundary (REPAIR), deterministic buyer matching (CONNECT), offline payout simulation (BUILD LATER), regression baseline (KEEP).
Gemini conversation: https://gemini.google.com/app/49a2fdd0c53f696b
No production changes, commits, pushes, or deployments from review exchange.

## Public asset isolation checkpoint
Local Pages upload tree: 3,975 files; 3 JSON files scanned; zero private-marker JSON matches. Two filename matches are legitimate public industry taxonomy pages (private-association and private-investigation), not evidence of sensitive files.
Public negative route checks saved to public-negative-routes.txt. These tests do not prove every possible endpoint or raw-source lineage.

## Recovered Overture source reconciliation

Date: 2026-12-17
Method: Read-only PowerShell identity and public-field comparison.

- Recovered source catalog: public-catalog-v2.json
- Source SHA-256: B4FB7BE68A0698A67D822F104AC688F1CC2E54496EB8BC4E9FD859CE1EF5D197
- Approved snapshot: approved-downloads.json
- Snapshot SHA-256: 781A7B9ED86B177A57E196C18E0683462938F32E5BABD28E9AF49017C66A1C15
- Source profiles: 23,388
- Published profiles: 3,265
- Matched source IDs: 3,265
- Missing source IDs: 0
- Duplicate source IDs: 0
- Duplicate published IDs: 0
- Compared-field mismatches: 0
- Result: PASS — all 3,265 published profiles matched the recovered catalog for the ten compared fields.
- Scope: Identity and selected public-field lineage only.
- Remaining: Independently verify original Overture eligibility, license evidence and source acquisition artifacts.
- Production changes: None.


## Independent raw-source eligibility replay

Date: 2026-12-17
Tool: DuckDB 2.0.1 through isolated uv environment.
Source: Four SHA-256-verified Overture Parquet files.

- Original raw records: 45,711
- Unique raw IDs: 45,711
- Recovered catalog profiles: 23,388
- Missing raw records: 0
- Duplicate raw IDs: 0
- Publisher operating-status failures: 0
- Publisher confidence failures: 0
- Business-name mismatches: 0
- Address mismatches: 0
- Industry-category mismatches: 0
- License-identifier mismatches: 0
- Audit exit code: 0
- Result: PASS for implemented checks.
- Remaining: County-boundary reconstruction, contact matching, legal license and attribution review.
- Production changes: None.


## Independent contact-source verification

Date: 2026-12-17
Tool: DuckDB 2.0.1 via isolated uv environment.

- Original raw records: 45,711
- Catalog profiles checked: 23,388
- Website mismatches: 0
- Phone mismatches: 0
- Missing contact methods: 0
- Missing source records: 0
- Audit exit code: 0
- Result: PASS
- Production changes: None.
- Remaining: Geographic boundary reconstruction and license compliance.


## Independent Census geographic verification

Date: 2026-12-17
Dataset: 2025 Census county boundaries
Archive: cb_2025_us_county_500k.zip
SHA-256: AA976C00B181939755D0DA757F4C7C2DC0103C3B3B4530FB2A91C2BB62FC777C
Tool: DuckDB 2.0.1 with spatial extension

- Catalog profiles verified: 23,388
- Census county polygons: 3,235
- Missing coordinates: 0
- No county match: 0
- Incorrect county GEOIDs: 0
- Multiple county matches: 0
- Audit exit code: 0
- Result: PASS
- Production changes: None
- Remaining: License and attribution compliance review

