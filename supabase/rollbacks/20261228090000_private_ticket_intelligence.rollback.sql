-- Suspend the feature without destroying evidence history.
begin;
revoke execute on function public.ticket_resolve_facility(text,text,text,text),public.ticket_document_seen(uuid,text),public.ticket_read_price_bounds(),public.ticket_clear_near_duplicate(uuid,uuid,text),
  public.ticket_record_ingestion(uuid,jsonb,jsonb,jsonb,boolean,text),public.ticket_confirm_settlement(uuid,uuid,text),
  public.ticket_region_benchmark(text,text,text,text,date),public.ticket_export_owner(uuid,uuid[],date,date)
  from public,anon,authenticated,service_role;
revoke all on public.ticket_material_price_bounds,public.ticket_facility_links from service_role;
commit;
