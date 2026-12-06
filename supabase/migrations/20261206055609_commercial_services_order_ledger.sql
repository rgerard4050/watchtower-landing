begin;

create table public.oas_service_staff (
  user_id uuid primary key references auth.users(id),
  enabled boolean not null default true
);

create table public.oas_service_orders (
  id uuid primary key,
  created_at timestamptz not null default now(),
  sku text not null check (sku in ('OAS-SVC-099-WBR','OAS-SVC-149-VBI','OAS-SVC-299-BAR')),
  intake jsonb not null check (jsonb_typeof(intake) = 'object'),
  state text not null default 'requested' check (state in
    ('requested','quoted','approved','invoiced','paid','fulfilling','verified','delivered')),
  version integer not null default 0 check (version >= 0),
  quote jsonb,
  history jsonb not null default '[]' check (jsonb_typeof(history) = 'array')
);

create index oas_service_orders_recent on public.oas_service_orders (created_at desc, id);

alter table public.oas_service_staff enable row level security;
alter table public.oas_service_orders enable row level security;
revoke all on public.oas_service_staff, public.oas_service_orders from public, anon, authenticated, service_role;
grant select on public.oas_service_staff to service_role;
grant select, insert, update (state,version,quote,history) on public.oas_service_orders to service_role;

commit;
