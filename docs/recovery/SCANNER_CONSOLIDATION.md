# Watchtower scanner consolidation

## Application and lineage

The integration branch is `integration/resident-pilot-commercial-foundation` in `rgerard4050/watchtower-landing`. Its Resident baseline came from `release/resident-pilot-001`. The public entry point is `/`, with authenticated Resident, Driver, and Operator views in the same release package. The production source is still `main`.

| Surface | Before | Integrated candidate |
| --- | --- | --- |
| Resident | Live site served the device-local demo. The staging pilot had authenticated capture, collections, private photos and review. | The authenticated pilot remains the Resident flow. The public legacy app routes redirect to it. Collection counts, approved offer refresh, additional-photo requests, unread updates and pending valuations use the existing server projections. |
| Driver | The map had its own camera startup and a pickup classifier that saw only the Driver image. | The assigned job displays the same staged collection and its original asset IDs. The shared camera waits for a playable frame. The server compares original, staged, and independent pickup photos before the existing pickup RPC records `PICKUP_VERIFIED`. An identical completed replay returns the original pickup evidence. |
| Operator | The legacy scanner used an unauthenticated grader with outdated payout assumptions. The Terminal already had private queue and valuation controls. | The existing Terminal scans against authorized job lineage and displays Resident staging, Driver custody evidence, and any existing intake and passport references. The inspection camera captures a comparison preview. Verified grade, weight, valuation and review stay with the existing Operator controls. |

`scanner-camera.js` shares camera permission, stream cleanup, usable-frame checks and JPEG processing. `supabase-browser.js` supplies the common browser session for the canonical surfaces. `server/resident.js`, `server/custody-evidence.js` and `server/evidence-comparison.js` reuse private photo signing, image integrity and visual matching. The canonical record chain is `scan_collections → scan_collection_items → scans → jobs → intakes → passports/manifests → marketplace/settlement`. This candidate stops at `PICKUP_VERIFIED`; it does not establish a later Active Load custody record. The candidate excludes the legacy public paid grading and pickup-flag handlers. The canonical role-scoped APIs cover their active workflows. Demo source remains in Git history. The PWA preserves install assets and keeps private navigation and APIs off its offline cache.

## Customer assessments and commercial readiness

The Operator Valuation view exports a standalone, printable HTML assessment with original photographs embedded, visible identification and condition, recovery recommendations and the approved pricing basis when supported. It uses the existing saved asset and validated valuation inputs. Customer exports omit supplier names, internal rates and margins. A missing approved quote appears as pending. Intake creation, regulated financial settlement, and priced offers remain separate.

Staging has Operator-only documented quote intake, CSV import and audited revaluation with zero currently approved inputs and zero public pricing snapshots. Public-source permissions and completed-sale coverage remain open. Compass still requires verified yard asset records. Production-only Agent Hub/x402 sources must be reconciled during the release diff. Rosetta and downstream marketplace and settlement source remain preserved. Their hosted operation is outside this checkpoint.

The candidate retains the six public canonical sitemap entries and adds privacy-scoped campaign attribution, scanner-entry measurement, and a business conversion event after the inquiry API confirms receipt. The live site returned 404 for both the sitemap and metrics script. Windsor returned no GA4 session rows during November 1–27 and zero impressions and clicks on the two Search Console dates returned. Verify a real canonical pageview and conversion after production cutover, then resubmit the sitemap.

## DVD writer and live gates

The one authorized retry ran on [GitHub Actions](https://github.com/rgerard4050/watchtower-landing/actions/runs/46119893521). Tag `watchtower-staging-review-dvd-a2-20261128` points to `8797772ec639ad2bf1cb3ec07e40e884ebbbfd8d`. Anthropic authentication returned 200. Inference was rejected with 400 in the billing category and request ID `req_011ChUuaCZfKWRXBxKm45omZ`. Anthropic supplied no usage or cost fields. The staging database saved a terminal exception on the original evidence revision at attempt 2, released the lease, and produced an unread Resident update. Both evidence photo hashes verified. The execution gate was closed, with four reviews unattempted. Resolve billing or the spend limit in the workspace attached to the existing secret before authorizing another attempt.

Real cross-role acceptance requires a funded staging fixture through the existing publication guard and authorized Resident, Driver and Operator sessions. The staging funding trigger blocks unfunded publication and the project currently has zero open bounties, verified loads or intake records. Local fixtures verify lineage, authorization, independent evidence and replay. They do not represent physical pickup or verified yard custody.

## Cutover and rollback

1. Reconcile the five main-only commits, including the existing Agent Hub surfaces, against the tested release without importing obsolete demo or payment behavior. Keep independent products separate.
2. Complete protected, signed-in staging acceptance with the legitimate funding fixture. Verify Resident capture and notifications, independent Driver pickup evidence, Operator evidence and the customer report, role isolation, and physical camera behavior. Keep any later Active Load transition out of scope until authoritative custody is implemented.
3. Verify production schema and environment compatibility without modifying live records. Review the minimum prerequisite SQL and rollback separately. Confirm 30/10/60 allocation, the $40 Resident threshold, company liquidity reservation, verified intake gates and historical records.
4. After explicit founder approval, merge the reviewed release and use the verified Vercel project and canonical domain. Check legacy redirects, private authentication, valid XML sitemap and robots, commercial inquiry delivery, GA4 events and absence of unsupported services.
5. Record the previous deployment and commit before release. Use the previous approved deployment for rollback or revert the release commit for a new build. Reconcile schema compatibility before any database rollback. Preserve evidence, valuation and financial history.

## Worktree retirement

The clean Resident pilot at `f3d15d3` is an ancestor of the integration branch and is the first retirement candidate after cutover approval. Keep its Git branch. The release audit at `0a47e42` is non-ancestral and had 17 dirty entries. The original landing at `afbaf7c` had 59 dirty entries. Preserve both until their local changes and unique commits are recorded and reconciled. Independent project worktrees remain separate. Keep the integration worktree as the release workspace.
