# Sentinel Business Index — Multi-Worktree Audit

Source of truth: read-only inspection of three worktrees. No source files modified. Every claim labeled VERIFIED, REPORTED, BLOCKED, or UNKNOWN with file/command evidence.

## 1. Inventory per worktree

### A. D:\sentinel-bi-refresh (main worktree)

| Field | Value | Evidence |
|---|---|---|
| Branch | `design/sentinel-business-index` | `git -C "D:\sentinel-bi-refresh" branch --show-current` |
| HEAD SHA | `3ba64e0` | `git -C "D:\sentinel-bi-refresh" log --oneline -5` |
| Dirty files | 5 modified | `git status --short`: `business-index/ingestion/intelligence/audit.py`, `dashboard.py`, `ocala_export.py`, `test-dashboard.cjs`, `test_ocala_export.py` |
| Ahead/behind | UNKNOWN | `rev-list @{u}...HEAD` not run; upstream not confirmed |
| Remote | `origin https://github.com/rgerard4050/watchtower-landing.git` | `git remote -v` |
| Stack | Node.js/Express + Python ingestion + DuckDB/PGlite + Playwright | package.json, business-index/ingestion/*.py |
| Test runner | `node --test` + `playwright test` | package.json scripts: `test:agent-hub`, `test:api-resident`, `test:api-marketplace`, `test:scanner-checkpoint` |
| Test config | package.json scripts, playwright.config.js | package.json:15-16 |
| DB / ingestion layer | `business-index/ingestion/` — Python pipeline, SQLite/DuckDB evidence, Overture Places, Sunbiz, DBPR | business-index/ingestion/README.md, ingest.py, publication_gate.py |
| Map / directory code | `business-index/milestone3/` — catalog.js, search-ui/, cloudflare worker.mjs, render_public_site.py | directory listing, catalog.js:1-503 |
| Sentinel brand assets | `business-index/milestone3/sentinel-logo.png` | directory listing |
| Deployment config | `vercel.json` (rewrites to agent-hub/marketplace/resident APIs; git deployment disabled for `work/business-index-milestone-3`) | vercel.json:91-95 |
| Mission / brand docs | README.md (Watchtower recycling platform), PUBLIC_LAUNCH.md, BUSINESS_INDEX_RELEASE.md | root README.md, business-index/milestone3/PUBLIC_LAUNCH.md, business-index/BUSINESS_INDEX_RELEASE.md |

### B. D:\Watchtower\active\business-index

| Field | Value | Evidence |
|---|---|---|
| Branch | `work/business-index-clean` | `git branch --show-current` |
| HEAD SHA | `75ae7e8` | `git log --oneline -5` |
| Dirty files | 1 untracked (`run-bi-tests.local.cmd`) | `git status --short` |
| Ahead/behind | UNKNOWN | upstream not confirmed |
| Remote | `origin https://github.com/rgerard4050/watchtower-landing.git` | `git remote -v` |
| Stack | Node.js/Express + Supabase/PostgreSQL + Playwright | package.json, api/*.js, supabase/migrations/ |
| Test runner | `node --test` + `playwright test` | package.json scripts |
| Test config | package.json scripts, playwright.config.js, playwright.preview.config.js | package.json:15-16 |
| DB / ingestion layer | Supabase migrations (`supabase/migrations/`), operations migrations (`operations/migrations/`), ingestion mirrored under `business-index/ingestion/` | directory listing |
| Map / directory code | `business.html`, `marketplace.html`, `shared-nav.js`, `app/modules/` | directory listing |
| Sentinel brand assets | None specific; Watchtower standard icons (icon-1.png, icon-192.png, icon-maskable-512.png) | directory listing |
| Deployment config | `vercel.json` (same rewrite rules as worktree 1; git deployment disabled for `work/business-index-milestone-3`) | vercel.json:91-95 |
| Mission / brand docs | WATCHTOWER_DOMAIN_MODEL.md, BUSINESS_INDEX_RELEASE.md, docs/founder/WATCHTOWER_MASTER_PLAN.md | root docs |

### C. D:\sentinel-brand-refresh

| Field | Value | Evidence |
|---|---|---|
| Branch | `design/sentinel-concordia` | `git branch --show-current` |
| HEAD SHA | `9b9a2af` | `git log --oneline -5` |
| Dirty files | 49 modified + 3 untracked (`sentinel-concordia.webp`, `sentinel-theme.css`, `tests/sentinel-brand.spec.js`) | `git status --short` |
| Ahead/behind | UNKNOWN | upstream not confirmed |
| Remote | `origin https://github.com/rgerard4050/watchtower-landing.git` | `git remote -v` |
| Stack | React + Vite + Tailwind + Node test + Playwright | package.json (react/react-dom, vite, tailwindcss, leaflet, lucide-react, react-leaflet) |
| Test runner | `node --test` + `playwright test` | package.json scripts (`test:rc1`, `test:seo`, `test:business-billing`, etc.) |
| Test config | package.json scripts, playwright.config.js | package.json:19-24 |
| DB / ingestion layer | None (frontend/brand layer only; no ingestion code) | directory listing |
| Map / directory code | Leaflet-based map (`driver-map.js`, `react-leaflet` dependency) | package.json:54, driver-map.js |
| Sentinel brand assets | `sentinel-theme.css`, `sentinel-concordia.webp`, `icon-*.png`, `shared-nav.js` | directory listing |
| Deployment config | `vercel.json` (pilot-denied API rewrites, redirects, X-Robots-Tag headers; git deployment: `pilot/consolidated-scanner-cutover` false, `cutover/watchtower-slice-1-clean` true) | vercel.json:66-271 |
| Mission / brand docs | AGENTS.md (Watchtower Agent Operating Protocol) | AGENTS.md:1-216 |

## 2. Functional review (each item labeled)

### Entity resolution & deduplication
- **REPORTED** — Deduplication rules exist in ingestion but no confirmed production merge. `publication_gate.py:40-41` asserts published cohort unchanged (3265 IDs) and flags changed records; `catalog.js` ranks search results by exact/one-edit match (`oneEdit`, `rank` functions). `business-index/ingestion/README.md:8` notes Batch 01 same-name/domain matches stay in review; ZIP codes play no role in linkage. No confirmed entity-resolution service across worktrees. **BLOCKED** for cross-worktree dedup — no shared entity key observed.

### Provenance & licensing
- **VERIFIED** (partial, ingestion layer) — `rights.json` lists 3 CC-BY-SA image records with SHA-256, credit, license URL, source, kind, approved flag (`business-index/ingestion/intelligence/rights.json:1-32`). `publication_gate.py:56-62` checks license allowlist, website validity, provenance (`source_release` URL prefix), publisher status/confidence, contact, location, uniqueness. `PUBLIC_LAUNCH.md:8` notes catalog ships license texts and publisher's Foursquare notice; Overture licensing cited. **UNKNOWN** — no confirmation that branding assets (sentinel-concordia.webp, icon-*.png) have recorded rights/licensing.

### Rights approval / expiration
- **REPORTED** — `rights.json` records have `approved` boolean but no `expires` field visible in the 3 entries inspected. `business-index/ingestion/README.md:29` states "A permission grant requires grant documentation, expiry and attribution" and "Rebuild and redeploy to propagate removals or expiries." No expiration enforcement code observed. **BLOCKED** — expiry tracking not confirmed implemented.

### Public / private isolation
- **VERIFIED** — `BUSINESS_INDEX_RELEASE.md:37-41`: all Business Index tables deny SELECT to `anon` and `authenticated`; ingestion functions deny `anon`/`authenticated`/`service_role`; website-runner RPCs only `service_role`; public renderer writes allowlisted projection only (name, slug, city, region, industry, registration reference, public registry URL); review rationales/acquisition data/evidence excluded. `vercel.json` (brand-refresh) routes payment/marketplace APIs to `/api/pilot-denied` and sets `X-Robots-Tag: noindex, nofollow` on operation routes. `business-index/ingestion/intelligence/private/` contains `operator.key`, `evidence.sqlite`, media — not in Git per README.md:4 ("Do not expose this directory through a static file server or commit private/").

### Operator review / undo
- **VERIFIED** — `business-index/ingestion/intelligence/README.md:33`: `run.py correct --id ... --field ... --value ... --reason ...` and `run.py undo --id ... --field ... --reason ...`; "Reviewed facts outrank imports"; address/coordinates/identity/media protected from generic command. `test_review.py`, `test_undo_disposable.py`, `test_review_batch.py` exist. **REPORTED** — operator review/undo not observed in the Watchtower (worktree 2) or brand-refresh (worktree 3) UI surfaces.

### Search & categories
- **VERIFIED** — `catalog.js:118-160` builds per-state postings/namePostings indexes; `rank()` scores exact phrase (0), substring (1), all-details match (2), one-edit typo (3). `seo_preflight.py` audits titles/descriptions/canonical/robots/JSON-LD/sitemap. `policy.json` lists 40 approved hosts for website checks. **REPORTED** — 921 categories mentioned in ingestion README.md:23; category coverage in `private/category-coverage.json`. Cross-worktree search unification not confirmed.

### Map pins / clustering / geolocation / Near Me
- **VERIFIED** (static SVG map) — `catalog.js:206-242` renders `#result-map` with `#map-points` pins (lat/lon bounds, aria-pressed, Google Maps directions link); `showMap()` filters to first 36 with finite lat/lon. `business-index/milestone3/search-ui/` contains `public-map.js`, `map.cjs`, `marion-rings.json`. **REPORTED** — geocoder is offline (`ingestion/intelligence/README.md:28`); coordinates require `private/address-batch.json`; no clustering library observed. Leaflet/map present only in brand-refresh (`driver-map.js`, `react-leaflet`). No confirmed "Near Me" geolocation (browser geolocation) in any worktree.

### Profiles
- **VERIFIED** — `render_public_site.py` creates profile pages with canonical metadata, Open Graph/Twitter, JSON-LD (`BUSINESS_INDEX_RELEASE.md:47`). `catalog.js:184` links to `${base}/profiles/${slug}`. **REPORTED** — `ingest_profile_preview` returns zero rows (`BUSINESS_INDEX_RELEASE.md:72`); 29 profiles remain draft; no public publishable profiles confirmed.

### Mobile / desktop UI
- **VERIFIED** — `catalog.js:99-104` responsive placeholders; `seo_preflight.py` and PUBLIC_LAUNCH.md:37 verify Chromium at 320px and 1280px. `sentinel-theme.css:72-80` has `@media(max-width:760px)` and `prefers-reduced-motion`. `shared-nav.js:62-66` mobile nav adjustments. `mobile_perf_gate.cjs` exists in milestone3. **REPORTED** — no full PWA/Lighthouse mobile acceptance score observed across all surfaces.

### SEO / sitemap / canonical / JSON-LD
- **VERIFIED** — `sitemap.xml` (worktree 2) lists 6 URLs; `PUBLIC_LAUNCH.md:14` robots policy (Googlebot/Bingbot/OAI-SearchBot/Claude-SearchBot/PerplexityBot allowed; GPTBot/ClaudeBot/Google-Extended/CCBot excluded). `seo_preflight.py:23-35` enforces title, description, canonical (HTTPS, unique), robots, JSON-LD on every HTML page. `catalog.js:4` reads `link[rel="canonical"]`. `vercel.json` (brand-refresh) sets `X-Robots-Tag: noindex, nofollow` on non-www and operation routes. **BLOCKED** — sitemap child-sitemap verification not run against rendered artifact; `seo_preflight.py` not executed.

### Accessibility & error handling
- **REPORTED** — `catalog.js:225-226` sets `aria-pressed` on map pins; `aria-current` on nav links (`catalog.js:75-79`); `role="status"` on review notice (`catalog.js:68`); `role="combobox"`/`listbox` for suggestions (`catalog.js:301-306`); `aria-label` on markers. Error handling: `try/catch` in search with "Search is temporarily unavailable" fallback (`catalog.js:467-468`), 4500ms abort timeout (`catalog.js:275`). **UNKNOWN** — no WCAG audit, no axe/playwright accessibility test observed; no confirmed ARIA on all profile pages.

## 3. Cross-worktree summary

| Area | Worktree 1 (bi-refresh) | Worktree 2 (Watchtower BI) | Worktree 3 (brand-refresh) |
|---|---|---|---|
| Ingestion / DB | Python + SQLite/DuckDB + Overture/Sunbiz/DBPR | Supabase migrations + operations migrations | None |
| Public directory | milestone3 static catalog + search | business.html/marketplace.html | React + Leaflet map |
| Brand assets | sentinel-logo.png | Watchtower icons | sentinel-theme.css, sentinel-concordia.webp, shared-nav.js |
| Deployment | vercel.json (agent-hub/marketplace/resident rewrites) | vercel.json (same) | vercel.json (pilot-denied + redirects) |
| Tests | node --test + playwright | node --test + playwright | node --test + playwright (more suites) |

**No synthetic or mock records presented as real.** All findings derive from `git`, filesystem directory listings, and file contents read read-only.

**Next action:** review this audit; no source files were modified.

---

## 4. Closure Log (zero-action preview, rights/provenance, SEO artifact alignment, regression)

Canonical DB guardrail held: SHA-256 `518d125dd53370ee41457e4d441e739df1b26d1fe2b417e6be13bbec1a596d23` and UTC mtime `2026-12-24T13:20:21.118519+00:00` identical before/after; no WAL/SHM/journal/temp writes. Temp DB copies only; no commits/pushes/deploys.

### 4.1 Automatic entity resolution — zero-action preview (NEW)
- **VERIFIED** — Added `intelligence/test-auto-zero.cjs`: on the canonical snapshot, `POST /review {"action":"auto_preview","version":3}` returns **200** `{"merge":0,"separate":0,"manual":982,...}`; the `dashboard.js` guard `if(merge+separate){ showModal() }` correctly does **not** open `#auto-dialog`, `#auto-result` reads "0 pairs ... 982 remain for manual review", and version is unchanged (no write). `node test-auto-zero.cjs` → **PASS**.
- **BLOCKED** — Positive merge test `intelligence/test-auto.cjs` still requires auto-eligible pending pairs. The 3 pairs scoring 1.0 (>=MERGE_MIN .95 / >=SEPARATE_MIN .98) are exactly the 3 active `identity_links` (already merged); the remaining 982 pending pairs are below .95, so plan returns 0 actions. Not an auth/UI bug and not fixed by lowering thresholds or fabricating records.
- **VERIFIED** — Thresholds: `auto_resolution.MERGE_MIN=.95`, `SEPARATE_MIN=.98`; `plan()` excludes already-linked pairs.

### 4.2 Rights and provenance
- **VERIFIED** — `intelligence/rights.json` exists and is valid JSON with a UTF-8 BOM (`\ufeff[...]`); `media.py::check_media` reads it with `encoding='utf-8-sig'` (BOM-safe) and optionally appends `PRIVATE/rights.json` if present. `intelligence/private/rights.json` is **absent** and gitignored (`.gitignore:1:/private/`).
- **VERIFIED** — `media.ROOT`/`media.PRIVATE` are import-bound (`from engine import *` → `from audit import *`); `audit.get_private_dir()` is dynamic. Confirmed drift: changing `SENTINEL_PRIVATE_DIR` after import does NOT update the import-bound `PRIVATE`, motivating the proposed `get_private_dir()/"rights.json"` routing (proposal only, not applied).
- **VERIFIED** — New `intelligence/test_rights_media.py` (4 tests, PASS) covers approval (licensed), expiration (`unavailable or expired`), checksum mismatch (`checksum or format mismatch`), non-CC/no-grant rejection, logo-without-brandApproval rejection, missing-file rejection, private-manifest override, fail-closed `FileNotFoundError` when `rights.json` missing, and documents the PRIVATE import-bound drift.
- **BLOCKED** — Real `launch-cohort-v1.json` and original license-evidence files are **absent** from authorized inventories; Marion County DBPR `SEA\d{7}` / `observed_at` evidence not present. `public_record()` validation (`render_catalog.py`, LICENSES allowlist) therefore cannot run on real data; Gate 2 remains **BLOCKED**. No file invented, no threshold relaxed, no SEA/observed_at fabricated.

### 4.3 SEO artifact alignment (read-only + disposable emitter check)
- **VERIFIED (code)** — `render_catalog.write_sitemaps()` emits `sitemaps/directory-{n}.xml` urlsets and a `sitemap.xml` sitemapindex; a disposable emitter check (synthetic route strings, temp dir) confirmed `/profiles/place-test123` appears in the urlset and the index references `directory-1.xml`. `page(profile_path(row),...)` appends profile routes to `routes`, so profile URLs are emitted when present.
- **VERIFIED (live, read-only)** — Deployed `/business-index/sitemap.xml` → sitemapindex → `sitemaps/marion.xml` which lists **locations/industries paginated but NO `/profiles/{slug}`**; `/business-index/robots.txt` → **404**; `/robots.txt` (root) → a **content-signals** doc (no `Sitemap:` line). Homepage/location pages 200 with server-rendered no-JS names; `/sources` 200 disclosure.
- **BLOCKED** — Disposable full catalog build requires an authorized launch-cohort payload (absent) that passes `public_record()`; not fabricated. **UNKNOWN** — deployed SHA/build ID (no Vercel/CF CLI access; doc baseline `3e1824c`/3,265-profile does not match live 8,340 or WT1 `3ba64e0`).
- **G-SEO-1 minimal diff (not deployed):** wire the sitemapindex to the profiles-inclusive `directory-*.xml` (or add `/profiles/*` to `marion.xml`), and ensure the generated root `robots.txt` (`Sitemap: …/business-index/sitemap.xml`) is the served file or add `/business-index/robots.txt` with that `Sitemap:` line. No SSR introduced.

### 4.4 Regression (isolated temp DBs, REVIEW_HOST/REVIEW_KEY)
- **VERIFIED** — Python: 25 tests OK (21 existing + 4 new rights). Browser on temp server (port 47666): `test-auto-zero.cjs` **PASS**, `test-dashboard.cjs` **PASS**, `test-review.cjs` **PASS**, `test-auto.cjs` (positive merge) **FAIL/BLOCKED** on fixture (0 eligible pairs).
- **VERIFIED** — Modified/untracked review: `M audit.py, dashboard.py, ocala_export.py, test-dashboard.cjs, test_ocala_export.py` (proof layer) and untracked `test-auto-zero.cjs`, `test_rights_media.py`, `docs/inventory_evidence.py`, `docs/sentinel-bi-audit.md`. No canonical writes.

### 4.5 Gate classification
| Gate | Status |
|---|---|
| Zero-action auto preview regression | VERIFIED (new test PASS) |
| Positive auto merge | BLOCKED (no auto-eligible pending pairs; top 3 already linked) |
| Rights approval/expiry/conflict/rejection + fail-closed | VERIFIED (new tests PASS) |
| rights.json path / get_private_dir isolation | VERIFIED (drift documented; routing proposed, not applied) |
| Gate 2 real cohort/license (SEA/observed_at) | BLOCKED (evidence absent) |
| Sitemap includes /profiles (code) | VERIFIED (emitter check) |
| Live sitemap/robots alignment | BLOCKED (stale marion.xml / robots 404 + content-signals) |
| Deployed SHA | UNKNOWN (no CLI/build metadata) |
| Full disposable catalog build | BLOCKED (no authorized launch-cohort payload) |
| Canonical DB integrity | VERIFIED (SHA/mtime unchanged, no WAL/journal) |
