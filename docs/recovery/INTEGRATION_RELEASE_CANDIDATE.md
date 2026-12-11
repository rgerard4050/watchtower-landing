# Watchtower integration release candidate

Date: 2026-12-10
Worktree: `C:\Users\rdg83\.codex\worktrees\watchtower-commodity-intel-review`
Branch: `codex/watchtower-commodity-intel-review`
Frozen Recovery base: `80e9dd0645b689bb787dafa7a8c35f75bec2c422`
Manifest: `docs/recovery/INTEGRATION_RELEASE_MANIFEST.json`

## Candidate boundary

This candidate preserves the frozen Recovery/Slice 1 projection and adds the integration changes currently present in the worktree. It makes no production deployment, staging SQL mutation, provider call, scraping run, payment, paid inference or schedule activation.

The frozen candidate stops at `PICKUP_VERIFIED`. `PICKUP_VERIFIED` is independent multi-angle pickup evidence, not an Active Load. A later custody authority must create Intake and Passport/custody facts before any Active Load, yard receiving or settlement claim.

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

The current worktree changes extend the frozen surface through operator recovery, UUID evidence lineage, pricing imports, evidence comparison, Cloudflare preparation, and resident lifecycle projection. The exact changed-file inventory is generated from `git status --porcelain=v1` and recorded by SHA256 in `INTEGRATION_RELEASE_MANIFEST.json`.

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

## Active Load custody decision

Existing authority is sufficient to establish `PICKUP_VERIFIED`, but not an Active Load:

1. `PICKUP_VERIFIED` requires the designated Driver, two independent wide/detail captures, hash/path/angle validation and a matching staged collection.
2. `PICKUP_VERIFIED` does not create or imply Intake, Passport, manifest or settlement.
3. The separate service-role `complete_pilot_job_custody` function requires `PICKUP_VERIFIED`, pilot authorization and designated Driver match, then may create Intake/Passport and a nonpayable audit settlement.
4. This integration still does not invoke that service-role function in local or hosted acceptance.
5. Active Load remains unresolved until a separately authorized custody transfer record, measured custody facts and authoritative handoff contract exist.

## Business Index Batch 03

Preserve Batch 03 as an unresolved recovery item. Do not recreate missing rows, photos, valuations or source records. The manifest identifies it only as unresolved; no fallback/demo data is substituted.

## Unresolved items

- Buyer source permissions for Boardsort and CMC, Rockaway and other publishers.
- Host account entitlement and exact public Worker/Access routing.
- A hosted provider synthetic and physical acceptance run.
- A separate authoritative Active Load custody contract and migration.
- Missing upstream Morrow, EVE and Business Index data/ownership details.
- Staging SQL activation and hosted Preview deployment remain separately authorized.

## Consolidated release authorization request

Approve only the following local integration candidate, with no production or hosted mutation:

```text
Approve the release-preparation candidate on codex/watchtower-commodity-intel-review:
- preserve the frozen 80e9dd0 Recovery candidate and approved supplemental files;
- retain the PICKUP_VERIFIED-only custody boundary;
- prepare, but do not deploy, the protected Cloudflare Worker workspace;
- allow only local Miniflare and synthetic hosted-acceptance planning.

No release authorization is requested for:
- live Supabase schema or data mutation;
- production or Preview deployment;
- buyer or publisher scraping;
- paid inference or AI execution;
- payment, checkout, payout or settlement;
- Git commit, branch push or merge;
- schedule activation;
- recreation of Business Index Batch 03;
- an Active Load, yard, receiving or downstream settlement slice.
```

## Reproduction

```powershell
Set-Location 'C:\Users\rdg83\.codex\worktrees\watchtower-commodity-intel-review'
npm test
python -B -m unittest discover -s tests -p test_compass_bridge.py
node scripts/test-resident-lifecycle-db-offline.cjs
```
