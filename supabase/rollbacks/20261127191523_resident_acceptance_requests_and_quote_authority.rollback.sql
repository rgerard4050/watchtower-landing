-- Suspend the new commands and preserve persisted requests, reviewed offers, history and privacy controls.
begin;
revoke execute on function public.resident_operator_request_status(uuid,uuid),
  public.resident_submit_operator_request(uuid,uuid,uuid,text,text,uuid,jsonb),public.operator_list_resident_requests(uuid),
  public.operator_review_resident_request(uuid,uuid,text),public.operator_record_saved_asset_quote(uuid,uuid,uuid,bigint,numeric,text,jsonb,jsonb,jsonb)
  from service_role;
notify pgrst, 'reload schema';
commit;
