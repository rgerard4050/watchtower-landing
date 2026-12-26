-- Apply only to an approved Supabase environment. No browser access.
begin;
create schema if not exists sentinel_private;
create table sentinel_private.inquiries (
  receipt uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  ip_hash text not null, key_hash text not null, aliases text[] not null default array[]::text[], fingerprint text not null,
  lead jsonb not null, lease_until timestamptz default now(),
  attempts integer not null default 0, first_try timestamptz, failed_at timestamptz,
  provider_id uuid, delivered_at timestamptz
);
alter table sentinel_private.inquiries enable row level security;
revoke all on sentinel_private.inquiries from public, anon, authenticated;
grant usage on schema sentinel_private to service_role;
grant select,insert,update on sentinel_private.inquiries to service_role;
create policy inquiry_service on sentinel_private.inquiries to service_role using (true) with check (true);
create index inquiry_recent on sentinel_private.inquiries(created_at);
create index inquiry_pending on sentinel_private.inquiries(lease_until) where delivered_at is null and failed_at is null;

create function public.commercial_intake(op text, data jsonb)
returns jsonb language plpgsql security invoker set search_path = pg_catalog, sentinel_private, pg_temp as $$
declare
  item inquiries%rowtype;
  recent timestamptz := now() - interval '24 hours';
begin
  if op = 'ack' then
    update inquiries set delivered_at=now(), provider_id=(data->>'provider')::uuid
      where receipt=(data->>'receipt')::uuid and attempts=(data->>'attempt')::int
      and data->>'provider' is not null and delivered_at is null and failed_at is null;
    if not found then raise exception 'unknown receipt'; end if;
    return '{"status":"delivered"}'::jsonb;
  end if;
  -- Serialize the short admission section only. No network calls inside it.
  perform pg_advisory_xact_lock(673529101);
  if op = 'retry' then
    -- Also retire abandoned leases after a worker crash or prolonged outage.
    update inquiries set failed_at=now() where delivered_at is null and failed_at is null
      and lease_until<=now() and (attempts>=6 or first_try<=now()-interval '23 hours');
    select * into item from inquiries where delivered_at is null and failed_at is null and lease_until <= now()
      order by lease_until limit 1 for update;
    if not found then return '{"status":"empty"}'::jsonb; end if;
  elsif op = 'submit' then
    select * into item from inquiries where created_at > recent
      and ((key_hash=data->>'key' or data->>'key'=any(aliases)) or fingerprint=data->>'fingerprint')
      order by ((key_hash=data->>'key' or data->>'key'=any(aliases))) desc limit 1 for update;
    if found then
      if item.fingerprint <> data->>'fingerprint' then return '{"status":"conflict"}'::jsonb; end if;
      if item.key_hash<>data->>'key' and not (data->>'key'=any(item.aliases)) then
        if cardinality(item.aliases)>=32 then return '{"status":"limited"}'::jsonb; end if;
        update inquiries set aliases=array_append(aliases,data->>'key') where receipt=item.receipt;
      end if;
      return jsonb_build_object('receipt',item.receipt,'status',
        case when item.delivered_at is null then 'queued' else 'delivered' end);
    else
      if (select count(*) from inquiries where created_at > now()-interval '15 minutes'
          and ip_hash=data->>'ip') >= 5 or
         (select count(*) from inquiries where created_at > now()-interval '15 minutes'
          and lead->>'email'=data->'lead'->>'email') >= 3 then
        return '{"status":"limited"}'::jsonb;
      end if;
      insert into inquiries(ip_hash,key_hash,fingerprint,lead)
        values(data->>'ip',data->>'key',data->>'fingerprint',data->'lead') returning * into item;
      return jsonb_build_object('receipt',item.receipt,'status','queued');
    end if;
  else raise exception 'invalid operation';
  end if;
  update inquiries set attempts=attempts+1, first_try=coalesce(first_try,now()),
    lease_until=now()+interval '1 minute' * power(2,attempts)
    where receipt=item.receipt returning * into item;
  return jsonb_build_object('status','dispatch','attempt',item.attempts,'receipt',item.receipt,'lead',item.lead);
end $$;
revoke all on function public.commercial_intake(text,jsonb) from public, anon, authenticated;
grant execute on function public.commercial_intake(text,jsonb) to service_role;
commit;
