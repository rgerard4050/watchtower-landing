# Scanner production readiness — living release register

Objective: A working production Scanner model, with real physical capture, evidence persistence, reliable classification, audited operator correction and defensible commercial decisions. Preserve canonical custody and financial guards. Do not declare readiness based on mock tests.

Updated: 2026-12-01. Source baseline 6bc5c53; production 12e7a2f; isolated QA 6fb9563. Current production marketing changes must survive consolidation.

## Verified results
- Standard regression: 211 passed, 2 hosted checks skipped.
- Additional desktop home/operations: 15 passed, 1 failed on outdated check_classification fixture.
- SCN-011: original recovery plan regression and new classification rejection/retry/history test passed after fixture and selector corrections; QA commit 6fb9563. No production application changes.
- Read-only Supabase catalog inspection: production eypovuxuddiqgncjdpkq lacks resident_collection_lock, scan_capture_analyses, material_events, operator classification/recovery RPCs and job_verify_pickup. authenticated has table-level INSERT/UPDATE grants on scans; actual RLS access not yet established. Staging mxfpeayghriqoctjzqlz has these dependencies and denies those grants.

## Release gates
- SCN-001 P0: map migration prerequisites and rehearse against isolated production-shaped schema; review grants/RLS and rollback. No live migration without explicit approval.
- SCN-002 P1: authenticated physical camera capture, recovery, multiple angles and saved evidence after reload.
- SCN-003 P1: free vision provider configuration, actual bounded live inference and diverse asset accuracy. No paid inference.
- SCN-004 P1: hosted operator correction and guarded valuation.
- SCN-005 P1: hosted private recovery-plan persistence.
- SCN-006 P0: funding authority and concurrency; leave publication guard closed.
- SCN-007 P1: verified pickup and yard receiving; synthetic fixtures only until funding authorized.
- SCN-008 P1: canonical intake/passport/manifest transitions; no settlement activation.
- SCN-009 P2: eBay production credentials absent at last inspection; verify separately.
- SCN-010 P1: preserve GA4, canonical metadata, homepage optimization, llms.txt, commercial offer and existing payments during consolidation.
- SCN-011: local regression fixture corrected; expanded suite still required before merge.

## Immediate next action
Inventory current protected preview and staging migration history against the exact release. Verify hosted config and anonymous fail-closed paths; then authenticated physical acceptance with founder. Prepare production migration plan separately, not blindly apply staging migrations. Record every test as local mocked, offline database, hosted read-only, hosted authenticated, or physical.

Existing docs: RESIDENT_RELEASE_PREFLIGHT.md, SCANNER_CONSOLIDATION.md, FUNDING_RESERVATION_CHECKPOINT.md, YARD_RECEIVING_CHECKPOINT.md. Original untracked RELEASE_TASKS.md is preserved in integration worktree. No duplicate bounty root, no paid inference, no settlement, no production changes without explicit approval.

## SCN-012 automatic valuation (2026-12-01)
- Existing staging inventory: 28 accepted; zero current approved valuation inputs, zero revaluation audits, zero catalog snapshots, zero import batches.
- Automatic capture offer resolution and corrected classification lookup implemented; 34 existing API tests plus one dedicated automatic offer fixture passed (45 USD resident / 150 USD gross). No live quotation or money movement.
- Outstanding: saved inventory automatic revaluation, durable valuation manifest, approved reference source access, verified quote and measurement supply, hosted acceptance. Production remains untouched.
