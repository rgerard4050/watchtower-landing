# Sentinel classification review remediation

26 December 2026 | Ready for independent offline verification

## Provenance

Workspace D:\sentinel-bi-refresh on design/sentinel-business-index at 8e24bab308b46894f1477d0d967d00423c78a95a. VS Code references this tree and its business-index directory. HEAD contains the intelligence engine, audit.effective and reconciliation tests. The Watchtower clean worktree and brand tree lacked this combination. No classification_review.py in the inspected Git histories. The multi-worktree audit describes the engine but does not supply the B+ review. The task brief supplied the findings.

The recoverable source was Downloads/Sentinel-Classification-Review.patch, SHA256 a233ea76ecd5c4908d99edb77b3b37e9f5444b8b11b42313d39975e8064424a2. git apply --check and git apply succeeded. Git blob IDs matched 2c8a1bab940940996264d3c717a29cb5c41f8cbd and 8f8ca3fd603ab8994a57c1503a90d392b12f24f3. This is a patch baseline, with no verified upstream classification commit.

Initially no tracked edits. Existing untracked files preserved in place were .clinerules/aws-starter-rules.md, .kiro/steering/aws-starter-rules.md, AGENTS.md, CLAUDE.md, GEMINI.md, docs/inventory_evidence.py and docs/sentinel-bi-audit.md.

New untracked files

- business-index/ingestion/intelligence/classification_review.py
- business-index/ingestion/intelligence/test_classification_review.py
- SENTINEL_CLASSIFICATION_REMEDIATION_REPORT.md
- SENTINEL_CLASSIFICATION_REVIEW.zip

## Findings and contract

- Value-only canonical comparison missed intervening facts and competing decisions in other batches. Under BEGIN IMMEDIATE, ingestion and decision now compare the effective industry, original plus ordered industry fact digest, taxonomy and last decision or undo sequence per item. Canonical ordering follows audit.effective. A rejection or deferral also advances the revision. Matches are excluded from decisions. Abstentions cannot be approved.
- Approval overlays only the review ledger. Latest non-undone approval wins if its canonical digest still matches. Undo appends one cancellation per decision and can restore an earlier approval. Rejection and deferral leave prior approvals in force. Re-review uses a fresh batch after rejection, deferral or undo. The old proposal stays closed. Use one ledger per dataset and taxonomy.
- The old retry gate could bill a repeated invalid response twice and rejected completed replays. Exact batch, captured metadata, taxonomy, raw response and usage return the original attempt status, even after subsequent attempts. A prior retry status is historical. Same response with changed metadata fails. Only one distinct replacement after retry is allowed with unchanged evidence and state. New batch IDs are independent billable submissions. Repeated identical decisions or undo calls by the same reviewer do nothing. Conflicts fail. Failed transactions roll back and can be resubmitted.
- Metrics previously omitted decision state and returned unknown cost for zero attempts. Counts use one journal snapshot per batch. accepted, rejected and deferred exclude undone decisions. historical_accepted, historical_rejected and decisions retain history. effective counts winning approvals attributed to this batch. pending includes undecided nonmatches, including stale. Subtract stale for actionable volume. Supply metrics(batch, path=canonical_path) for canonical drift checks. Without path only ledger history and taxonomy can be checked. Reference precision excludes abstentions and agreement includes them. Empty costs are zero, unknown components propagate None, and all nanodollars remain integers. Attempts and retries count durable work only. Duplicate calls have no event or persistent counter.
- The journal retains UNIQUE(batch,kind,item), update/delete denial and recursive triggers. Insert protection also blocks REPLACE from a connection with recursive triggers disabled. Strict JSON fields, duplicate-key checks, evidence hashes, exact quotes and offsets remain enforced.

## Final offline verification

The offline runner is python -B -m unittest. The earlier pytest probe returned No module named pytest and uv found no pytest in the offline cache.

| Reviewer finding | Correction | Regression |
| --- | --- | --- |
| Stale metrics missed canonical and taxonomy changes | Check canonical state when a path is supplied and compare taxonomy | test_canonical_priority, test_legacy_and_taxonomy |
| Unverifiable legacy approvals counted as effective | Preserve history and exclude approvals without provenance | test_legacy_and_taxonomy |
| Approval restoration lacked coverage | Verify supersession and restoration on undo | test_supersession_and_undo |

### Concurrent refresh

The previous check ran before the append call. test_concurrent_refresh_before_decision_append committed a WAL correction after validation. Before remediation, python -B -m unittest test_classification_review.Tests.test_concurrent_refresh_before_decision_append exited 1 with AssertionError: ValueError not raised.

Inside the same BEGIN IMMEDIATE ledger transaction, _append now compares a fresh canonical history digest, effective industry and journal revision immediately before INSERT. It reads the digest again after INSERT so a concurrent change during insertion rolls back the journal transaction. test_refresh_during_decision_insert exercises this rollback with an unchanged final label. Neither check coordinates an external writer after the last read. Use path-aware metrics for live canonical validity.

From business-index/ingestion/intelligence both suites initially exited 1 because test_canonical_connection counted four query_only activations against the previous expectation of two. The test now requires all four protected reads.

- python -B -m unittest -v test_classification_review exited 0 with 26 tests OK.
- python -B -m unittest test_classification_review test_industry_veto test_reporting_metrics test_reconcile_missing test_transaction_rollback test_undo_disposable exited 0 with 37 tests OK.

From the workspace root, python -B "$env:TEMP\sentinel-refresh-check-6D8D.py" exited 0. This local adaptation of tmp6D8D.tmp asserts stale rejection, unchanged history and zero decision and effective counts. It used disposable fixtures only. The legacy copy preserved five rows, the new approval became effective and the original fixtures remained unchanged. The concurrent WAL refresh returned stale proposal, zero decisions, zero ledger and path effective counts, and integrity_check ok. The reconstructed standalone suite ran 26 tests OK, exit 0.

The regenerated remediation.diff is also available at the workspace root. Both git -c core.autocrlf=false apply baseline.patch and git -c core.autocrlf=false apply remediation.diff exited 0. The two reconstructed files matched byte for byte.

### SHA-256 of reconstructed files and diff

- business-index/ingestion/intelligence/classification_review.py  d09840f54e2d9a4e15c5161ae1252b1f4caebaf99dbcb9e3924abdd6b65b5a43
- business-index/ingestion/intelligence/test_classification_review.py  90d8b2156a3acaaf6bacb8bbf74deb0b5f8366ff87b85c4de37478579fc26503
- remediation.diff  92cbba91dab78a3e9dd04ff9b0adaec24407d4c1e7b0f42a5cc2b0a17161374b


## Earlier executable evidence

Python 3.14.6 from business-index/ingestion/intelligence. All final runs had zero failures, errors and skips.

- python -B -m unittest test_classification_review ran 12 original tests, exit 0. A fixture probe after approval showed missing decision counts and empty total_nano=None.
- python -B -m unittest test_classification_review test_industry_veto test_reporting_metrics test_reconcile_missing ran 21 original tests, exit 0. Expanded before the fix, 27 ran with 4 failures and 2 errors, exit 1, zero skips. Both racing decisions succeeded, round trips and cross-batch acceptance passed stale checks, empty cost was unknown and exact decision and ingestion replays raised. The first implementation run had one obsolete quarantine replay assertion. Two original replay assertions now check recorded status with conflicting payload rejection tested separately. Final run 33 passed, exit 0.
- python -B -m unittest test_classification_review test_industry_veto test_reporting_metrics test_reconcile_missing test_transaction_rollback test_undo_disposable ran 35 tests. First run had one test double argument collision, exit 1. After correction 35 passed, exit 0.
- In an empty temporary directory apply baseline.patch then remediation.diff with git -c core.autocrlf=false apply for each file. Default Windows conversion initially produced CRLF differences. With conversion disabled, the two files matched byte for byte. From the intelligence directory run python -B -m unittest test_classification_review. A first two-patch check failed (exit 1) because the diff generator included a hunk header as source. After correcting the offset, both patches applied in sequence and matched the workspace. Standalone result was 24 passed, exit 0, zero skips. The ZIP includes the two final files for direct comparison. Adjacent suites require the original worktree.

## Independent review and limits

A separate read-only agent reviewed the baseline and changes. It flagged missing canonical and taxonomy stale checks in metrics, unverifiable legacy approvals counting as effective, and missing supersession/undo coverage. All were addressed and regression tested. The reviewer did not execute tests or re-review the final edits.

Canonical connections use URI mode=ro and PRAGMA query_only=ON. Tests traced both protections and compared disposable fixture bytes before and after review. No operational database, publication, network model call, deployment or Git history change was required.

Old proposals without revisions fail closed. Legacy approvals remain historical only. Re-ingest under fresh batch IDs. Separate databases provide snapshot validation, not atomic coordination with an external canonical writer. A canonical change after the read can invalidate an approval. An unlogged original overwritten and restored byte-for-byte cannot be detected. 
