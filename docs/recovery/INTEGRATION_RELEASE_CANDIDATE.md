# Watchtower integration release candidate

Date: 2026-12-11
Worktree: `C:\Users\rdg83\.codex\worktrees\watchtower-commodity-intel-review`
Branch: `codex/watchtower-commodity-intel-review`
Frozen Recovery base: `80e9dd0645b689bb787dafa7a8c35f75bec2c422`
Manifest: `docs/recovery/INTEGRATION_RELEASE_MANIFEST.json`

## Candidate boundary

This candidate preserves the frozen Recovery/Slice 1 projection and adds the integration changes recorded in the Git-blob release manifest. It makes no production deployment, hosted SQL mutation, provider call, scraping run, payment, paid inference or schedule activation.

The original frozen candidate stops at `PICKUP_VERIFIED`. This incremental candidate adds a persisted Active Load from verified pickup through `INTAKE_RECEIVED`; it does not activate yard receiving, marketplace operations, payouts or settlement.

## Regression totals

| Suite | Passed | Skipped | Failed | Result |
|---|---:|---:|---:|---|
| Node commercial intelligence | 53 | 0 | 0 | PASS |
| Node business inquiry | 4 | 0 | 0 | PASS |
| Node business billing | 8 | 0 | 0 | PASS |
| Node Resident/Scan API | 51 | 0 | 0 | PASS |
| Node Marketplace API | 28 | 0 | 0 | PASS |
| Node Driver API | 3 | 0 | 0 | PASS |
| Node Slice 1 pilot | 3 | 0 | 0 | PASS |
| Node Agent Hub | 9 | 0 | 0 | PASS |
| Playwright canonical scanner | 75 | 0 | 0 | PASS |
| Playwright Driver map/camera | 12 | 0 | 0 | PASS |
| Playwright operations | 48 | 0 | 0 | PASS |
| Playwright hosted SEO | 2 | 2 | 0 | PASS (2 hosted checks skipped) |
| **Aggregate** | **296** | **2** | **0** | **PASS** |
| Compass Python bridge | 8 | 0 | 0 | PASS |
| Local SQL lifecycle/custody/rollback rehearsal | 5 | 0 | 0 | PASS |
| Cloudflare local fixture compatibility | 18 | 0 | 0 | PASS |

Browser totals are 137 passed: 75 scanner, 12 Driver, 48 operations, and 2 SEO. The SEO suite reports 2 hosted checks skipped.

## Frozen Recovery candidate

The original frozen candidate is revision `80e9dd0645b689bb787dafa7a8c35f75bec2c422` as referenced by the existing release checkpoint. Its documented implementation surface is:

- Scanner/API: `resident-scanner.js`, `scanner.html`, `api/scan.js`, `api/resident.js`.
- Recovery JS regressions: `tests/canonical-scanner.spec.js`, `tests/scan-api.test.js`, `tests/resident-collection-api.test.js`, `tests/api-marketplace.test.js`.
- SQL and rollback: `supabase/migrations/20261202061100_resident_asset_lifecycle.sql`, `supabase/migrations/20261204090000_pilot_pickup_evidence_angle_uniqueness.sql`, `supabase/rollbacks/20261204090000_pilot_pickup_evidence_angle_uniqueness.rollback.sql`.
- SQL verification: `scripts/test-resident-lifecycle-db-offline.cjs`, `supabase/tests/resident_asset_lifecycle_test.sql`, `supabase/tests/resident_asset_lifecycle_rollback_test.sql`.
- Handoff: `docs/recovery/RECOVERY_RELEASE_CHECKPOINT.md`.

## Approved Recovery supplemental files

Preserved and separately identified in the manifest:

- `agent-api.html`
- `api/agent-hub.js`
- `operator-terminal.js`
- `server/evidence-comparison.js`
- `server/openrouter-vision.js`
- `server/secondary-review-provider.js`
- `watchtower/compass_agents.py`
- `watchtower/compass_runtime.py`
- `tests/acquisition-verification.test.js`
- `tests/agent-hub.test.js`
- `tests/evidence-provider.test.js`
- `tests/operations-smoke.spec.js`
- `tests/test_compass_bridge.py`

The supplemental work explicitly denies paid execution and reuses existing authenticated/evidence-bound workflow.

## Integration additions

The candidate changes extend the frozen surface through operator recovery, UUID evidence lineage, pricing imports, evidence comparison, Cloudflare preparation, resident lifecycle projection and explicit Active Load custody. The exact changed-file inventory is generated from the frozen Git base and recorded as SHA-256 hashes of staged Git blob bytes in `INTEGRATION_RELEASE_MANIFEST.json`.

## Authorization and data boundaries

- User identity: Supabase Auth, plus table-specific role checks.
- Operator authority: `operators` membership; Marketplace and recovery mutations remain Operator-gated.
- Driver authority: verified `drivers.verification_status` plus assigned job and active designated pilot authorization.
- Resident authority: signed-in user plus resident ownership and collection version checks.
- RLS: canonical staging relations and RPCs retain role-scoped reads/writes. Legacy public Manifest and dispatch browser-write paths remain outside the candidate.
- Pagination: multi-row map/evidence and batch paths currently use bounded in-list queries or RPC/REST limits. No unbounded public catalog or evidence listing is added.
- Evidence integrity: capture IDs, object paths, SHA-256 bytes, capture angles and GPS metadata are validated. Repeated evidence with different bytes is denied.
- Signed evidence URLs: previews use short-lived signed URLs in the 300-second range; no evidence is made public.
- Nonpayable guard: payment routes, payouts, checkout and settlement routes return 403 or remain disabled. Pilot settlement is `payment_mode=nonpayable`, `payable=false`, `actual_funds_transferred_usd=0`.

## Active Load custody implementation

The additive `20261211090000_driver_active_load_custody.sql` migration establishes the missing custody relation:

1. Successful service-only pickup verification atomically binds an Active Load to the assigned Driver, job, scan, locked collection, staging verification and item-wise pickup comparison.
2. Each load item links to the original collection item and immutable material snapshot; per-item pickup evidence IDs and the verified comparison are retained.
3. Drivers can read only their own load; authenticated users cannot write load, item, evidence, event or Intake-material rows. Operator views are bearer-authenticated and Operator-gated.
4. `receive_driver_active_load` transfers the exact item rows into `intake_materials`, links the Intake and existing Passport, records operator/destination/receipt reference/weights in an append-only event, and is idempotent by key.
5. The old direct `complete_pilot_job_custody` service RPC is revoked. The replacement transition retains `payment_mode=nonpayable`, `payable=false`, zero allocations and zero actual funds transferred.
6. Job status, Intake, Passport or UI labels are not used to infer Active Load membership; the relation and item rows are authoritative.
7. Local PGlite verifies verified pickup → Active Load → Intake receipt, duplicate replay, Driver isolation, material history and nonpayable constraints. No hosted migration or physical hosted custody operation has been run.

## Business Index Batch 03

Preserve Batch 03 as an unresolved recovery item. Do not recreate missing rows, photos, valuations or source records. The manifest identifies it only as unresolved; no fallback/demo data is substituted.

## Unresolved items

- Buyer source permissions for Boardsort and CMC, Rockaway and other publishers.
- Host account entitlement and exact public Worker/Access routing.
- A hosted provider synthetic and physical acceptance run.
- Hosted execution and compatibility verification of the Active Load custody migration; no hosted SQL was run.
- A physical receiving/scale acceptance; operator-entered receipt details are explicitly not independently verified.
- Missing upstream Morrow, EVE and Business Index data/ownership details.
- Staging SQL activation and any hosted Worker deployment remain separately authorized.

## Incremental custody checkpoint boundary

```text
Preserve original checkpoint 5ff3186ee957795a2bd6e022cf3b489db3339e27.
Commit the Active Load/Intake custody implementation separately after local tests.
Keep Business Index, Commercial Services, Morrow and EVE unchanged.
No release authorization is granted for:
- live Supabase schema or data mutation;
- production or Preview deployment;
- buyer or publisher scraping;
- paid inference or AI execution;
- payment, checkout, payout or settlement;
- branch push or merge;
- schedule activation;
- recreation of Business Index Batch 03;
- yard receiving, marketplace operations or downstream settlement.
```

## Reproduction

```powershell
Set-Location 'C:\Users\rdg83\.codex\worktrees\watchtower-commodity-intel-review'
npm test
python -B -m unittest discover -s tests -p test_compass_bridge.py
node scripts/test-resident-lifecycle-db-offline.cjs
```
