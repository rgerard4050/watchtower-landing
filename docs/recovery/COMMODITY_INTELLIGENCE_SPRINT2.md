# Commodity intelligence sprint 2 — isolated feature proposal

## Evidence lanes

Use the existing operator valuation resource (`POST /api/marketplace?resource=valuation`) and private `buyer_rate_import_batches` ledger. The new actions are `preview_commodity_evidence_import` and `record_commodity_evidence_import`. Send a batch with exactly `source_type`, `source_reference`, `authorization_reference`, and `rows`. Preview returns a deterministic fingerprint; record requires the same fingerprint and authenticated operator identity. Rows have strict, source-specific allowlists. The API is disabled by default and additionally rejects production and non-staging configuration. The SQL migration extends the existing ledger and applies cross-lane constraints; it has not been applied to a connected database.

| Lane | Stored meaning | Never interpreted as |
| --- | --- | --- |
| county_contract_formula | Written percentage/index basis/transport terms and source locator; no price | Realized payment or purchasing quote |
| closed_surplus_auction | Documented sold lot value, platform, closure, explicit hammer or total price basis | Scrap dollars per pound, unsold/high bid, or purchasing quote |
| voluntary_buyer_quote | Authorized dated rate sheet, explicit USD/lb, quote validity and weight range; facility and grade review | Realized settlement or active rate |
| user_scale_ticket | Sprint 1 private historical observations, independent corroboration required for benchmark | A current acquisition quote |

Every new adapter outputs inactive, unverified records, with benchmark and acquisition authorization false. Source and permission references are required; an operator must actually authenticate the source/authorization before recording. These strings are not automatic proof of licensing, authenticity, sale completion, or supplier consent. There is no automatic auction access, scraping, rate activation, payout, index publication, or AI forecasting. Unknown material IDs and unresolved grade/facility mappings are not guessed. Quoted date and validity windows are preserved even for expired quotes.

## Source-backed contract inputs

`evidence/county-contract-formulas.json` contains only documented terms from the official procurement PDFs, not local prices or verified payouts. Marion 25B-048 pricing table: 50.15% reference index, 10 percentage-point vendor hauling reduction, 40.15% resulting percentage. The table says ton, but the ton convention is not explicit in that row; retain an unresolved unit. Lake 24-913 PDF page 5: options A/B/C state 58.1429% / 68.1429% / 48.1429%; the displayed A/B bid dollars do not agree with those stated percentages. Both conflict rows require source clarification; neither is resolved by choosing the more lucrative number. The gross-ton basis follows the bid's GT reference. Verify amendments and current applicability independently before relying on the contracts in any operational decision. No underlying proprietary price-index values were imported.

No auction sold records or buyer quotes were supplied with documented provenance/authorization. Do not seed operational data from the test fixtures.

## Facility crosswalk

Reuse `ticket_facility_links` and `ticket_resolve_facility` from sprint 1. Operators provision a reviewed canonical Sentinel Business Index `place-…` link, approval reference, source group, precise city/ZIP, and approved buyer-specific grade mappings. The shared JS module requires a unique exact name or approved alias and compatible city/ZIP/state; no fuzzy fallback or generated IDs. The recording RPC independently re-resolves facility and grade. An unresolved facility stays `unverified_facility` with null yard ID. No real approved facility rows were available in the isolated clone, so no actual mapping records are asserted.

## Recovery safeguards

The existing material catalog and policy remain authoritative. The live buyer-rate validator and manual operator quote construction reject explicit historical/evidence provenance, including attempts to overlay active flags. The existing quote import path rejects evidence-discriminator-bearing rows. Existing live economics, verified operator, quote validity, exact trade grade, weight, hazard, specialist, profitability and no-offer rules remain in place. This does not authenticate evidence if someone removes its provenance or creates an entirely new false quote; independent confirmation remains essential.

## Verification and deployment boundary

Run `npm run test:rc1`, `npm run test:ticket-ingestion`, `npm run test:commodity-evidence`, `npm run test:commercial-intelligence`. Test numbers and images are test-only, not market observations. Database tests execute SQL in isolated PGlite, with exact dependent table/guard/RPC definitions from the old migration; they do not establish hosted schema compatibility or real data availability. The HTTP test mocks auth and RPC transport. Real Vision OCR, actual buyer settlements, live Business Index crosswalk population, auction permissions/sold records and supplier rate sheet authorization remain unverified. No deployment, remote push, payment activation, or connected database mutation.

For any future authorized staging application, explicitly verify migration dependencies and hosted schema, then apply only reviewed files in order. Suspension: disable `WATCHTOWER_COMMODITY_EVIDENCE_ENABLED` and run the non-destructive rollback to revoke the new recording RPC; retain evidence and separation constraints.

**Sprint 3 supersedes this proposal:** see [scanner and audit hardening](COMMODITY_INTELLIGENCE_SPRINT3.md). SQL proposals were moved out of the default migration path to `supabase/staging-only/`; do not apply automatically.
