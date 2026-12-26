# Sentinel BI | Local taxonomy verification
26 December 2026 ? Local fixture GO ? Operational activation NO-GO

## Verified proposal

From business-index/ingestion/intelligence run `python -B verify_taxonomy.py` (exit 0). The script reads industry fields from the canonical database with mode=ro, query_only and audit.effective precedence. It preserves exact case and spelling and writes only new draft files under the ignored directory business-index/ingestion/private/review-proposals/taxonomy-v1/. labels.json is the sorted proposal. validation.json contains aggregate counts, current template selections and all matching specific rules. Neither is an operator configuration file.

8,340 records, 921 original and effective labels, no added or retired labels. No invalid labels, duplicates after NFKC/case/whitespace normalization, or punctuation and ampersand collisions. Semantic equivalence is unverified. 252 singletons. 421 labels matched exactly one specific rule, 450 used universal, 50 matched multiple specific rules covering 472 records. Auto Body Shop matched automotive and retail. Auto Insurance matched automotive and professional. Review the overlaps before using template selection to automate decisions. No aliases or automatic merges applied.

Ledger taxonomy fingerprint (SHA-256 of compact canonical JSON) 07ac9a0e927ba6ace479b4852830817dd87337aca681fd93901d56d31aa50756. The disposable v1 ledger used the full proposal with a single isolated fixture. Chromium on authenticated loopback verified literal quote rendering, approval and undo. On reopen the ledger had one historical approval, one undo and zero effective approvals. SQLite integrity passed. Temporary folder removed. Both operational files remain absent. The canonical evidence.sqlite SHA-256 before and after was 05CDF8A4C28963D366C6662B8DC271996028B611919D84D758912D3B58A0C153.

## Recovery findings

No compatible captured Bedrock batch located. Filename checks covered the checkout, Watchtower-Data, Sentinel, active/backup and staging locations, Codex documents and Downloads. Targeted text checks included recent Codex work folders, private evidence directories and Sentinel scratch for model, token, digest and proposal fields. Historical totals alone cannot supply raw responses, batch identity, exact captured text and source hashes, timestamps and usage. No response reconstructed or replayed. This is a scoped search, not proof of absence elsewhere.

No 12083-checkpoint.json or matching florida-20261215/inventory.json located in scope or tracked Git objects. florida_county.run requires the matching inventory, boundary hash and Marion tile acquisition receipt/data. One expected tile. The launch Overture acquisition.json has no county_geoid and its bbox differs from the expected tile. Do not rename it or fabricate a checkpoint. Restore the original inventory, tile receipt, data and checkpoint from an authenticated backup before replay. No acquisition attempted.

## IAM draft review

Fresh static review of docs/sentinel-bi-iam-drafts.json against the offline use case by the implementing assistant. No separate reviewer, service calls, policy simulation or policy edits. Offline operation needs zero AWS grants. Keep all drafts unattached.

- Research allows CreateLogStream and PutLogEvents for every stream in one group. A shared group would allow writing to other producers' streams. Use a dedicated group or validated stream prefix and remove stream creation if streams are pre-created.
- Classification allows only InvokeModel on one regional Nova Lite model. There is no request budget, source restriction or per-run authorization in that statement. Keep invocation unavailable until a scoped execution identity and independent cost enforcement exist.
- Archive PutObject covers every object under evidence/v1/, including existing names. The KMS GenerateDataKey conditions bind caller and regional S3 service but omit bucket-specific encryption context. Restrict approved object keys and enforce create-only writes. Constrain KMS context to the approved bucket/object ARN after confirming bucket-key mode. Bucket and key placeholders remain unresolved.
- No administrative, IAM mutation, read/list or deletion action in these drafts. Trust, boundary, key and bucket policies and effective permissions remain unverified. Do not attach to an administrator identity.

## Regression evidence

SENTINEL_TEST_MODE=1. All three commands exited 0. 105 tests, 104 passed, one skipped, no errors or failures. The separate taxonomy/Chromium verification is excluded.

- intelligence: `python -B -m unittest test_classification_review test_classification_console test_aws_offline test_dashboard_auth test_export_integration_disposable test_industry_veto test_media_rights_disposable test_ocala_export test_real test_real_db_guard test_reconcile_missing test_reporting_metrics test_review_batch test_rights_media test_transaction_rollback test_undo_disposable` ran 87 OK.
- ingestion: `python -B -m unittest test_florida_acquisition test_national_registry test_research_registry` ran 14 with test_marion_replay_and_full_rows skipped for missing local acquisition prerequisites.
- milestone3: `python -B -m unittest test_render_public_site` ran 4 OK.

git diff --check exited 0 with existing line-ending warnings. This phase added verify_taxonomy.py, the two ignored draft outputs and this report. No operational activation, upstream edits, cloud calls or changes to earlier work.
