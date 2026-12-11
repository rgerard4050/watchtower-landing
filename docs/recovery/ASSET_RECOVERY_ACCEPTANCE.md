# Asset recovery acceptance

## Staging migrations and rollback

Staging project `mxfpeayghriqoctjzqlz`. Apply reviewed migrations individually after staging SQL approval. The Scanner and Operator Terminal remain usable while the new writes are unavailable.

| Order | Migration | Activation and rollback check |
| --- | --- | --- |
| 1 | `20261127045818_resident_unvalued_assets` | Requires canonical scanner release `20261125115814` and history `20261126201801`. Save an unvalued asset with two private views and reload. Matching rollback blocks new unvalued saves and retains inventory and photos. |
| 2 | `20261127050629_operator_collection_review_audit` | Requires locked collections, Operator membership and private collection evidence. Record a review and replay the same request ID. Matching rollback revokes audit writes and retains decisions. |
| Independent | `20261127010000_commercial_material_inquiries` | Confirm business form availability, save one agreed test inquiry, retry once and confirm one private row. Matching rollback revokes API access and retains inquiries. Email remains available. |

After SQL activation, verify the Supabase project identity and refresh the protected Preview. Verify four conditions with authorized staging accounts.

1. A rejected capture offers correction and a second view. A new recoverable item saves with valuation unavailable. Refresh and compare item count, both photos and ownership. Retry with the same submission and confirm one asset. Use a new capture ID with an identical photo and confirm rejection. Test a simultaneous second tab and an expired session.
2. An unvalued collection has no $40 qualification. A qualifying priced collection locks privately with a separate final photo. Repeat the lock request, start a new collection and inspect the locked record. Authorize approved pricing evidence separately before creating a new qualifying live collection.
3. The 16-item test record retains its existing estimates and final photo. Check the Operator's independent review and its audit entry. Approval leaves publication and funding unchanged.
4. Verify inquiry persistence and the fallback independently of Resident, Driver, Stripe and marketplace flows.

## Real-photo benchmark

Use 20 distinct, personally photographed or authorized assets, with labels recorded before analysis. Use at least three repeat captures from different angles and five negative controls. Omit names, addresses, logins and private screen contents. Use the protected Scanner without saving benchmark images to inventory. Capture a second view for the laptop, screwdriver and circuit board.

| Set | Representative objects |
| --- | --- |
| Tools and equipment | Flathead screwdriver, adjustable wrench, claw hammer, cordless drill, bench vise |
| Complete electronics | Laptop, desktop tower, network router, external monitor, UPS |
| Parts | Circuit board, laptop AC adapter, desktop power supply, RAM module, small electric motor |
| Materials and larger goods | Copper wire, aluminum extrusion, steel pipe, bicycle, disassembled shelving |
| Negative controls | Blank wall, document, screenshot, empty shelf, unrelated scene |

For each run record expected object and observed features, returned name and confidence, reject/error code, recovery recommendation and reason, requested extra evidence, model ID, provider latency and token counts from `analysis_metrics`. Grade the pathway and reasoning before inspecting cost. Report correct identification over 20 positives, false rejections and false acceptance separately, wrong identifications by confidence, recommendation pass rate, median and p95 latency, and total estimated cost using the exact model and applicable token rates. Include cold and warm runs, and keep known labels and hints out of the baseline request. Use authorized real photographs and account access before reporting results. [Anthropic model pricing](https://platform.claude.com/docs/en/about-claude/pricing)

## Release dependencies

- The existing catalog and material policy guide handling. The buyer-rate validator and recovery calculator require verified buyer rates, measured weight and operating costs. A staging rate source and completed-sale comp provider are unverified. Enabled staging code leaves AI valuations null.
- The existing USD estimate snapshot is private and database-generated. Keep legacy `residents.wallet_id` and `wtwr_balance`, the marketplace transaction source, and Stripe history separate from actual USD obligations. Staging has no company liquidity or reservation ledger. Keep the existing publication guard. Before funded publication, bind a reservation to the existing scan/job and verify that concurrent reservations cannot exceed reconciled funds. Verified pickup stops at `PICKUP_VERIFIED`; it does not establish an Active Load. Yard evidence, verified receiving weight, settlement and payout require their own authorization and accounting reconciliation.
- Driver claim and pickup use canonical jobs. Before accepting live funded jobs, verify vehicle/material eligibility, enforce three active claims atomically, verify the pickup timer and access to precise locations, and establish independent Operator verification. Keep legacy manifest dispatch independent.
- Reconcile manifests before legacy dispatch, then intake/custody before inventory or Passport joins. Trace `operations/migrations/001_operations_schema.sql` through `004_dispatch_stops.sql` and the manifest identity repairs. The Command Center, job and marketplace views depend on their actual source records. For intake and custody data, establish role-scoped reads and idempotent writes before enabling UI that implies availability. Use existing Passport and marketplace settlement identities in any later reconciliation.
- Production requires an isolated rehearsal of the canonical scanner prerequisites and browser grant revocations listed in [Resident release preflight](RESIDENT_RELEASE_PREFLIGHT.md), then scanner release, collection history and the approved additive migrations. Rehearse the app and SQL rollback against populated records. Confirm all production API contracts, live SEO and crawler retrieval, and an authenticated real-camera acceptance pass before requesting production release.
