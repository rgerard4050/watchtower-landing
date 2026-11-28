begin;

alter table public.resident_secondary_reviews
  add column evidence_revision uuid not null default gen_random_uuid();

create table public.resident_secondary_review_evidence_history (
  revision uuid primary key,
  capture_id uuid not null references public.resident_secondary_reviews(capture_id),
  receipt jsonb not null,
  followup_sha256 text,
  review_status text not null,
  decision jsonb,
  operator_request_id uuid references public.resident_operator_requests(id),
  archived_at timestamptz not null default clock_timestamp()
);
create index resident_secondary_review_history_capture_idx
  on public.resident_secondary_review_evidence_history(capture_id,archived_at);
alter table public.resident_secondary_review_evidence_history enable row level security;
revoke all on public.resident_secondary_review_evidence_history from public,anon,authenticated,service_role;

create function public.resident_archive_secondary_evidence()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if (new.primary_receipt,new.followup_sha256) is not distinct from (old.primary_receipt,old.followup_sha256) then
    return new;
  end if;
  insert into public.resident_secondary_review_evidence_history(
    revision,capture_id,receipt,followup_sha256,review_status,decision,operator_request_id)
  values(old.evidence_revision,old.capture_id,old.primary_receipt,old.followup_sha256,old.status,old.result,old.operator_request_id);
  new.evidence_revision:=gen_random_uuid();
  new.revision:=gen_random_uuid();
  new.status:='queued';
  new.result:=null;
  new.photo_instruction:=null;
  new.operator_request_id:=null;
  new.decided_by:=null;
  new.decision_reason:=null;
  new.attempts:=0;
  new.available_at:=now();
  new.updated_at:=clock_timestamp();
  new.lease_id:=null;
  new.lease_until:=null;
  return new;
end $$;
revoke all on function public.resident_archive_secondary_evidence() from public,anon,authenticated,service_role;
create trigger resident_archive_secondary_evidence before update of primary_receipt,followup_sha256
  on public.resident_secondary_reviews for each row execute function public.resident_archive_secondary_evidence();

-- Called with the matching review row already locked. Same-photo replays and older receipts leave it untouched.
create function public.resident_advance_secondary_evidence(p_capture uuid,p_receipt jsonb,p_reasons text[])
returns void language sql set search_path='' as $$
  update public.resident_secondary_reviews q set
    primary_receipt=p_receipt,
    reason_codes=array(select distinct reason from unnest(q.reason_codes||p_reasons) as codes(reason) order by reason)
  where q.capture_id=p_capture
    and q.resident_id::text=p_receipt->>'residentUserId'
    and q.collection_id::text=p_receipt->>'collectionId'
    and q.capture_id::text=p_receipt->>'captureId'
    and q.primary_receipt->>'imageSha256'=p_receipt->>'imageSha256'
    and p_receipt->>'captureProtocol'='resident_camera_v1'
    and p_receipt->>'mediaType'='image/jpeg'
    and p_receipt#>>'{identification,evidenceOrigin}'='camera_scene'
    and p_receipt->>'analysisId' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    and p_receipt->>'additionalImageSha256' ~ '^[0-9a-f]{64}$'
    and p_receipt->>'additionalImageSha256' is distinct from q.primary_receipt->>'additionalImageSha256'
    and p_receipt->>'additionalImageSha256' is distinct from q.followup_sha256
    and p_receipt->>'issuedAt' ~ '^[0-9]{13}$'
    and (case when q.primary_receipt->>'issuedAt' ~ '^[0-9]{13}$' then q.primary_receipt->>'issuedAt' else '' end)
      < p_receipt->>'issuedAt';
$$;
revoke all on function public.resident_advance_secondary_evidence(uuid,jsonb,text[]) from public,anon,authenticated,service_role;

alter function public.resident_queue_secondary_review(uuid,uuid,jsonb,text[]) rename to resident_queue_secondary_review_v1;
revoke all on function public.resident_queue_secondary_review_v1(uuid,uuid,jsonb,text[]) from public,anon,authenticated,service_role;
create function public.resident_queue_secondary_review(p_resident uuid,p_collection uuid,p_receipt jsonb,p_reasons text[])
returns uuid language plpgsql security definer set search_path='' as $$
declare review_id uuid;
begin
  p_receipt:=p_receipt-'additionalEvidenceObjectPath';
  review_id:=public.resident_queue_secondary_review_v1(p_resident,p_collection,p_receipt,p_reasons);
  perform 1 from public.resident_secondary_reviews where capture_id=review_id for update;
  perform public.resident_advance_secondary_evidence(review_id,p_receipt,p_reasons);
  return review_id;
end $$;
revoke all on function public.resident_queue_secondary_review(uuid,uuid,jsonb,text[]) from public,anon,authenticated,service_role;
grant execute on function public.resident_queue_secondary_review(uuid,uuid,jsonb,text[]) to service_role;

-- A saved asset can contribute its canonical supplemental object after verifying the binding again.
create function public.resident_sync_saved_secondary_evidence(p_capture uuid)
returns void language plpgsql security definer set search_path='' as $$
declare
  work public.resident_secondary_reviews%rowtype;
  receipt jsonb;
  prefix text;
  extra_path text;
begin
  select * into work from public.resident_secondary_reviews where capture_id=p_capture for update;
  if not found then return; end if;
  select analysis into receipt from public.scan_capture_analyses
    where capture_id=p_capture and resident_user_id=work.resident_id and status='ANALYZED';
  if not found or receipt->>'captureProtocol' is distinct from 'resident_camera_v1'
    or receipt->>'mediaType' is distinct from 'image/jpeg'
    or receipt#>>'{identification,evidenceOrigin}' is distinct from 'camera_scene'
    or coalesce(receipt->>'analysisId','') !~ '^[0-9a-f-]{36}$'
    or coalesce(receipt->>'imageSha256','') !~ '^[0-9a-f]{64}$'
    or coalesce(receipt->>'additionalImageSha256','') !~ '^[0-9a-f]{64}$'
    or receipt->>'additionalImageSha256'=receipt->>'imageSha256' then return; end if;
  prefix:=work.resident_id||'/'||work.collection_id||'/'||work.capture_id||'/'||(receipt->>'analysisId');
  extra_path:=prefix||'-additional.jpg';
  if receipt->>'additionalEvidenceObjectPath' is distinct from extra_path or not exists (
    select 1 from storage.objects where bucket_id='collection-evidence' and name=prefix||'.jpg'
  ) or not exists (
    select 1 from storage.objects where bucket_id='collection-evidence' and name=extra_path
  ) then return; end if;
  if exists (select 1 from storage.objects where bucket_id='collection-evidence'
    and name=work.resident_id||'/'||work.collection_id||'/review/'||(receipt->>'additionalImageSha256')||'.jpg') then
    receipt:=receipt-'additionalEvidenceObjectPath';
  end if;
  perform public.resident_advance_secondary_evidence(p_capture,receipt,
    case when receipt#>'{identification,safetyHold}'='true'::jsonb then array['handling_hold'] else array[]::text[] end);
end $$;
revoke all on function public.resident_sync_saved_secondary_evidence(uuid) from public,anon,authenticated,service_role;

create function public.resident_sync_saved_secondary_evidence_trigger()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  perform public.resident_sync_saved_secondary_evidence(new.capture_id);
  return new;
end $$;
revoke all on function public.resident_sync_saved_secondary_evidence_trigger() from public,anon,authenticated,service_role;
create trigger resident_sync_saved_secondary_evidence after insert on public.scan_capture_analyses
  for each row execute function public.resident_sync_saved_secondary_evidence_trigger();

select public.resident_sync_saved_secondary_evidence(q.capture_id)
from public.resident_secondary_reviews q join public.scan_capture_analyses a using(capture_id)
where a.resident_user_id=q.resident_id and a.status='ANALYZED'
  and a.analysis->>'additionalImageSha256' is distinct from q.primary_receipt->>'additionalImageSha256';

-- Match the collection-then-review lock order of the saved inventory writer.
-- Each accepted evidence revision gets an independent handling request key.
alter function public.resident_finish_secondary_review(uuid,uuid,jsonb,boolean) rename to resident_finish_secondary_review_v1;
revoke all on function public.resident_finish_secondary_review_v1(uuid,uuid,jsonb,boolean) from public,anon,authenticated,service_role;
create function public.resident_finish_secondary_review(p_capture uuid,p_lease uuid,p_result jsonb,p_retry boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  work public.resident_secondary_reviews%rowtype;
  outcome text := p_result->>'outcome';
  instruction text := p_result->>'instruction';
  request uuid;
  hold boolean;
begin
  if auth.jwt()->>'role' is distinct from 'service_role' then
    raise exception using errcode='42501',message='Server authorization required.';
  end if;
  perform 1 from public.scan_collections c
    where c.id=(select collection_id from public.resident_secondary_reviews where capture_id=p_capture) for update;
  select * into work from public.resident_secondary_reviews where capture_id=p_capture and status='running'
    and lease_id=p_lease and lease_until>clock_timestamp() for update;
  if not found then return false; end if;
  hold:= 'handling_hold'=any(work.reason_codes)
    or coalesce(p_result#>'{identification,safetyHold}'='true'::jsonb,false);
  if p_retry then
    outcome:=case when work.attempts<3 then 'retry' else 'exception' end;
  elsif hold or (outcome='needs_photo' and work.followup_sha256 is not null) then
    outcome:='exception';
  end if;
  if outcome is null or outcome not in ('retry','needs_photo','complete','exception')
    or (outcome='needs_photo' and (instruction is null or instruction not in ('opposite_side','manufacturer_label','whole_item','material_markings'))) then
    raise exception using errcode='22023',message='Invalid review decision.';
  end if;
  if outcome='exception' and hold then
    request := (public.resident_submit_operator_request(work.resident_id,work.collection_id,work.evidence_revision,
      'handling_review','handling_hold',null,work.primary_receipt)->>'id')::uuid;
  end if;
  update public.resident_secondary_reviews set
    status=case when outcome='retry' then 'queued' else outcome end,
    available_at=now()+make_interval(secs=>30*work.attempts),
    lease_id=null,lease_until=null,revision=gen_random_uuid(),updated_at=clock_timestamp(),
    photo_instruction=case when outcome='needs_photo' then instruction end,operator_request_id=request,
    result=case when outcome<>'retry' then p_result||jsonb_build_object('evidenceRevision',work.evidence_revision) else result end
    where capture_id=p_capture;
  return true;
end $$;
revoke all on function public.resident_finish_secondary_review(uuid,uuid,jsonb,boolean) from public,anon,authenticated,service_role;
grant execute on function public.resident_finish_secondary_review(uuid,uuid,jsonb,boolean) to service_role;

create function public.resident_claim_secondary_review_target(p_capture uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare work public.resident_secondary_reviews%rowtype;
begin
  if auth.jwt()->>'role' is distinct from 'service_role' or p_capture is null then
    raise exception using errcode='42501',message='A server-authorized capture is required.';
  end if;
  update public.resident_secondary_reviews set status='exception',lease_id=null,lease_until=null,
    revision=gen_random_uuid(),updated_at=clock_timestamp()
    where capture_id=p_capture and status='running' and attempts=3 and lease_until<=clock_timestamp();
  select * into work from public.resident_secondary_reviews where capture_id=p_capture and attempts<3
    and ((status='queued' and available_at<=clock_timestamp()) or (status='running' and lease_until<=clock_timestamp()))
    for update skip locked;
  if not found then return null; end if;
  update public.resident_secondary_reviews set status='running',attempts=attempts+1,
    lease_id=gen_random_uuid(),lease_until=clock_timestamp()+interval '90 seconds'
    where capture_id=work.capture_id returning * into work;
  return to_jsonb(work);
end $$;
revoke all on function public.resident_claim_secondary_review_target(uuid) from public,anon,authenticated,service_role;
grant execute on function public.resident_claim_secondary_review_target(uuid) to service_role;

notify pgrst,'reload schema';
commit;
