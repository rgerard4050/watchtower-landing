-- Pause public imports while retaining the price history and Resident privacy boundary.
begin;
revoke execute on function public.record_buyer_public_catalog(jsonb) from service_role;
revoke execute on function public.current_buyer_public_catalog() from service_role;
revoke select on public.buyer_public_catalog_state, public.buyer_public_catalog_snapshots, public.buyer_public_catalog_changes from service_role;
notify pgrst, 'reload schema';
commit;
