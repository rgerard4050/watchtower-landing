-- Disable the staging verification Preview flag first. Preserve all photographic reports.
begin;
revoke execute on function public.resident_staging_verification_context(uuid,uuid,bigint,uuid),
  public.resident_record_staging_verification(uuid,uuid,bigint,uuid,jsonb,jsonb),
  public.operator_read_staging_verification(uuid,uuid) from service_role;
revoke execute on function public.resident_lock_verified_staging(uuid,bigint,uuid,uuid) from authenticated;
notify pgrst,'reload schema';
commit;
