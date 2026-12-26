# Watchtower Business Index · Staging execution proposal

## Decision

Use Supabase Cron + pg_net for dispatch, one project-pinned Edge Function for HTTPS, and existing private staging Postgres for due targets and execution history. Keep Vercel for founder preview after access is independently verified. No new paid service is proposed.

Read-only staging inspection verified project mxfpeayghriqoctjzqlz, existing Vault 0.3.1, and an existing active demand-intake function. pg_cron, pg_net and pgmq are available but not installed. Vercel has the existing watchtower-landing project. Vercel Cron calls production deployment URLs. GitHub Actions schedules use the default branch and hosted execution may be delayed. Supabase Queues supports durable messages, but a leased private due-table avoids enabling another extension for six monitored sites.

Provider references: [Supabase Cron](https://supabase.com/docs/guides/cron), [scheduling Edge Functions](https://supabase.com/docs/guides/functions/schedule-functions), [Supabase Queues](https://supabase.com/docs/guides/queues/consuming-messages-with-edge-functions), [Vercel Cron](https://vercel.com/docs/schedules/cron-jobs), [GitHub schedule constraints](https://docs.github.com/en/actions/how-tos/troubleshoot-workflows).

## Exact approval and sequence

Authorize only staging project mxfpeayghriqoctjzqlz to enable pg_cron and pg_net, apply 01-private-operations.sql and 01b-seed-targets.proposed.sql, provision one private random scheduler token using Vault and Edge secrets, deploy business-index-website with gateway JWT verification disabled for the dedicated internal token, smoke-test, then activate only watchtower-business-index-website-staging using 02-cron.proposed.sql. Keep pgmq disabled. Validate the full SQL against staging before committing, using staged rollback-only tests where allowed.

1. Confirm Worker's SUPABASE_URL equals the exact staging origin. Check available quota and stop activation if the plan or allowance can incur expected extra charges. Deploy with WT_BI_ENABLED unset. Set the scheduler token without printing it. The function must require the token even though the platform gateway's JWT check is off. Verify missing/incorrect tokens and the disabled status before enabling.
2. Apply the private-schema migration and six-target seed. Database routines are only executable by service_role. Counterpart table grants remain revoked for anonymous and authenticated. Review the allowlist of exactly six HTTPS hosts. Probe only reviewed root, robots.txt, default sitemap, and one same-origin link sample. Redirects are recorded without following them. Unhandled robots rules, proxy failures or timeouts mean incomplete, not a negative business finding.
3. Enable the worker for one authenticated manual smoke. Verify run record, request and byte counts, idempotent completion, browser-safe draft state and unchanged access grants. Start the sole cron job at minute 13 and 43 each hour (UTC). It may claim at most one due domain per invocation and one claim in a rolling 29 minutes. Successful checks repeat after seven days, incomplete ones after 1/2/4 days. A five-minute lease recovers dead workers. Postgres retains each attempt, source scope and previous successful fingerprint.
4. Verify two scheduled cycles in cron.job_run_details plus the corresponding private website_runs rows. Cron success means dispatch, so confirm the function outcome separately. Observe one follow-on result comparison, verify a retry/backoff case and confirm SQL role privileges. Initial allowlisted scope deliberately targets six sites. The two new domain matches are review evidence for a later allowlist change.
5. Internal failure signals are private run rows and sanitized function logs, without contacting businesses. Before claiming alert delivery, configure and test a founder-controlled notification destination under separate approval. Rollback starts by unscheduling the named job, disabling WT_BI_ENABLED, and revoking the token. Preserve observations and evidence.

[Staging project](https://supabase.com/dashboard/project/mxfpeayghriqoctjzqlz) · [Edge Functions](https://supabase.com/dashboard/project/mxfpeayghriqoctjzqlz/functions) · [Cron configuration and run history](https://supabase.com/dashboard/project/mxfpeayghriqoctjzqlz/integrations/cron/jobs)

## Measured cost and pilot limit

The preceding live baseline and refresh measured 59.403 wall seconds, 16 attempted outbound HTTP requests and 425,216 response bytes across seven observations. Average wall time was 8.49 seconds per attempt and 2.29 outbound requests per attempt for that sample. No paid provider calls. These are local measurements, not hosted billing measurements. The new proposal caps a 31-day month at 1,488 scheduled invocations and at most 5,952 crawler requests, with actual outbound traffic lower because most ticks have no due target. The Edge pricing documentation lists 500,000 invocations per month on Free, but account-wide usage and quota headroom were not verified. No paid notification/report dependency is included. [Supabase invocation pricing](https://supabase.com/docs/guides/platform/manage-your-usage/edge-function-invocations).

## Verified execution state

The original December 2 architecture checkpoint and prototype are still unavailable. No database writes, extensions, deployments, schedule, GitHub changes, anonymous access, public indexing, purchases or payment activation. No remote job history exists. The branch and commit for the proposed code have not been published. The private hosted founder preview remains open. A locally authenticated HTTP review uses the actual staging export and saved real website evidence and was tested on search, profile, dashboard and customer report, including an anonymous 401. The existing protected Watchtower Vercel preview is unrelated and must not be presented as the Business Index.

Run the preview on the founder's own machine from the extracted bundle, with a private password set in the environment then open http://127.0.0.1:8765/. The HTTP listener is loopback-only. User name is founder. The routes /operator, /business/ocala-heating-and-air-conditioning and /report were tested with real snapshot data. The historical observation display is an export of seven live attempts, not live database reads. Restricted previews must remain authenticated and noindex.

Automated discovery from official bulk files, hosted preview integration, durable scheduled execution, actual hosted processing costs, and two verified scheduled cycles remain acceptance gates.
