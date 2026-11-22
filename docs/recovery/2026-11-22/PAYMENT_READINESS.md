# Payment Readiness — 2026-11-22

## Readiness matrix

| Offer | Price authority | Signed webhook | Durable payment event | Durable fulfillment | Live evidence | Readiness |
|---|---|---|---|---|---|---|
| Gate Repair deposit | Stored quote/change order | Yes | Yes, `stripe_events` and `checkout_sessions` | Partial: paid work commitment, manual scheduling | Enabled live webhook; no successful session observed | **CONDITIONAL / NOT YET SELL-READY** |
| Delay Brief | Server $750 | Yes | Lead paid state | Manual delivery only | Hosted page reachable; backend mode unverified | **UNVERIFIED** |
| Submittal automatic | Server $9 | No fulfillment webhook | Attribution ledger only | Browser-return AI run; no durable report | Public config says live/ready; no paid success observed | **NOT READY** |
| Submittal review | Server $49 | No fulfillment webhook | Attribution ledger only | Browser-return AI run; no durable report | Product exists; no paid success observed | **NOT READY** |
| Root subscriptions | Server price IDs | Yes, business webhook | Billing state, no event-ID ledger found | Entitlement/service proof incomplete | Production deployment is older than recovery work | **NOT READY FOR EXPANSION** |

## Gate Repair controls

- **VERIFIED:** `sites/gate-repair/app/api/checkout/route.ts` requires same-origin requests, live key/mode agreement, accepted scope, stored authoritative amount, capacity reservation, and idempotent Checkout creation.
- **VERIFIED:** `sites/gate-repair/app/api/webhooks/stripe/route.ts` verifies raw signature and validates live mode, session, currency, amount, metadata, and stored reservation before marking paid.
- **VERIFIED:** Live Stripe endpoint `https://gate-repair-ocala.gerard760637.chatgpt.site/api/webhooks/stripe` is enabled for the four expected Checkout event types. A duplicate endpoint is disabled.
- **UNVERIFIED:** Hosted D1 tables/columns from migration `0002`, secret-to-endpoint match, staff authorization, and a full sandbox/live controlled positive path.
- **RISK:** Change-order acceptance endpoint is missing; keep first validation to a base quote/deposit.

## Submittal controls

- **VERIFIED:** `server/stripe-payments.js` checks payment mode/key consistency, creates Checkout from server-owned offers, retrieves paid sessions, and applies a metadata claim.
- **RISK:** Updating Checkout metadata is not an atomic durable fulfillment lock. Two browser returns or retries can race.
- **RISK:** `api/webhook.js` does not turn a successful Checkout event into a durable fulfillment job.
- **RISK:** Report output and customer delivery are not durably recorded.
- **BLOCKER:** Decide duplicate-payment attribution semantics before changing `recordPaidCorrection`; financial logic changes require explicit founder approval.

## Stripe account evidence

- **VERIFIED:** One connected live account was inspected read-only.
- **VERIFIED:** Two recent live Checkout Sessions were expired/unpaid: a $75 website repair and a $9 Asset Value intake.
- **VERIFIED:** The catalog contains multiple active products/prices, including a $49 Submittal Pre-Flight. Product existence is not revenue or fulfillment proof.
- **VERIFIED:** No charge, refund, payout, subscription mutation, webhook mutation, or test transaction was initiated.

## Required positive-path proof

Before declaring an offer payment-ready, verify in an isolated environment:

1. Checkout creation from an accepted server-side scope.
2. Signed success webhook received exactly once and safe under replay.
3. Durable paid-work record created with the correct offer, amount, customer, and source object.
4. Customer fulfillment generated and delivered or queued with an auditable owner.
5. Failure, expiry, refund, and retry paths release capacity or reverse attribution correctly.
6. No production data or funds are used during validation unless separately approved.
