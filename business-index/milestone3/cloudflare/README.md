# Business Index on Cloudflare

This is the hosting adapter for the existing 3,265-profile first release. It uses the Wrangler toolchain and runtime settings in `D:\Watchtower-Cloudflare-compat-20261208`. The protected Pricing staging Worker has its own adapter and bindings.

## Package and verify

From the Milestone 3 worktree in PowerShell:

```powershell
$cf = 'D:\Watchtower-Cloudflare-compat-20261208'
$candidate = (Resolve-Path '.superpowers/sdd/BUSINESS_INDEX_ACQUISITION/public-launch').Path
$package = "$cf/business-index-release-20261211"
$wrangler = "$cf/toolchain/node_modules/wrangler/bin/wrangler.js"
python -B business-index/milestone3/cloudflare/prepare.py $candidate $cf business-index-release-20261211
$env:WRANGLER_SEND_METRICS = 'false'
node $wrangler deploy --dry-run --config "$package/wrangler.json" --outdir "$package/bundle"
node $wrangler dev --local --ip 127.0.0.1 --port 8779 --config "$package/wrangler.json"
```

In a second terminal in the same worktree:

```powershell
$env:WT_BI_CLOUDFLARE_LOCAL = 'http://127.0.0.1:8779'
$env:WT_BI_CLOUDFLARE_PACKAGE = 'D:\Watchtower-Cloudflare-compat-20261208\business-index-release-20261211'
node --test business-index/milestone3/cloudflare/verify.cjs
```

The build accepts only the existing public artifact, records asset hashes and leaves private evidence outside `ASSETS`. Local and unapproved requests carry `X-Robots-Tag: noindex, nofollow`. Clean URLs send browsers to the existing canonical paths. The catalog, browser search and sitemap use static assets, so they work before the optional data gateway is configured. The REST API, MCP and review forms return HTTP 503 until the public origin is approved and the existing Supabase backend is configured. Use Worker bindings `WT_BI_SUPABASE_URL` and `WT_BI_SERVER_KEY` for authorized backend setup.

December 11 result. Wrangler 4.172.0 dry-run passed. The package contains 3,971 static files and 23,649,213 static bytes. The emitted Worker is 22.40 KiB, or 7.00 KiB gzip. All three focused tests passed. They covered mobile directory search, a real business profile, canonical redirects, sitemap and path isolation, and the existing data gateway with local fixtures. Workerd required the rate limiter's random key to be generated during the first request. The local demonstration is `http://127.0.0.1:8779/business-index`.

## Launch boundary

The canonical target remains `https://www.ocalaassetsecurity.com/business-index`. On December 11 the hostname resolved to a Vercel CNAME and the target returned Vercel HTTP 404. The generated Worker has no routes, no public development or preview hostname, and no `WT_BI_PUBLIC_APPROVED` variable. These are the local packaging defaults.

1. Verify that an approved Cloudflare ingress can reach the canonical hostname path with zero additional cost. Cloudflare route ownership and live account quota remain unconfirmed. The current response proves the canonical path is still served by Vercel. DNS changes fall outside this task.
2. With explicit authorization, upload to the existing Cloudflare account and activate only the directory route and its required subordinate paths. Leave the domain's root, existing sitemap, robots, Pricing and other API routes on their existing services. Add any REST routing separately, using only the paths in the existing OpenAPI spec.
3. Set `WT_BI_PUBLIC_APPROVED=1` for the approved canonical release. Confirm canonical profile GETs, search assets, crawler headers and the namespaced sitemap. Submit the sitemap on the existing Search Console property after authorization. The opt-in browser analytics configuration from the accepted release is reused.
4. Roll back by restoring the prior approved route or removing the new directory route. This leaves the existing site’s DNS and root application in place.
