# Resident release preflight

## Protected Preview

- Vercel scope `gerard-2859s-projects`, project `watchtower-landing` (`prj_foA6PpRIhEKxRQkrAuwIX33Xzb3O`), target `preview`.
- Deployment `dpl_BUQUzx7Zotvk8KW3stheVWsVXUE7`, based on `71318ddd96cf62ebae0ec8769ee49641ec9a1da6` with the tested Resident and acquisition changes from the integration worktree.
- Artifact manifest SHA-256 `b8cc822b60984619ca8748b9e538b03831a90b744087d953401482b391207bde`.
- Scanner URL `https://watchtower-landing-yankxsk70-gerard-2859s-projects.vercel.app/scanner`.
- Supabase `mxfpeayghriqoctjzqlz`. The deployment explicitly selects staging. Effective Preview metadata declares `SUPABASE_URL`, `SUPABASE_EXPECTED_PROJECT_REF`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `ANALYSIS_SIGNING_SECRET`, and `ANTHROPIC_API_KEY`. The browser config returned the staging URL and a public key slot.
- Nine deployed functions. The package maps all 12 live API paths and retains the integration rewrites. One staging guard returns HTTP 503 for the seven deferred agent and payment paths.
- Staging has the Resident provisioning trigger, the private evidence bucket, and the final photo in its collection projection. Staging lacks the public marketplace view and private commercial inquiry table. The corresponding pages offer the verified contact link. The web form stays hidden until its private store responds.
- Vercel reports `READY` for Preview. The six sitemap pages, scanner, Resident Home, sitemap, and robots file each returned HTTP 200 through deployment protection. The sitemap contained six canonical URLs. Anonymous requests received HTTP 302 and `noindex`. The application returned HTTP 401 to an unauthenticated collection request, HTTP 405 to an inquiry GET, and HTTP 503 to the gated payout route.

## Authenticated acceptance sequence

1. Open the protected scanner while signed out of the application. Use the sign-in link, verify the return to Scanner, then reload and open Resident Home. Repeat with the My Collections link and an expired session.
2. Use authorized staging Resident accounts to cover a first bucket, a returning bucket, and a different Resident. Verify that collection details and photo access follow ownership after a session change.
3. Capture a real recyclable material in the camera, run Anthropic analysis, and save it. Verify accepted evidence and valuation after refresh, a duplicate click, and a second capture. Use the history view to confirm the material photo and, when eligible, the final bucket photo.
4. Verify that a bucket under the $40 estimated Resident offer remains open. For a real qualifying bucket, verify the private Operator review lock, original scan on retry, and preserved history after Start New. Verify the absence of an open bounty and payout in this staging environment.
5. Check the public pages and the inquiry email fallback. Verify web-form persistence after the private inquiry store is provisioned separately. See [Production SEO acceptance](PRODUCTION_SEO_ACCEPTANCE.md) for crawler and index checks.

## Production acceptance dependencies

1. Rehearse the required canonical Slice 1 changes on a production-shaped isolated database. The production catalog lacks `resident_collection_lock(uuid,bigint,uuid,uuid,text,boolean)`, `scan_capture_analyses`, and `material_events`. The `authenticated` role can still write to `scans`. The staging scanner migration explicitly requires these dependencies and denies browser writes.
2. Check the application and database rollout order with the existing production clients. Verify the exact RPC contracts and grants, then rehearse the narrow scanner release and history migrations and their rollback. Preserve historic balances, financial records and XP.
3. Verify authenticated real-camera capture through saved private evidence, refresh, repeated captures, lock retry and new bucket. Check cross-Resident ownership, the 30/10/60 estimate, the $40 estimated Resident threshold, and Operator review. The staging trigger blocks publication because staging has no authoritative company liquidity ledger. Production publication and payout require separately verified funding reservation and yard intake.
4. Verify the live route package before approving a production deployment. Test legacy endpoints against their agreed production contracts. The staging guard is specific to the Preview artifact.
5. Apply the commercial inquiry migration only after its target and launch scope are approved. Verify a real inquiry, a duplicate retry, browser role denial, and the operator review channel. The inquiry table is independent of the deferred Delay Brief checkout.
6. Run the [SEO acceptance tests](PRODUCTION_SEO_ACCEPTANCE.md) with the approved release. The current live sitemap returns HTTP 404.
7. Verify the public metrics script only on the canonical host and eligible public pages. Speed Insights serves its script. Web Analytics requires an active project route and an observed pageview in the Vercel dashboard. Keep sign-in callbacks, Resident routes, and inquiry fields out of analytics.
