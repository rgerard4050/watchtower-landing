-- Disable WATCHTOWER_TICKET_GUEST_ENABLED first. Keep quota and acknowledgement evidence.
begin;
revoke execute on function public.ticket_reserve_upload(uuid,integer,boolean),public.ticket_acknowledge_review(uuid,uuid) from service_role;
commit;
