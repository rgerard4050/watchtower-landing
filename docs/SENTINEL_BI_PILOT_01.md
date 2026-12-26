# Sentinel BI pilot 01 | Decision brief | 2026-12-26

**Hold live activation.** Review the proposed limits only. No authorization to spend or change IAM is embedded here.

Project 402954121682, us-east-2, SentinelBI-Classifier. Live readback matched the exact operator trust with MFA, TLS, region and external ID. AWSDenyAll remains the boundary. Zero attached or inline policies. Offline verification passed 134 tests and an unsigned one-request CLI loopback.

## Proposed scope

One supervised 15-minute classifier session and one non-streaming Converse request for up to ten reviewed public records. No retries, retrieval, tools, attachments, cross-region profiles, cache, bulk work, publication or canonical writes. Review proposals remain private. No administrator fallback. Only approved pre-existing public evidence may enter the prompt.

[AWS Ohio catalog](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonBedrock/current/us-east-2/index.json) published 2026-12-23 18:29 UTC. Standard Nova Lite on-demand is $0.06/M input and $0.24/M output. The plan reserves 4096 x 60 + 1024 x 240 = 491520 nanodollars ($0.00049152). This is a token estimate. Verify full framed token bounds before release. $0.01 batch and $0.05 new experiment ceilings. Prior pilots are outside this new experiment. Historical settlement remains unknown.

## Continuity

Private Windows user-only directory under LocalAppData/SentinelBI/Pilot01. Genesis 7ac5bae718d257fd43328e88a05ccc933aad13b95fd9f5b8c86623dd63598558. Zero opening commitments. The exclusive spent receipt precedes the SQLite transaction. An interruption consumes the authorization even if no bill appears. Never recreate, refund or delete receipts. Preserve both directories on failure. An administrator or same-user restoration of both files can defeat local protection. Keep an independent operator record of consumption. IAM does not enforce request count or dollar spend.

## Decision and rollback

1. Recheck catalog, role, ACL, genesis, budget and independent unused status. Inspect exact public inputs, taxonomy, model request, session name, role ID and UTC window. Reject any unknowns. Pin full request digest as well as the planner binding. Require a fresh release review of changed hashes and final rendered policies.
2. Obtain explicit owner approval for those exact values. No runner is enabled. The proposal contains unresolved time and session fields. Validate policy syntax and simulate expected allows and denials before applying. IAM InvokeModel also permits direct model calls, so keep credentials inside the supervised runner. Require a separate independently enforced limit if a provider-side guarantee is mandatory.
3. After approval only, keep deny-all while staging the restricted policy, then atomically replace the boundary last. Never detach it. Verify readback. Use strict operator MFA. Stop on mismatch, timeout or unexpected usage.
4. Immediately restore AWSDenyAll first on completion or failure, remove only the pilot inline policy, verify trust, boundary and empty policy lists, discard session credentials and preserve receipts. Reconcile actual usage before any other authorization.

Manifest sentinel-bi-pilot-01.json SHA-256 72d2a70afbb1ed939beb410dc60e04a6322ecd5be545167fdfd0c600efa7c151
