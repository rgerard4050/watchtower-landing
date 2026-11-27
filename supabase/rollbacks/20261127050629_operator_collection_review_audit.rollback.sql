-- Disable new decisions while retaining the audit records.
begin;
revoke execute on function public.operator_record_collection_review(uuid, uuid, uuid, text, text, boolean) from service_role;
notify pgrst, 'reload schema';
commit;
