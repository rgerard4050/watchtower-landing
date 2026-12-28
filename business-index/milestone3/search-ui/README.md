# Sentinel Business Index · Marion County release

## Source

The production baseline is Cloudflare Pages project `watchtower-business-index`, deployment `c777a770`, commit `833ab7660792833a5bad276c26f4b6c57b5f44b3`. It was a manual upload marked dirty. Git alone cannot reconstruct the data export. The earlier visual review used `e95a31b7` at commit `7db72aa`. The accepted layout and guardian image are retained.

The build reads a complete release tree whose `business-index/` folder contains `assets/search-fl.json`, `assets/marion-coordinates.json`, the profile pages, `sources.html`, `developers.html`, `llms.txt`, and the root `404.html`, `_headers` and `_redirects`. The Marion release output `%TEMP%\sentinel-output-marion-20261226-101104` meets this requirement and is the input used for current builds. The older `%TEMP%\sentinel-ui-833ab76` directory does not contain `business-index/assets/search-fl.json` or `marion-coordinates.json`, so the build cannot use it. Retain the release input separately from the generated output. The existing export command now requires a fresh destination and never edits its input. No database connection or ingestion task runs.

## Boundary

- Select only Marion County rows from the Florida shard. Stop unless exactly 8,340 unique records and the four expected cities are present.
- Build city and industry links, lists, counts, pagination, coordinates, the public search shard and sitemaps from that selection. Publish only matching profile files. The old state and nationwide browse trees are never copied.
- Ocala has 8,262 records. Silver Springs has 76. Belleview and Summerfield each have one. The 921 industries use the original labels. The homepage shows the 12 most common industries and links to the complete index.
- Exact local city searches use the city field. Standalone Tampa, Orlando and Savannah queries return no matches or suggestions. Three genuine Ocala records have Tampa or Orlando in their business names. Their names stay intact and their location is Ocala.
- `index.html` is the landing template. `modern-search.css` contains the accepted layout. `modern-search.js` is the existing search runtime with the county and industry constraints. Keep changes in this directory and the existing export command.

## Repeatable checks

Run from business-index with Node 22+, Playwright and Chromium. Set NODE_PATH to the existing Playwright installation if needed. Choose a new output path each time.

```powershell
$release = Join-Path $env:TEMP 'sentinel-output-marion-20261226-101104'
$output = Join-Path $env:TEMP ([guid]::NewGuid().ToString())
npm ci --prefix milestone3/search-ui --ignore-scripts --no-audit --no-fund
node milestone3/marion-preview.mjs $release $output
node milestone3/verify-marion-export.mjs $output $release
node milestone3/search-ui/check.cjs $previewUrl county ui-review
node milestone3/search-ui/boundary.cjs $previewUrl
node milestone3/search-ui/map.cjs $previewUrl ui-review/map-preview
node milestone3/search-ui/listings.test.mjs $output
```

`listings.test.mjs` exercises `listings-worker.mjs` (claims, approval, owner tokens, leads, featured listings and the submissions gate) against the fresh export. It uses a temporary file-backed SQLite database that is deleted when the run finishes. See `REVIEW.md` for the Worker routes, configuration and the owner-token flow.

The export check compares membership against the original release, consumes every listing exactly once per grouping, follows all directory links and compares canonical paths to the sitemap. The browser checks cover search results and suggestions, real city and category navigation, retired URLs, split layouts and native zoom.

Keep the preview on `sentinel-ui-review` pending approval. Production canonical URLs remain on the directory domain.

Preview https://2ed14695.watchtower-business-index.pages.dev/business-index/ passed the export and browser checks. The 9,446-page sitemap, search data, coordinates, runtime, location index, industry index and home page matched the checked files byte for byte. The production deployment remained c777a770.

## Map-first preview

The map starts from county review commit `0ac8979`. Install the locked dependencies with `npm ci --prefix milestone3/search-ui --ignore-scripts --no-audit --no-fund` before using the build commands above. MapLibre GL JS and the selected Lucide icons are served locally with license files. Light and dark vector styles use [OpenFreeMap](https://openfreemap.org/). Leave MapLibre source attribution enabled for OpenFreeMap, OpenMapTiles and OpenStreetMap. The public provider has no key or paid plan configured. It depends on a network connection and is outside Sentinel's availability guarantees.

The only operational dataset passed to `public-map.js` is the public Marion business layer. Workers cluster GeoJSON. Coordinates remain latitude, longitude on disk and reverse at the MapLibre boundary. Each query starts with the public records and applies a latitude index before testing a box or radius. The viewport remains unchanged when inspecting a business. Exact addresses are loaded on demand and conflicting coordinates for one address are excluded from the manual lookup. Current-location mode watches only after the visitor opts in and stops on reset, manual entry or page exit. Position is not stored in the search history. Map tile requests reveal the viewed area to the provider. Do not load private pickups, dispatch data, driver records or tokens into this public bundle. Future integrations require separate authenticated sources and server-side authorization before rendering.

### Coordinate checks and offline enrichment

The checked-in boundary derives from Census 2025 cartographic boundary file `cb_2025_us_county_500k.zip`, FIPS 12083. To refresh the ring use `python milestone3/search-ui/extract-county.py PATH_TO_ZIP`. The release builder checks every pair for finite numeric values, association with a public ID and inclusion in that polygon. This is geographic validation, not independent rooftop verification. The 7,475 coordinate pairs occupy 6,258 unique positions. Shared coordinates can be legitimate. No pins are assigned to the 865 records with missing coordinates.

```powershell
node milestone3/search-ui/coverage.mjs $output ui-review/coordinate-review.json
node milestone3/search-ui/coverage.mjs $output ui-review/proposals.json $approvedLocalAddressBatch
node milestone3/search-ui/map.cjs $previewUrl ui-review/map-preview
```

Reports must be outside the upload folder. The second command is optional. Supply a local JSON array of licensed geocoder results with address, latLon, source, sourceId, license, observedAt, confidence, precision and costUSD. The job groups normalized addresses, rejects ambiguous matches, and accepts only one in-county rooftop candidate scoring at least 0.98 with provenance and zero cost. There is a 50,000-row input cap and no remote service fallback. Review proposals separately. Neither command updates the database or publishes results. No address batch was purchased.

The map browser test uses the real WebGL renderer and stored profile coordinates. It measures elapsed browser time from navigation, including network and software-rendering costs. It also checks distance ordering, denied location handling, area filters, map and list navigation, map styles and the draggable sheet. The test location uses Chromium's geolocation override. Screenshots are review artifacts and are excluded from the public site.

### Preview evidence

[Cloudflare map review](https://2ef7819c.watchtower-business-index.pages.dev/business-index/) is deployment 2ef7819c from 28f9a1b. Production remained c777a770. One fresh Playwright Chromium session using software WebGL measured 2,152 ms to directory readiness, 3,309 ms to clustered pins, 3,865 ms to visible tiles loaded, and 678 ms for a named search including the animated map flight. These are single-run observations, not a performance guarantee. A separate mobile touch test expanded the sheet, swiped between business details and returned to the results. The export test verified 9,446 pages including 8,340 profiles and 921 industry categories.
