# Guest market statistics — staging dry run

This is a review checklist. It grants no deployment or database approval.

## Before any activation

- [ ] Confirm branch `feature/watchtower-scale-ticket-ingestion`, deployment disabled in `vercel.json`, payments off and no production credentials. Run all four test suites locally.
- [ ] Review the staging diff and backup with the owner. Follow the [Sprint 4 guarded runbook](../../docs/recovery/COMMODITY_INTELLIGENCE_SPRINT4_RUNBOOK.md) only after separate authorization. Require `WATCHTOWER_APPROVE_STAGING_MIGRATIONS=YES`, `WATCHTOWER_STAGING_BACKUP_VERIFIED=YES`, and secret `WATCHTOWER_STAGING_DATABASE_URL` for direct host `db.mxfpeayghriqoctjzqlz.supabase.co`, database `postgres`, verified TLS (`sslmode=verify-full`, trusted CA). Never print credentials.
- [ ] Verify `public.operators`, `public.buyer_rate_import_batches`, `public.operator_require_valuation_access(uuid)`, and `pg_cron` exist. These are fresh-install proposals. Stop if an earlier proposal is already installed and prepare a reviewed incremental migration instead.
- [ ] Review these files in exactly this order. Keep them outside default migration discovery.

1. `supabase/staging-only/20261228090000_private_ticket_intelligence.sql`
2. `supabase/staging-only/20261228100000_commodity_evidence_import.sql`
3. `supabase/staging-only/20261228110000_ticket_guest_review.sql`

## Staging configuration inventory

Check values without enabling anything during the dry run.

- [ ] `VERCEL_ENV=preview`, `SUPABASE_EXPECTED_PROJECT_REF=mxfpeayghriqoctjzqlz`, `SUPABASE_URL=https://mxfpeayghriqoctjzqlz.supabase.co`. Use staging `SUPABASE_PUBLISHABLE_KEY` or `SUPABASE_ANON_KEY`, and server-only `SUPABASE_SECRET_KEY` or `SUPABASE_SERVICE_ROLE_KEY`.
- [ ] Guest scanner requires `WATCHTOWER_SCALE_TICKETS_ENABLED=true`, `WATCHTOWER_TICKET_GUEST_ENABLED=true`, `WATCHTOWER_TICKET_GUEST_ORIGIN` (exact HTTPS origin), `WATCHTOWER_TICKET_GUEST_SECRET` (at least 32 random bytes), `WATCHTOWER_TICKET_TURNSTILE_SITEKEY` and `WATCHTOWER_TICKET_TURNSTILE_SECRET`. Verify Vercel supplies the client IP header. Test rate limits with synthetic data.
- [ ] Verify processor retention, application logs and backups against the 24-hour promise before using actual receipts. Require `WATCHTOWER_TICKET_DOCUMENT_PROVIDER_APPROVED=true` and one approved provider. For `WATCHTOWER_TICKET_OCR_PROVIDER=vertex`, set `GOOGLE_CLOUD_PROJECT` and `GOOGLE_SERVICE_ACCOUNT_JSON` or application default credentials. For `WATCHTOWER_TICKET_OCR_PROVIDER=anthropic`, set `ANTHROPIC_API_KEY` and `WATCHTOWER_TICKET_VISION_MODEL`.
- [ ] The embedded scanner additionally requires `WATCHTOWER_PUBLIC_COMMODITY_INDEX_ENABLED=true`. Operator review requires `WATCHTOWER_COMMODITY_REVIEW_ENABLED=true`. Keep unused features off. Verify active facility mappings and approved material price bounds.

## Read-only checks after separately authorized staging setup

- [ ] Check the expiry default, active minute job, recent successful execution and overdue counts. The session lifetime is 24 hours. Cleanup runs on the next minute tick. Investigate any expired rows remaining after a successful tick.

```sql
select column_default from information_schema.columns
where table_schema='public' and table_name='ticket_guest_sessions'
  and column_name='expires_at';

select j.jobname,j.active,j.schedule,j.command,r.status,r.end_time
from cron.job j
left join lateral (
  select status,end_time from cron.job_run_details
  where jobid=j.jobid and end_time is not null order by end_time desc limit 1
) r on true
where j.jobname='ticket-guest-expiry'
  and j.schedule='* * * * *' and j.command='select public.ticket_purge_guests()';

select count(distinct g.owner_id) as overdue_sessions, count(t.id) as overdue_receipts
from public.ticket_guest_sessions g
left join public.ticket_ingestions t on t.owner_id=g.owner_id
where g.expires_at <= now() - interval '1 minute';

select source_kind,count(*) from public.ticket_anonymous_market_stats group by source_kind;
```

- [ ] Use synthetic receipts. Confirm the checkbox starts unchecked and resets after a batch. Only explicit boolean `anonymous_stats_consent=true` qualifies. Legacy publication consent alone must yield zero rows.
- [ ] Verify the next purge retains one row per eligible weight line, using that line's payout to avoid counting a mixed ticket twice. Check opt-out, duplicates, expired claims, review flags, missing bounds and claimed tickets. No guest identity, ticket identifiers, free text or photo pointers may survive in the stats table.
- [ ] Keep the table private. Existing verified benchmarks exclude the entire table. Any future combined aggregate must filter by `source_kind`, exclude `guest_opt_in_anonymous` by default and enforce sample-size protections. Never publish individual rows. Suspend guest ingestion if cleanup fails and keep the purge job running.
