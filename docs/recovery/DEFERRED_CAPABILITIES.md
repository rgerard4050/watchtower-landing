# Deferred capabilities

The Resident pilot is the integration baseline. The source checkout at
`C:\Users\rdg83\watchtower-landing` on `feature/scanner-commercial-intelligence`
retains the work below. Source paths refer to that checkout. Uncommitted source
files remain there for a later scoped review.

| Capability | Preserved source | Release dependency |
| --- | --- | --- |
| Commercial Delay Brief lead intake and checkout | `api/delay-brief-{lead,status,webhook}.js`, `tests/delay-brief-api.test.js`, `sites/watchtower-delay-brief/`, `supabase/migrations/20261108070813_commercial_leads.sql` | Validate the independent intake, payment webhook and fulfillment rollout, including the target database and migration scope. |
| Marketplace operator bearer header | Local changes to `api/marketplace.js`, `operations/marketplace.html`, and `tests/api-marketplace.test.js` | Review legacy clients and operator access together. The pilot retains its tested marketplace dispatcher and rewrites. |
| Payouts and private-offer backfill drafts | `supabase/migrations/20260806120000_bounty_payouts_core.sql`, `supabase/migrations/20261111230000_rosetta_private_collection_offers.sql`, and the existing payment API source | Requires a separately approved company liquidity reservation and verified yard intake boundary. Preserve historical financial records and XP. |

Gate Repair retains its nested repository. Submittals and Morrow remain separate
from the Resident release. Migration `0007` remains outside the Resident scope.

The imported commercial calculator is advisory. The collection database owns
the 30/10/60 estimate, the $40 estimated Resident minimum, and publication
eligibility. A calculator result cannot authorize a payout or reserve liquidity.

## Resident history dependency

Supabase staging already records `20261126201801_resident_collection_history`.
The tracked file matches the staging ledger. It depends on the scanner release
migration's private offers and evidence-based gross projection. A clean
installation needs the canonical Slice 1 schema, then the scanner release,
then history. If reverting the scanner release, withdraw the history RPC first
so it cannot call the removed projection helpers.
