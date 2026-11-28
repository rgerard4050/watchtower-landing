# Material valuation

The Scanner shows **indicative Resident estimates** separately from **approved Resident offers**. A Resident selects a compatible material grade and supplies a scale reading or a weight range along with the estimated percentage of non-payable material. Only the Resident amount is displayed. Source rates, gross value and reviewed recovery costs stay on the server. The indicative amount remains outside the $40 staging threshold.

## Reference sources

- **Buyer Node 001** is Trademark Metals Recycling, a Nucor Company, at 2402 NW 6th Street, Ocala, FL 34475. Telephone 352-351-3383. Published hours Mon–Fri 8 AM–3:45 PM and Sat 8 AM–11:30 AM. The relationship is prospective. The founder reports that a purchasing inquiry was sent. Actual rates remain unconfirmed. Its nonferrous kiosk rules and commodity categories provide preliminary screening. [Ocala yard](https://tmrecycling.com/ocala-6th-street-fl/) · [E-scrap](https://tmrecycling.com/e-scrap/) · [Trademark criteria](https://tmrecycling.com/free-quote/)
- The [private pricing runbook](BUYER_PRICING_INTELLIGENCE.md) tracks each source's coverage and permission status. Only fresh catalog rows from permitted sources can support indicative estimates. Whole devices never inherit component rates.

## Collection eligibility and intelligence

The database uses `READY_TO_STAGE` internally when an editable collection has attached evidence. Its lock RPC separately requires at least $40 in approved Resident value from the bound inventory under a row lock. The Resident API presents editable collections as open, returns distinct approved and unvalued counts, and rejects below-minimum staging before a final photo upload. Current indicative Resident amounts are summed separately and include only assets with an unexpired, saved reference.

The Scanner reuses the existing material catalog, handling policy, buyer-rate validator and recovery calculator. The Compass marketplace recommendation agent reads verified custody, weight and realized value for later disposition advice. The Marketplace buyer, listing and transaction paths govern downstream activity. Staging does not have the marketplace listing relation or an approved quote source. Their outputs cannot authorize an acquisition offer.

## Approved offer activation

`20261127174314_resident_capture_valuation_inputs.sql` was applied to staging `mxfpeayghriqoctjzqlz` and recorded by Supabase as version `20261127180852`. It stores review inputs privately and reuses the existing collection item writer, gross estimate, locked estimate snapshot, and funding guard. Activating an offer requires a documented buyer-specific quote with an expiry, verified material grade and scale evidence, contamination deductions, itemized recovery costs and an authorized Operator. A specialist must clear circuit board handling. The quote is bound to the collection, Resident, capture and both image hashes. Revoked or expired approval inputs stop contributing toward the threshold.

Only a verified intake review may supply rows to the private input relation. The migration rollback suspends issuance and revokes current input eligibility while retaining records. No buyer quote was loaded when the migration was applied.

## Supplier quote intake

MyScrapInfo advertises supplier pricing, quote requests, tickets, documentation, and scheduled email reports. Watchtower supplier access is pending. The intake contract starts with authorized documents and a normalized export. Live delivery needs documented sender access and an authorized sample report. [MyScrapInfo supplier portal](https://www.myscrapinfo.com/)

The Operator-only `POST /api/marketplace?resource=valuation` accepts `preview_quote_import` with a `batch`. Supply `sourceKind` as `manual_quote`, `spreadsheet`, or `scheduled_report`, plus `sourceReference` and `authorizationReference` pointing to the document and the supplier permission. Use one normalized row for a manual quote. For spreadsheets and reports, use a normalized `rows` array or an Excel CSV export as `csv`. Record a validated batch with `record_quote_import`, the same `batch`, and the preview `fingerprint`. The repository has no connected supplier inbox or report parser. Keep payment, transport and ticket records separate from quote rows. Scale tickets can support verified measurement, and historical price observations require separate evidence of a current quote.

The normalized intake uses current USD/lb quotes, an explicit buyer facility, a catalog material, the quoted trade grade, a source-document reference, the payable weight range, and timestamps with timezone offsets. Use these CSV columns.

```csv
rateId,buyerId,buyerName,facility,materialId,tradeGrade,evidenceReference,currency,unit,pricePerLb,minWeightLb,maxWeightLb,effectiveAt,expiresAt
```

Imports are private, deduplicated, inactive candidates. Importing a row never issues a quote or contributes to the Resident minimum. References should identify authorized source documents without including credentials, private access URLs, or financial account details.

## Saved asset revaluation

The local `20261127181026_operator_saved_asset_revaluation.sql` requires the `operators` table, approved-valuation and unvalued-inventory migrations, and the applied pricing privacy migration `20261127182331_private_public_buyer_intelligence`. Apply the revised file explicitly after those dependencies. It enables the Valuation tab in the Operator Terminal and durable candidate recording. For an accepted unvalued asset in an editable collection, the Terminal shows the saved photos and the existing reviewed approval, if one is available. The Operator supplies a reason and confirms. The server calculates recovery from the bound inputs and the database confirms the amount and version, records the Operator and approval, and updates the existing asset in one transaction. An identical retry returns the original audit. Locked collections, stored photos and XP are preserved. Revaluation can make the collection eligible for Resident staging at $40. Locking, Operator review, and reserved funding stay separate.

The revaluation rollback revokes the three RPC grants and retains previous audit records, imported candidates and applied values. A superseded or incorrect approval requires revoking that specific quote through the authorized review workflow. The revaluation migration and updated Terminal require separate staging authorization and acceptance with a documented provider quote.
