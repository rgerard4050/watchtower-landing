# Sentinel BI AWS Cost Controls (Local)

- Default execution disabled (`NovaPlan.enabled=False`).
- Explicit per-run authorization required.
- Account and region verified against constants.
- Max records per run: 10.
- Max input tokens: 4096; max output: 1024.
- Max retries: 0 (restricted RC1 pilot; no replacement attempts).
- Cumulative cost reservation before execution (ceiling computed).
- Fail closed on unknown pricing (positive nanodollars required).
- Persistent accounting across process restarts via SQLite ledger.
- Concurrency-safe spending limits via BEGIN IMMEDIATE.
- Emergency disable switch: set enabled=False or remove scoped profile.

Proposed pilot ceiling: $0.05. Existing monthly budget: $5 (alert only, not hard control).
Application limits are not AWS-enforced guarantees.
No paid KMS without approval. Avoid DynamoDB, Amplify, EC2, RDS, NAT, always-on infra.

## Offline spending rehearsal

Use bedrock_control.SpendingLedger.initialize once on a private local .spend.sqlite
file with known prior_nano. Reopen the same path with SpendingLedger(path).
Never rotate files to reset spending. Use one ledger for all batches. Do not
store it under the public site or in version control.

rehearse accepts only CapturedConverse, approved plan binding, source and
classifier identity evidence, exact trust, and zero incremental retrieval cost.
Identities here are offline assertions. No live credentials, SDK or AWS calls.
Each hold permanently consumes its full maximum for one attempt; retries are forbidden in RC1.
The known estimate is informational and excludes uncertain attempts.
A pending hold blocks further dispatch. Preserve the file and reconcile
independently before considering any recovery. No automatic refunds.
Limits apply per ledger. A new file or restoring an old backup breaks continuity.

Live activation remains blocked. A live runner would need independent
authorization, verified fresh STS credentials, current conservative pricing
including token framing, a single protected ledger with verified continuity,
and disabled SDK retries. Never use rehearsal outcomes as billing evidence.
