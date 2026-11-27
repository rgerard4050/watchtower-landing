-- Independent contact intake. This table has no payment or valuation side effects.
begin;

create table public.commercial_material_inquiries (
  id uuid primary key,
  business text not null check (char_length(business) between 1 and 120),
  name text not null check (char_length(name) between 1 and 120),
  email text not null check (char_length(email) between 3 and 254),
  location text not null check (char_length(location) between 1 and 120),
  details text not null check (char_length(details) between 1 and 2000),
  received_at timestamptz not null default now()
);

alter table public.commercial_material_inquiries enable row level security;
revoke all on public.commercial_material_inquiries from public, anon, authenticated, service_role;
grant insert, select on public.commercial_material_inquiries to service_role;

commit;
