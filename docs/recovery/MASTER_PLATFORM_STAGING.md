# Master platform staging checkpoint

This checkpoint covers the changes based on `71318dd` in `integration/resident-pilot-commercial-foundation`. The supplied assignment ends within section 22. This deployment is for protected staging validation.

- Preview `dpl_7KH3TQeEacZ7EBZQAs6xiYuqFUoB` at `https://watchtower-landing-172ghctx9-gerard-2859s-projects.vercel.app`.
- Vercel reports `READY`, target `preview`, with nine functions. The package selects staging `mxfpeayghriqoctjzqlz` and excludes the production Supabase reference from runtime source.
- Manifest SHA-256 `7935396d9525ba12aa4281da945713e35b1ef50fd27341b22d3e7c3bc2be0cdc`.
- Protected access returned HTTP 200 for Scanner, Resident Dashboard, Operator Terminal, and Command Center, including the `/operations` alias. Anonymous checks returned HTTP 302 and `noindex`. The collection API returned HTTP 401 without Resident authentication. The payout path returned HTTP 503.

## Implemented

| Area | Staging behavior |
| --- | --- |
| Asset Scanner | Requests a 1920 × 1080 camera stream where the device supports it, normalizes photos to JPEG, and analyzes automatically. Upload, retry, an additional view of the same asset, and a Resident identification hint are supported. Anthropic receives an object-first structured request. The response validates the object, evidence needs, condition, recovery pathways, and material-handling signals. |
| Financial valuation | AI-generated dollar estimates were removed. The server rejects captures without an approved valuation before upload or financial mutation. The staging add-item RPC currently requires a positive valuation, so new unvalued captures remain session-local. The existing buyer-rate validator and recovery calculator remain available for a verified buyer quote and measured weight. The model request supplies neither. |
| Resident dashboard | Active estimates and locked estimates use owner-scoped collection history. Missing values remain visible as unavailable. Historical WTWR is secondary. Verified USD earnings, balances, payouts, and transactions display unavailable. |
| Operator review | The Terminal checks Operator identity on the server, uses a shared browser auth client, and reads locked collections, their database estimates, signed item and final photos, routing history, and canonical jobs. Funding is shown as unverified. Review decisions require an audited command and are disabled. |
| Command Center | `/operations` routes to the Command Center. Unavailable sources render as unavailable. The active jobs path uses the canonical jobs table. Historical intake, dispatch, and related paths lead to readiness information. |
| Navigation and analytics | Public Home stays public for signed-in users, with a dashboard link and explicit return targets. Workspace headers identify the primary screens. Direct GA4 uses `G-RMDV3RMXV9` on eligible canonical public pages. Preview and private workspaces skip collection. |

## Staging catalog and release dependencies

- Catalog inspection confirmed that `manifests`, `dispatch_runs`, `dispatch_stops`, `intake_events`, `vw_inventory_summary`, `vw_alert_queue`, `vw_marketplace_operator_intel`, `vw_marketplace_buyer_activity`, `vw_marketplace_public`, `vw_job_exceptions`, and `vw_job_dashboard` are absent. `intakes` exists with RLS enabled, no policies, and no authenticated `SELECT` grant. These observations distinguish absent relations and permissions from API cache failures.
- Existing migration candidates include the manifest identity and relationship repairs `20260718090000` and `20260718090200`, Command Center views `20260720180000`, job views `20260728140000`, and Marketplace intelligence views `20260728150000`. Reconcile their dependencies against a production-shaped database before activation.
- The staging catalog contains a locked collection matching the supplied 16-item, $41.25 example. Review placement was checked from the catalog and with local Operator fixtures. Validate the same record in an authenticated browser before approving release.
- Existing financial pieces include `residents.wallet_id` and `wtwr_balance`, the private 30/10/60 collection estimate snapshot, legacy WTWR redemption migrations, Marketplace settlement migrations, and the Stripe checkout, Connect, payout, and webhook handlers. Staging lacks an authoritative USD Resident ledger. The Preview package gates the legacy agent and financial API paths.
- Staging also has `asset_value_intakes` and `asset_value_attachments`. The intake table has Stripe checkout, paid state, and a separate upload token. Its attachment rows reference that intake ID. Keep this existing workflow separate from Resident collection evidence.
- Remaining requirements include durable unvalued capture and supplemental evidence, persisted parent/component relationships, approved buyer rates and market comps, audited Operator decisions and locked-inventory exceptions, reconciled manifests and intake/dispatch permissions, and company liquidity before bounty publication. Production schema compatibility and deployment remain gated.

## Validation boundary

The API and commercial suites passed 103 checks. The focused browser suite passed 22 desktop checks and four mobile checks. These suites use fixtures. A real Resident needs to verify identification with ordinary physical objects, supplemental evidence, and historical photos. A real Operator needs to verify queue access and signed evidence. Production GA4 event delivery requires the canonical release. Production, staging schema, and actual money movement remain unchanged by this checkpoint.
