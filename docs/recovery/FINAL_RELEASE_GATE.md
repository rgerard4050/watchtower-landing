# Watchtower Recovery — final release gate

Date: 2026-12-11  
Candidate branch: `codex/watchtower-commodity-intel-review`  
Frozen Recovery base: `80e9dd0645b689bb787dafa7a8c35f75bec2c422`  
Frozen Recovery manifest: 41 files, digest `23f05c2dbd76ad53c3b2597fff0fad73ee32ec7ace2d34295df71aec9b82e060`  
Integration manifest: `docs/recovery/INTEGRATION_RELEASE_MANIFEST.json`, worktree-generated relevant files  
Actual candidate commit: not created; the worktree is dirty at the frozen base.

## Frozen and supplemental integrity

The original 41-file Recovery manifest was independently hashed in `C:\Users\rdg83\wt-pilot-staging`: 41/41 files matched, 0 missing or mismatched. The 41-file manifest digest matched `23f05c2dbd76ad53c3b2597fff0fad73ee32ec7ace2d34295df71aec9b82e060`.

Approved supplemental files preserved from the candidate are unchanged except for `operator-terminal.js` and `tests/operations-smoke.spec.js`, which gained integration behavior. Agent Hub, evidence comparison, OpenRouter, secondary review, Compass, acquisition and Agent Hub regressions remain hash-identical to the approved supplemental work.

Intentional frozen-candidate deviations:

- `api/marketplace.js`: fixes UUID-linked Intake evidence projection without changing the numeric Passport projection.
- `operator-terminal.js`: exposes implemented recovery, evidence, valuation, purchasing, classification, Compass and custody surfaces.
- `package.json`: adds the release-manifest and Cloudflare/final-gate scripts.
- `docs/recovery/RECOVERY_RELEASE_CHECKPOINT.md`: records the December 10 integration checkpoint and current hosted boundary.
- `tests/api-marketplace.test.js`: covers UUID evidence lineage and existing passport behavior.
- `tests/canonical-scanner.spec.js`: waits for confirmed-offer readiness in duplicate-save coverage.
- `tests/operations-smoke.spec.js`: covers Command Center, Jobs, Bounties, evidence, valuation, purchasing, classification and custody presentation.

No credentials, temporary outputs, node modules, logs, `.git` data or unrelated Antigravity/Business Index artifacts are included. The integration manifest contains every modified tracked implementation file and every relevant untracked implementation/release file; it excludes the manifest itself.

## Active Load custody status

There is no persisted Active Load entity, custody-transfer relation or `CUSTODY_TRANSFER_VERIFIED` transition in the candidate. The only authoritative post-pickup transition implemented is `public.complete_pilot_job_custody(...)`, service-role-only. It requires `PICKUP_VERIFIED`, a matching pilot authorization and designated Driver, then creates `intakes`, `passports`, sets the job `COMPLETED`, and creates a nonpayable settlement projection with `actual_funds_transferred_usd=0`.

This function proves a pilot custody completion projection. It does not establish a separate Active Load contract, measured custody transfer, yard receiving record or delivery record. The UI explicitly represents `PICKUP_VERIFIED` separately from an Active Load and has no authoritative Active Load relation.

## Operator support

The implementation supports the existing surfaces tested locally:

- Command Center: [operations/command.html](/C:/Users/rdg83/.codex/worktrees/watchtower-commodity-intel-review/operations/command.html)
- Jobs: [operations/jobs.html](/C:/Users/rdg83/.codex/worktrees/watchtower-commodity-intel-review/operations/jobs.html)
- Bounties and recovery jobs: `operator-terminal.js`
- Multi-angle pickup evidence: `api/driver.js` and `job_pickup_evidence`
- Resident/Driver evidence comparison: `server/evidence-comparison.js`
- Valuation: `server/operator-quote.js` and Operator Terminal
- Purchasing: supplier-candidate imports remain inactive and source-approval gated
- Classification corrections: existing guarded RPC/UI path
- Compass: existing rules-first bridge with explicit provider selection
- Custody status: Jobs/Command Center only represent verified pickup and explicitly report no authoritative later custody relation

The 48-operation browser suite and focused evidence/provider suites passed locally. Physical hosted custody and the separate Active Load transition remain unverified.

## Cloudflare compatibility

Actual local candidate build and dry-run at `D:\Watchtower-Cloudflare-compat-20261208` passed 19 compatibility checks. The candidate bundle is not deployed and uses synthetic fixture egress only. Existing protected Worker resources and hosted configuration remain untouched. The existing target Worker is `watchtower-pricing-staging`; workers.dev and Preview URLs remain disabled in the candidate configuration.

## Local release checkpoint

The reproducible gate command is:

```powershell
Set-Location 'C:\Users\rdg83\.codex\worktrees\watchtower-commodity-intel-review'
npm run test:final-release-gate
npm run test:release-manifest
npm test
python -B -m unittest discover -s tests -p test_compass_bridge.py
$recoveryEngine = Join-Path ([IO.Path]::GetTempPath()) 'watchtower-recovery-pg-20261204'
$env:WATCHTOWER_PGLITE = Join-Path $recoveryEngine 'node_modules\@electric-sql\pglite'
node scripts/test-resident-lifecycle-db-offline.cjs
```

No commit, branch push, merge, tag, deployment or hosted mutation is authorized by this report.

## Rollback

For local candidate preparation: no destructive cleanup is required; preserve the worktree and its hashes.

For a later approved Preview: return to the immutable protected baseline or recorded prior Worker version. Do not promote or merge. Revoke the isolated staging authorization and cancel the synthetic job through its guarded paths if it was prepared but unused. Preserve evidence and job history; do not delete audit evidence or roll back SQL unless separately approved.

## Hosted acceptance environment

The exact staging target remains `mxfpeayghriqoctjzqlz`. Required environment values must bind only that project and a Preview-only build. Payment secrets, live Stripe keys, payout routes, paid AI providers and settlement activation remain denied. Separate authorization is required for named staff ingress, Cloudflare routes, one test Resident, one verified Driver, one nonpayable pilot authorization and a canonical PENDING job.

## Consolidated release authorization request

Approve preparation and selective release of:

- candidate base `80e9dd0645b689bb787dafa7a8c35f75bec2c422`;
- the final integration manifest digest reported by `npm run test:release-manifest`;
- frozen manifest digest `23f05c2dbd76ad53c3b2597fff0fad73ee32ec7ace2d34295df71aec9b82e060`;
- target Worker `watchtower-pricing-staging`;
- affected components: Resident/Scanner, canonical jobs, Operator Terminal, evidence comparison, valuation, purchasing, classification, Compass and custody/status surfaces.

No authorization is granted for deployment, hosted database mutation, payout, settlement, paid inference, DNS, production environment changes or an Active Load state transition.
