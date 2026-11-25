-- STAGING ONLY (mxfpeayghriqoctjzqlz). Roll back application traffic first.
begin;
drop function public.resident_collection_lock_release(uuid,bigint,uuid,uuid);
drop function public.resident_collection_commit_item_release(uuid,uuid,uuid,bigint,jsonb);
drop function public.resident_collection_open_release(boolean);
drop function public.resident_collection_release_projection(uuid);
drop function public.resident_collection_release_gross(uuid);
grant execute on function public.resident_collection_lock(uuid,bigint,uuid,uuid,text,boolean) to authenticated;
-- Retain immutable offers and the publication guard if the release recorded offers.
do $$
begin
  if not exists (select 1 from public.scan_offer_estimates_private) then
    drop trigger require_funded_resident_collection_pickup on public.scans;
    drop function public.require_funded_resident_collection_pickup();
    drop table public.scan_offer_estimates_private;
  end if;
end $$;
notify pgrst, 'reload schema';
commit;
