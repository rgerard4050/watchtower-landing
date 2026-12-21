# Sentinel Business Index search repair

## Source and release boundary

Production was Cloudflare Pages project `watchtower-business-index`, deployment `c777a770`, main branch, metadata commit `833ab7660792833a5bad276c26f4b6c57b5f44b3`. It was a manual upload marked dirty. That commit alone cannot reproduce the site. The December release export in `%TEMP%\marion-release-43c1a12` matched the live HTML, modern-search.js, directory.css, modern-search.css, search-tailwind.css and search-fl.json byte for byte. The older worker and 3,265-profile documentation describe earlier releases. No applicable AGENTS.md was present.

The existing export step in `milestone3/marion-preview.mjs` now installs the single landing page and stylesheet from this directory and the existing Sentinel guardian image. Edit these sources, never generated files. The search runtime remains the existing export asset, SHA-256 `36a13af9e2216656077ddc5ec20abda69e73279acc4450f1a3c002c060295b13`. Preserve the verified release export with the release artifacts. A disposable build folder is required because the export step writes in place.

## What changed

The old home page combined a three-column directory grid, two imports of the same utility stylesheet and additional flex and grid rules. The replacement uses one landing stylesheet. The label has its own row and an explicit input association. The field and submit button stack below 42rem. Voice, location and industry controls wrap independently of the category buttons. Suggestions stay in normal flow. Existing directory pages retain their own styles. The export step updates the shared title and header brand without editing business names. Search records, geographic filtering, coordinates, profile actions and sitemaps remain unchanged.

## Repeatable checks

Run from business-index using Node 22+ with Playwright and Chromium installed. Set NODE_PATH to the existing Playwright installation if needed.

```powershell
node milestone3/marion-preview.mjs $disposableExport
node milestone3/verify-marion-export.mjs $disposableExport
node milestone3/search-ui/check.cjs https://directory.ocalaassetsecurity.com/business-index/ before ui-review
node milestone3/search-ui/check.cjs $previewUrl after ui-review
```

The before run records defects without failing. The after run fails on intersecting controls, clipped placeholders, content overflow or a failed search journey. Chromium uses a temporary test extension to exercise native tab zoom. The 683 and 853 CSS pixel viewports represent split windows. The browser test supplies an Ocala location to the geolocation API. It does not record audio or submit business information.

Keep this release on the `sentinel-ui-review` Pages branch pending visual acceptance. Production canonicals must stay on the directory domain. Cloudflare may add a noindex header to preview deployments.


## Review evidence

[Cloudflare preview](https://e95a31b7.watchtower-business-index.pages.dev/business-index/) was built from 7db72aa. The production alias remained on c777a770. The export audit matched 10,740 profiles and all 8,340 Marion entries. Production and preview screenshots cover 320, 390, 430, 683, 768, 853, 900, 1024, 1280, 1440 and 1920 pixels. The preview passed the layout checks with suggestions and results, native zoom at 125%, 150% and 200%, industry selection, category toggling, location sorting and profile navigation. Separate checks verified location and industry links and the copy-address payload for both profile formats using an isolated clipboard handler. Live microphone recognition was not exercised.
