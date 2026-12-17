# Watchtower Recovery — final release gate

Date: 2026-12-11  
Candidate branch: `codex/watchtower-commodity-intel-review`  
Frozen Recovery base: `80e9dd0645b689bb787dafa7a8c35f75bec2c422`  
Frozen Recovery manifest: 41 files, digest `23f05c2dbd76ad53c3b2597fff0fad73ee32ec7ace2d34295df71aec9b82e060`  
Integration manifest: `docs/recovery/INTEGRATION_RELEASE_MANIFEST.json`, Git-blob SHA-256 inventory
Preserved candidate commit: `5ff3186ee957795a2bd6e022cf3b489db3339e27`; Active Load work is a separate incremental checkpoint.

## Frozen and supplemental integrity

The original 41-file Recovery manifest was independently hashed in `C:\Users\rdg83\wt-pilot-staging`: 41/41 files matched, 0 missing or mismatched. The 41-file manifest digest matched `23f05c2dbd76ad53c3b2597fff0fad73ee32ec7ace2d34295df71aec9b82e060`.

Recovered the approved integration manifest bytes from Git object `1b50f12a2b3f79ca647a22d8b6c95d5844df213a` (SHA-256 `021b4f9c9b51c8a83e621d3751cd046c5c5d35eeb2bf38e1acc608756f7dd311`). Its 65 path/hash pairs and metadata are identical to the committed manifest; only the `files` array order changed, which explains the committed digest `5d3af667b0701ae0a18aea15e1484d9f39ee6fa2bd8f8c622cd638f1a4ceea77`. No source-file hash changed during manifest regeneration.

The original manifest hashes checkout bytes, not Git blob bytes. With `core.autocrlf=true`, 6/65 hashes matched raw blobs and another 57/65 matched after ordinary line-ending normalization. The remaining two were `api/scan.js` and `tests/resident-collection-api.test.js`; their Windows checkout files match the recorded hashes but each contains two LF-only lines alongside CRLF lines. The release validator now hashes Git index blobs directly, and the reconciled manifest records actual blob SHA-256 values.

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

The incremental migration `20261211090000_driver_active_load_custody.sql` creates explicit `driver_active_loads`, per-item membership, pickup-evidence links, append-only custody events and `intake_materials` relations. Successful verified pickup creates the load atomically from the designated Driver, locked collection, immutable staging verification, matched item report and stored pickup evidence. Intake transfer stores exact collection-item links and material snapshots, an operator-reported destination/receipt reference, weights and an idempotency key. The legacy direct `complete_pilot_job_custody(...)` RPC is revoked.

Local PGlite assertions verify load creation, exact Driver/material ownership, idempotent transfer, Intake/Passport linkage, append-only custody history and nonpayable zero-funds safeguards. Driver map, Command Center and Operator Terminal now display the authoritative relation rather than inferring it from `PICKUP_VERIFIED`. No hosted migration, database mutation, deployment or payout activation has occurred. Physical/hosted custody and host-specific migration compatibility remain release blockers.

### SQL dependency order (local acceptance only)

The migration was exercised after the isolated Slice 1 foundation, existing jobs/collection/scanner/evidence/revaluation/authorization/lifecycle migrations, and the staging job-grant hardening bootstrap. Exact fixture order:

```text
staging-bootstrap/0001_slice1_foundation.sql
20260728110000_jobs_core
20260728110100_jobs_rpc
20260728110200_jobs_rpc_revoke_default_grants
20260728110400_jobs_events_trigger_fix
staging-bootstrap/0006_slice1_job_grant_hardening.sql
20260805070355_resident_collections
20260805070909_resident_collections_hardening
20260809191836_driver_pickup_evidence
20260828103952_canonical_resident_scanner_v1
20260828132440_canonical_resident_scanner_v1_explicit_grants
20261125115814_resident_scanner_release
20261126201801_resident_collection_history
20261127045818_resident_unvalued_assets
20261127050629_operator_collection_review_audit
20261127174314_resident_capture_valuation_inputs
20261127182331_private_public_buyer_intelligence
20261127181026_operator_saved_asset_revaluation
20261127191523_resident_acceptance_requests_and_quote_authority
20261127203351_resident_secondary_review
20261127204558_resident_staging_verification
20261128015241_resident_secondary_review_evidence_revisions
20261202032217_pilot_nonpayable_authorization
20261202032352_pilot_custody_completion
20261202032841_pilot_designated_driver_scope
20261202034347_pilot_multi_angle_pickup
20261202050833_pilot_pickup_require_authorization
20261202061100_resident_asset_lifecycle
20261204090000_pilot_pickup_evidence_angle_uniqueness
20261211090000_driver_active_load_custody
```

This sequence is an offline test fixture, not an instruction to apply these migrations to staging. Hosted migration history and compatibility must be reconciled explicitly first.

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
- Custody status: Jobs retain pickup status; Active Load/Intake state is read from the persisted relation and its audit events

The complete post-change regression totals are recorded in `INTEGRATION_RELEASE_CANDIDATE.md`. These are local results; they do not prove hosted Supabase grants, schema compatibility or physical custody operations.

## Cloudflare compatibility

The prior Cloudflare pricing compatibility package at `D:\Watchtower-Cloudflare-compat-20261208` passed 19 local workerd checks against its frozen source projection and synthetic fixture egress. That result predates this Active Load increment; the updated Recovery route set has not had a Cloudflare candidate build/dry-run. No package was deployed and no hosted Worker or route was changed.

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

The original checkpoint commit is immutable. The incremental Active Load checkpoint is committed separately after local verification. No branch push, merge, tag, deployment or hosted mutation is performed.

## Rollback

For local code rollback, create a new revert commit with `git revert <incremental-commit-sha>`; do not amend the original candidate or reset the branch. No hosted migration has been applied, so there is no hosted schema rollback to run.

If a future, separately authorized hosted migration is applied, first disable the new pickup/receipt API paths and preserve all load, item, event, Intake and Passport records. Do not drop custody tables or delete evidence as rollback; reconcile retained records and obtain explicit approval for any forward repair. No Preview/production deployment, DNS action or hosted database mutation is part of this checkpoint.

## Hosted acceptance environment

The exact staging target remains `mxfpeayghriqoctjzqlz`. Required environment values must bind only that project and a Preview-only build. Payment secrets, live Stripe keys, payout routes, paid AI providers and settlement activation remain denied. Separate authorization is required for named staff ingress, Cloudflare routes, one test Resident, one verified Driver, one nonpayable pilot authorization and a canonical PENDING job.

## Release boundary

This is a local engineering checkpoint through `INTAKE_RECEIVED`; it is not a request to deploy or mutate hosted state. The original candidate commit remains unchanged, and the Active Load implementation is recorded in a separate incremental commit. A later release request must include that exact commit, the reconciled Git-blob manifest digest, the target environment/Worker and any required staging migration approval.

No deployment, hosted database mutation, payout, settlement activation, paid inference, DNS change or production environment change is authorized by this checkpoint.
