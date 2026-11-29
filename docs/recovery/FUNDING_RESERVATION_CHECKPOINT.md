# Task 003 ? Recovery funding authority and routing

## Verified reconciliation (2026-11-29)
Live Watchtower Stripe balance was -5 USD cents available and zero pending; eligible acquisition funding is zero. This is a point-in-time read, not a durable funding authorization. Sandbox and live accounts are separate. No money movement was performed.

The canonical staged collection links to scans.id; material_events routes to OPERATOR_REVIEW; the private estimate generates 30% Resident and 10% Driver shares, with the remainder assigned to Watchtower before costs. The Resident minimum is $40. The existing before-update publication trigger blocks opening a canonical collection bounty; the existing after-update trigger creates its job only on opening. Neither trigger is changed.

## Local candidate
FUNDING_RESERVATION_CANDIDATE.sql is intentionally outside executable migrations. It has a singleton reconciled budget, serialized budget access, unique collection and scan reservations, authenticated Operator validation, latest approved staged review, private estimate-derived obligations, cost evidence, freshness and replay checks. No application role may execute the reservation command or write either table. A reservation is not a payment or authorization to route.

The offline PostgreSQL fixture exercises missing/expired funding, insufficient funds, non-Operator access, correct allocation, duplicate/conflicting retry, and unchanged scan/routing state. It is not full hosted schema acceptance or independent-session concurrency proof.

## Activation gates (not completed)
1. Establish a server-owned, audited live USD funding reconciliation and cost authority, including external obligations, payout/refund/dispute risk and balance changes. No browser-supplied balance or arbitrary cost override.
2. Validate current approved item valuations, handling, actual stored staging evidence, latest review, and canonical scan identity before reserving. Recheck all at publication; invalidate stale approval or funding. Add a database-enforced accounting update on the singleton budget row to force write conflicts at higher isolation levels; test independent sessions, retries, and budget refresh races.
3. Define reservation release/expiry, cancellation, reconciliation and settlement events without freeing committed obligations prematurely. Bind the existing job to the reservation via scan identity and verify single active job. Do not create a second bounty root.
4. Rehearse in isolated staging with synthetic funding and verify transaction rollback across reservation, routing, pickup evidence, bounty opening, and job creation. Keep driver eligibility and existing evidence checks intact.
5. Obtain founder approval and actual reconciled liquidity before changing the fail-closed publication trigger. No payout until verified receiving weight and buyer quotation.

## Decision
Local reconciliation and disabled reservation prototype complete. Hosted activation is blocked, not certified. Task 004 can be investigated read-only without lifting the gate.
