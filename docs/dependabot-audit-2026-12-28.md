# Dependabot audit · December 28, 2026

All 37 open [Dependabot alerts](https://github.com/rgerard4050/watchtower-landing/security/dependabot) on main at `ac10217c45ac00532db90db189267c113fe96207` matched installed versions in the original lockfiles. I checked every affected version range against every occurrence of the package in its updated lockfile. None still match. GitHub will reassess main after a merge.

| Severity | Before | Resolved in branch | Remaining |
|---|---:|---:|---:|
| Critical | 2 | 2 | 0 |
| High | 19 | 19 | 0 |
| Moderate | 13 | 13 | 0 |
| Low | 3 | 3 | 0 |

`npm audit --json` counts affected packages and dependent packages differently from GitHub. At the root it went from 18 (1 critical, 15 high, 2 moderate) to 0. The search UI went from 1 critical to 0. Both were audited separately with npm 11.17.0.

## Dependency changes

All 37 alerts affect runtime packages. MapLibre ships in the browser. The others belong to the server dependency tree. No dev-only alerts remain. The table gives GitHub alert numbers and first patched versions. Paths are exact package entries in **R** (`package-lock.json`) or **UI** (`business-index/milestone3/search-ui/package-lock.json`).

| Original lock entry | Before → after | First patched release by alert |
|---|---|---|
| UI `node_modules/maplibre-gl` | 5.15.0 → 5.24.1 | #37 critical → 5.24.1 |
| R `node_modules/proxy-addr` | 2.0.7 → 2.0.8 | #21 critical → 2.0.8 |
| R `node_modules/axios` | 1.19.0 → 1.22.0 | #9–20 → 1.20.0, #35 → 1.21.0, #36 → 1.22.0 |
| R `node_modules/fast-uri` | 3.1.5 → 3.1.9 | #3–6 → 3.1.6, #7 → 3.1.7, #8 → 3.1.8, #26–29 → 3.1.9 |
| R `node_modules/follow-redirects` | 1.16.0 → 1.16.2 | #22–23 → 1.16.1, #31 → 1.16.2 |
| R `node_modules/body-parser` | 2.3.0 → 2.4.0 | #25 → 2.4.0 |
| R `node_modules/viem/node_modules/ws` | 8.21.0 → shared `node_modules/ws` 8.23.1 | #32 → 8.23.0 |
| R `node_modules/zod` | 3.25.76 → 4.6.7 | #24 → 4.6.6, no patched v3 |
| R `node_modules/protobufjs` | 7.6.5 → 7.6.6 | #33–34 → 7.6.6 |
| R `node_modules/qs` | 6.15.3 → 6.16.1 | #1–2 → 6.16.0, #30 → 6.16.1 |

No direct dependency changed major version. Coinbase CDP SDK 1.64.0 and the matching x402 2.29.0 packages support patched Zod. This also moves transitive Solana Kit from 5.5.1 to 8.7.0. The application uses these through the SDKs. No forced major overrides or legacy peer resolution were used. Keep live integrations subject to their usual staging checks. Vercel deployment is disabled for the audit branch.

## Verification on Node 26.5.0

- Both clean installs passed with lifecycle scripts disabled. Root `npm ls --all` passed. Neither manifest defines a build script.
- `npm test` passed 45/45 (14 marketplace, 9 resident, 9 agent hub, 13 scanner browser). No live settlement was tested.
- Business Index Node runner passed 26/26, including two conditionally empty catalog and local directory files. The disposable PGlite website fixture was reconstructed from the six checked-in seed records.
- Python discovery passed 144 tests (4 rendering, 13 ingestion, 127 intelligence). One acquisition replay skipped. The seven-test CountyAudit class could not start without the private evidence database. No private ledger was modified.
- Marion export and verifier passed for 9,446 pages, 8,340 profiles, 921 industries and four cities. Layout, boundary and map browser checks passed.
- The separate deployed-preview spec failed on loopback. Its selector matches two demo links already present in the base HTML. A diagnostic with one link selected reached a hidden demo banner. No preview was deployed. Private dashboard, presentation, registry and Cloudflare integration fixtures were unavailable. Full integration parity remains unverified.
