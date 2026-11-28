begin;

-- Each capture gets one review. The row is both the durable job and its decision.
create table public.resident_secondary_reviews (
  capture_id uuid primary key,
  resident_id uuid not null references auth.users(id),
  collection_id uuid not null references public.scan_collections(id),
  primary_receipt jsonb not null,
  reason_codes text[] not null check (cardinality(reason_codes) > 0),
  followup_sha256 text check (followup_sha256 ~ '^[0-9a-f]{64}$'),
  status text not null default 'queued' check (status in ('queued','running','needs_photo','complete','exception')),
  result jsonb,
  photo_instruction text check (photo_instruction in ('opposite_side','manufacturer_label','whole_item','material_markings')),
  operator_request_id uuid references public.resident_operator_requests(id),
  decided_by uuid references public.operators(id),
  decision_reason text,
  attempts smallint not null default 0 check (attempts between 0 and 3),
  available_at timestamptz not null default now(),
  lease_id uuid,
  lease_until timestamptz,
  revision uuid not null default gen_random_uuid(),
  seen_revision uuid,
  updated_at timestamptz not null default now()
);
create index resident_secondary_reviews_owner_idx on public.resident_secondary_reviews(resident_id,updated_at desc);
create unique index resident_secondary_reviews_primary_photo_idx
  on public.resident_secondary_reviews(resident_id,collection_id,(primary_receipt->>'imageSha256'));
create index resident_secondary_reviews_work_idx on public.resident_secondary_reviews(available_at,capture_id)
  where status in ('queued','running');
alter table public.resident_secondary_reviews enable row level security;
revoke all on public.resident_secondary_reviews from public,anon,authenticated,service_role;

create function public.resident_queue_secondary_review(p_resident uuid,p_collection uuid,p_receipt jsonb,p_reasons text[])
returns uuid language plpgsql security definer set search_path='' as $$
declare
  capture uuid := (p_receipt->>'captureId')::uuid;
  hash text := p_receipt->>'imageSha256';
  extra text := p_receipt->>'additionalImageSha256';
  prefix text := p_resident||'/'||p_collection||'/review/';
  existing public.resident_secondary_reviews%rowtype;
begin
  if auth.jwt()->>'role' is distinct from 'service_role' or
    not exists (select 1 from public.scan_collections c join public.residents r on r.id=c.resident_id
      where c.id=p_collection and c.resident_user_id=p_resident and r.user_id=p_resident and r.account_status='active') then
    raise exception using errcode='42501',message='Collection is unavailable.';
  end if;
  if capture is null or p_receipt->>'residentUserId' is distinct from p_resident::text
    or p_receipt->>'collectionId' is distinct from p_collection::text
    or p_receipt->>'captureProtocol' is distinct from 'resident_camera_v1'
    or coalesce(hash,'') !~ '^[0-9a-f]{64}$'
    or (extra is not null and (extra !~ '^[0-9a-f]{64}$' or hash=extra))
    or coalesce(cardinality(p_reasons),0)=0
    or not (p_reasons <@ array['uncertain_identity','valuation_pending','classification_conflict','handling_hold'])
    or not exists (select 1 from storage.objects where bucket_id='collection-evidence' and name=prefix||hash||'.jpg')
    or (extra is not null and not exists (select 1 from storage.objects where bucket_id='collection-evidence' and name=prefix||extra||'.jpg')) then
    raise exception using errcode='22023',message='The review needs its original capture evidence.';
  end if;
  insert into public.resident_secondary_reviews(capture_id,resident_id,collection_id,primary_receipt,reason_codes)
    values(capture,p_resident,p_collection,p_receipt,p_reasons) on conflict do nothing;
  select * into existing from public.resident_secondary_reviews where capture_id=capture;
  if not found then
    select * into existing from public.resident_secondary_reviews where resident_id=p_resident
      and collection_id=p_collection and primary_receipt->>'imageSha256'=hash;
  end if;
  if existing.resident_id<>p_resident or existing.collection_id<>p_collection
    or existing.primary_receipt->>'imageSha256' is distinct from hash then
    raise exception using errcode='23505',message='The capture belongs to a different review.';
  end if;
  return existing.capture_id;
end $$;

create function public.resident_claim_secondary_review()
returns jsonb language plpgsql security definer set search_path='' as $$
declare work public.resident_secondary_reviews%rowtype;
begin
  if auth.jwt()->>'role' is distinct from 'service_role' then
    raise exception using errcode='42501',message='Server authorization required.';
  end if;
  update public.resident_secondary_reviews
    set status='exception',lease_id=null,lease_until=null,revision=gen_random_uuid(),updated_at=now()
    where status='running' and attempts=3 and lease_until<=now();
  select * into work from public.resident_secondary_reviews
    where attempts<3 and ((status='queued' and available_at<=now()) or (status='running' and lease_until<=now()))
    order by available_at,capture_id limit 1 for update skip locked;
  if not found then return null; end if;
  update public.resident_secondary_reviews
    set status='running',attempts=attempts+1,lease_id=gen_random_uuid(),lease_until=now()+interval '90 seconds'
    where capture_id=work.capture_id returning * into work;
  return to_jsonb(work);
end $$;

create function public.resident_finish_secondary_review(p_capture uuid,p_lease uuid,p_result jsonb,p_retry boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  work public.resident_secondary_reviews%rowtype;
  outcome text := p_result->>'outcome';
  instruction text := p_result->>'instruction';
  request uuid;
begin
  if auth.jwt()->>'role' is distinct from 'service_role' then
    raise exception using errcode='42501',message='Server authorization required.';
  end if;
  select * into work from public.resident_secondary_reviews where capture_id=p_capture and status='running'
    and lease_id=p_lease and lease_until>clock_timestamp() for update;
  if not found then return false; end if;

  if 'handling_hold'=any(work.reason_codes) or p_result#>'{identification,safetyHold}'='true'::jsonb then
    if p_retry and work.attempts<3 then outcome:='retry'; else outcome:='exception'; end if;
  elsif p_retry then
    if work.attempts<3 then outcome:='retry'; else outcome:='exception'; end if;
  elsif outcome='needs_photo' and work.followup_sha256 is not null then
    outcome:='exception';
  end if;
  if outcome is null or outcome not in ('retry','needs_photo','complete','exception')
    or (outcome='needs_photo' and (instruction is null or instruction not in ('opposite_side','manufacturer_label','whole_item','material_markings'))) then
    raise exception using errcode='22023',message='Invalid review decision.';
  end if;
  if outcome='exception' and ('handling_hold'=any(work.reason_codes) or p_result#>'{identification,safetyHold}'='true'::jsonb) then
    request := (public.resident_submit_operator_request(work.resident_id,work.collection_id,work.capture_id,
      'handling_review','handling_hold',null,work.primary_receipt)->>'id')::uuid;
  end if;
  update public.resident_secondary_reviews set
    status=case when outcome='retry' then 'queued' else outcome end,
    available_at=now()+make_interval(secs=>30*work.attempts),
    lease_id=null,lease_until=null,revision=gen_random_uuid(),updated_at=now(),
    photo_instruction=case when outcome='needs_photo' then instruction end,
    operator_request_id=request,
    result=case when outcome<>'retry' then p_result else result end
    where capture_id=p_capture;
  return true;
end $$;

create function public.resident_attach_secondary_evidence(p_resident uuid,p_capture uuid,p_hash text)
returns boolean language plpgsql security definer set search_path='' as $$
declare work public.resident_secondary_reviews%rowtype;
begin
  if auth.jwt()->>'role' is distinct from 'service_role' then
    raise exception using errcode='42501',message='Server authorization required.';
  end if;
  select * into work from public.resident_secondary_reviews where capture_id=p_capture and resident_id=p_resident for update;
  if not found then raise exception using errcode='42501',message='Review is unavailable.'; end if;
  if p_hash=work.followup_sha256 then return true; end if;
  if work.status<>'needs_photo' or work.followup_sha256 is not null or coalesce(p_hash,'') !~ '^[0-9a-f]{64}$'
    or p_hash=work.primary_receipt->>'imageSha256' or p_hash=work.primary_receipt->>'additionalImageSha256'
    or not exists (select 1 from storage.objects where bucket_id='collection-evidence' and
      name=p_resident||'/'||work.collection_id||'/review/'||p_hash||'.jpg') then
    raise exception using errcode='22023',message='Capture a different requested view of the same asset.';
  end if;
  update public.resident_secondary_reviews set followup_sha256=p_hash,status='queued',attempts=0,available_at=now(),
    photo_instruction=null,updated_at=now(),revision=gen_random_uuid() where capture_id=p_capture;
  return true;
end $$;

alter table public.resident_operator_requests add column resident_outcome text check (resident_outcome in
  ('keep_private','replace_photo','do_not_move','contact_support'));
alter table public.resident_operator_requests add column resident_seen_at timestamptz;

create function public.operator_secondary_exceptions(p_operator uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform public.operator_require_valuation_access(p_operator);
  return (select coalesce(jsonb_agg(to_jsonb(e) order by e.updated_at desc),'[]'::jsonb) from (
    select capture_id,resident_id,collection_id,reason_codes,updated_at,result,operator_request_id,
      primary_receipt->>'summary' as summary,
      primary_receipt->>'imageSha256' as primary_hash,
      primary_receipt->>'additionalImageSha256' as secondary_hash,
      followup_sha256
    from public.resident_secondary_reviews where status='exception' order by updated_at desc limit 50
  ) e);
end $$;

create function public.operator_close_secondary_exception(p_operator uuid,p_capture uuid,p_outcome text,p_reason text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  perform public.operator_require_valuation_access(p_operator);
  if p_outcome is null or p_outcome not in ('keep_private','do_not_move','contact_support')
    or coalesce(length(btrim(p_reason)),0) not between 1 and 1000 then
    raise exception using errcode='22023',message='A Resident next step and decision reason are required.';
  end if;
  update public.resident_secondary_reviews set status='complete',decided_by=p_operator,decision_reason=btrim(p_reason),
    result=coalesce(result,'{}'::jsonb)||jsonb_build_object('residentOutcome',p_outcome),revision=gen_random_uuid(),updated_at=now()
    where capture_id=p_capture and status='exception' and operator_request_id is null
      and (p_outcome<>'keep_private' or not ('handling_hold'=any(reason_codes)));
  return found;
end $$;

create function public.operator_resolve_resident_request(p_operator uuid,p_request uuid,p_outcome text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare resolution jsonb;
begin
  perform public.operator_require_valuation_access(p_operator);
  if p_outcome is null or p_outcome not in ('keep_private','replace_photo','do_not_move','contact_support') then
    raise exception using errcode='22023',message='Choose the Resident next step.';
  end if;
  perform 1 from public.resident_operator_requests where id=p_request and
    (kind<>'handling_review' or p_outcome in ('do_not_move','contact_support')) for update;
  if not found then raise exception using errcode='22023',message='Choose a safe next step for this request.'; end if;
  resolution := public.operator_review_resident_request(p_operator,p_request,'resolved');
  update public.resident_operator_requests set resident_outcome=p_outcome,reviewed_at=now()
    where id=p_request and resident_outcome is null;
  update public.resident_secondary_reviews set status='complete',decided_by=p_operator,
    result=coalesce(result,'{}'::jsonb)||jsonb_build_object('residentOutcome',p_outcome),revision=gen_random_uuid(),updated_at=now()
    where operator_request_id=p_request and status='exception';
  return resolution;
end $$;

create function public.resident_review_activity(p_resident uuid,p_collection uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if auth.jwt()->>'role' is distinct from 'service_role' then
    raise exception using errcode='42501',message='Server authorization required.';
  end if;
  return (select coalesce(jsonb_agg(to_jsonb(a) order by a.changed desc),'[]'::jsonb) from (
    select * from (
      select j.capture_id as id,j.collection_id,j.capture_id,'secondary' as kind,j.status,
        j.updated_at as changed,j.revision::text as revision,j.seen_revision is distinct from j.revision as unread,
        j.photo_instruction as instruction,
        case when j.status='complete' then j.result->>'residentOutcome' end as outcome,
        i.id as item_id,public.resident_asset_label(j.primary_receipt->>'summary') as asset_label
      from public.resident_secondary_reviews j
      left join public.scan_collection_items i on i.collection_id=j.collection_id and i.client_item_id=j.capture_id
      where j.resident_id=p_resident and (p_collection is null or j.collection_id=p_collection)
      union all
      select q.id,q.collection_id,q.capture_id,q.kind,q.status,coalesce(q.reviewed_at,q.created_at),
        coalesce(q.reviewed_at,q.created_at)::text,
        q.resident_seen_at is distinct from coalesce(q.reviewed_at,q.created_at),null,q.resident_outcome,
        q.item_id,null
      from public.resident_operator_requests q
      where q.resident_user_id=p_resident and (p_collection is null or q.collection_id=p_collection)
    ) history order by changed desc,id limit 100
  ) a);
end $$;

create function public.resident_ack_review_activity(p_resident uuid,p_id uuid,p_kind text,p_revision text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if auth.jwt()->>'role' is distinct from 'service_role' then
    raise exception using errcode='42501',message='Server authorization required.';
  end if;
  if p_kind='secondary' then
    update public.resident_secondary_reviews set seen_revision=revision
      where resident_id=p_resident and capture_id=p_id and revision::text=p_revision;
  else
    update public.resident_operator_requests set resident_seen_at=coalesce(reviewed_at,created_at)
      where resident_user_id=p_resident and id=p_id and kind=p_kind and coalesce(reviewed_at,created_at)::text=p_revision;
  end if;
  return found;
end $$;

revoke all on function public.resident_queue_secondary_review(uuid,uuid,jsonb,text[]),public.resident_claim_secondary_review(),
  public.resident_finish_secondary_review(uuid,uuid,jsonb,boolean),public.resident_attach_secondary_evidence(uuid,uuid,text),
  public.operator_resolve_resident_request(uuid,uuid,text),public.resident_review_activity(uuid,uuid),
  public.operator_secondary_exceptions(uuid),public.operator_close_secondary_exception(uuid,uuid,text,text),
  public.resident_ack_review_activity(uuid,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.resident_queue_secondary_review(uuid,uuid,jsonb,text[]),public.resident_claim_secondary_review(),
  public.resident_finish_secondary_review(uuid,uuid,jsonb,boolean),public.resident_attach_secondary_evidence(uuid,uuid,text),
  public.operator_resolve_resident_request(uuid,uuid,text),public.resident_review_activity(uuid,uuid),
  public.operator_secondary_exceptions(uuid),public.operator_close_secondary_exception(uuid,uuid,text,text),
  public.resident_ack_review_activity(uuid,uuid,text,text) to service_role;

notify pgrst,'reload schema';
commit;
