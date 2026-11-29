create role anon;create role authenticated;create role service_role;
create schema auth;create schema storage;
create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
create table public.operators(id uuid primary key);
create table public.scans(id uuid primary key,bounty_status text);
create table public.scan_collections(id uuid primary key,staged_scan_id uuid unique references public.scans(id),status text not null);
create table public.intakes(id uuid primary key);
create table public.passports(id bigint primary key,intake_id uuid references public.intakes(id));
create table public.jobs(id bigint primary key,scan_id uuid references public.scans(id),driver_id uuid,status text not null,pickup_verified_at timestamptz,intake_id uuid references public.intakes(id),passport_id bigint references public.passports(id));
create table public.job_pickup_evidence(id uuid primary key,job_id bigint references public.jobs(id),scan_id uuid references public.scans(id),driver_user_id uuid,verification_status text,captured_at timestamptz,object_path text);
create table storage.objects(bucket_id text,name text,primary key(bucket_id,name));
create function public.operator_require_valuation_access(p_operator_id uuid) returns void language plpgsql stable set search_path='' as $$begin
if coalesce(auth.jwt()->>'role','')<>'service_role' or not exists(select 1 from public.operators where id=p_operator_id) then raise exception using errcode='42501',message='Operator required';end if;end$$;
