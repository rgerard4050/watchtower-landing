# R002 — Business billing recovery checkpoint

Status: locally validated recovery candidate; NOT approved for deployment.
Base: release/watchtower-unified @ 8c24565.
Recovered source: watchtower-release-audit-20261122 (original worktree unchanged).

## Completed
- Server-authenticated checkout; durable per-business reservation and server-generated Stripe idempotency key; independently repeated clicks cannot create independent reserved checkout sessions.
- Server-selected prices, canonical scope metadata, matching customer/subscription/attempt/plan evidence, raw-body Stripe signature verification.
- Atomic service-role database receipt and billing transition; failed transaction rolls back receipt for retry; stale/duplicate events and previous subscriptions cannot overwrite newer state.
- Verified current Stripe subscription and latest paid invoice before activation; unpaid/failed checkout and failed invoices do not activate privileges. Positive verified invoice.payment_succeeded can restore the previously reserved plan; changed price evidence requires reconciliation.
- Expired reservation fails closed until a matching signature-verified Stripe expiry or terminal subscription event. Unscoped legacy Checkout Sessions and one-time payments do not activate this subscription flow.
- Billing column guard prevents authenticated/anon direct entitlement writes while preserving ordinary supplier profile updates in the tested fixture.
- Existing Vercel deployment exclusions and public one-time commercial service offers are unchanged.

## Evidence
- 23/23 billing API tests; Stripe and database transport mocked, no live requests or charges.
- 78/78 combined billing, business inquiry, material intelligence tests.
- Actual PostgreSQL engine (PGlite 0.6.0, already cached, offline) passed disposable SQL fixture + candidate + transaction/role regression suite, including unauthorized writes/RPC/ledger access, plan mismatch rollback, reservation conflict/expiry, replay, ordering, cancellation, renewal and supplier preservation.
- Native PostgreSQL 17 installation missing share/postgres.bki; test runner automatically uses offline cached PGlite instead.
- Run: npm run test:business-billing
- Run: powershell -NoProfile -ExecutionPolicy Bypass -File scripts/test-billing-db.ps1

## Mandatory release gate
The tested SQL remains a review candidate outside executable migrations. Hosted staging and production schemas were not inspected or changed in this batch. Verify existing businesses table, column types, constraints, RLS/grants, customer/subscription uniqueness, and old receipt state before creating a migration. If staging lacks businesses, establish a compatible guarded staging-only base first; do not execute the historical draft as a production migration. Do not automatically migrate legacy subscriptions or enable public subscription checkout. Expired attempts without verified expiry and unscoped legacy purchases require reconciliation. Configure the correct scoped webhook event subscriptions (including invoice.payment_succeeded and checkout.session.expired) and complete a test-mode end-to-end run before any release approval.

This is the recovered business-subscription backend only, not a claim of live Stripe connectivity, production payment readiness, or completed fulfillment for independent products. No live Stripe settings, production deployments, databases, merchant account, credentials or payments changed.

## Next task
R002-STAGING: read-only verify staging business schema and existing merchant configuration; prepare an exact staging migration and isolated test-mode acceptance path. Preserve current public commercial offers and existing merchant account. Do not deploy or charge without founder approval.
