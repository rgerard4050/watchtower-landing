# Recovery release checkpoint — 2026-12-04

The candidate is in `C:\Users\rdg83\wt-pilot-staging` on `cutover/watchtower-slice-1-clean`, based on `80e9dd0645b689bb787dafa7a8c35f75bec2c422`. Candidate edits are in the worktree. The release boundary is `PICKUP_VERIFIED`; no later Active Load custody transition is established here.

## Files changed in this completion pass

- Scanner and API — `resident-scanner.js`, `scanner.html`, `api/scan.js`, `api/resident.js`.
- JavaScript regressions — `tests/canonical-scanner.spec.js`, `tests/scan-api.test.js`, `tests/resident-collection-api.test.js`, `tests/api-marketplace.test.js`.
- SQL and rollback — `supabase/migrations/20261202061100_resident_asset_lifecycle.sql`, `supabase/migrations/20261204090000_pilot_pickup_evidence_angle_uniqueness.sql`, `supabase/rollbacks/20261204090000_pilot_pickup_evidence_angle_uniqueness.rollback.sql`.
- SQL verification — `scripts/test-resident-lifecycle-db-offline.cjs`, `supabase/tests/resident_asset_lifecycle_test.sql`, `supabase/tests/resident_asset_lifecycle_rollback_test.sql`.
- Handoff — `docs/recovery/RECOVERY_RELEASE_CHECKPOINT.md`.

## Reproduce the local checks

Use the existing dependencies and Chromium installation. `npm test` covers the local JavaScript and browser acceptance suites. The browser suite uses emulated viewport, camera and API fixtures. Run the private Operator tests in the canonical Marketplace file separately because the pilot denies the public marketplace routes.

The aggregate exited zero with 219 passes and two hosted SEO skips. The final scanner changes passed a focused desktop, tablet and mobile run with 12 passes. The private Operator suite selection passed seven checks. The local PostgreSQL rehearsal passed all five checkpoints, including execution of both rollback files.

```powershell
node --test --test-isolation=none --test-name-pattern 'private recovery|quote intake|saved asset revaluation|review audit|classification correction|public catalog records' tests/api-marketplace.test.js
```

Run the SQL rehearsal with the cached, pinned PGlite package. The runner starts an in-memory PostgreSQL database, loads the checked-in Slice 1 bootstrap and selected migrations, and exercises the actual valuation, staging, pickup and custody functions, then the rollback files. The Auth and Storage fixtures represent platform metadata, so this test provides no evidence about hosted sessions, storage objects or a physical camera.

```powershell
Set-Location 'C:\Users\rdg83\wt-pilot-staging'
$recoveryEngine = Join-Path ([IO.Path]::GetTempPath()) 'watchtower-recovery-pg-20261204'
npm.cmd install --offline --ignore-scripts --no-audit --no-fund --no-package-lock --prefix $recoveryEngine @electric-sql/pglite@0.6.0
if ($LASTEXITCODE -ne 0) { throw 'The pinned local SQL test engine is unavailable.' }
$env:WATCHTOWER_PGLITE = Join-Path $recoveryEngine 'node_modules\@electric-sql\pglite'
node scripts/test-resident-lifecycle-db-offline.cjs
if ($LASTEXITCODE -ne 0) { throw 'Recovery database rehearsal failed.' }
```

## Staging approval boundary

After explicit approval, verify project `mxfpeayghriqoctjzqlz`, reconcile prerequisite migrations, and check for preexisting evidence duplicates or unsupported angle values. Apply the two reviewed files individually in this order.

1. `supabase/migrations/20261202061100_resident_asset_lifecycle.sql`
2. `supabase/migrations/20261204090000_pilot_pickup_evidence_angle_uniqueness.sql`

After separate Preview approval, build from the reviewed worktree against the exact staging project. Verify the protected deployment, enabled staging verification, the configured vision provider, and the denial of payment routes. Use the paired lifecycle rollback to restore the previous public projection. The pickup rollback revokes multi-angle verification, retains evidence and keeps the legacy verifier disabled. Reopening verification after that rollback requires an approved grant restoration.

## Physical acceptance on the protected Preview

1. Sign in privately with the designated staging Resident. Capture distinct physical views, confirm saving and reload the private collection. A discovery estimate never contributes to staging. Use a reviewed, evidence-bound quote and scale inputs to qualify at $40. Submit separate staging photos and confirm the same private locked collection after reload.
2. Have the authorized Operator review the lock. The regular staging flow stops at `OPERATOR_REVIEW`, with `fundingReady:false`. Before a Driver can claim, separately approve and prepare routing/publication for this one staging fixture and record a time-limited nonpayable pilot authorization bound to the lock’s verification attempt, resulting scan and designated Driver. The checkout has no Operator UI for issuing that authorization. Confirm a different Driver cannot see or claim the pilot job. The local rehearsal exercises this publication and claim using synthetic rows and the real database guards.
3. In Driver mode, claim, arrive and capture fresh wide and detail angles independently of Resident evidence. Verify the same job after reload and exactly two verified pickup evidence records. Treat `PICKUP_VERIFIED` as verified pickup only; do not infer an Active Load without authoritative later custody records. Confirm no intake, Passport, settlement row or money movement at this checkpoint. Record the protected Preview URL, non-secret record IDs, device/browser, observed results and any error code.

## Agent and evidence handoff repairs — 2026-12-05

The changes are local on `cutover/watchtower-slice-1-clean` at base `80e9dd0`. The prior scanner and SQL work remains in the same worktree. Current intent is to reconnect existing agents and separate provider availability from workflow eligibility.

| Handoff | Local repair | Remaining live dependency |
| --- | --- | --- |
| Operator job evidence to Compass | Passport-linked jobs can open the existing authenticated Compass endpoint. The existing specialist and learning agents work with a record-based recommendation by default. This mode returns a disposition and missing evidence from canonical facts. `COMPASS_REASONING_PROVIDER=anthropic` explicitly restores the existing model adapter. | Compass needs the verified-asset projection and a canonical Passport-linked record. A saved, unverified scan has no Compass context. |
| Resident staging and Driver pickup to comparison | Protected Preview comparison requires a selected provider and never defaults to Anthropic. `WATCHTOWER_EVIDENCE_VISION_PROVIDER=openrouter` uses the existing image adapter with original/staging/pickup labels, data collection denied, zero-retention routing, and the same comparison and custody gates. It uses `openrouter/free` or an explicitly configured `SCANNER_VISION_MODEL` ending in `:free`. | Confirm the account can serve a free zero-retention multi-image request using synthetic evidence before hosted physical acceptance. Existing Cloudflare single-photo identification cannot supply a cross-image custody comparison. |
| Secondary reviewer to inference | The existing worker requires explicit `WATCHTOWER_SECONDARY_REVIEW_PROVIDER` selection. The Gemini arm keeps its synthetic-capture and quota policy. | A live worker run requires the separately approved provider and permitted evidence. |
| Agent Hub surface to API | The catalog declares `execution_allowed: false` on this nonpayable artifact. Its page reads the catalog and no longer probes a blocked execution route on load. | Execution endpoints retain the existing pilot denial. |

Runtime files are `agent-api.html`, `api/agent-hub.js`, `operator-terminal.js`, `server/evidence-comparison.js`, `server/openrouter-vision.js`, `server/secondary-review-provider.js`, `watchtower/compass_agents.py`, and `watchtower/compass_runtime.py`. Regressions live in `tests/acquisition-verification.test.js`, `tests/agent-hub.test.js`, `tests/evidence-provider.test.js`, `tests/operations-smoke.spec.js`, and `tests/test_compass_bridge.py`.

The focused Node regression set passed 174 of 174 tests. The Compass bridge passed 8 of 8. Provider responses in the tests use fixtures. They do not establish hosted capability, model availability, or inference spend.

```powershell
node --test tests/evidence-provider.test.js tests/agent-hub.test.js tests/acquisition-verification.test.js tests/driver-api.test.js tests/commercial-intelligence.test.js tests/resident-collection-api.test.js tests/scan-api.test.js tests/slice-1-pilot.test.js tests/business-billing-api.test.js tests/business-inquiry.test.js
python -B -m unittest discover -s tests -p test_compass_bridge.py
```

After separate Preview approval, verify the selected provider on synthetic comparison inputs and open a Passport-linked Operator job with the verified-asset projection available. Buyer rates, documented quote authority, and physical Driver authorization remain separate dependencies. No deployment, environment change, SQL, or provider call was made for these repairs.

## Asset Recovery and Dispatch reconciliation — 2026-12-10

Work resumed in `C:\Users\rdg83\wt-pilot-staging` on `cutover/watchtower-slice-1-clean` at `80e9dd0645b689bb787dafa7a8c35f75bec2c422`. The worktree was already open in VS Code with the existing Recovery/scanner/provider changes. No branch switch, reset, stash, commit, deployment, hosted write, production action, or paid provider call occurred.

### Local repair

`api/marketplace.js` incorrectly treated `jobs.intake_id` as an integer while the checked-in schema and staging both define `intakes.id` and `jobs.intake_id` as UUIDs. Operator `job_evidence` therefore returned `intake:null` even after custody completion. The guard now validates a UUID and reuses the existing authenticated Operator/service-bound query. `tests/api-marketplace.test.js` now covers the UUID-linked Intake and existing numeric Passport identity.

### Read-only environment reconciliation

- Staging `mxfpeayghriqoctjzqlz` is `ACTIVE_HEALTHY` on PostgreSQL 17.11. Its ledger includes the nonpayable authorization, custody, designated-driver, multi-angle pickup and authorization-required migrations, plus the hosted lifecycle entries `20261205101333` and `20261205101359`.
- Staging contains the canonical Resident collection, scan, job, independent pickup evidence, Intake and Passport relations. `resident_collection_request_pickup_v1`, `claim_job`, `job_mark_en_route`, `job_mark_arrived`, `job_verify_pickup_multi`, and `complete_pilot_job_custody` are present. Multi-angle pickup and custody completion remain service-role-only; legacy Intake/Passport transition RPCs are not executable by application roles.
- The original project `eypovuxuddiqgncjdpkq` was inspected only for schema comparison. It has the older Manifest and `dispatch_runs` / `dispatch_stops` relations, but it lacks the staged nonpayable pilot, multi-angle pickup and `PICKUP_VERIFIED` contract. Its legacy dispatch tables include anonymous read policies and browser-side multi-table writes.
- Staging intentionally lacks `manifests`, `manifest_decisions`, `manifest_events`, `dispatch_runs`, and `dispatch_stops`. Replaying the original schema would create a second dispatch lifecycle beside canonical jobs, weaken the signed-in boundary, and exceed the Slice 1 `PICKUP_VERIFIED` release boundary. No competing migration was prepared.
- Staging aggregate readiness at inspection time: one Operator, two locked collections, zero verified Drivers, zero jobs, zero active nonpayable pilot authorizations, zero pickup-evidence rows, zero nonpayable settlement rows, and zero actual funds transferred.

### Verification

- `npm test`: 220 passed, 2 hosted SEO checks skipped, exit 0. This includes 75 scanner browser checks across desktop/tablet/mobile and 12 Driver map/camera checks across those viewports.
- Focused authenticated Operator recovery regression: 8 passed, exit 0.
- Local PostgreSQL lifecycle/custody/rollback rehearsal: 5 checkpoints passed, exit 0.
- Focused desktop Driver/Operator evidence browser checks: 3 passed, exit 0.

### Capability status

- Recovered and verified locally: Resident pickup request gate, verified-Driver claim/en-route/arrived transitions, independent multi-angle evidence, atomic pickup verification at `PICKUP_VERIFIED`, Operator evidence review, and post-custody Intake/Passport projection. The local flow does not establish an Active Load.
- Present but separately gated: service-role custody completion creates one Intake, one Passport and a nonpayable audit settlement only after verified pickup. It is not part of Slice 1 hosted acceptance.
- Preserved reference-only: legacy Manifest approval and dispatch run/stop clients. They are redirected away by the cutover deployment configuration and cannot run against staging because their relations are absent. They must be reconciled to canonical jobs and server-authorized custody in a later approved slice, not restored as parallel browser-write workflow.

### Exact hosted acceptance gate

Separate authorization is required to deploy the reviewed Preview and prepare one nonpayable fixture. The fixture must use one existing locked collection, the existing Operator, and a distinct signed-in Resident plus a verified Driver; create a short-lived service-bound `pilot_authorizations` record, publish exactly one PENDING job, and preserve zero payable capability. Then execute Resident request -> Driver claim -> en route -> arrived -> fresh wide/detail evidence -> `PICKUP_VERIFIED`; do not infer Active Load. Assert no Intake, Passport, settlement, manifest, payment or fund movement was created. No staging schema migration is required for this acceptance path.
