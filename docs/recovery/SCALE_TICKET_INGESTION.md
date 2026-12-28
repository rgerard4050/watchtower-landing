# Scale-ticket intelligence — isolated branch, not activated

Recovery's existing Resident API now exposes the gated resource
`POST /api/resident?resource=tickets`. No new scanner, marketplace, live
buyer-rate writer, payment or x402 route is introduced.

## Branch-only contract

- Authenticate a signed-in Resident through the existing bearer-token path.
- Upload: action `upload`, explicit `consent_to_process: true`, a separate
  Boolean `publication_consent`, and `documents` (1–30 objects with
  `mime_type` and base64 `data`). Use JPEG (scanner-native) or PDF. Send
  large shoeboxes in chunks under 3.75 MB total base64 per request; each
  decoded file is limited to 2.75 MB. No source documents are written to
  database/storage/logs. The approved document provider will see the
  original bytes; privacy/retention approval is required before enabling.
- Each upload returns individual status, ticket ID when recorded,
  arithmetic/grade review reasons, normalized prices, historical comparison
  when independently corroborated data qualifies, guidance and dry-run
  reward status. An exact or composite duplicate returns no other owner's ID.
- Export: action `export` with `ticket_ids` (1–30 UUIDs) or `from` and
  `to` (YYYY-MM-DD, maximum 367 calendar days). CSV is owner-only; ticket
  total occurs once per ticket, and unknown fields stay blank. This is a
  bookkeeping export, not a claim of tax compliance.
- This API must not be enabled in production. Preview only after separate
  approval of the specific staging migration, approved provider, data
  handling and feature flag. Runtime gates:
  `WATCHTOWER_SCALE_TICKETS_ENABLED=true`, exact staging project selection,
  `WATCHTOWER_TICKET_DOCUMENT_PROVIDER_APPROVED=true`, and configured
  enterprise Vertex project. No token transfer or x402 authorization.
- `ticket_facility_links` is a private approved mapping to canonical Business
  Index place IDs, with issuer aliases, explicit locations, independent
  ownership/source groups, canonical trade-grade maps and approval
  references. No links, price observations or sample records are seeded.
  Populate only from independently verified evidence with authorized
  operator provisioning. Unmatched tickets remain private for export.
- OCR and math checks do not establish authenticity. Only an independently
  corroborating authorized operator may promote observations through
  `ticket_confirm_settlement`. Its dry-run eligibility log uses proposed
  conservative caps of five tickets per user and twenty per yard per UTC
  week. No amount/mint/transfer exists. Approval does not modify live quotes.
- Benchmark: 30-day trailing historical window at the ticket date; one
  median vote per independent ownership/source group; at least three
  groups and three contributors. No public individual observation endpoint.
  These are quality safeguards, not a legal safe harbor.
- JPEG pHash and SHA-256 plus composite keys catch exact and near duplicates.
  Near matches require review. PDFs currently have SHA-256/composite only;
  page rasterization/pHash is not wired into the existing hosted runtime.
  Neither a hash nor model appearance classification proves authenticity.
- Arithmetic uses fixed-point decimal BigInt, supports explicit short/long/
  metric ton and kg conversion, and conservatively requires the smaller of
  five cents/units or 1% tolerance (absolute tolerance for zero reference).
  Unspecified tons, unknown grades or deduction bases cannot feed observations.
- The existing `prepareBuyerRateImport` still handles current authorized
  quotes. `prepareTicketObservations` is a separate historical output in
  that module and cannot activate an acquisition offer.

## Verification

`npm run test:ticket-ingestion` runs four route + actual PostgreSQL WASM
migration acceptance tests using disposable test-only OCR vectors. No
synthetic data is sent to a real backend, nor seeded into public records.
The live model, actual buyer tickets, verified facility mapping,
operator evidence, actual staging RLS/platform integration and the
mobile scanner UI are not exercised by these tests. They require real,
authorized tickets and independent approval. Migration remains unapplied.

**Sprint 3 supersedes this proposal:** see [scanner and audit hardening](COMMODITY_INTELLIGENCE_SPRINT3.md). SQL proposals were moved out of the default migration path to `supabase/staging-only/`; do not apply automatically.
