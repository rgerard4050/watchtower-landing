-- Logical rollback preserves nullable valuations, photos and audit records.
begin;
create or replace function public.resident_unvalued_assets_enabled()
returns boolean language sql stable set search_path = '' as $$
  select false;
$$;
commit;
