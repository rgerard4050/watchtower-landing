-- Canonical Resident Scanner V1 follow-up.
-- PostgreSQL grants EXECUTE on new functions to PUBLIC by default. Replace
-- those inherited grants with the exact browser/server boundaries used by the
-- scanner checkpoint.

revoke all on function
  public.resident_collection_open_or_recover(),
  public.resident_collection_get(uuid),
  public.resident_collection_start_new(),
  public.resident_collection_remove_item(uuid, uuid, bigint),
  public.resident_collection_lock(uuid, bigint, uuid, uuid, text, boolean),
  public.resident_collection_next_permitted_action(uuid),
  public.resident_collection_pickup_status(uuid),
  public.resident_collection_request_pickup_v1(uuid, numeric, numeric, numeric, uuid, text)
  from public, anon, authenticated, service_role;

grant execute on function
  public.resident_collection_open_or_recover(),
  public.resident_collection_get(uuid),
  public.resident_collection_start_new(),
  public.resident_collection_remove_item(uuid, uuid, bigint),
  public.resident_collection_lock(uuid, bigint, uuid, uuid, text, boolean),
  public.resident_collection_next_permitted_action(uuid),
  public.resident_collection_pickup_status(uuid),
  public.resident_collection_request_pickup_v1(uuid, numeric, numeric, numeric, uuid, text)
  to authenticated;

revoke all on function
  public.resident_collection_add_item(
    uuid, uuid, uuid, uuid, uuid, bigint, uuid, text, text, jsonb, numeric, numeric, numeric
  ),
  public.resident_collection_attach_evidence(uuid, uuid, uuid, uuid),
  public.resident_collection_projection(uuid),
  public.recompute_resident_collection(uuid),
  public.resident_collection_routing_policy(uuid),
  public.resident_material_event_record_routing(uuid, uuid, text, text, jsonb)
  from public, anon, authenticated, service_role;

grant execute on function
  public.resident_collection_add_item(
    uuid, uuid, uuid, uuid, uuid, bigint, uuid, text, text, jsonb, numeric, numeric, numeric
  ),
  public.resident_collection_attach_evidence(uuid, uuid, uuid, uuid),
  public.resident_collection_projection(uuid),
  public.recompute_resident_collection(uuid),
  public.resident_collection_routing_policy(uuid),
  public.resident_material_event_record_routing(uuid, uuid, text, text, jsonb)
  to service_role;

revoke all on function
  public.enforce_locked_collection_immutability(),
  public.enforce_locked_collection_items_immutability()
  from public, anon, authenticated, service_role;
