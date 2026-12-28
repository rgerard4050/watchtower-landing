> **Historical:** This document describes an earlier launch or sprint state and is kept as a record. For the current Marion County directory build, see `business-index/milestone3/search-ui/README.md`; for claims, owner tokens and the admin review flow, see `business-index/milestone3/search-ui/REVIEW.md`.

# Watchtower Business Index ingestion foundation

The private Business Index uses an offline ingestion command and an additive PostgreSQL schema. Milestone 3 extends the existing Batch 01 foundation with Batch 02 evidence. The founder renderer and its read-only snapshot query are in `business-index/milestone3/`.

## Reconciliation and existing services

- The staging inventory contains 29 business profiles, 37 sources, 40 observations, six website targets and six website runs. Of the observations, 27 explicitly contain Florida registration IDs with Florida Division of Corporations source references. Use those keys for linkage, and keep existing business IDs, source observations, website dispatch and founder rendering in place.
- Batch 01 contains 139 business candidates and one restricted individual-license candidate. Four records match staging registration observations, one has a weaker staging candidate and 135 have no staging match under the implemented rules. An exact registration match establishes a link to an existing draft identity, while Batch 01 claims remain reported. Same-name or same-domain matches stay in review. ZIP codes play no role in linkage.
- The existing Gemini normalizer accepts a narrower contract and writes to a local SQLite evidence table. It remains available for that contract. Batch 01 uses its own envelope adapter because the real JSON has several linked registers and evidence fields that the earlier gate cannot represent. Existing independent website-check results remain in `website_runs`. The new history records explicitly label Batch 01 website claims as reported.
- The Drive package passed ZIP validation. Its embedded JSON is byte-identical to the separately linked structured file (483,723 bytes, SHA-256 `8b5993f7647a9295ca607c44044a26364e275e8412e4506e9282f8db6248e400`). ZIP SHA-256 is `646555fb78dcc5fcd0030e844a5e4bab441a81a949000b6663b7198af469cf00`. The research console in that ZIP is the separate reference for original URLs omitted or shortened by the sanitized export. The ingestion preserves supplied URLs verbatim when valid. Keep the originals and register data private.

## Integration

1. Use the existing `work/business-index-milestone-3` checkout. Run `git worktree list` and `git status --short --branch` to confirm the checkout and preserve other work.
2. From `business-index/ingestion`, set `PGLITE_MODULE` to the absolute path to the existing PGlite installation's `node_modules/@electric-sql/pglite/dist/index.js` and run `node --test test-foundation.mjs`. Set `BATCH01_JSON` and `STAGING_INVENTORY_JSON` to absolute private paths to enable the real Batch 01 test. Also set `BATCH02_TEXT` to enable the real Batch 02 transaction, reconciliation and replay test. The inventory is the JSON array returned by `inventory.readonly.sql`.
3. For an offline Batch 01 run, use the [structured export](https://drive.google.com/file/d/1f6i4I89KfF-f-Eah4PeYGPjWMirHDOvQ/view) and keep the [full package](https://drive.google.com/file/d/1BwZ55EB7ZSWTdvqiZlgUhS2AlDYSE-2G/view) as the companion archive. Use the observed source date and actual collection timestamp.

```sh
python3 ingest.py batch01 /private/Batch01_ingestion_review.json \
  --archive /private/watchtower-originals --sql /private/batch01.sql \
  --url https://drive.google.com/file/d/1f6i4I89KfF-f-Eah4PeYGPjWMirHDOvQ/view \
  --source-date 2026-12-03 --collected-at "$COLLECTED_AT" \
  --inventory /private/staging-inventory.json --reconciliation /private/reconciliation.json
```

4. For Batch 02, use the original text export, the original Batch 01 JSON, the same private inventory, and the HTTPS source reference for the export.

```powershell
python3 ingest.py batch02 $env:BATCH02_TEXT --archive $env:WT_PRIVATE_ARCHIVE --sql $env:WT_BATCH02_SQL --url $env:WT_BATCH02_SOURCE_URL --source-date 2026-12-04 --collected-at $env:WT_COLLECTED_AT --inventory $env:STAGING_INVENTORY_JSON --batch01-json $env:BATCH01_JSON --reconciliation $env:WT_BATCH02_CROSSWALK
```

5. Rehearse a new acquisition in a disposable PostgreSQL database. Run the foundation DDL and then the generated SQL with `psql -X -v ON_ERROR_STOP=1 -f …`. The import command only prepares SQL. Staging project `mxfpeayghriqoctjzqlz` already holds the first Batch 02 acquisition under migration `20261205024526`. Use a reviewed append-only decision to correct an earlier association. A different parser version can generate a new acquisition.

## Source admission and product boundaries

| Source | Adapter and validation status |
| --- | --- |
| Batch 01 | Real structured file tested twice in local PostgreSQL. Non-ingested descriptive registers remain in the exact archived bytes. |
| Batch 02 | Preserves the original UTF-8 text and imports its structured verification claims and records as reported observations. A prior candidate link requires an admitted corporate claim with a direct Sunbiz record URL, the same registration in the structured export and a matching legal name. The locally tested export has 30 candidate IDs requiring review and 110 without a structured delta. |
| DBPR construction | Admits the 21-column format and the official extract's 22-field form with a trailing empty field. The [original extract](https://www2.myfloridalicense.com/sto/file_download/extracts/CONSTRUCTIONLICENSE_1.csv) yielded 131,376 distinct recognized license IDs and 133,420 quarantined records. Quarantine preserves physical line locations. This validation ran offline. |
| DBPR electrical | Shares the documented license column ordering. [Publisher layout](https://www2.myfloridalicense.com/electrical-contractors/public-records/). Real source bytes and board-specific value distributions still require validation. |
| Sunbiz corporate daily and quarterly | Fixed-width binary reader takes reviewed zero-based slices, exact row width and encoding via `--layout`. The fixture layout is synthetic. Verify actual bytes, partition membership, archive completeness and official offsets before a statewide run. Use one reviewed file per invocation. Corporate event files require their own adapter. [Publisher guide](https://dos.fl.gov/sunbiz/other-services/data-downloads/data-usage-guide/) |
| Property, permits, procurement and insurance | The `normalized` JSONL entry point supports provider-specific namespaces and allowlisted fields. Each record takes `kind`, `record_id`, `observed_on`, `fields` and optional `effective_on` and `source_url`. Provider-specific raw archive and validation workflows must precede a monitored feed. |

- Acquisitions record their SHA-256, byte count, source URL/date, collector timestamp, parser version and rights policy. The private archive is addressed by content hash. A new policy version can change permission for future acquisitions. Existing approvals remain attached to their historical acquisitions. Use restricted durable storage for original bytes before operational use.
- Semantic observations are fingerprinted separately from source occurrence links. Imports execute transactionally and the generated scripts serialize writes. The parser streams bulk flat files and emits SQL in bounded chunks. Statewide throughput and storage are unbenchmarked. Keep the SQL and reconciliation report private since they contain research records and staging IDs.
- Corporate identities, professional licenses, domains and establishments have independent keys. License imports create no corporate linkage. Reported locality stays a candidate fact until a reviewed establishment record exists. Duplicate registration observations can share a corporate key while conflicting values stay visible and go to review. Missing rows create no status assertions.
- `ingest_pending_reviews`, `ingest_intelligence_history` and `ingest_product_inputs` are private projection inputs for verification, history, vendor review, commercial leads and alerts. Operator decisions are append-only. The `publisher_extract` label indicates the feed type the operator supplied, and current status still requires independent verification before reliance. Search-ready fields in `ingest_profile_preview` are curated explicitly. The preview requires a linked profile, a current confirmed decision and matching source reuse approval. It includes no raw evidence, identifiers, licensees, addresses, contact data or allegation fields. It carries `noindex,nofollow` and has no anonymous or authenticated grants or public route.
- The foundation adds no public enrollment, monitoring schedules, spending, site changes or payment code. Future API authentication and payments can be layered over approved projections. Until a trusted provider and cadence are selected, insurance rows are review inputs only.
