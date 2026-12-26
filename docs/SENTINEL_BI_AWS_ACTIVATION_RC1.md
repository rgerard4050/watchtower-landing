# Sentinel BI AWS Activation Readiness RC1

## Current operator path | 2026-12-26

The draft pins IAM user SentinelBI-OperatorUser as the direct STS source in us-east-2; this is NOT proof that the user exists or has owner approval. Do not substitute the historical source-role enrollment instructions below. Before activation, independently verify this exact IAM user, its effective permissions, owner approval, and MFA-capable authentication path. If verification fails, stop and request a separately approved identity/policy revision.
Verify source identity and trust before assumption, then validate the resulting
classifier STS identity separately. Require MFA, TLS and the sentinel-bi-classifier
external ID. Never fall back to the administrator profile. The operator role stays locked.

Keep AWSDenyAll attached. The JSON activation and boundary entries are proposals only.
Before any live run, supply verified conservative token rates in integer nanodollars,
bound all input including framing, and call experiment_maximum with every batch and
all prior costs and outstanding reservations. Keep the $0.01 batch cap and $0.05 total.
Unknown pricing or commitments block execution. Offline preflight cannot enforce
spending across processes. Require durable atomic reservations and a controlled
invocation path before changing the live boundary. No live transport is enabled.

## Historical record below (superseded for operator enrollment and trust)

### Stage A decision after offline IAM corrections

**Offline regressions PASS. Activation NO-GO.** No identities have been enrolled. This assessment supersedes the earlier failure counts below. No AWS request, permission change, role creation, or policy attachment was made.

### Scope verified locally

- Research allows only logs:PutLogEvents on the one pre-created stream ending in review/APPROVED_RUN_ID. No stream creation or stream wildcard remains. The execution environment must use that specific existing stream.
- Archive permits s3:PutObject only on BUCKET_NAME/evidence/v1/APPROVED_CONTENT_SHA256. Preserve the literal If-None-Match star for create-only writes, TLS, us-east-2, owner 402954121682 and the exact SSE-KMS key. KMS GenerateDataKey requires the same exact object ARN in kms:EncryptionContext:aws:s3:arn, the same project and regional S3 service. This requires object-level context with S3 Bucket Keys off. Block activation if that mode is unconfirmed.
- Both permission boundaries mirror the respective allow actions, resources and conditions. Explicit denies were retained. The classifier and all trust policies were compared with the prior draft and are unchanged. APPROVED_RUN_ID, APPROVED_CONTENT_SHA256, BUCKET_NAME and KEY_ID are unresolved placeholders. Supply literal reviewed values without wildcards before any deployment review. Verify the content digest against the intended bytes. No resource was selected here.
- Local policy SHA-256 0998c4c3dc4e1a75b7aa6f1812953838b30495f2001deb9c987bcf95a8bc7575. Identity validator SHA-256 6F0E1F69C4CA1E06CF9FBD18E20ECB3294FAEAC6BE5A74E7401EF5B2AB118D1E.

### Operator enrollment procedure

1. **Human action now.** The project owner must identify an existing, dedicated non-administrative source role for a named operator in project 402954121682. Provide the exact IAM role ARN including path from an authoritative project record, the operator name, approval reference, intended scope and review expiry. Record whether that operator can access the role through the managed sign-in. No passwords, tokens, MFA codes or credential files are required. If no eligible role exists, record that fact and stop. This procedure authorizes no creation or assignment.
2. **Offline review.** A security reviewer must check effective privileges and who can assume the source role. Reject the account root, an STS session ARN, IAM users, administrator roles, the destination classifier itself and wildcard principals. The existing sentinel-bi login_session previously resolved to AccountFullAccessRole and cannot be enrolled. Do not derive a candidate from a session string. The current account-root trust draft remains rejected by validate_operator_trust.
3. **Separate change approval required.** Only after owner approval may an engineer pin the reviewed source ARN in APPROVED_OPERATOR_ARN and use it as the sole AWS principal in the classifier trust draft. Require the same exact ARN in both places and rerun the offline gate. The operator pin is still unset. No change to trust or validator was authorized in this pass.
4. **Future supervised authentication check, not authorized now.** The named operator must personally complete the existing interactive sign-in and MFA using a separately scoped login session. Verify its source identity before the classifier hop. The approved caller must explicitly pass ExternalId sentinel-bi-classifier in the TLS AssumeRole request. The login_session profile alone supplies no such parameter. The external ID is a request binding, not a credential or MFA substitute.
5. Require evidence that the actual AssumeRole request satisfies strict aws:MultiFactorAuthPresent=true and aws:SecureTransport=true. Upstream interactive MFA or a successful GetCallerIdentity response alone cannot establish this. If the managed session omits MFA context, stop. Never substitute BoolIfExists, a user assertion or an administrator fallback. A different MFA-capable path would require separate review. Verify negative cases for missing MFA and wrong external ID, and validate the resulting classifier session with validate_identity before any future use. Keep Bedrock disabled pending a separate authorization.

### Final offline verification

No tests or assertions changed. From business-index/ingestion/intelligence with SENTINEL_TEST_MODE=1, all three suite commands exited 0.

- python -B -m unittest test_iam_stage_a test_taxonomy_v2 test_classification_review test_classification_console test_aws_offline test_dashboard_auth test_export_integration_disposable test_industry_veto test_media_rights_disposable test_ocala_export test_real test_real_db_guard test_reconcile_missing test_reporting_metrics test_review_batch test_rights_media test_transaction_rollback test_undo_disposable ran 110, all passed.
- From business-index/ingestion, python -B -m unittest test_florida_acquisition test_national_registry test_research_registry ran 14, 13 passed. The pre-existing test_marion_replay_and_full_rows fixture gate skipped one replay because the local acquisition checkpoint is unavailable.
- From business-index/milestone3, python -B -m unittest test_render_public_site passed all four.

Total 128 cases, 127 passed, zero failures, zero errors, one pre-existing skip. The 23 focused policy, identity and offline adapter tests are included. Three additional browser and rollback checks passed on disposable copies with prior review history isolated, exit 0. Local structural checks do not prove live IAM behavior.

## Historical readiness notes

Local engineering, IAM hardening, offline testing, deployment planning only. No cloud mutation.

## Stage A (classifier identity FIRST)
Create only SentinelBI-Classifier role. Defer research/archive until independently approved.

## Live validation assumptions (not simulated)
Role assumption, MFA, trust principal resolution, KMS bucket-key mode, encryption context exact match, Bedrock model authorization, region enforcement. No IAM simulation performed.

## Stages
A: Scoped identity + permission verification. Deps: none. Cost: ~$0. Acceptance: role assumption + negative auth tests.
B: Bounded Bedrock classification pilot. Deps: A. Cost: <$0.05 pilot.
C: Private S3 evidence archive. Deps: A. Cost: storage only.
D: Lambda research automation. Deps: A, C. Cost: invocation.
E: CloudWatch monitoring + controlled scaling. Deps: D. Cost: logs/metrics.

## Rollback
Delete created roles/policies (no data touched). Application falls back to offline denial.

## Validation
Offline tests pass; negative-permission tests cover wrong account/region/missing approval/exceeded budget/duplicate/untrusted/credential fallback. Canonical DB hash unchanged.

## Stage A offline identity correction

**NO-GO for assumption or activation.** The administrator bypass reproduced before the fix with all eleven original Stage A and adapter tests green. A suffix test could miss the role because an assumed-role ARN ends in the session name. credential_validation.validate_identity now full-matches the exact commercial STS ARN, empty ARN region component, project 402954121682, role SentinelBI-Classifier and a 2-64 character ASCII session. It requires the same project in Account, us-east-2 in the separate configured region, the exact supplied role name and literal True for credential presence. If present, UserId must have an assumed-role ID and matching session suffix. No administrator or default credential fallback. An arbitrary dictionary cannot authenticate a caller. Any future integration must obtain the actual response from GetCallerIdentity with the exact credential session used by the classifier and recheck after rotation.

### Operator trust and authentication

The existing classifier trust draft delegates to the account root principal. The external ID and MFA conditions do not select one operator. That draft is rejected by the offline validate_operator_trust gate. No policy was edited or attached. This gate is a local preflight, not IAM enforcement. APPROVED_OPERATOR_ARN is intentionally unset. Until a separately approved, scoped operator role ARN is pinned, no trust document passes. The fixture ARN in the unit tests is not authorized. Require exactly one AssumeRole allow for the pinned IAM role ARN, matching case and path, with no extra principals or statements. Review the underlying operator permissions separately. Never substitute the account root, an STS session ARN, AccountFullAccessRole, the classifier itself or a caller-supplied role name.

The existing sentinel-bi profile uses login_session. Earlier identity evidence identified AccountFullAccessRole. That administrator session is unsuitable as the classifier or approved operator. An interactive sign-in, including upstream MFA, does not prove that the subsequent AssumeRole request carries aws:MultiFactorAuthPresent=true. The current sign-in path has not been demonstrated to supply this condition. Do not use BoolIfExists, omit MFA or treat a session name or external ID as MFA.

A future approved source session must be the pinned operator and have permission to assume only the intended classifier role. Over TLS the caller must supply ExternalId sentinel-bi-classifier on AssumeRole, exactly matching the draft condition. It is a request binding value, not a password or a second factor. The login_session setting alone does not supply that parameter. The source request must independently satisfy strict Bool conditions for MFA and secure transport. If MFA context is absent or false, deny and stop. Do not try to manufacture IAM-user MFA context from a role session. If the managed sign-in method cannot meet the gate, activation stays blocked pending an explicitly reviewed MFA-capable authentication path. No live assumption, MFA challenge or external ID verification occurred.

### Offline regression evidence

From business-index/ingestion/intelligence, python -B -m unittest test_iam_stage_a test_aws_offline exited 0 with 20 passes (11 existing plus nine new). Both the approved classifier and the supplied administrator reproduction were tested. IAM paths resolve relative to the test file. The broader V2 classifier assertion now reads classifier.inactive and still requires unconditional Bedrock denial. The earlier classification key no longer exists.

Combined intelligence suite exited 1 with 110 tests, 108 passes, two pre-existing policy failures and no errors. test_stream_is_pinned found CreateLogStream and a stream wildcard. test_write_scope found a prefix wildcard instead of an approved content digest. These checks remain strict. Ingestion exited 0 with 13 passes and one skipped Marion replay. Public rendering exited 0 with four passes. Overall 128 unittest cases, 125 passed, two failed, one skipped. The focused 20 are included. No changes to the IAM draft (SHA-256 4F7EA641B83CA9ED477DAD8C679429E6E2B2837FF6E92B3A7E91FE8AB71B688E).

Three separate browser and rollback checks also passed, exit 0, on a disposable copy with prior review history isolated.
