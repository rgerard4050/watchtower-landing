-- Disable commands while retaining private recovery history.
begin;
revoke execute on function public.operator_read_asset_recovery_plans(uuid,uuid),public.operator_record_asset_recovery_plan(uuid,uuid,uuid,bigint,text,text,text,text,text) from service_role;
notify pgrst,'reload schema';
commit;
