# Business Index acquisition and local acceptance

December 11, 2026. Worktree branch `work/business-index-milestone-3`, baseline `3e1824c3808b55a41f669d954cce002a0b721a3e`. All execution below uses local files and a disposable database.

## Original records

- `C:\Users\rdg83\Downloads\Watchtower_Ingestion_Foundation.zip` passed ZIP integrity testing. SHA-256 `105d0d681f24e21cb00e0431a04aa66be658cb37bbdfe9b54743ae63d5533cd0`. It contains the original patch, integration handoff and test results. The branch already incorporates and extends the original ingestion contract.
- `C:\Users\rdg83\Downloads\Batch01_ingestion_review.json` matches the SHA-256 recorded in the handoff: `8b5993f7647a9295ca607c44044a26364e275e8412e4506e9282f8db6248e400`. The replay against the preserved 29-profile inventory had 140 candidates, four registration matches and one weaker match for review.
- The older acquisition handoff remains in the [Watchtower Drive acquisition folder](https://drive.google.com/drive/folders/1bjNXVBkIy4HoPvMB9kffvR9glwWwtnsr). The original Batch 02 lives under `work/private-ingestion-archive/5c135fcef3667e02bca355f0e21a316d1ae5e5e8748cab102dab5c9244a66474` in `C:\Users\rdg83\Documents\Codex\2026-12-04\referenced-chatgpt-conversation-this-is-an-4`, alongside the derived SQL, crosswalk, and founder snapshots in `work`. The 105,473-byte original matched its archive hash. Local replay tested rollback, preserved Batch 01, admitted 83 observations and 83 evidence links, and added zero duplicate rows on rerun. The saved 29-profile founder snapshot rendered 31 private HTML pages in `founder-only`, outside the served directory.
- Historical Batch 03 is unresolved. Today's source labels are `overture-places` and `fl-dbpr`.

## Tooling recovery

The existing DuckDB `2.0.1` Python environment reported `windows_amd64`. Its initial error was `IO Error: Extension "C:\Users\rdg83\.duckdb\extensions\v2.0.1\windows_amd64\httpfs.duckdb_extension" not found.` The same error occurred for `spatial.duckdb_extension`. Forcing a custom HTTPS repository before loading `httpfs` triggered the HTTP-extension bootstrap path. The normal core installation worked. Retrying with the custom URL afterward produced `Invalid Input Error: Installing extension 'httpfs' failed. The extension is already installed but the origin is different.` The matching spatial message had the same cause.

Both extensions loaded in a fresh connection with signature verification enabled, using the default core repository. `ST_AsText(ST_Point(-82.14,29.19))` returned `POINT (-82.14 29.19)` and `read_parquet` read the official HTTPS object. The existing Python environment was reused. [DuckDB 2.0.1 extensions](https://duckdb.org/2026/11/20/announcing-duckdb-201)

## Actual acquisitions

| Source | Acquisition | Result |
| --- | --- | --- |
| Overture Places, November 18, 2026, schema v2.0.0 | One intersecting STAC item. Bounding box west −82.23, south 29.10, east −82.05, north 29.25. DuckDB reported 8,756,529 read bytes and STAC returned 48,888 bytes of metadata. | 12,250 rows and 12,250 distinct place IDs in 1,590,623 bytes of local GeoParquet. Acquisition and Parquet write took 7.640 s. The 823,024,945-byte object size in STAC describes the full publisher object. |
| Florida DBPR construction licensee extract, December 10, 2026 HTTP Last-Modified | Official HTTPS response 200. Downloaded 47,376,750 bytes in 3.028 s. Selected publisher county code 52 and state FL. | 1,622 distinct admitted license IDs, 1,622 license-status observations and 1,754 quarantined source rows. Preparation including local archival took about 4.4 s wall time. |

The Overture projection took 0.904 s. It admitted 10,513 commercial place candidates after excluding 1,395 outside selected industries, 293 publisher-reported closed locations and 49 outside the reported locality rules. There were 17 excess rows in same-name, same-locality, same-rounded-coordinate groups. These are possible duplicates, so the originals retain their separate IDs. Usable website URLs were present in 8,908 of 12,250 raw rows (72.7%) and 7,708 of 10,513 candidates (73.3%). Website follow-up is available for the other 2,805 profiles. The extract uses point geometry inside a bounding box and publisher-reported locality. Coordinate accuracy and legal business registration require separate verification. Industry uses Overture taxonomy labels. DBPR has no website field. [Overture Places schema](https://docs.overturemaps.org/schema/reference/places/place/) · [Florida DBPR county and status codes](https://www2.myfloridalicense.com/about-us/understanding-dbpr-codes/)

Raw Overture rows retain source attributions and original fields. The local directory uses only business/place display name, locality, industry, place ID, public dataset citation and whether a website was reported. It omits raw addresses, exact coordinates, emails, phones, and social accounts. The DBPR license adapter retains license fields, original line locators and source metadata while omitting the licensee name, full address and contact details. Overture source records identified CDLA-Permissive-2.0, Apache-2.0 and CC0-1.0. DBPR provides a free public-records extract with its access and currency disclaimer. Both source namespaces remain `review_required` in the ingestion ledger. [Overture attribution and source licenses](https://docs.overturemaps.org/attribution/) · [DBPR extract and layout](https://www2.myfloridalicense.com/construction-industry/public-records/) · [DBPR disclaimer](https://www2.myfloridalicense.com/public-records-read-medisclaimer/)

The test database applied both real acquisition scripts twice. First and second reads agreed at two acquisitions, 12,135 distinct entities, 13,757 observations and evidence links, 1,754 quarantines, zero profile links and zero eligible publication rows. Place and license identities remain separate. The DBPR file is a restricted local archival input. The Overture SHA-256 is `a60a799136663ed08113af5954d37c90f95a7a3456f007ee0ce980a1de53fed6`. The DBPR SHA-256 is `1eadaa3b60ab78e4c066672addb211ec571edb8d4db47940a4c2722fe0cfa4c5`.

## Run the directory and replay

Run from the Milestone 3 worktree in PowerShell. The artifact and raw archives live in the ignored local acquisition directory. The server binds to loopback. The request form saves a pending ownership review in a local SQLite file outside the served filesystem, with no entitlement changes or message delivery. The $9 website snapshot is a proposed entry offer shown in the demo. Payment and fulfillment require product approval and a separate integration.

```powershell
$run = '.superpowers/sdd/BUSINESS_INDEX_ACQUISITION/run-20261211'
python -B business-index/milestone3/local_directory.py "$run/site" --claims-db "$run/owner-claims.sqlite3" --port 8774
```

Open [the local directory](http://127.0.0.1:8774/business-index/index.html). Search for `Ocala Heating`, use the cities and industry filter, open a profile, and inspect the source and ownership review form. Under **Commercial research**, select **Website follow-up candidates**.

The browser test passed at 320 px. It verified all candidate counts, pagination, city and industry filters, the website follow-up count, search, an acquired profile and source link, the $9 offer display, and a repeat claim submission that stored one pending request. It also checked that a direct request could not read the local claim database or post without a matching origin. The repository `npm test` suite passed 45 tests. Independent fixture and data checks passed the original ingestion tests, the real Batch 01 and Batch 02 replays, the real two-source replay, 5 website worker tests, 4 renderer tests, 2 registry tests, and the scheduler SQL suite using the recovered private fixture.

```powershell
$base = '.superpowers/sdd/BUSINESS_INDEX_ACQUISITION'
$run = "$base/run-20261211"
$env:PGLITE_MODULE = (Resolve-Path "$base/test-tools/node_modules/@electric-sql/pglite/dist/index.js").Path
$env:WT_OVERTURE_SQL = (Resolve-Path "$run/Overture/append.sql").Path
$env:WT_DBPR_SQL = (Resolve-Path "$run/DBPR/append.sql").Path
$env:WT_DIRECTORY_SITE = (Resolve-Path "$run/site").Path
node --test business-index/ingestion/test-foundation.mjs
node --test business-index/milestone3/test_local_directory.cjs
node --test business-index/milestone3/test_worker.mjs
python -B -m unittest discover -s business-index/ingestion -p 'test_research_registry.py'
python -B -m unittest discover -s business-index/milestone3 -p 'test_render_public_site.py'
```

Rerun the same Overture slice with the recovered environment and a new destination. The command checks STAC object bounding boxes before reading Parquet and enforces an object-count limit.

```powershell
$duckdb = 'C:\Users\rdg83\.watchtower-tools\duckdb\Scripts\python.exe'
$next = '.superpowers/sdd/BUSINESS_INDEX_ACQUISITION/overture-replay'
& $duckdb -B business-index/ingestion/acquire_overture.py $next
& $duckdb -B business-index/ingestion/overture_places.py "$next/ocala-places.parquet" "$next/acquisition.json" "$next/profiles.json" "$next/metrics.json"
```

## Gemini research intake and expansion

Place the six original exports in the ignored `.superpowers/sdd/BUSINESS_INDEX_ACQUISITION/incoming-gemini/` directory. Preserve their bytes. If headers differ, make a normalized copy in `incoming-gemini/normalized/` using [the CSV contract](research-registry.schema.json). The contract defines filenames, counts and fields. Keep optional schema details and sample SQL in extra columns. The validator stores them as research text and never executes them.

```powershell
$base = '.superpowers/sdd/BUSINESS_INDEX_ACQUISITION'
New-Item -ItemType Directory -Force "$base/incoming-gemini/normalized" | Out-Null
python -B business-index/ingestion/research_registry.py "$base/incoming-gemini/normalized" "$base/gemini-proposed-registry.json"
```

For each proposed row, independently confirm the publisher, access method, license and field constraints, then run a small offline parser rehearsal. The validator records `pending` endpoint verification, `review_required` redistribution and `disabled` activation. Publisher/source allowlisting and permission approval are separate from CSV admission.

For Florida and national expansion, select verified geographic partitions from STAC and build one reviewed increment at a time. Preserve each source acquisition hash, release, evidence locator and operating-status history. Apply authoritative entity crosswalks separately from location discovery. Sunbiz and federal registry coverage, platform indexing, owner verification, placement and paid fulfillment remain open. Existing website research/scheduler code stays in Milestone 3. The local website follow-up signal uses the freshly acquired data.
