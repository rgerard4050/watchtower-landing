create role anon; create role authenticated; create role service_role;
create schema auth;
create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
create table public.operators(id uuid primary key);
create table public.scans(id uuid primary key,bounty_status text);
create table public.scan_collections(id uuid primary key,status text not null,staged_scan_id uuid unique references public.scans(id));
create table public.material_events(collection_id uuid references public.scan_collections(id),routing_status text,routing_action text);
create table public.operator_collection_reviews(id uuid primary key,collection_id uuid references public.scan_collections(id),decision text,final_photo_reviewed boolean,created_at timestamptz default now());
create table public.scan_offer_estimates_private(scan_id uuid primary key references public.scans(id),estimated_total_high_usd numeric not null,resident_offer_usd numeric generated always as(round(estimated_total_high_usd*.30,2)) stored,driver_offer_usd numeric generated always as(round(estimated_total_high_usd*.10,2)) stored);
create function public.operator_require_valuation_access(p_operator_id uuid) returns void language plpgsql stable set search_path='' as $$begin
if coalesce(auth.jwt()->>'role','')<>'service_role' or not exists(select 1 from public.operators where id=p_operator_id) then raise exception using errcode='42501',message='Operator required';end if;end$$;
