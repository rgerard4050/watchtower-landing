# Business Index search · Milestone 4

Local Worker candidate, 16 December 2026. No routes, remote bindings, provisioning or deployment. The production baseline is Pages deployment `0822b0ad-560c-44d2-9775-8a7e83885441` at commit `8ee1dde7a2576789bd1e505b15815523da112291`. The release manifest is `national-b04/production-manifest.json` under the acquisition directory.

## Run from the existing worktree

Use the existing Python environment (SQLite 3.50.4), Node 26.5, Miniflare 5.20261207.0 from the Wrangler toolchain and Playwright. In PowerShell, from the repository root:

```powershell
$bi = (Resolve-Path .superpowers/sdd/BUSINESS_INDEX_ACQUISITION).Path
$env:WT_BI_OUT = "$bi/national-b04"
$env:WT_SEARCH = "$env:WT_BI_OUT/m4b-search-local"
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

## Milestone 4B local acceptance · 16 December 2026

The importer precomputes ranked row identifiers for 24 common single-word cities, counties and five-digit ZIPs in the pinned release. Each token must occur as a geographic attribute on at least 36 records. The index includes all FTS matches for each key, even if a name mentions another city. Rebuild on any approved dataset or ranking change. The Worker seeks by token and position and uses LIMIT 0 to avoid opening the FTS cursor for these hits. Other queries retain FTS or the indexed filter paths. Compound filters never use an unfiltered page.

All 14 local tests passed, including replay, rejection of modified snapshots, all 3,265 public IDs and URLs, every geographic page against the prior FTS order, D1 pagination, a sanitized 503 on injected database failure, mobile and desktop keyboard selection and fallback. The 9,566 ranked references add 188,416 bytes. SQLite grew from 2,486,272 to 2,674,688 bytes. FTS remains 757,760 bytes. The SQL digest is `14f9756bffea15141dfd2559fd38e727c8df2c7f9bd177321ba5b8f117294103`. The benchmark log is under `$env:WT_SEARCH/benchmark.log`.

Local Miniflare and workerd measurements include reading the response body. The 14 cases ran 12 times each. Overall p50/p95 was 4.65/10.43 ms against 5.14/8.77 ms on a repeat of the original commit (original published p95 8.88 ms). Wall time varies and the overall tail did not improve. Rows read are emulator estimates. Payloads below are uncompressed JSON. The six browser comparisons still transferred 15,465 bytes in total versus 646,522 bytes on the initial static search.

| Input | Returned | Bytes | Reads before → after | p50 / p95 ms after |
|---|---:|---:|---:|---:|
| Boulon Brasserie and Bakery | 1 | 381 | 3 → 3 | 4.10 / 6.71 |
| Boulon Bras | 1 | 381 | 3 → 3 | 3.93 / 6.93 |
| City Ocala | 36 | 12,281 | 37 → 37 | 4.12 / 6.45 |
| County Marion | 36 | 12,295 | 37 → 37 | 9.15 / 15.57 |
| Industry pharmacy | 16 | 5,293 | 48 → 48 | 4.84 / 12.04 |
| Ocala, Marion, FL, pharm, website yes | 6 | 1,991 | 38 → 38 | 4.22 / 5.93 |
| Absent business | 0 | 37 | 1 → 1 | 4.34 / 5.65 |
| State FL | 36 | 12,345 | 37 → 37 | 4.63 / 7.17 |
| 211 Restaurant & Lounge | 1 | 374 | 3 → 3 | 4.29 / 10.43 |
| Website no | 36 | 12,431 | 37 → 37 | 4.32 / 6.85 |
| Ocala Pharmacy | 6 | 1,991 | 18 → 18 | 3.85 / 9.93 |
| 34471 | 36 | 12,301 | 912 → 75 | 6.95 / 12.31 |
| Free text Ocala | 36 | 12,453 | 2,412 → 75 | 4.54 / 8.20 |
| Suggest oc | 5 | 1,808 | 6 → 6 | 3.45 / 8.44 |

## Staging gate

The default Wrangler profile has Workers Scripts write access and the dedicated Business Index profile has Pages write access. Both match the specified account. Neither lists D1 scope. The separate connected API's reported successful list does not establish write permission in this environment. No hosted resource was provisioned. No hosted latency, CPU, database size or billed usage was measured.

[Free D1 limits](https://developers.cloudflare.com/d1/platform/pricing/) include 5 million rows read and 100,000 written daily, and 5 GB total storage. [Workers Free](https://developers.cloudflare.com/workers/platform/limits/) allows 100,000 daily requests and 10 ms CPU per invocation. One local seed reported 35,701 writes versus 26,133. At the equal case mix 10,000 calls including suggestions would read about 298,571 rows versus 2,565,714. That projects to 2.99 million reads at 100,000 requests. An all-Ocala free-text workload would consume the daily read allowance at about 66,666 calls. Check shared account use and actual D1 metrics in staging before any release decision.

Use an authorized D1 read/write identity for the confirmed free account. List resources before creating the single isolated `watchtower-bi-search-staging` database. Import the verified SQL once into an empty database. Bind it as `SEARCH` on a single staging-only Worker running `search.mjs` with compatibility date `2026-08-04`. Test on the staging hostname only, including all cases above and pagination. Preserve the original Pages deployment and existing Workers. Keep the static default until separately approved. Roll back by disabling the staging search opt-in and detaching the staging binding without deleting data.
