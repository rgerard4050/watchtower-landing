# Production SEO acceptance

Run the local SEO suite from the integration worktree before release review.

```powershell
npm run test:seo
```

The sitemap lists the homepage, business inquiry page, recycling bucket guide, public marketplace,
material recovery guide, and field journal. All six use clean URLs on
`https://www.ocalaassetsecurity.com`. The separate Gate Repair, Submittals, and
other isolated deployments have their own release scope.

For an approved Preview, set `SEO_PREVIEW_URL` to its HTTPS deployment URL and
run the same suite. An anonymous request must encounter Vercel protection or
receive `X-Robots-Tag: noindex`. Keep deployment protection active and confirm
the response header on an authorized Preview request. Check any custom staging
alias as well. Private application paths also send `noindex` on production.

After the approved production deployment, run the same suite against the
canonical host from a shell with no authentication or bypass headers.

```powershell
$env:SEO_PRODUCTION = '1'
npm run test:seo
$seoExitCode = $LASTEXITCODE
Remove-Item Env:SEO_PRODUCTION
exit $seoExitCode
```

Production acceptance requires direct HTTP 200 responses for `/sitemap.xml`
and `/robots.txt`, valid sitemap XML containing only the canonical public
pages, unique titles and descriptions, self-referencing canonicals, and valid
Organization JSON-LD. Confirm that each public page describes available actions
and that any unavailable catalog or inquiry service has an honest fallback.
The suite checks deployed private-page `noindex` headers
and expects HTTP 401 from the unauthenticated Resident API. Keep the existing
Scanner, Driver, and database compatibility gates in the release checklist.
After production passes, submit the canonical sitemap in Search Console and
record Google's retrieval status.
