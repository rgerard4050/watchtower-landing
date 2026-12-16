# Business Index search · Milestone 4

Local Worker candidate, 16 December 2026. No routes, remote bindings, provisioning or deployment. The production baseline is Pages deployment `0822b0ad-560c-44d2-9775-8a7e83885441` at commit `8ee1dde7a2576789bd1e505b15815523da112291`. The release manifest is `national-b04/production-manifest.json` under the acquisition directory.

## Run from the existing worktree

Use the existing Python environment (SQLite 3.50.4), Node 26.5, Miniflare 5.20261207.0 from the Wrangler toolchain and Playwright. In PowerShell, from the repository root:

```powershell
$bi = (Resolve-Path .superpowers/sdd/BUSINESS_INDEX_ACQUISITION).Path
$env:WT_BI_OUT = "$bi/national-b04"
$env:WT_SEARCH = "$env:WT_BI_OUT/m4-search-local"
$env:WT_PYTHON = "$HOME/.watchtower-tools/duckdb/Scripts/python.exe"
$env:NODE_PATH = "$PWD/node_modules;D:/Watchtower-Cloudflare-compat-20261208/toolchain/node_modules"
$env:PYTHONDONTWRITEBYTECODE = "1"
Set-Location business-index/milestone3
if (!(Test-Path $env:WT_SEARCH)) {
    & $env:WT_PYTHON -B cloudflare/search_import.py "$env:WT_BI_OUT/approved-downloads.json" $env:WT_SEARCH
    if ($LASTEXITCODE) { throw "Import failed" }
}
node --test cloudflare/search.test.cjs
if ($LASTEXITCODE) { throw "Tests failed" }
node cloudflare/search_local.cjs 8794
```

Open [the local directory](http://127.0.0.1:8794/business-index/). Ctrl+C stops the loopback server and its temporary D1 instance. The server overlays only the approved homepage and the current catalog CSS and JS in memory. It serves the existing published profiles. Keep the database, SQL, test logs and acquisition folder outside all static roots.

The importer verifies the original public snapshot digest with `PublicDownloads` before creating files and rejects an existing destination. It emits deterministic SQL for an empty database, without destructive replacement. Each local run checks the SQL digest and uses a clean D1 instance. Changes to source, projection or toolchain require renewed review of hashes, fields and publication eligibility. The current data contains 3,265 publisher-listed places from Overture 2026-11-18.0. No staging registrations, unapproved Tampa additions, private review history or inferred fields. Website availability reflects a listed URL, not reachability. Profiles retain attribution and licenses.

## Contract

`GET /api/search?q=ocala&state=FL&county=Marion&industry=pharm&website=yes&page=1&limit=36`

Provide a query or filter. Name and address tokens, ZIP, city, county, state/region and industry use FTS5 token prefixes. Results prioritize exact names, then leading and contained name phrases, then other matches. Ties use normalized name and deterministic rowid assigned by sorted public UUID. City and county filters are exact after normalization. County accepts the County suffix. State accepts a two-letter code. Industry accepts word prefixes. Website takes yes or no. Page is 1–100 and limit is 1–36. Responses contain items, page and hasMore. No global count query runs. Unknown, repeated or malformed parameters receive 400. Non-GET methods receive 405. Database failures return 503 without database details.

Suggestions use `suggest=1&limit=5` on page one with at least two normalized characters. Name ranges use the existing B-tree. The browser waits 250 ms and cancels stale requests. Submitting performs full-text search. A no-match query can request the previous regional spelling/substring fallback explicitly. An outage permits the regional fallback except for a website filter, which the legacy data cannot apply. The static default remains unchanged until `prepare_pages(..., search_api=True)` is used for a reviewed host.

## Local acceptance

12 candidate tests passed. Existing tests passed for the renderer (4), catalog, snapshot, gateway and monitoring Worker (9). The replay produced identical SQL and SQLite bytes. SQLite mirror 2,486,272 bytes, of which 757,760 were additional pages allocated by FTS5 and its integrity check. SQL SHA-256 `4b4421a83c2e18e944f60e48398df609dd2bae9908c3326383f63c35957b2858`. All imported IDs matched the 3,265 approved URLs in the existing 3,959-URL sitemap. Modified snapshots were rejected.

Local workerd/Miniflare D1 measured 168 requests including body reads, 12 per case. Overall p95 was 8.88 ms. Response sizes below are uncompressed JSON bytes. Read counts are local D1 metadata estimates for the same bound statements. SQLite EXPLAIN verified indexed lookups or FTS virtual indexes for each case.

| Input | Returned | Bytes | Rows read | p95 ms |
|---|---:|---:|---:|---:|
| Boulon Brasserie and Bakery | 1 | 381 | 3 | 4.74 |
| Boulon Bras | 1 | 381 | 3 | 4.59 |
| City Ocala | 36 | 12,281 | 37 | 9.61 |
| County Marion | 36 | 12,295 | 37 | 9.39 |
| Industry pharmacy | 16 | 5,293 | 48 | 7.71 |
| Ocala, Marion, FL, pharm, website yes | 6 | 1,991 | 38 | 5.49 |
| Absent business | 0 | 37 | 1 | 6.47 |
| State FL | 36 | 12,345 | 37 | 15.31 |
| 211 Restaurant & Lounge | 1 | 374 | 3 | 7.29 |
| Website no | 36 | 12,431 | 37 | 8.69 |
| Ocala Pharmacy | 6 | 1,991 | 18 | 6.92 |
| 34471 | 36 | 12,301 | 912 | 14.60 |
| Free text Ocala | 36 | 12,453 | 2,412 | 16.87 |
| Suggest oc | 5 | 1,808 | 6 | 8.44 |

The six browser comparisons returned the same first visible results and no-match behavior. The static baseline loaded 646,522 bytes once and cached the partitions. The candidate loaded 15,465 bytes cumulatively across those six searches. The browser tests used 375 and 1,366 pixel widths. These timings exclude public network latency and do not establish hosted CPU usage.

## Staging decision

The Business Index Pages profile returned Cloudflare authentication error 10000 on a read-only D1 list request. No additional permissions were requested. Confirm a D1-capable staging identity and free account headroom before provisioning. [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) allows 5 million reads/day, 100,000 writes/day and 5 GB total on Free. [Worker limits](https://developers.cloudflare.com/workers/platform/limits/) include 100,000 requests/day and 10 ms CPU per invocation. The local seed reported 26,133 writes. At the equal case mix, 10,000 API calls including suggestions would read about 2.57 million rows. An all-Ocala free-text workload would exhaust the daily read allowance in about 2,073 requests. Measure actual D1 reads, writes and Worker CPU in staging and rate-limit before public exposure. Short autocomplete requests should stay on the name range index.

Use an isolated empty staging D1 database with binding `SEARCH` on the candidate module `search.mjs` and compatibility date `2026-08-04`. Apply the verified SQL once and confirm ID parity. Mount only the same-origin `/api/search` on staging, then enable the form flag. Keep the separate API gateway, private intake, production DNS and Workers untouched. Roll back the staging form flag first, then detach the staging handler. Existing regional JSON and canonical pages remain available.
