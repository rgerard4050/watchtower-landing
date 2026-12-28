> **Historical:** This document describes an earlier launch or sprint state and is kept as a record. For the current Marion County directory build, see `business-index/milestone3/search-ui/README.md`; for claims, owner tokens and the admin review flow, see `business-index/milestone3/search-ui/REVIEW.md`.

# Watchtower Business Index release checkpoint

The existing 3,265-profile candidate now has a [Cloudflare hosting adapter and launch handoff](business-index/milestone3/cloudflare/README.md).

December 11 public launch, AI discovery and acceptance are recorded in
[Public launch candidate](business-index/milestone3/PUBLIC_LAUNCH.md). The separate workbook and bulk deliveries are recorded in
[Gemini intelligence and bulk acquisition handoff](business-index/ingestion/GEMINI_INTELLIGENCE_HANDOFF.md).

December 11 local acquisition and directory acceptance are recorded in
[Business Index acquisition and local acceptance](business-index/ingestion/ACQUISITION.md).
That run added a local Overture Places cohort and a separate DBPR licensing
acquisition. It supersedes the older checkpoint for local directory capability
only. The hosted Preview and publication gates described below remain separate.

Updated December 6, 2026 (America/New_York).

## Release identity

- Repository: `C:\Users\rdg83\.codex\worktrees\business-index-milestone-3\watchtower-landing`
- Branch: `work/business-index-milestone-3`
- Baseline: `3e1824c3808b55a41f669d954cce002a0b721a3e`
- Staging database: `mxfpeayghriqoctjzqlz` (`watchtower staging`)
- Production database and production deployment were not modified.

## Verified staging state

- PostgreSQL 17.11 is `ACTIVE_HEALTHY`.
- Batch 02 has 83 observations: 31 verification deltas, 40 registration observations, five license observations and seven research signals.
- Latest decisions: 70 corroborated, three ruled out, 10 deferred and zero unreviewed.
- Existing private index: 29 draft profiles, 40 historical observations, six website targets and 11 website runs.
- Scheduler `watchtower-business-index-website-staging` is active at `13,43 * * * *`; the 10 most recent dispatches read on December 6 succeeded.
- Website research history contains one baseline and 10 incomplete observations. Incomplete is retained as evidence, not treated as a false failure.
- There are zero profile links and zero publishable previews. No record currently passes the approved-source, approved-rights, confirmed-review and linked-profile publication gate.

## Public/private boundary

- All Business Index tables deny `SELECT` to `anon` and `authenticated`.
- Business Index ingestion functions deny execution to `anon`, `authenticated` and `service_role`.
- The two website-runner RPCs deny `anon` and `authenticated`; only `service_role` can execute them.
- The public renderer writes an allowlisted projection only: name, slug, city, region, industry, registration reference and public registry URL.
- Review rationales, acquisition data, evidence history, scheduler state, run evidence, internal links and the Supabase project ref are excluded from release artifacts.
- `.vercelignore` excludes the private `business-index` source tree and `outputs`; deploy the sanitized artifact directory only.

## Release implementation

- `render_founder_site.py` remains the private 31-page founder dashboard with Batch 02 review groups, search and profile navigation.
- `render_public_site.py` creates a separate release artifact with directory search, city filtering, profile pages, canonical metadata, Open Graph/Twitter metadata, JSON-LD, `robots.txt`, sitemap and responsive CSS.
- Staging mode is visibly labeled, emits `noindex,nofollow` in HTML and Vercel headers, and disallows all crawlers.
- Public mode fails closed unless every supplied row is explicitly `public` or `published` and does not carry `noindex`.
- The artifact does not activate payments, claims, sponsored placement, subscriptions or owner outreach.

## Verification record

- `node --test business-index/milestone3/test_worker.mjs`: 3/3 passed.
- Python compile: ingestion, Gemini admission, founder renderer and public renderer passed.
- Public renderer unit tests passed 3/3. They cover sanitization, clean URLs, search and mobile markup, metadata, structured data, sitemap, draft refusal and rejection of nonempty output directories.
- The saved December 5 staging snapshot rendered 31 founder pages. The hosted database was separately checked for current counts and privileges. No ingestion replay was run against staging during this handoff.
- Chromium at 320 px passed name search, city filtering and navigation on the release artifact. The founder artifact passed review totals, evidence disclosure, search and profile navigation at the same width.
- `git diff --check` passed. The two original modified files were preserved. Release edits are local and uncommitted.

## Hosted staging

[Protected Business Index preview](https://watchtower-landing-lgxe8j93k-gerard-2859s-projects.vercel.app/business-index) · [Vercel deployment](https://vercel.com/gerard-2859s-projects/watchtower-landing/HSBnMQ4o2HFwmKNFvniigsHBnubB)

- Deployment `dpl_HSBnMQ4o2HFwmKNFvniigsHBnubB` is READY. It serves a 34-file static artifact built from the saved staging snapshot. The corrected preview supersedes the first preview's broken relative profile links.
- Anonymous index request redirected to Vercel authentication. Authenticated directory, sample profile, sitemap and robots endpoints returned HTTP 200 with `X-Robots-Tag: noindex, nofollow`. The authenticated `/operator` route returned 404.
- The hosted sitemap contains 30 canonical URLs. Directory and sample profile metadata were present and their JSON-LD parsed. Hosted responses checked for private markers contained none.
- For rollback, stop using the preview URL. The artifacts use independent preview URLs and no production alias was assigned. Re-render into an empty temporary directory and deploy only its output to the existing Vercel project.

## Genuine release blockers

1. Public data approval: 29 profiles remain draft and `ingest_profile_preview` returns zero rows. Publishing any profile requires explicit source redistribution approval, acquisition-rights approval, a confirmed review, a profile link and approved public copy.
2. Monetization approval: the Business Index needs a defined offer, price, fulfillment terms and an owner verification process before checkout can be activated. The existing Watchtower business billing path has no verified Business Index fulfillment. A free directory release can proceed independently once its publication and production gates are satisfied.
3. Production release: integrating the Business Index routes and canonical URLs into the existing application and sitemap requires founder authorization before a production deployment. The standalone preview is not a production deployment candidate for the whole Watchtower project.

## Exact next workflow

1. Select the launch cohort and document redistribution rights, confirmed evidence and approved public copy through the existing profile-copy workflow.
2. Produce an allowlisted export from the approved projection after authorized staging changes. Keep the approval record with the export. Use that export to test `render_public_site.py --mode public` locally in an empty directory. The draft snapshot is for protected staging only.
3. Integrate the approved output and sitemap URLs into the existing Watchtower deployment and validate the full site on Preview before requesting production authorization.
4. As a separate decision, approve one paid offer and its fulfillment rules before testing a payment integration.
