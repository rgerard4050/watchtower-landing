# Private buyer pricing intelligence

## Staging acceptance checkpoint

Read-only acceptance checks on `mxfpeayghriqoctjzqlz` confirmed that quote recording, buyer-rate import and saved-asset revaluation RPCs are available to the server role. Staging has zero public catalog snapshots, recorded import batches, current approved valuations or applied revaluation audit records. The Operator Valuation path can use a documented supplier quote, verified grade and weight, and recovery costs through the existing calculator and audit. The CSV and manual import path records candidates for review. These paths require supplier authority and do not require a data subscription.

Public feeds stay disabled pending source permission. No authorized eBay or completed-sale feed was verified in the Watchtower worktrees. Compass uses verified yard asset and marketplace records for downstream disposition. The `vw_verified_assets` dependency was absent on staging, so Compass does not supply a scanner valuation. Keep asking observations, verified sales, buyer quotes and indicative recovery values separate. The DVD writer stays unvalued until sufficient approved evidence is available.

Watchtower already has a material catalog, buyer-rate validation, a recovery calculator, a private approved-valuation lookup, and an Operator control plane. The Compass marketplace and learning agents recommend downstream disposition from verified asset context. The manual quote and normalized CSV and report import path remains separate from public catalogs. Staging has the approved-valuation relation and the private pricing tables. Supabase recorded the pricing migration as `20261127184638` on `mxfpeayghriqoctjzqlz`.

## Sources and commercial use

| Publisher | Local observation | Activation |
| --- | --- | --- |
| [CMC Orlando](https://www.cmcrecycling.com/locations/orlando) | 31 grades, 26 numeric and 5 quote-required | Record the internal-use review reference before scheduling |
| [CMC Jacksonville](https://www.cmcrecycling.com/locations/jacksonville) | 27 grades, 24 numeric and 3 quote-required | Same review |
| [CMC Gainesville](https://www.cmcrecycling.com/locations/gainesville) | 31 grades, all quote-required | Retain grade availability only |
| [Rockaway](https://rockawayrecycling.com/scrap-metal-prices/) | Public schedule, adapter ready for an authorized source | Publisher asserts copyright over price information. Record authorization before collection. [Policy](https://rockawayrecycling.com/policy/) |
| [BoardSort](https://www.boardsort.com/payout.php) | Public catalog, disabled source registration | Obtain written permission and verify the adapter from an authorized sample. [Terms, section 14](https://boardsort.com/terms.php) |

Additional electronics sources remain manual references until their publishers authorize the exact retrieval cadence, retention, and commercial use. Robots directives alone do not provide that authorization.

| Publisher | Access decision | Current integration |
| --- | --- | --- |
| [Cash for Computers Scrap](https://cashforcomputerscrap.com/pricing/freight) | Terms prohibit commercial copying/use | No automated collection; request a current quotation directly |
| [SkillCrew USA](https://skillcrewusa.com/escrap-prices) | Published prices are indicative; no commercial reuse permission was verified | Manual link only |
| [BoardBuy](https://www.boardbuy.com/pricing/scrap/circuit-boards) | No pricing-data authorization was verified; displayed grade labels are insufficient for exact normalization | Manual link only |
| [Gold Refining Forum](https://goldrefiningforum.com/) | Terms prohibit commercial research/analysis and data mining without permission | Do not ingest or use as commercial intelligence without written permission |
| [Dollar Metal](https://www.dollarmetal.com/electronics-recycling/electronics-recyclers-pricing/) | Reference-only use | Manual link only; no numeric extraction |

CMC's official terms cover `cmc.com` and other sites operated exclusively by CMC. They describe content as general information, limit reproduction in accordance with copyright law, restrict burdening the site or obtaining information through means the site does not intentionally provide, and require prior written consent for linking. The location pages publish indicative prices and offer email or text updates. The robots file addresses crawler access. None of these establishes permission for Watchtower to routinely collect and retain full schedules for commercial analysis. CMC stays disabled pending documented permission covering retrieval cadence, storage, internal commercial use and derived estimates. A supplier quote is a separate authorized input. [CMC Terms of Use](https://www.cmc.com/getContentAsset/bdd5f4b5-3161-4768-895c-ae63a218722f/64579c50-7141-44a5-b6da-7e26dfd83189/cmc-terms-of-use.pdf?language=en)

The deterministic material map recognizes `laptop motherboards` as `circuit_board`, and canonical computer-motherboard identification resolves to that same pricing category when its evidence and safety checks pass. The BoardSort source is still disabled (`format: null`) and has no parser because written permission is absent. Thus category recognition is not equivalent to a current buyer price, exact trade grade, or binding quotation. The Operator distinguishes a missing category mapping from a saved classification correction that is no longer eligible for the current asset evidence/version.

## Software and cost

| Project | License and deployment consideration |
| --- | --- |
| [changedetection.io](https://github.com/dgtlmoon/changedetection.io) | Apache 2.0. Good at notifying on page changes. Self-hosting adds an app, persistent storage, and an optional browser worker. Normalization still needs Watchtower code. |
| [Maxun](https://github.com/getmaxun/maxun) | AGPL 3.0. Browser automation platform with a separate deployment and license obligations to review for modified hosted operation. |
| [Scrapling](https://github.com/D4Vinci/Scrapling) | BSD 3-Clause. Best fit among the five as a library. It adds a Python dependency path alongside the existing Node functions. |
| [Crawl4AI](https://github.com/unclecode/crawl4ai) | Apache 2.0. Self-hosting requires Python or Docker and a browser runtime. AI extraction and hosting are unnecessary for these deterministic tables. |
| [Crawlab](https://github.com/crawlab-team/crawlab) | BSD 3-Clause. Upstream archived its open-source version and reports unresolved security issues. |
| [Cheerio](https://github.com/cheeriojs/cheerio/blob/main/LICENSE) | MIT. Selected at `1.2.0` for CSS parsing in the existing Node runtime. No browser worker, proxy, LLM, or subscription. |

At initial CMC-only scope the daily job makes three sequential source requests and three database writes. GitHub Actions usage and Supabase storage count toward existing quotas. Only new publisher revisions create a copy of rows. At a rough 100 KB per changed daily set, a year would add about 36 MB before indexes, compression and backups. There is no separate infrastructure purchase.

## Run and verify

`scripts/refresh-buyer-catalog.js` checks for the exact staging project and pricing RPC before fetching. The [staging workflow](../../.github/workflows/staging-buyer-catalog.yml) runs once daily at 15:23 UTC after it is enabled, with a manual trigger for validation. GitHub runs scheduled workflows from the default branch. Preview can refresh an authorized source through the existing Operator Purchasing tab. Vercel Cron is scoped to production deployments. [GitHub schedule](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule) · [Vercel Cron](https://vercel.com/docs/schedules/cron-jobs)

Read `BUYER_PUBLIC_SOURCE_APPROVALS` as a JSON object keyed by source ID, with a documented permitted-use reference as each value. An absent entry disables that source. The GitHub job needs the `WATCHTOWER_STAGING_PRICING_ENABLED` repository variable, protected `watchtower-pricing-staging` environment, and the existing staging keys in `STAGING_SUPABASE_PUBLISHABLE_KEY` and `STAGING_SUPABASE_SECRET_KEY`. Preview needs the source approvals and existing staging Supabase configuration. Keep credentials in the environment.

Pricing snapshots retain the source's grade, category, price string, unit, range, source date and facility, with retrieval times and a revision hash. The database serializes updates per source, preserves old revisions and records additions, removals and revisions. Unit normalization handles USD per lb, hundredweight and labelled short or long tons. Amounts per piece and ranges remain available to the Operator. Only current, exact-grade, fixed USD/lb matches can inform an indicative Resident estimate. The eligibility window is 36 hours since retrieval and seven days from the publisher date. Unmatched grades, format changes, outages and quote-required rows remain visible in the Operator workflow without yielding estimates.

The pricing migration narrows direct collection-column access and redacts old monetary metadata at the database boundary. The rollback stops imports and reads while retaining history and Resident redaction. The durable quote path uses the existing `operators` authority, unvalued inventory, approved valuation inputs and the pricing privacy wrapper. Manual quotes require documented supplier authority and verified inputs. A live email adapter requires an authorized sample and sender validation.

## Internal commercial analysis

Use the private catalog and approved quotes as price inputs for comparing direct liquidation, processed output, component recovery and grade upgrades. A disposition scenario should preserve lot and component identity, grade evidence, measured weight, processing yield and loss, and total recoverable output. Compare buyer facilities using their quoted grades, effective windows, capacity, minimums and freight. Evaluate aggregation by compatible grade and ownership, with handling, storage and delay costs recorded alongside the opportunity. Net recovery should allocate acquisition cost once across outputs and deduct processing, transport, handling and disposal. Retain the original quote, assumptions and later verified actuals for comparison. These inputs belong in Operator and Compass workflows. Resident API estimates and the approved-offer threshold have a separate contract.
