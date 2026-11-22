# Architecture Inventory — 2026-11-22

Status labels: **VERIFIED** = inspected or tested now; **DOCUMENTED** = established repository decision; **UNVERIFIED** = requires environment or operational proof; **PROPOSED** = future work only.

## Canonical lifecycle

**DOCUMENTED:** Watchtower owns one canonical material lifecycle:

```text
scan_collections
→ scan_collection_items
→ scans
→ jobs
→ intakes
→ passports/manifests
→ marketplace/settlement
```

Production Slice 1 ends at `PICKUP_VERIFIED → Active Load`. Collection, bounty, and job remain distinct concepts. No new `bounties` root table is authorized.

## Resident and Driver

- **VERIFIED:** `api/resident.js` requires authenticated resident actions, explicit `acceptOffer === true`, evidence, and idempotent collection/pickup progression.
- **VERIFIED:** `api/driver.js` keeps Driver map-first, requires verified Driver privilege, signs private resident evidence, uploads independent Driver evidence, and calls `job_verify_pickup` before returning Active Load.
- **VERIFIED:** Driver API tests passed 3/3; scanner browser tests passed 8/8; Driver map browser test passed 1/1.
- **DOCUMENTED:** Yard, receiving, settlement, and payout behavior remain outside Slice 1.
- **VERIFIED:** Resident API tests passed 26/28. The two failures omit the newly required `acceptOffer` signal; source behavior is fail-closed, but the suite is not green.

## Gate Repair

- **VERIFIED:** Nested repository `sites/gate-repair` is clean at `eac0480001ec3db605cb8c557543275a2cfac2b2`.
- **VERIFIED:** Intake uses real form validation, D1 persistence, private R2 photo storage, access tokens, triage, notifications, and optional photo analysis.
- **VERIFIED:** Quote acceptance and Checkout are server-authoritative. `app/api/checkout/route.ts` verifies accepted scope, reserves checkout/capacity, derives amount from stored data, and uses Stripe idempotency.
- **VERIFIED:** `app/api/webhooks/stripe/route.ts` verifies raw signed events, records event IDs, validates session/amount/currency/metadata, releases failed/expired reservations, and activates a work commitment only after successful payment.
- **VERIFIED:** The 72-hour promise is a conditional start-of-authorized-work commitment, not a permanent-completion guarantee (`lib/work-commitment.ts`).
- **VERIFIED:** Build succeeded and isolated unit tests passed 25/25.
- **VERIFIED:** Lint is not green: one React state-in-effect error and four warnings.
- **VERIFIED:** The status UI calls `/api/change-orders/accept`, but no matching route exists. Change-order acceptance is incomplete.
- **UNVERIFIED:** Hosted D1 migration state, real customer acceptance, scheduling, field fulfillment, and customer completion evidence.

## Submittal Intelligence

- **VERIFIED:** `apps/submittal-intelligence/server/offers.js` defines a $9 automatic screen and $49 AI-assisted review. No $42 or $500 offer exists in current source.
- **VERIFIED:** Checkout fails closed on payment-mode/key mismatch and analysis readiness; offer/price selection is server-authoritative.
- **VERIFIED:** Review retrieval checks the paid Checkout Session and uses a metadata claim, but fulfillment is not driven by a durable signed webhook ledger.
- **VERIFIED:** `api/webhook.js` handles refund attribution only; it does not create paid work or durable report delivery records.
- **VERIFIED:** Test suite result is 24/25. `tests/earn-rule.test.js` expects duplicate attribution to be idempotent, while `server/earn-rule.js` rejects duplicates with `DUPLICATE_PAYMENT_ATTRIBUTION`. This is unresolved financial semantics and was not changed.
- **VERIFIED:** The public root is reachable and `/api/config` reports live $9/$49 offers as ready. The historical `/pilot` route returns 404.
- **UNVERIFIED:** Successful paid fulfillment, durable delivery, Procore routing, and a completed customer transaction.

## Compass

- **VERIFIED:** `api/compass.py` is an authenticated operator assistant that reads canonical asset/job context and returns conservative disposition recommendations.
- **VERIFIED:** It does not execute the proposed `create_listing_from_job` tool. It can record a discovery hypothesis when configured.
- **VERIFIED:** Tests passed 5/5 using pinned dependencies.
- **RISK:** `api/compass.py` defaults `SUPABASE_URL` to the production project. Environment selection must fail closed before staging activation.
- **DOCUMENTED:** Compass supports operational decision quality; it is not customer acquisition or proof of demand.

## Marketplace and deployment packaging

- **VERIFIED:** Marketplace tests passed 13/14. The failing assertion expects 13 packaged JavaScript functions while current `.vercelignore` yields 12.
- **RISK:** Marketplace and some server helpers contain production Supabase defaults. They must not be activated in staging by accident.
- **VERIFIED:** Root production is older than the recovery preview. Local implementation, a READY preview, and production publication are separate states.
- **VERIFIED:** Root production deployment is reachable; the current recovery-branch previews are not production.
