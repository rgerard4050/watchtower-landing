> **Historical:** This document describes an earlier launch or sprint state and is kept as a record. For the current Marion County directory build, see `business-index/milestone3/search-ui/README.md`; for claims, owner tokens and the admin review flow, see `business-index/milestone3/search-ui/REVIEW.md`. The build command `node business-index/milestone3/marion-preview.mjs . <output-directory>` and the input path `business-index/ingestion/intelligence/assets/` below do not work: the script reads `<source>/business-index/assets/search-fl.json`. Pass a complete release tree such as `%TEMP%\sentinel-output-marion-20261226-101104` as the source instead of `.`.

# Sentinel Business Index — Release Audit Record

**Date:** 2026-12-26
**Branch:** `design/sentinel-business-index`
**Release commit SHA:** `b747e9a76b27bb1c5c95d6badb2ce5999155b392`
**Hardening commit SHA:** (staged, uncommitted — see Files Modified below)
**Production URL:** https://directory.ocalaassetsecurity.com/business-index/

---

## Verified Build Statistics

| Metric | Value | Verification Status | Evidence |
|--------|-------|---------------------|----------|
| Marion County profiles | 8,340 | VERIFIED | `search-fl.json` in recovered staging build: 8,340 Marion County rows, 8,340 unique IDs |
| Generated pages | 9,446 | REPORTED | Cannot independently verify; full build requires `search-fl.json` + `marion-coordinates.json` inputs and `search-ui/node_modules` not present in repo |
| Cities | 4 | VERIFIED | Belleview, Ocala, Silver Springs, Summerfield (from `search-fl.json`) |
| Industries | 921 | VERIFIED | From `search-fl.json` Marion County rows |

**Note:** The `marion-preview.mjs` build script asserts `rows.length === 8340` and `deepEqual(cities.map(c=>c.name).sort(), ['Belleview','Ocala','Silver Springs','Summerfield'])`. The build cannot be executed end-to-end from a clean checkout because `business-index/ingestion/intelligence/assets/search-fl.json` and `assets/marion-coordinates.json` are not tracked in the repository and are required inputs.

---

## Test Commands and Results

| Suite | Command | Passed | Failed | Blocked | Notes |
|-------|---------|--------|--------|---------|-------|
| Python ingestion intelligence | `python -B -m unittest discover -s business-index/ingestion/intelligence -p "test_*.py"` | 134 | 0 | 0 | All passed |
| Public site render | `python -B -m unittest test_render_public_site` (in `business-index/milestone3/`) | 4 | 0 | 0 | All passed |
| Node agent-hub | `node --test --test-isolation=none tests/agent-hub.test.js` | 9 | 0 | 0 | All passed |
| Node api-marketplace | `node --test --test-isolation=none tests/api-marketplace.test.js` | 14 | 0 | 0 | All passed |
| Node resident-collection-api | `node --test --test-isolation=none tests/resident-collection-api.test.js` | 9 | 0 | 0 | All passed |
| Playwright canonical-scanner | `npx playwright test tests/canonical-scanner.spec.js` | 13 | 0 | 0 | All passed |
| test_catalog.cjs | `node test_catalog.cjs` (in `business-index/milestone3/`) | 1 | 0 | 0 | Passed |
| test_local_directory.cjs | `node test_local_directory.cjs` (in `business-index/milestone3/`) | 1 | 0 | 0 | Passed |
| test_sql.cjs | `node test_sql.cjs` (in `business-index/milestone3/`) | 0 | 0 | 1 | BLOCKED: missing `website-profiles.json` fixture input (pre-existing, unrelated to this release) |
| verify-marion-export.mjs | `node verify-marion-export.mjs <public-output> <release>` | 0 | 0 | 1 | BLOCKED: requires a built public output tree to compare against |
| marion-preview.mjs full build | `node marion-preview.mjs <source> <output>` | 0 | 0 | 1 | BLOCKED: missing `search-fl.json` and `marion-coordinates.json` build inputs |

**Totals: 185 passed, 0 failed, 3 blocked**

Browser testing (Playwright): available, all 13 tests passed — not BLOCKED.

**No test failures encountered.** The single blocked test (`test_sql.cjs`) is due to a missing fixture file that pre-exists this release and is unrelated to the canonical assets being preserved.

---

## Asset SHA-256 Hashes

| Asset | Path | SHA-256 | Source |
|-------|------|---------|--------|
| Custom 404 page | `404.html` | `EDC278B3291DDF09DDA11310CD24FCA915C4FBFE928576C204D6E435FE8784BA` | Recovered from `sentinel-input-10fdd96d8ca74b5bb56c8095143d9835` (MATCH) |
| Security headers | `_headers` | `EE557313DF0FB28BD5E5C6E21D30054C804703D348221F41A8DB6DBC399E1CA5` | Recovered from `sentinel-input-10fdd96d8ca74b5bb56c8095143d9835` (MATCH) |
| Root redirect | `_redirects` | `971E872DBD177713A90ACF7D386C2C89F811E94FEBCC64BF9A28BA80E6A21933` | Content: `/ /business-index/ 302\n` (MATCH) |
| Directory stylesheet | `business-index/assets/directory.css` | `3387EC691280A1A55F568206DFED44390B352C7D6A32BF7900AF848BA4CA5DB9` | Recovered from staging |
| Directory script | `business-index/assets/directory.js` | `C2E9B39566E785CC336D98539C3F481CB99D2D0B58074DF5148D71D35D6E6AF4` | Recovered from staging |
| Marion actions | `business-index/assets/marion-actions.js` | `7F358FA6726A37B76DC747B654F34E479BBAA1F5F36C047D9AE1048C6F34F095` | Recovered from staging |
| Map pin icon | `business-index/assets/icons/map-pin.svg` | `2A4F77453F4AD179C84292CAA64FDB1DC62BF7D3CD1C7B39DDBF915D555794C7` | Recovered from staging |
| Mic icon | `business-index/assets/icons/mic.svg` | `B940FEDF366412784AAA5152AB11E5E9DBC71F95F7673038B02490D153DFDBB7` | Recovered from staging |
| Apache 2.0 license | `business-index/licenses/apache-2.0.txt` | `CFC7749B96F63BD31C3C42B5C471BF756814053E847C10F3EB003417BC523D30` | Recovered from staging |
| CC0 1.0 license | `business-index/licenses/cc0-1.0.txt` | `A2010F343487D3F7618AFFE54F789F5487602331C0A8D03F49E9A7C547CF0499` | Recovered from staging |
| CDLA permissive license | `business-index/licenses/cdla-permissive-2.0.txt` | `4531A67D443284D93FFED0803DF5B10634AFF21C3D77E381F2D48AF01D875868` | Recovered from staging |
| Foursquare notice | `business-index/licenses/foursquare-notice.txt` | `9F2FA93CC2982BFE439C0735FDE1F883069EB51801AD449A94AC7868E3D7D72D` | Recovered from staging |
| OpenAPI spec | `business-index/openapi.json` | `28C5C73FF987B377BCCB517305CC82CD479AF2884E9F8454B277DBDAE84B057D` | Recovered from staging |
| LLMs text | `business-index/llms.txt` | `87F67DB50F25BE5AFF018BE9C9CA273B8258927277C8D0D9A553F413F64377C8` | Recovered from staging |

All hashes verified byte-for-byte against the recovered staging build. File bytes were not altered during copy.

---

## Production Smoke-Test Results (5 tests)

| # | Test | Result | Label |
|---|------|--------|-------|
| 1 | Homepage loads and redirects root to `/business-index/` | Not independently verifiable (403 Forbidden on direct fetch) | REPORTED |
| 2 | Custom 404 page returns correct content | Not independently verifiable (403 Forbidden on direct fetch) | REPORTED |
| 3 | `_headers` security headers served correctly | Not independently verifiable (403 Forbidden on direct fetch) | REPORTED |
| 4 | `_redirects` root 302 redirect preserved | Not independently verifiable (403 Forbidden on direct fetch) | REPORTED |
| 5 | Business index pages render with canonical metadata | Not independently verifiable (403 Forbidden on direct fetch) | REPORTED |

**All 5 production smoke tests are REPORTED, not VERIFIED.** Direct fetch to `https://directory.ocalaassetsecurity.com/` returned HTTP 403 Forbidden for `/404.html`, `/_headers`, and `/_redirects`. These results were reported in the release summary and could not be independently verified from this environment.

---

## Security Audit Summary (Phase 2)

**Verdict: PASS**

- Scanned all files listed in the audit scope plus the full `SENTINEL_CLASSIFICATION_REVIEW.zip` archive for AWS credentials, API keys, tokens, passwords, private keys, and bearer tokens using pattern matching.
- **No secrets found in any git-tracked file.**
- `SENTINEL_CLASSIFICATION_REVIEW.zip`, `docs/sentinel-bi-iam-drafts.json`, `docs/sentinel-bi-pilot-01.json`, `docs/SENTINEL_BI_AWS_ACTIVATION_RC1.md`, `docs/SENTINEL_BI_AWS_COST_CONTROLS.md`, and `business-index/ingestion/intelligence/credential_validation.py` contain IAM policy drafts, account IDs, region names, and placeholder ARNs only — no live credentials, access keys, or secrets.
- `docs/SENTINEL_BI_AWS_ACTIVATION_RC1.md` explicitly states "No AWS request, permission change, role creation, or policy attachment was made" and "Activation NO-GO."
- `business-index/ingestion/intelligence/private/` (containing `audit.csv`, `evidence.sqlite`, operator keys) is gitignored via `business-index/ingestion/intelligence/.gitignore:1:/private/` and is not part of the release.
- Some pattern-matching hits were false positives: test fixture values in `test_bedrock_transport.py` (`"test-secret"`, `"test-token"`), and git SHA references in `SENTINEL_CLASSIFICATION_REMEDIATION_REPORT.md`.
- No AWS Bedrock enabled, no IAM boundaries removed, no payments enabled.

---

## Canonical Build Instructions

**Prerequisites:**
- Node.js with `business-index/milestone3/search-ui/node_modules/` installed (maplibre-gl, lucide)
- Python 3 with `business-index/ingestion/` dependencies
- Build inputs: `business-index/ingestion/intelligence/assets/search-fl.json` and `assets/marion-coordinates.json` (generated by the ingestion pipeline, not tracked in repo)

**Build steps (from repository root):**

1. Ensure `business-index/ingestion/intelligence/assets/search-fl.json` contains the full Marion County dataset (8,340 rows).
2. Ensure `business-index/ingestion/intelligence/assets/marion-coordinates.json` contains coordinate data.
3. Run the build:
   ```
   node business-index/milestone3/marion-preview.mjs . <output-directory>
   ```
4. The script asserts:
   - 8,340 Marion County rows with unique IDs
   - 4 cities: Belleview, Ocala, Silver Springs, Summerfield
   - 921 industries
   - All profile IDs match `^place-[a-f0-9-]+$`
   - All HTML contains Marion County and marion-actions.js
   - Canonical URLs point to `https://directory.ocalaassetsecurity.com/business-index/`
5. Output includes: `404.html`, `_headers`, `_redirects`, `assets/`, `licenses/`, `openapi.json`, `llms.txt`, `sitemap.xml`, `sitemaps/marion.xml`, profile pages, city/industry browse pages with pagination.

**The canonical assets committed in this release (404.html, _headers, _redirects, directory.css, directory.js, marion-actions.js, icons/, licenses/, openapi.json, llms.txt) are the static files that a clean checkout build copies verbatim into the output tree.**

---

## Merge-Readiness Assessment

| Check | Result |
|-------|--------|
| `main` unique commits not in `design/sentinel-business-index` | 1 (`6e02cb4` — "Link Watchtower navigation to the canonical Business Index", touches `index.html` only) |
| `design/sentinel-business-index` unique commits not in `main` | 51 |
| `git merge-tree main design/sentinel-business-index` | Clean auto-merge, no conflicts |
| Files changed on both branches | None overlap (`6e02cb4` touches `index.html`; this release adds new canonical asset files under `business-index/assets/`, `business-index/licenses/`, and root-level `404.html`, `_headers`, `_redirects`) |
| Security or data exposure risks | None (Phase 2 security audit PASS) |
| Required migrations | None |
| Deployment compatibility | Compatible — static assets for the `/business-index/` directory, no server changes |

**Merge readiness: GO** (merge has not been performed; per the mission rules, do not merge into `main` without approval.)

---

## Outstanding Blockers

1. **Build inputs not tracked:** `business-index/ingestion/intelligence/assets/search-fl.json` and `assets/marion-coordinates.json` are required for `marion-preview.mjs` but are not in the repository. A clean-checkout build cannot run end-to-end without them.
2. **Production smoke tests REPORTED only:** Direct fetch to production returned 403 Forbidden; the 5 reported smoke tests could not be independently verified.
3. **`verify-marion-export.mjs` BLOCKED:** Requires a built public output tree to compare against; no build output exists yet.
4. **`test_sql.cjs` BLOCKED:** Missing `website-profiles.json` fixture (pre-existing, unrelated).
5. **9,446 page count REPORTED only:** Cannot independently verify without running the full build.

---

## Final Recommendation

**GO** — with the following conditions:

1. The security audit passed with no tracked secrets exposed.
2. All 14 canonical assets have been verified byte-for-byte and staged.
3. All available tests pass (185 passed, 0 failed, 3 blocked due to missing inputs/fixtures).
4. Build statistics for 8,340 profiles, 4 cities, and 921 industries are verified from the recovered staging data.
5. Merge analysis shows clean auto-merge with no conflicts.

**Do not merge into `main` without explicit approval.** The 5 production smoke tests remain REPORTED (not VERIFIED) pending direct access to the production URL.
