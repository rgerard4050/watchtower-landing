-- Fail-closed operational rollback: stop new verification and retain all evidence.
-- Reinstating single-row uniqueness would require removing valid multi-angle rows.
begin;

revoke all on function public.job_verify_pickup_multi(bigint,uuid,jsonb,jsonb)
  from public,anon,authenticated,service_role;

notify pgrst,'reload schema';
commit;
