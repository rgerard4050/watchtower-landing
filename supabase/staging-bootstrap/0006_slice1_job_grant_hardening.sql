-- WATCHTOWER STAGING-ONLY BOOTSTRAP: Production Slice 1 grant hardening.
--
-- Apply after, and only after, these reviewed existing files:
--   supabase/migrations/20260728110000_jobs_core.sql
--   supabase/migrations/20260728110100_jobs_rpc.sql
--   supabase/migrations/20260728110200_jobs_rpc_revoke_default_grants.sql
--   supabase/migrations/20260728110400_jobs_events_trigger_fix.sql
--
-- This file is intentionally outside supabase/migrations so an ordinary
-- `supabase db push` cannot sweep it into any linked project.

revoke all on public.jobs, public.job_events
  from public, anon, authenticated;

grant select on public.jobs, public.job_events to authenticated;
grant select, insert, update, delete on public.jobs, public.job_events
  to service_role;
grant usage, select on sequence public.jobs_id_seq,
  public.job_events_id_seq to service_role;

-- Remove both PostgreSQL PUBLIC leakage and any direct grants inherited from
-- historical Supabase default privileges before restoring intended callers.
revoke all on function public.claim_job(bigint)
  from public, anon, authenticated, service_role;
revoke all on function public.job_mark_en_route(bigint)
  from public, anon, authenticated, service_role;
revoke all on function public.job_mark_arrived(bigint)
  from public, anon, authenticated, service_role;
revoke all on function public.job_record_scan(bigint, jsonb)
  from public, anon, authenticated, service_role;
revoke all on function public.job_create_intake(bigint, numeric, numeric)
  from public, anon, authenticated, service_role;
revoke all on function public.job_create_passport(bigint)
  from public, anon, authenticated, service_role;

grant execute on function public.claim_job(bigint),
  public.job_mark_en_route(bigint),
  public.job_mark_arrived(bigint)
  to authenticated;

-- job_record_scan, job_create_intake, and job_create_passport exist only
-- because the historical RPC file bundles later lifecycle phases. They stay
-- revoked for Slice 1, which stops at PICKUP_VERIFIED.

-- Trigger functions are internal implementation details, never callable APIs.
revoke all on function public.create_job_on_bounty_open(),
  public.touch_job_updated_at(),
  public.log_job_status_events()
  from public, anon, authenticated, service_role;
