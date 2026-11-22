# Next Actions — 2026-11-22

## A — Gate Repair first-payment proof (recommended)

1. Read-only verify hosted D1 migration `0002`, staff authorization, Gate environment-name presence, and the enabled Stripe webhook destination/configuration. Do not reveal values.
2. Fix the missing `/api/change-orders/accept` route or explicitly disable change-order payment UI; base-quote validation can proceed independently.
3. Resolve the lint error in `app/status/status-view.tsx` and rerun build, lint, and isolated tests.
4. Run an isolated end-to-end base-quote flow with synthetic customer data and a Stripe sandbox. Verify webhook replay, failed/expired checkout, capacity release, and paid commitment creation.
5. Only after proof, prepare a bounded real quote with the conditional 72-hour start language and explicit manual scheduling owner.

## B — Submittal paid-fulfillment hardening

1. Add a signed Checkout webhook that creates an idempotent durable fulfillment job.
2. Replace metadata-only claiming with an atomic server-side claim/lease and retry state.
3. Persist the generated report, delivery status, source references, and failure reason without storing unnecessary document content.
4. Obtain founder approval for the duplicate-attribution rule, then align `server/earn-rule.js` and its tests.
5. Verify $9 and $49 flows separately in sandbox; keep source-cited review scope distinct from automatic screening.

## C — Deployment and environment containment

1. Remove production Supabase defaults from `api/compass.py` and marketplace/server paths; require explicit environment selection.
2. Reconcile `package.json`, `vercel.json`, and `.vercelignore` manually from the three remote-only commits.
3. Resolve the 12-versus-13 function packaging test expectation.
4. Deploy preview only after explicit authorization, then verify browser → API → data → response before considering production.

## Decision gates

- **APPROVAL REQUIRED:** Any D1/Supabase schema mutation, financial logic change, preview deployment, environment-variable change, Git commit/push/merge, or production action.
- **NO APPROVAL NEEDED:** Additional read-only inspection, focused local tests, and local code review.
