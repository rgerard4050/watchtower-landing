create role anon;
create role authenticated;
create role service_role;
create schema auth;
create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
create table public.operators(id uuid primary key);
create table public.scan_collections(id uuid primary key,status text not null,version bigint not null,estimated_resident_dollars numeric);
create table public.scan_collection_items(id uuid primary key,collection_id uuid not null references public.scan_collections(id),status text not null,evidence_status text not null,analysis_id uuid not null,estimated_value_high numeric);
create function public.operator_require_valuation_access(p_operator_id uuid)
returns void language plpgsql stable set search_path = '' as $$
begin
 if coalesce(auth.jwt()->>'role', '') <> 'service_role'
 or not exists (select 1 from public.operators where id = p_operator_id) then
 raise exception using errcode = '42501', message = 'Operator access is required.';
 end if;
end $$;
revoke all on function public.operator_require_valuation_access(uuid) from public, anon, authenticated, service_role;
