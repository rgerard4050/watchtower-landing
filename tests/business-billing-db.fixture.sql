-- Disposable PostgreSQL test fixture; never run against an existing database.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create table public.businesses (
  id uuid primary key, auth_id uuid unique, business_name text not null, notes text,
  tier text check(tier in ('Signal','Enforcer','Sentinel')), billing_status text,
  stripe_customer_id text, stripe_subscription_id text, is_supplier boolean not null default false
);
alter table public.businesses enable row level security;
create policy fixture_owner on public.businesses to authenticated
  using (auth_id::text=current_setting('request.jwt.claim.sub',true))
  with check (auth_id::text=current_setting('request.jwt.claim.sub',true));
grant select,insert,update on public.businesses to authenticated;
grant all on public.businesses to service_role;
insert into public.businesses(id,auth_id,business_name,notes,is_supplier)
values('11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','Test supplier','Existing supplier record',true);
