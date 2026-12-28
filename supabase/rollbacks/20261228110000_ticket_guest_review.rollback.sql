-- Disable WATCHTOWER_TICKET_GUEST_ENABLED first. Keep quota and acknowledgement evidence.
begin;
revoke execute on function public.ticket_reserve_upload(uuid,integer,boolean),public.ticket_acknowledge_review(uuid,uuid) from service_role;
revoke execute on function public.ticket_public_index(),public.ticket_operator_review_queue(uuid,integer),public.ticket_operator_review_facility(uuid,text,jsonb,text),public.ticket_operator_review_bounds(uuid,text,jsonb,text) from public,anon,authenticated,service_role;
commit;
