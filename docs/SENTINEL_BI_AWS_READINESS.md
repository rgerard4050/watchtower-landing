# Sentinel Business Index | Local intelligence and AWS readiness

26 December 2026 · Ocala and Marion County · Final checkpoint

VERIFIED means observed locally or through a read-only project call. REPORTED identifies supplied history. UNKNOWN identifies missing evidence. GO decisions below apply only to the stated scope. No authority to provision or spend is implied.

## Independent decisions

| Area | Decision | Evidence and gate |
| --- | --- | --- |
| Local operator use | GO for isolated review | Authenticated loopback UI, WAL reads, isolated decisions, undo and stale protection passed. The live private ledger and taxonomy are absent. Configure a reviewed taxonomy and versioned private ledger before reviewing real proposals. |
| Bedrock pilot | NO-GO for live calls | Model availability verified. Only an offline planner and captured-response replay exist. Require explicit spend approval, verified current rates, input token accounting, reviewed payload and scoped role. |
| S3 archival | NO-GO | Local manifest only. Require rights, retention, owner, encryption, key and bucket policy approval. |
| Lambda automation | NO-GO | Design only. Require a lease protocol, egress enforcement, robots checks and an approved cost ceiling. |
| Bulk processing | NO-GO | 6,404 never-checked jobs, unresolved licensing, unknown commercial quality and no human benchmark. Queue pagination currently scans local journal history. |
| Production activation | NO-GO | No promotion path was authorized. No independent quality verdict, settled inference cost or production access review. |

## Change record

VERIFIED in D:\sentinel-bi-refresh, design/sentinel-business-index, HEAD 8e24bab308b46894f1477d0d967d00423c78a95a. Initial git diff --stat was empty. Existing untracked work was retained. Under business-index/ingestion/intelligence/ the exact changed files are

- classification_review.py and test_classification_review.py (both already untracked)
- dashboard.py, dashboard.js and dashboard.html (tracked)
- classification_console.py, test_classification_console.py and test-classification.cjs (new)
- aws_offline.py and test_aws_offline.py (new)

Also added docs/sentinel-bi-iam-drafts.json and this docs/SENTINEL_BI_AWS_READINESS.md. The earlier classification ZIP, report and remediation.diff remain historical snapshots. They do not describe this integration. No other repository files were intentionally edited. Final git status --short -uall showed these files plus the original untracked items. git diff --check exited 0 with Windows line-ending warnings.

### Classification reconciliation

VERIFIED patch at C:\Users\rdg83\Documents\Codex\2026-12-25\new-chat-4\outputs\Sentinel-Classification-Review-v2.patch matched SHA-256 4C89093E9597ACAF0935CCE7C34DF931CCC380E0959CEFE8AE0F8006DD289E56. git apply --check failed at classification_review.py:138, exit 1. Selective reconciliation preserved the existing newer implementation and tests.

- Strict field and type checks, duplicate-key rejection, exact Unicode code-point offsets, control and format character rejection in quotes, SHA-256 binding, optional source ID equality and timezone-aware capture metadata. HTTPS input excludes credentials, fragments, whitespace and backslashes. A hash binds submitted bytes. It cannot establish publisher authority or the truth of a classification.
- Reserved journal fields rejected on write and event decoding. Immutable taxonomy, application identifier, schema version 1 and required trigger checks at reopen. A mismatched taxonomy now fails during open. The earlier test also exercises stale state in an already-open reviewer. Unversioned files fail closed before mutation. Do not relabel a legacy file as v1. Preserve it separately and re-ingest approved captures under fresh batch IDs after review.
- BEGIN IMMEDIATE serializes ingestion and decisions. Canonical history digest plus ledger revision detect ABA changes. audit.effective ordering was tested. Final pre-insert and post-insert canonical checks reject intervening changes. An external writer after the final read cannot be serialized by the separate ledger. Read path-aware metrics before relying on effective status.
- Replays preserve attempts, rejection reason and response digest. A batch permits zero or one distinct replacement, bound to the original plan and evidence. Known nanodollars are summed independently with explicit missing-component flags. Unknown costs stay unknown. Approval is an overlay only. Rejection, deferral and undo append history. New review requires a fresh batch.

### Operator boundary

VERIFIED existing dashboard server, bearer token, Host and POST Origin checks, CSP, no-store and loopback binding retained. /classifications has separate GET and POST handling before the canonical review write connection. A fixed local-operator actor is used. There is no per-person authentication. The pre-existing identity /review route has its own canonical write behavior and is outside classification approval.

Use the existing private directory or SENTINEL_PRIVATE_DIR with evidence.sqlite, classification-labels.json (a reviewed JSON array of industry strings) and classification.review.sqlite created through Review(labels, ledger). No dashboard ingestion, arbitrary file paths, uploads, auto-approval or publication. Missing ledger displays an unconfigured state. This pass did not create these operational files. Start the existing console with python -B dashboard.py from the intelligence directory and use the private operator key locally. Do not put the key in a URL.

The panel offers ten rows per page, pending, abstention, retry/quarantine and history filters, stale warnings, current/proposed industries, confidence, literal quote, source and verification context, capture timestamp or unknown, event time, usage and cost coverage. Only review actions are posted. Abstention cannot be approved. Rejected responses expose reason and digest, never raw response bodies. The general dashboard reader now uses mode=ro, query_only and a read transaction instead of immutable mode, which hid commits in an active WAL.

## Regression evidence

VERIFIED under business-index/ingestion/intelligence, SENTINEL_TEST_MODE=1 for the combined run. The previous offline handoff recorded pytest absent. No new dependencies installed. Final unittest totals are **105 run, 104 passed, one skipped, zero failures or errors**. Earlier subsets are excluded from this total.

| Directory | Exact command | Exit | Observed |
| --- | --- | --- | --- |
| intelligence | python -B -m unittest test_classification_review test_classification_console test_aws_offline test_dashboard_auth test_export_integration_disposable test_industry_veto test_media_rights_disposable test_ocala_export test_real test_real_db_guard test_reconcile_missing test_reporting_metrics test_review_batch test_rights_media test_transaction_rollback test_undo_disposable | 0 | 87 OK, including 35 classification tests, four console tests and six offline adapter tests |
| ingestion | python -B -m unittest test_florida_acquisition test_national_registry test_research_registry | 0 | 14 run, 1 skipped |
| milestone3 | python -B -m unittest test_render_public_site | 0 | 4 OK |
| intelligence | node --check dashboard.js | 0 | No diagnostics |
| intelligence | node --check test-classification.cjs | 0 | No diagnostics |

The skipped test_marion_replay_and_full_rows requires WT_FLORIDA_LOCAL_TEST=1 and unavailable florida-20261215/12083-checkpoint.json. No live county acquisition was triggered. The console suite used temporary databases and a localhost-only Playwright mobile viewport. Literal HTML-like quote text remained text. Unauthorized requests, wrong origins, stale writes, approve/reject/defer/undo, pagination, quarantine, abstention and live WAL visibility were exercised. Publication and rights suites used disposable fixtures. Test fixture export counts are excluded from operational metrics.

Additional checks outside the unittest count used a disposable source copy, redirected audit.get_private_dir and dashboard.get_private_dir to the test's temporary dashboard.PRIVATE and ran test_review.test_review(), test_auto_resolution.test_pass() and test_auto_resolution.test_apply_rolls_back_on_mid_action_exception(). Initial exit 1 at test-review.cjs:108, saved action undefined. The live read fix restored browser visibility. A second exit 1 (StopIteration) exposed no active linked pending pair on the current snapshot. A trial with the prior match_reviews table renamed only on the temporary seed failed with missing table. With the prior history preserved separately on that copy and audit.connect(temp_folder) creating an empty history table, all three functions passed, exit 0. This is a pre-review fixture result. The original snapshot lacks that test precondition. No operational history was cleared.

## Local intelligence evidence

VERIFIED private/evidence.sqlite SHA-256 before and after
05CDF8A4C28963D366C6662B8DC271996028B611919D84D758912D3B58A0C153.
Aggregate reads used audit.connect(readonly=True), PRAGMA query_only=ON, report.metrics, review.queue and audit.effective. No private rows are included here.

| Measurement | Count |
| --- | ---: |
| Originals / industry categories | 8,340 / 921 |
| Effective Ocala / Silver Springs / Belleview / Summerfield | 8,262 / 76 / 1 / 1 |
| Website jobs / checked IS NOT NULL / checked IS NULL | 6,463 / 59 / 6,404 |
| Jobs with signatures | 36 |
| Missing coordinates / websites / phones | 865 / 1,877 / 273 |
| Candidate pairs / pending review pairs / active identity links | 985 / 982 / 3 |
| Distinct open classification conflicts | 35 |
| Distinct open rights not established / currently approved unexpired media rows | 13 / 3 |
| Corroborated identities with both website and phone | 6 |
| Canonical original or fact sources containing DBPR | 0 / 0 |

Commercial readiness is UNKNOWN. No effective record had a commercial_signal, commercial_opportunity or opportunity field. REPORTED nine earlier candidates remain unverified proposals. The nine item-level originals were not located in the scoped evidence. No new list, promotion, qualification, changes or outreach. Contact completeness does not validate intent.

### Acquisition reconciliation

VERIFIED all six local artifact SHA-256 values matched the launch manifest inventory. The local Overture receipt validated in florida_inventory.receipt. Release 2026-11-18.0 collected 2026-12-26T02:42:13.433078+00:00. Local launch data under ingestion/private/launch/overture-marion-20261118. Parquet SHA-256 a60a799136663ed08113af5954d37c90f95a7a3456f007ee0ce980a1de53fed6. The existing metrics file reports 12,250 raw, 10,513 eligible and 7,708 eligible with websites. This cohort is separate from the 8,340 canonical records.

Found D:\Watchtower-Data\business-index\geographic-evidence\cb_2025_us_county_500k.zip, SHA-256 aa976c00b181939755d0da757f4c7c2dc0103c3b3b4530fb2a91c2bb62fc777c. CRC passed. Pointing florida_inventory.ZIP at this file for the read-only process, geo() validated 67 boundaries. places() returned 12,250 raw points covered solely by Marion GEOID 12083, zero uncovered. The county manifest maps Marion to DBPR 52.

An archived source directory outside this checkout supersedes the earlier search result for two extracts. Root D:/Watchtower-Data/archive/codex-business-index-milestone-3/watchtower-landing/.superpowers/sdd/BUSINESS_INDEX_ACQUISITION

- run-20261211/DBPR/CONSTRUCTIONLICENSE_1.csv, 47,376,750 bytes, SHA-256 1eadaa3b60ab78e4c066672addb211ec571edb8d4db47940a4c2722fe0cfa4c5 matches append.sql and its content-addressed evidence copy. ingest.dbpr_rows with construction=True and county_code='52' accepted 1,622 distinct license IDs. 1,754 records quarantined for uncorroborated construction license identifiers. The parser uses the existing florida_layers date argument 2026-12-10. This does not prove individual observation times.
- ocala-epicenter-20261211/private-sources/dbpr-food-district-5.csv, 2,536,679 bytes, SHA-256 1f7d859e6d2bb32fcf1a6f46fa793508d02d5fbb26e37b486f6541dbbe4faad3 matches the adjacent receipt. Receipt source https://www2.myfloridalicense.com/sto/file_download/extracts/hrfood5.csv collected 2026-12-11T12:35:13.079347+00:00, last modified 7 December 2026. Location County Code 52 yielded 1,008 distinct license numbers, 811 Ocala rows. 615 SEA identifiers passed format validation, 477 of them Ocala. No record-level observed_at was inferred from collection time.
- UNKNOWN full registration/seed and lead reconciliation. Required Downloads inputs Batch01_ingestion_review.json, watchtower_canonical_seed_100.csv and ocala_discovered_businesses.csv were not found there. No DBPR join, canonical import or publication was performed.

## AWS verification

VERIFIED initial identity check aws sts get-caller-identity --profile sentinel-bi --query Account --output text returned 402954121682, exit 0. Subsequent calls used AWS_PROFILE=sentinel-bi and AWS_REGION=us-east-2 matching the local profile. Local AWS Agent Toolkit search/retrieve functions were unavailable. Used local Bedrock skill references and AWS CLI. Confirm Region in AWS Settings > View all projects > Overview > Additional Info > Region and spend status in AWS Settings > Billing.

| Read-only observation | Result |
| --- | --- |
| freetier get-account-plan-state | FREE, ACTIVE, USD 120.00 remaining credits, expires 2027-06-26T00:17:21.546000+00:00 |
| budgets describe-budgets and describe-notifications-for-budget | Sentinel-BI-Monthly-USD5, USD 5.00, displayed actual USD 0.00. ACTUAL GREATER_THAN ABSOLUTE_VALUE USD 0.01 and USD 5.00. Delivery and enforcement UNKNOWN. |
| bedrock get-foundation-model-availability, get-foundation-model, list-foundation-models | amazon.nova-lite-v1:0 ACTIVE, AUTHORIZED, region, agreement and entitlement AVAILABLE. ON_DEMAND and INFERENCE_PROFILE listed. No inference call tested. |
| bedrock-agent list-agents / list-knowledge-bases, bedrock-agentcore-control list-agent-runtimes, bedrock list-inference-profiles --type-equals APPLICATION | Zero each. No managed application routing observed. |
| s3api list-buckets, lambda list-functions, dynamodb list-tables, cloudformation list-stacks excluding DELETE_COMPLETE | No returned buckets, functions, tables or active stacks |
| logs describe-log-groups and wafv2 list-web-acls | Zero groups in selected Region and us-east-1. Zero REGIONAL ACLs in selected Region and CLOUDFRONT ACLs in us-east-1. |
| iam list-attached-role-policies for AccountFullAccessRole | AdministratorAccess attached. SCP explicitly denied ListAccountAliases. Role unsuitable for unattended jobs. Effective permissions for individual data-plane calls UNKNOWN. |
| bedrock list-custom-models | UnknownOperationException. Custom inventory UNKNOWN. |

Scope is the listed APIs, not a full inventory. The Kiro aws-mcp configuration uses uvx with mcp-proxy-for-aws-cli@latest and https://aws-mcp.us-east-1.api.aws/mcp. This is a configured control endpoint. Actual agent profile selection and live model routing are UNKNOWN. No agent configuration changed. Free-plan service eligibility needs checking before activation against https://docs.aws.amazon.com/accounts/latest/reference/supported-services-sign-up-new.html.

### Historical experiment reconciliation

REPORTED prior results only. The following estimates exclude any unreported retrieval, storage, taxes or other charges.

| Experiment | Input tokens | Output tokens | Estimated USD | Nanodollars |
| --- | ---: | ---: | ---: | ---: |
| 25-record Nova Lite | 479 | 274 | 0.00009450 | 94,500 |
| 50-record paired, including malformed response | 2,789 | 2,819 | 0.00084390 | 843,900 |
| Combined arithmetic | 3,268 | 3,093 | 0.00093840 | 938,400 |

Evidence-assisted agreement 48/49 (97.96%), name-only 39/49 (79.59%), difference 9/49 (18.37 percentage points). These AI-reviewed references are not independent human ground truth. Settlement UNKNOWN. The rounded budget actual cannot establish an invoice amount. Cost Explorer and chargeable billing APIs were not used.

## Offline implementation and approval gates

**Classification.** VERIFIED aws_offline.NovaPlan is disabled by default. It builds a local Converse-shaped request and replays supplied responses through Review.ingest. invoke always denies. Only the configured regional Nova Lite model is allowlisted. Project and region are checked as configuration values, not live credentials. Up to ten records, input limit 4,096 and output 1,024, at most one replacement. Positive integer nanodollars per token must be supplied. Maximum inference = (input_limit × input_rate + output_limit × output_rate) × (1 + retries), capped by the supplied batch budget and 10,000,000 nanodollars. Retrieval is accounted separately. Preflight checks serialized byte length conservatively. This is not a provider token count. Usage is checked on replay. Invalid model output follows retry/quarantine and never auto-accepts. Source IDs, digests, capture times, taxonomy and configuration bind the plan. The instruction screen rejects detected command patterns and hidden text. It cannot guarantee detection of arbitrary natural-language attacks. No tools or credentials are exposed to a model. Require independent evidence screening and true token metering before any future transport.

**Archive.** VERIFIED archive_manifest emits hashes, byte counts, timestamp and content-addressed object key only. Hashes remain sensitive. upload always denies. DESIGN ONLY for a future private bucket in us-east-2 with owner check, public access blocked, versioning, TLS-only requests and same-Region SSE-KMS. Keep source URLs and identity mapping in private SQLite. Require license and PII review before storing any content. Draft expiration is 30 days current, seven days noncurrent, with explicit review of delete markers and legal holds. Approve lifecycle, key costs, retention and a restore/delete test before any creation.

**Research.** DESIGN ONLY. Keep jobs in the local SQLite queue. A single trusted coordinator claims a due job under BEGIN IMMEDIATE with a conditional lease update, opaque lease ID, expiry, attempt number and idempotency key derived from job ID and scheduled revision. Reserve daily budget atomically before dispatch. Send only a validated URL and lease metadata, no database file or operator token. Initially concurrency one, one approved HTTPS host per lease, zero redirects, one robots request and one document at most, 256 KiB combined decoded bytes, ten seconds total, ten requests and 2 MiB per UTC day including failures. Deny absent or ambiguous robots authorization, credentials, non-public addresses, IP literals and unexpected ports. Enforce DNS revalidation and connection pinning at an egress proxy. Return bounded evidence digest, status, timestamp and size to coordinator. In one local transaction compare lease and revision, insert a unique completion receipt and update queue status exactly once. Ignore duplicate/expired callbacks, requeue expired work under a new lease with backoff and no more than two total attempts. No direct remote SQLite or canonical writes, no new queue or deployed worker.

**Telemetry.** VERIFIED telemetry() computes local per-batch input/output tokens, average latency, invalid-attempt and quarantine fractions, abstention rate, known estimated inference, missing flag and independently supplied settlement or null. DESIGN ONLY for CloudWatch. Aggregate over five minutes, publish sums and denominators, distinguish invalid-output from transport failures, calculate error rate as failed calls / calls and latency p50/p95 from duration samples. Use stage, model and region only. Do not emit identifiers, URLs, quotes, raw prompts, private rows or exception payloads. Require retention and spend approval before log group or metric creation.

**IAM.** DESIGN ONLY. docs/sentinel-bi-iam-drafts.json contains three separate policy documents keyed by role purpose. Research can write only its scoped log streams in a pre-created group. Classification can invoke only the regional foundation-model ARN. Archive can PutObject only on the evidence prefix with SSE-KMS headers and GenerateDataKey only through regional S3. Replace BUCKET_NAME and KEY_ID only after approval. No list, administrative, IAM mutation or runtime cross-role grants. No policy attached or simulated. Trust policies, key policy, bucket restrictions, role assumption and managed control compatibility need review. Single-part uploads only. See [Bedrock prerequisites](https://docs.aws.amazon.com/bedrock/latest/userguide/inference-prereq.html), [S3 KMS](https://docs.aws.amazon.com/AmazonS3/latest/userguide/UsingKMSEncryption.html) and [Lambda logging](https://docs.aws.amazon.com/lambda/latest/dg/monitoring-cloudwatchlogs.html).

**Next bounded experiment.** Offline only. After explicit approval of evidence rights and taxonomy, select ten existing Marion County records, five unresolved industry conflicts and five controls. Have two independent human reviewers label them blind and adjudicate differences before scoring. Replay existing authorized captured responses only, with zero retries and zero external calls, in a new temporary ledger. Stop if eligible captures are missing. Require ten traceable records, exact quote binding, zero stale writes and unchanged canonical hash. Report agreement, abstentions, quarantine and unknown costs separately. No inference, new collection, outreach or publication is approved by this exercise.

Future activation requires separate explicit authorization per service and budget, fresh identity and plan verification, selected Region confirmation, validation of least privilege and data rights, and review of observed costs and rollback controls. No AWS infrastructure was provisioned. No Git history, payments or public surfaces changed.
