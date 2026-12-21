# Sentinel Business Index · Marion County release

## Source

The production baseline is Cloudflare Pages project `watchtower-business-index`, deployment `c777a770`, commit `833ab7660792833a5bad276c26f4b6c57b5f44b3`. It was a manual upload marked dirty. Git alone cannot reconstruct the data export. The earlier visual review used `e95a31b7` at commit `7db72aa`. The accepted layout and guardian image are retained.

The build reads the complete local release from `%TEMP%\sentinel-ui-833ab76`, including the original 10,740 profiles and search shards. Retain that input separately from the generated output. The existing export command now requires a fresh destination and never edits its input. No database connection or ingestion task runs.

## Boundary

- Select only Marion County rows from the Florida shard. Stop unless exactly 8,340 unique records and the four expected cities are present.
- Build city and industry links, lists, counts, pagination, coordinates, the public search shard and sitemaps from that selection. Publish only matching profile files. The old state and nationwide browse trees are never copied.
- Ocala has 8,262 records. Silver Springs has 76. Belleview and Summerfield each have one. The 921 industries use the original labels. The homepage shows the 12 most common industries and links to the complete index.
- Exact local city searches use the city field. Standalone Tampa, Orlando and Savannah queries return no matches or suggestions. Three genuine Ocala records have Tampa or Orlando in their business names. Their names stay intact and their location is Ocala.
- `index.html` is the landing template. `modern-search.css` contains the accepted layout. `modern-search.js` is the existing search runtime with the county and industry constraints. Keep changes in this directory and the existing export command.

## Repeatable checks

Run from business-index with Node 22+, Playwright and Chromium. Set NODE_PATH to the existing Playwright installation if needed. Choose a new output path each time.

```powershell
$release = Join-Path $env:TEMP 'sentinel-ui-833ab76'
$output = Join-Path $env:TEMP ([guid]::NewGuid().ToString())
node milestone3/marion-preview.mjs $release $output
node milestone3/verify-marion-export.mjs $output $release
node milestone3/search-ui/check.cjs $previewUrl county ui-review
node milestone3/search-ui/boundary.cjs $previewUrl
```

The export check compares membership against the original release, consumes every listing exactly once per grouping, follows all directory links and compares canonical paths to the sitemap. The browser checks cover search results and suggestions, real city and category navigation, retired URLs, split layouts and native zoom.

Keep the preview on `sentinel-ui-review` pending approval. Production canonical URLs remain on the directory domain.

Preview https://2ed14695.watchtower-business-index.pages.dev/business-index/ passed the export and browser checks. The 9,446-page sitemap, search data, coordinates, runtime, location index, industry index and home page matched the checked files byte for byte. The production deployment remained c777a770.
