# Sentinel BI | Taxonomy refinement V2

**GO for offline review. NO-GO for activation.** V2 is a separate mapping proposal. All 921 label strings and all 8,340 source counts are preserved. The dashboard still uses its existing review schema. No model, IAM policy or classification mapping was activated.

## Coverage and impact

| Resolution | V1 labels | V1 businesses | V2 labels | V2 businesses |
| --- | ---: | ---: | ---: | ---: |
| One primary route | 421 | 5,204 | 564 | 7,195 |
| Multiple unresolved routes | 50 | 472 | 0 | 0 |
| Universal fallback | 450 | 2,664 | 357 | 1,145 |
| Total | 921 | 8,340 | 921 | 8,340 |

One-primary coverage rose from 62.40% to 86.27%. Of the 500 ranked labels covering 3,136 businesses, 143 labels covering 1,991 businesses gained one primary route. This includes all 50 conflicts and 93 prior fallbacks. Deterministic selection does not establish accuracy.

Explicit rules cover 157 labels and 2,085 businesses, including 14 previously single matches covering 94 businesses. Across the whole inventory, the selected primary differs from V1 for 132 labels covering 1,849 businesses. Eleven labels covering 139 businesses have a secondary route. These measures overlap. Never add them together. The named twelve labels alone cover 560 businesses.

## Review files

Under business-index/ingestion/private/review-proposals/taxonomy-v2/ (ignored, local only)

- labels.json is a byte-for-byte copy of the V1 array.
- validation.json contains before/after totals and every label, business count, prior candidates, previous selection, primary, secondary, rule, rationale, confidence and manual-review flag.
- ambiguous-ranked.csv contains all 50 original overlaps. Highest by count are Massage Therapy (62), Convenience Store (56) and Auto Parts Store (52).
- fallback-ranked.csv contains all 450 original fallbacks. Highest are Social Or Community Service (75), Money Transfer Service (67) and Outpatient Care Facility (53).

Each ranking sorts descending by business count and breaks ties by exact label in ascending code-point order. Cumulative counts are separate per file. The largest remaining review items include Corporate Or Business Office (26), Trusts (24), Home Service (23), Mobile Home Dealer (21) and Printing Service (20).

## Decision rules

business-index/ingestion/intelligence/taxonomy_v2.py reads the V1 artifacts only. Precedence is exact exception, exact phrase, one inherited V1 match, then manual review. Exceptions may suppress misleading substring matches. Retirement Home no longer matches tire, Home Automation no longer implies automobiles, and Paintball no longer implies contracting. Unknown labels and unreviewed collisions do not acquire a more specific route from substring order. No case folding, fuzzy joins or label rewriting.

A secondary describes context only and never creates a second primary or a second business. High confidence (142 labels) indicates a direct explicit rule. Medium (422) covers inherited rules, dual contexts and selected judgment calls. Low (357) requires manual review. These are policy tiers, not empirical probabilities. Unresolved ambiguity is zero under these rules, not a guarantee that every inherited V1 match is correct.

| Label | Count | Primary | Secondary | Rationale |
| --- | ---: | --- | --- | --- |
| Auto Body Shop | 32 | automotive | None | Vehicle repair over general retail |
| Auto Parts Store | 52 | automotive | retail | Vehicle-specific merchandise |
| Auto Insurance | 14 | professional | automotive | Insurance service with vehicle context |
| Massage Therapy | 62 | personal | None | No clinical claim inferred |
| Convenience Store | 56 | retail | None | Fuel sales unproven |
| Coffee Shop | 27 | restaurant | None | Prepared drinks |
| Medical Spa | 24 | healthcare | personal | Clinical positioning with spa context, credentials unverified |
| Money Transfer Service | 67 | finance | None | Payment service |
| Bank Or Credit Union | 50 | finance | None | Financial institution |
| Outpatient Care Facility | 53 | healthcare | None | Clinical care |
| Self Storage Facility | 48 | storage | None | Storage space rental |
| Social Or Community Service | 75 | community | None | Support services |

New routing families animal, finance, industrial, logistics, residential, storage and technology are proposal metadata only. They lack approved runtime templates. Preserve manual routing until operators validate the rules and those templates. The existing label fingerprint does not version routing logic. Keep the mapping artifact version separately.

## Offline IAM draft changes

docs/sentinel-bi-iam-drafts.json remains a collection of three separate role drafts. Static checks only. No AWS requests, attachment, infrastructure or live policy simulation.

- Research permits PutLogEvents only on one pre-created review/APPROVED_RUN_ID stream. CreateLogStream was removed. Resolve the placeholder to an isolated stream before any review of live use. Native automatic stream creation would fail under this draft.
- Archive permits PutObject on one pinned evidence/v1/APPROVED_CONTENT_SHA256 object only. Resolve to an approved 64-character lowercase digest and actual bucket/key before any activation. Conditions require the project owner, selected Region, TLS, exact SSE-KMS key and literal If-None-Match star for creation only. Use a single-part write. This does not verify payload bytes or retain deleted versions. Lock down deletion separately.
- GenerateDataKey requires the designated key, regional S3 service, caller project and kms:EncryptionContext:aws:s3:arn equal to the exact object ARN. This assumes S3 Bucket Keys are disabled. Bucket Keys use bucket-level context, which would fail this object check. Do not broaden the condition silently. Reassess the bucket and key policies together if that mode changes.
- Classification replaces the invocation grant with unconditional Deny on bedrock:* for all resources. The wildcard grants nothing. This is a zero-access draft, not a deployed spending ceiling. Existing NovaPlan.invoke rejects transport. Its offline preflight includes the permitted retry in (input limit x input rate + output limit x output rate) x (1 + retries), rejects nonpositive rates and requires a positive per-batch budget at most 10,000,000 nanodollars. IAM cannot enforce a cumulative dollar limit from this model ARN. Before considering any replacement grant require independent approval, current rates and provider token bounds, an atomic cumulative reservation before each dispatch, idempotent accounting and a fail-closed stop on unknown spend. Alerts alone do not enforce a cap.

## Verification

Working directory business-index/ingestion/intelligence unless specified. All final commands below exited 0.

- python -B taxonomy_v2.py generated the four artifacts. Repeating generation compared existing bytes and left them intact. V1 labels and validation SHA-256 values remained C71911A6B42FED6575A91FC685FE839ED4D45FB6A1A7B4B6BF51B5734AD71511 and F9B9D6DE9A293EADC9A5E48544B309B1C329E1D31EDFE8FE137C20699E3C08B7 respectively.
- Independent local comparison of the two rankings against V1 labels and counts, rank continuity, complete mapping counts and unchanged label bytes passed. All declared phrases matched inventory labels.
- verify_taxonomy.verify with the V2 label array and labels_sha256 verified the disposable version-1 ledger, authenticated Chromium approval/undo, reopen, integrity, unchanged fixture evidence and cleanup. This exercised operator compatibility, not live V2 routing.
- python -B -m unittest test_taxonomy_v2 ran nine passing tests covering required routes, collision handling, exceptions, exactness, unknowns, replay, duplicate rejection, stream scope, archive conditions and Bedrock denial. Included in the combined count below.
- With SENTINEL_TEST_MODE=1, python -B -m unittest test_taxonomy_v2 test_classification_review test_classification_console test_aws_offline test_dashboard_auth test_export_integration_disposable test_industry_veto test_media_rights_disposable test_ocala_export test_real test_real_db_guard test_reconcile_missing test_reporting_metrics test_review_batch test_rights_media test_transaction_rollback test_undo_disposable ran 96 OK.
- From ingestion, python -B -m unittest test_florida_acquisition test_national_registry test_research_registry ran 14, one skipped because test_marion_replay_and_full_rows requires unavailable local acquisition inputs.
- From milestone3, python -B -m unittest test_render_public_site ran four OK.
- Total 114 run, 113 passed, one skipped, zero failures or errors. git diff --check exited 0 with pre-existing dashboard line-ending warnings. Operational evidence.sqlite SHA-256 before and after 05CDF8A4C28963D366C6662B8DC271996028B611919D84D758912D3B58A0C153.
