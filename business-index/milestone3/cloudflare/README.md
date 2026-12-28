> **Historical:** This document describes an earlier launch or sprint state and is kept as a record. For the current Marion County directory build, see `business-index/milestone3/search-ui/README.md`; for claims, owner tokens and the admin review flow, see `business-index/milestone3/search-ui/REVIEW.md`.

# Business Index on Cloudflare

This is the hosting adapter for the existing 3,265-profile first release. It uses the Wrangler toolchain and runtime settings in `D:\Watchtower-Cloudflare-compat-20261208`. The protected Pricing staging Worker has its own adapter and bindings.

## Package and verify

From the Milestone 3 worktree in PowerShell:

```powershell
$cf = 'D:\Watchtower-Cloudflare-compat-20261208'
$candidate = (Resolve-Path '.superpowers/sdd/BUSINESS_INDEX_ACQUISITION/public-launch').Path
$package = "$cf/business-index-review-20261213"
$wrangler = "$cf/toolchain/node_modules/wrangler/bin/wrangler.js"
python -B business-index/milestone3/cloudflare/prepare.py $candidate $cf business-index-review-20261213
$env:WRANGLER_SEND_METRICS = 'false'
node $wrangler deploy --dry-run --config "$package/wrangler.json" --outdir "$package/bundle"
node $wrangler dev --local --ip 127.0.0.1 --port 8779 --config "$package/wrangler.json"
```

In a second terminal in the same worktree:

```powershell
$env:WT_BI_CLOUDFLARE_LOCAL = 'http://127.0.0.1:8779'
$env:WT_BI_CLOUDFLARE_PACKAGE = 'D:\Watchtower-Cloudflare-compat-20261208\business-index-review-20261213'
node --test business-index/milestone3/cloudflare/verify.cjs
```

## Read-only release path

The live directory is Cloudflare Pages at https://directory.ocalaassetsecurity.com/business-index/. The separate www deployment does not serve this gateway. Keep Pages and the Worker independently reversible.

For the API-only package, use the pinned cohort from protected-preview/prepare.cjs. The output directory must be new. No database credentials or hosted SQL are necessary.

~~~powershell
$adapter = 'business-index/milestone3/cloudflare'
python -B "$adapter/prepare_snapshot.py" "$env:WT_INDEX_PACKAGE/lib/cohort.json" $env:WT_BI_CLOUDFLARE_PACKAGE
node --test "$adapter/snapshot.test.cjs" "$adapter/gateway.test.cjs"
~~~

Snapshot mode serves one published observation per business. The package has no routes and starts disabled. Validate actual workerd asset binding, cold-start CPU, memory, response parity and free-plan limits before requesting route approval. The canonical hostname check is mandatory. Scope any approved routing to the seven documented REST paths and /business-index/mcp. Never route the base directory or private-index asset namespace to this API-only package. Disable WT_BI_PUBLIC_APPROVED and restore the previous routing to roll back.

The separate static package above accepts --downloads followed by the pinned cohort path. This supplies individual JSON downloads, marks developer examples as pending and hides unavailable submission forms. Use verify_downloads.py with that cohort and WT_BI_CANDIDATE set. Keep indexing disabled until independently authorized.

## Database-backed mode

Default RPC mode requires the approved origin, WT_BI_PUBLIC_APPROVED=1 and restricted WT_BI_SUPABASE_URL and WT_BI_SERVER_KEY bindings. Verify access to only the designated read and feedback operations before enabling intake. Snapshot mode never invokes those operations. No payment, private tables or account credentials belong in static assets.
