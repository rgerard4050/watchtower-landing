# Autonomous acquisition staging checkpoint

The scanner submits a review for material ambiguity, pending valuation, conflicting classification, or a handling hold. The private job references the original Resident, collection, capture and evidence hashes. Repeated captures of the same image in the collection reuse the job. The worker reuses the existing identification model, deterministic handling policy, approved purchasing references and acquisition presentation. It records diagnostic results privately and returns an allowlisted outcome to the Resident. Missing weight or purchasing authority leaves the offer pending. Human review handles unresolved exceptions.

The job works independently of the camera session. Service-only claims use an expiring lease and bounded retries. A late worker cannot overwrite another claim. A Resident can return with one requested camera view under the original identity. Dashboard and collection updates read persisted status and acknowledge a particular revision. Operators close exceptions with an authorized next step. Automated observations cannot clear deterministic handling holds.

Staging uses the existing collection inventory, private evidence bucket, calibrated offer authority and lock RPC. Every staged item needs its exact approved valuation and original evidence. The UI collects up to four signed angles. The comparison records per-asset references, apparent counts, material consistency, confidence and discrepancies in a private report. An indistinguishable pile cannot pass. A matched report can lock the existing collection only while its version and current offer still qualify. The capture, report and lock identifiers are reusable for retries. Photo comparison supports visible consistency checks. Physical grade, ownership, weight and settlement have independent authority.

## Order and scope

1. Rehearse and authorize `20261127203351_resident_secondary_review` and `20261127204558_resident_staging_verification` for staging project `mxfpeayghriqoctjzqlz`. Both depend on prior approved Resident release, capture valuation and exception request migrations. Both rollbacks suspend the new RPCs and preserve collected evidence and decisions.
2. Deploy a protected Preview with explicit staging identity. Enable `WATCHTOWER_SECONDARY_REVIEW_ENABLED` and `WATCHTOWER_STAGING_VERIFICATION_ENABLED` for the acceptance deployment. Keep external feed approvals empty. The existing protected Preview serves the prior configuration.
3. Run the secondary worker against staging through the gated staging workflow and an authorized staging Anthropic connection. The workflow starts disabled and needs an approved execution branch and environment. Schedule availability, delay and the staging credentials must be checked before an automated worker is considered active. The processor works with the existing Vercel route package and no new runtime dependency.
4. Complete Driver routing by loading the original and verified staging evidence from the assigned collection and recording each verification attempt. Wire the comparison into the existing verified-Driver, claim, arrival and `job_verify_pickup` boundary before recording `PICKUP_VERIFIED`. A later Active Load requires a separate authoritative custody transition. The comparison helper supports both Resident checkpoints. The existing Driver route still uses its established single-image verification.
5. Establish the verified company liquidity source and one atomic reservation per acquisition before allowing automatic publication. Staging retains the existing fail-closed publication trigger. Receiving still needs compatible Operator yard intake, verified scale and grading evidence tied to pickup. These controls stay separate from visual checkpoints and the 30/10/60 acquisition allocation.

## Signed-in acceptance after activation

- Use a designated Resident test account and photograph an eligible material with unreadable markings. Refresh Resident home and confirm the original asset has one queue entry. Continue scanning another item. When the first entry asks for its label or another angle, return from its link and capture the requested view. Confirm the outcome and read status survive a fresh sign-in.
- Have an authorized Operator close a synthetic handling exception. Verify the Resident receives the selected next step. Verify a different Resident account cannot read or attach evidence to the review.
- Use a designated collection with current synthetic approved inputs. Verify the $40 threshold applies to the Resident offer. Stage with an obscured item, add an angle from the camera, then confirm only a matched full report locks privately. Verify the Operator can see evidence and item-by-item findings.
- Verify no unfunded opportunity appears on the Driver map and no payout or settlement advances from these photos. Funded dispatch, Driver custody comparison and verified yard receiving need their own acceptance tests.

## Model cost

The worker defaults to the existing Claude Haiku 4.5 model. It records provider token counts. At $1 per million input tokens and $5 per million output tokens, 2,500 input and 650 output tokens cost about $0.0058 per secondary attempt. A staging comparison at 8,000 input and 1,200 output tokens costs about $0.014. These are scenario estimates. Actual photo count, image sizes, retries and model usage affect cost. [Anthropic pricing](https://platform.claude.com/docs/en/models/haiku-4-5/overview)

## Secondary review activation proposal

`20261128015241_resident_secondary_review_evidence_revisions` preserves each former receipt, photo reference and decision in the private review history. A newer supplemental photo can advance the same capture only when the evidence scope and primary hash agree. Saving the canonical asset can recover a missed queue handoff. A revision clears the prior lease. The worker checks the hashes of both photographs before calling the model. The rollback restores prior queue and finish commands and retains historical receipts.

The reviewed migration is active on staging `mxfpeayghriqoctjzqlz` under history version `20261128050318`. The migration archived two prior receipts and recovered the DVD writer's supplemental label photo. The live rollback-only test passed. The isolated Preview build `dpl_6v8ZhzPnXfTP4sAiW6cAU3tDiirG` stopped at Vercel's collaboration gate before a claim. The direct Preview runner also lacked the staging configuration and provider bindings.

Run one designated capture from an isolated staging workload with the existing server and Anthropic credentials available to its process. Use the existing worker entry point.

```powershell
node scripts/run-staging-secondary-review.js --once --capture-id <staging-capture-uuid>
```

Retain the worker's JSON output in the private run log. It records the capture, attempt, failure stage, retry classification, HTTP status, Anthropic request ID and, when returned, token counts and a model-specific USD estimate. The existing lease-bound finish RPC also retains diagnostics on terminal results. A requeued result keeps its diagnostics in the run log. If a decision write times out, reconcile the lease and stored review before another execution.

**Test isolation resolved.** The Driver API tests now apply and restore their configuration and fetch fixtures per test. The combined Driver, Resident, Scan and Marketplace run passes with `--test-isolation=none`.

The local GitHub Actions candidate checks staging identity and Anthropic authentication and runs one capture. GitHub lists `STAGING_ANTHROPIC_API_KEY` as a repository secret. For staging acceptance, use a single newly created `watchtower-staging-review-*` tag on the reviewed integration commit. The job requires the exact approved tag and commit, the capture UUID and staging execution gate, and the two existing staging Supabase bindings in `watchtower-secondary-review-staging`. Close the execution gate after the approved run. Ordinary branch pushes and GitHub job reruns are excluded. A default-branch workflow registration would enable manual dispatch later. Anthropic workload identity federation is a subsequent option that requires trust rules and a service account. [GitHub tag triggers](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#running-your-workflow-only-when-a-push-of-specific-tags-occurs) · [Anthropic workload identity](https://platform.claude.com/docs/en/manage-claude/wif-providers/github-actions)

The review records asking-price, completed-sale, buyer-quote and recycling-reference provenance separately. An unavailable market source leaves the valuation pending. Existing quote validation and recovery calculations can recognize a verified quote already bound to the capture. The review neither creates an acquisition offer nor funds a collection. Compass receives the disposition handoff after verified yard custody.

### One authorized Gemini staging test

1. Confirm the project that owns `STAGING_GEMINI_API_KEY` shows Free Tier with billing disabled in Google AI Studio. The model metadata preflight checks authentication and access to `gemini-3.5-flash-lite`. Verify billing separately in AI Studio. Use synthetic evidence because Google’s Free Tier terms permit use of submitted content to improve its products. [Billing](https://aistudio.google.com/docs/billing) · [Pricing](https://aistudio.google.com/docs/pricing#gemini-3.5-flash-lite) · [Terms](https://aistudio.google.com/docs/terms)
2. Under separate live-test approval, prepare capture `d5fbe004-30aa-41ae-9df8-73c1c8a9421b` in staging `mxfpeayghriqoctjzqlz` using a designated test Resident and an open test collection. Follow the existing private evidence and queue path described by `supabase/tests/resident_secondary_review_test.sql`. Upload the exact bytes from `tests/fixtures/secondary-review-synthetic.jpg` to the hash-addressed path and queue a receipt bound to that Resident, collection, capture and image. Use one image with no supplemental or follow-up evidence. Keep the existing queued reviews outside this test.
3. Use the existing one-shot workflow with the reviewed commit SHA, authorized tag and synthetic capture UUID. Set `WATCHTOWER_STAGING_SECONDARY_REVIEW_PROVIDER=gemini` and `WATCHTOWER_GEMINI_FREE_TIER_CONFIRMED=true` only for the approved run. The workflow binds `STAGING_GEMINI_API_KEY` to the runner as `GEMINI_API_KEY`. When the provider setting is unset, the workflow selects Anthropic.
4. Verify one attempt, the model and request identifier, token usage when present, the active evidence revision, decision, lease release and test Resident notification. An illustration may correctly yield a review exception after a successful provider response. A quota failure ends the attempt without requeue or paid fallback. Close the execution gate and remove the temporary provider and Free Tier settings after verification.

## Changed files

- App and API `scanner.html`, `resident-scanner.js`, `resident.html`, `resident-home.js`, `resident-activity.js`, `operator-terminal.js`, `api/scan.js`, `api/resident.js`, `api/marketplace.js`.
- Server `server/resident.js`, `server/secondary-review.js`, `server/staging-verification.js`, `server/evidence-comparison.js`.
- Worker `scripts/run-staging-secondary-review.js` and `.github/workflows/staging-secondary-review.yml`.
- SQL `supabase/migrations/20261127203351_resident_secondary_review.sql`, `supabase/migrations/20261127204558_resident_staging_verification.sql`, and their corresponding `.rollback.sql` files under `supabase/rollbacks/`.
- Tests `tests/acquisition-verification.test.js`, `tests/canonical-scanner.spec.js`, `tests/scan-api.test.js`, `supabase/tests/resident_secondary_review_test.sql`, `supabase/tests/resident_staging_verification_test.sql`.
- Handoff `docs/recovery/AUTONOMOUS_ACQUISITION.md`.
