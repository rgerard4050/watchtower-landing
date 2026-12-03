-- PROPOSAL ONLY. Target mxfpeayghriqoctjzqlz. Apply only after approval.
begin;

create table business_index.website_targets (
  business_id bigint primary key references business_index.businesses(id),
  url text not null check (url ~ '^https://[a-z0-9.-]+/$'),
  association_source_id bigint not null references business_index.sources(id),
  next_due timestamptz not null default now(),
  lease_until timestamptz,
  lease_id uuid,
  consecutive_incomplete integer not null default 0 check (consecutive_incomplete >= 0)
);
create table business_index.website_runs (
  lease_id uuid primary key,
  business_id bigint not null references business_index.website_targets(business_id),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  state text not null default 'running' check (state in ('running','baseline','unchanged','changed','incomplete','abandoned')),
  result jsonb,
  request_count integer check (request_count between 0 and 4),
  response_bytes integer check (response_bytes between 0 and 262144)
);
create index website_targets_due on business_index.website_targets(next_due);
create index website_runs_history on business_index.website_runs(business_id, started_at desc);
alter table business_index.website_targets enable row level security;
alter table business_index.website_runs enable row level security;
revoke all on business_index.website_targets, business_index.website_runs from public, anon, authenticated;

create function public.wt_bi_claim_website_check()
returns table(lease_id uuid, website text)
language plpgsql security definer set search_path = pg_catalog as $$
declare
  selected business_index.website_targets%rowtype;
  claimed uuid := gen_random_uuid();
begin
  if not pg_try_advisory_xact_lock(hashtext('business_index.website_dispatch')) then return; end if;
  if exists (select 1 from business_index.website_runs r where r.started_at > now() - interval '29 minutes') then return; end if;
  select t.* into selected from business_index.website_targets t
  join business_index.businesses b on b.id=t.business_id
  join business_index.sources s on s.id=t.association_source_id and s.business_id=t.business_id
  where t.next_due <= now() and coalesce(t.lease_until, '-infinity') <= now() and b.publication_state='draft'
  order by t.next_due,t.business_id limit 1 for update of t skip locked;
  if not found then return; end if;
  update business_index.website_runs r set state='abandoned',finished_at=now()
  where r.lease_id=selected.lease_id and r.state='running';
  update business_index.website_targets t set lease_id=claimed,lease_until=now()+interval '5 minutes'
  where t.business_id=selected.business_id;
  insert into business_index.website_runs(lease_id,business_id) values(claimed,selected.business_id);
  return query select claimed, selected.url;
end $$;

create function public.wt_bi_finish_website_check(
  p_lease uuid, p_complete boolean, p_fingerprint text, p_evidence jsonb, p_requests integer, p_bytes integer
) returns text language plpgsql security definer set search_path = pg_catalog as $$
declare
  target business_index.website_targets%rowtype;
  previous text;
  outcome text;
begin
  if p_complete is null or p_fingerprint !~ '^[a-f0-9]{64}$' or p_fingerprint is null
     or p_requests is null or p_requests not between 0 and 4
     or p_bytes is null or p_bytes not between 0 and 262144
     or p_evidence is null or octet_length(p_evidence::text)>20000 then raise exception 'Invalid observation'; end if;
  select * into target from business_index.website_targets t
  where t.lease_id=p_lease and t.lease_until>now() for update;
  if not found then
    select state into outcome from business_index.website_runs where lease_id=p_lease and finished_at is not null;
    return coalesce(outcome,'stale_lease');
  end if;
  select result->>'fingerprint' into previous from business_index.website_runs
  where business_id=target.business_id and state in ('baseline','changed','unchanged')
  order by started_at desc limit 1;
  outcome := case when not p_complete then 'incomplete' when previous is null then 'baseline'
      when previous=p_fingerprint then 'unchanged' else 'changed' end;
  update business_index.website_runs set finished_at=now(),state=outcome,
    result=jsonb_build_object('fingerprint',p_fingerprint,'evidence',p_evidence),request_count=p_requests,response_bytes=p_bytes
  where lease_id=p_lease;
  update business_index.website_targets set lease_id=null,lease_until=null,
    consecutive_incomplete=case when p_complete then 0 else least(consecutive_incomplete+1,30) end,
    next_due=now()+case when p_complete then interval '7 days'
      else interval '1 day' * (1 << least(consecutive_incomplete,2)) end
  where business_id=target.business_id;
  return outcome;
end $$;
revoke all on function public.wt_bi_claim_website_check() from public, anon, authenticated;
revoke all on function public.wt_bi_finish_website_check(uuid,boolean,text,jsonb,integer,integer) from public, anon, authenticated;
grant execute on function public.wt_bi_claim_website_check(), public.wt_bi_finish_website_check(uuid,boolean,text,jsonb,integer,integer) to service_role;
commit;
