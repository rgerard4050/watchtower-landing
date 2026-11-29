-- Canonical Resident Scanner V1.
-- Local preparation only. Apply deliberately to staging after code review.
-- Production is not authorized by this migration file.

-- ---------------------------------------------------------------------------
-- Capture-level idempotency for /api/scan. This table is server-only.
-- ---------------------------------------------------------------------------

create table public.scan_capture_analyses (
  capture_id uuid primary key,
  resident_user_id uuid not null references auth.users(id),
  status text not null check (status in ('ANALYZING', 'ANALYZED', 'FAILED')),
  analysis jsonb,
  lease_expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  constraint scan_capture_analysis_shape check (
    (status = 'ANALYZED' and jsonb_typeof(analysis) = 'object')
    or (status <> 'ANALYZED' and analysis is null)
  )
);

create index scan_capture_analyses_resident_created_idx
  on public.scan_capture_analyses(resident_user_id, created_at desc);

alter table public.scan_capture_analyses enable row level security;
revoke all on table public.scan_capture_analyses from public, anon, authenticated;
grant select, insert, update, delete on table public.scan_capture_analyses to service_role;

create or replace function public.resident_capture_analysis_begin(
  p_resident_user_id uuid,
  p_capture_id uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_capture public.scan_capture_analyses%rowtype;
  v_inserted boolean;
begin
  if coalesce(auth.jwt()->>'role', '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'Server boundary required.';
  end if;
  if p_resident_user_id is null or p_capture_id is null then
    raise exception using errcode = '22023', message = 'Resident and capture identifiers are required.';
  end if;

  insert into public.scan_capture_analyses(
    capture_id, resident_user_id, status, lease_expires_at
  ) values (
    p_capture_id, p_resident_user_id, 'ANALYZING', now() + interval '2 minutes'
  )
  on conflict (capture_id) do nothing
  returning true into v_inserted;

  select * into v_capture
  from public.scan_capture_analyses
  where capture_id = p_capture_id
  for update;

  if v_capture.resident_user_id <> p_resident_user_id then
    raise exception using errcode = '42501', message = 'Capture is not authorized.';
  end if;
  if v_capture.status = 'ANALYZED' then
    return jsonb_build_object(
      'status', v_capture.status,
      'processAnalysis', false,
      'analysis', v_capture.analysis
    );
  end if;
  if coalesce(v_inserted, false) then
    return jsonb_build_object('status', 'ANALYZING', 'processAnalysis', true);
  end if;
  if v_capture.status = 'FAILED' or v_capture.lease_expires_at <= now() then
    update public.scan_capture_analyses
    set status = 'ANALYZING', analysis = null,
      lease_expires_at = now() + interval '2 minutes', updated_at = now()
    where capture_id = p_capture_id;
    return jsonb_build_object('status', 'ANALYZING', 'processAnalysis', true);
  end if;
  return jsonb_build_object('status', 'ANALYZING', 'processAnalysis', false);
end $$;

create or replace function public.resident_capture_analysis_complete(
  p_resident_user_id uuid,
  p_capture_id uuid,
  p_analysis jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare v_analysis jsonb;
begin
  if coalesce(auth.jwt()->>'role', '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'Server boundary required.';
  end if;
  if jsonb_typeof(p_analysis) <> 'object'
    or p_analysis->>'captureId' <> p_capture_id::text
    or nullif(p_analysis->>'analysisId', '') is null then
    raise exception using errcode = '22023', message = 'Invalid capture analysis.';
  end if;
  update public.scan_capture_analyses
  set status = 'ANALYZED', analysis = p_analysis,
    completed_at = now(), updated_at = now(), lease_expires_at = now()
  where capture_id = p_capture_id and resident_user_id = p_resident_user_id
  returning analysis into v_analysis;
  if v_analysis is null then
    raise exception using errcode = '42501', message = 'Capture is not authorized.';
  end if;
  return jsonb_build_object('status', 'ANALYZED', 'analysis', v_analysis);
end $$;

create or replace function public.resident_capture_analysis_fail(
  p_resident_user_id uuid,
  p_capture_id uuid
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if coalesce(auth.jwt()->>'role', '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'Server boundary required.';
  end if;
  update public.scan_capture_analyses
  set status = 'FAILED', analysis = null, updated_at = now(), lease_expires_at = now()
  where capture_id = p_capture_id and resident_user_id = p_resident_user_id
    and status <> 'ANALYZED';
end $$;

revoke all on function public.resident_capture_analysis_begin(uuid, uuid),
  public.resident_capture_analysis_complete(uuid, uuid, jsonb),
  public.resident_capture_analysis_fail(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.resident_capture_analysis_begin(uuid, uuid),
  public.resident_capture_analysis_complete(uuid, uuid, jsonb),
  public.resident_capture_analysis_fail(uuid, uuid)
  to service_role;

-- ---------------------------------------------------------------------------
-- Explicit resident lifecycle and immutable staging evidence.
-- ---------------------------------------------------------------------------

alter table public.scan_collections
  add column if not exists final_staging_capture_id uuid,
  add column if not exists final_staging_photo_path text,
  add column if not exists staging_confirmed_at timestamptz,
  add column if not exists locked_at timestamptz;

alter table public.scan_collections
  drop constraint if exists scan_collections_status_check;

update public.scan_collections
set status = case status
  when 'open' then case when item_count > 0 then 'READY_TO_STAGE' else 'DRAFT' end
  when 'staged' then 'STAGED_LOCKED'
  when 'abandoned' then 'ABANDONED'
  else status
end;

alter table public.scan_collections
  add constraint scan_collections_status_check
  check (status in ('DRAFT', 'READY_TO_STAGE', 'STAGED_LOCKED', 'ABANDONED'));

alter table public.scan_collections alter column status set default 'DRAFT';
drop index if exists public.scan_collections_one_open_resident;
create unique index scan_collections_one_editable_resident
  on public.scan_collections(resident_user_id)
  where status in ('DRAFT', 'READY_TO_STAGE');

create table public.material_events (
  id uuid primary key default gen_random_uuid(),
  event_type text not null check (event_type = 'material.staged'),
  collection_id uuid not null unique references public.scan_collections(id),
  scan_id uuid not null unique references public.scans(id),
  actor_user_id uuid not null references auth.users(id),
  payload jsonb not null default '{}'::jsonb,
  routing_status text not null default 'PENDING'
    check (routing_status in ('PENDING', 'ROUTED', 'FAILED')),
  routing_action text check (routing_action in ('OPERATOR_REVIEW', 'REQUEST_PICKUP', 'HOLD')),
  routing_reason text,
  routing_policy jsonb,
  created_at timestamptz not null default now(),
  routed_at timestamptz
);

create index material_events_actor_created_idx
  on public.material_events(actor_user_id, created_at desc);
create index material_events_pending_idx
  on public.material_events(created_at)
  where routing_status = 'PENDING';

alter table public.material_events enable row level security;
create policy resident_material_events_select
on public.material_events for select to authenticated
using (
  coalesce((select auth.jwt()->>'is_anonymous')::boolean, false) = false
  and actor_user_id = (select auth.uid())
);
revoke all on table public.material_events from public, anon, authenticated;
grant select on table public.material_events to authenticated;
grant select, insert, update, delete on table public.material_events to service_role;

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values
  ('staging-evidence', 'staging-evidence', false, 10485760, array['image/jpeg']),
  ('pickup-photos', 'pickup-photos', false, 10485760, array['image/jpeg'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy resident_staging_evidence_read
on storage.objects for select to authenticated
using (
  bucket_id = 'staging-evidence'
  and coalesce((select auth.jwt()->>'is_anonymous')::boolean, false) = false
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

create policy resident_pickup_evidence_read
on storage.objects for select to authenticated
using (
  bucket_id = 'pickup-photos'
  and coalesce((select auth.jwt()->>'is_anonymous')::boolean, false) = false
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

create or replace function public.resident_collection_projection(p_collection_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'collectionId', c.id,
    'status', c.status,
    'version', c.version,
    'scanId', c.staged_scan_id,
    'itemCount', c.item_count,
    'advisoryEstimateHighUsd', c.estimated_high_recoverable_usd,
    'estimatedResidentDollars', 0,
    'estimatedWtwr', 0,
    'estimatePolicy', coalesce(c.estimate_policy, jsonb_build_object('name', 'advisory_only_v1')),
    'stagedAt', c.staged_at,
    'lockedAt', c.locked_at,
    'finalStagingCaptureId', c.final_staging_capture_id,
    'finalStagingPhotoPath', c.final_staging_photo_path,
    'stagingConfirmedAt', c.staging_confirmed_at,
    'routing', (
      select jsonb_build_object(
        'eventId', e.id,
        'eventType', e.event_type,
        'status', e.routing_status,
        'action', e.routing_action,
        'reason', e.routing_reason,
        'policy', e.routing_policy,
        'routedAt', e.routed_at
      )
      from public.material_events e
      where e.collection_id = c.id
    ),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id,
        'captureId', i.client_item_id,
        'clientItemId', i.client_item_id,
        'capturedAt', i.captured_at,
        'summary', i.summary,
        'materials', i.normalized_materials,
        'advisoryEstimateLowUsd', i.estimated_value_low,
        'advisoryEstimateHighUsd', i.estimated_value_high,
        'estimatedResidentDollars', 0,
        'estimatedWtwr', 0,
        'confidence', i.confidence,
        'reviewState', i.review_state,
        'evidenceId', i.evidence_id,
        'evidenceStatus', i.evidence_status,
        'evidenceObjectPath', i.evidence_object_path
      ) order by i.captured_at, i.id)
      from public.scan_collection_items i
      where i.collection_id = c.id and i.status = 'accepted'
    ), '[]'::jsonb)
  )
  from public.scan_collections c
  where c.id = p_collection_id;
$$;

create or replace function public.recompute_resident_collection(p_collection_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.scan_collections c
  set item_count = x.item_count,
    estimated_high_recoverable_usd = x.high_usd,
    estimated_resident_dollars = 0,
    estimated_wtwr = 0,
    estimate_policy = jsonb_build_object(
      'name', 'advisory_only_v1',
      'financialAuthority', false,
      'pickupAuthority', false
    ),
    status = case
      when c.status not in ('DRAFT', 'READY_TO_STAGE') then c.status
      when x.item_count = 0 then 'DRAFT'
      when x.pending_evidence = 0 then 'READY_TO_STAGE'
      else 'DRAFT'
    end,
    updated_at = now()
  from (
    select count(*)::integer as item_count,
      coalesce(round(sum(estimated_value_high), 2), 0) as high_usd,
      count(*) filter (where evidence_status <> 'attached')::integer as pending_evidence
    from public.scan_collection_items
    where collection_id = p_collection_id and status = 'accepted'
  ) x
  where c.id = p_collection_id;
end $$;

do $$
declare v_collection_id uuid;
begin
  for v_collection_id in
    select id from public.scan_collections
    where status in ('DRAFT', 'READY_TO_STAGE')
  loop
    perform public.recompute_resident_collection(v_collection_id);
  end loop;
end $$;

create or replace function public.resident_collection_open_or_recover()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_resident public.residents%rowtype;
  v_collection public.scan_collections%rowtype;
begin
  if auth.uid() is null
    or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then
    raise exception using errcode = '42501', message = 'Authentication required.';
  end if;
  select * into v_resident
  from public.residents
  where user_id = auth.uid() and account_status = 'active';
  if not found then
    raise exception using errcode = '42501', message = 'Active Resident context required.';
  end if;
  select * into v_collection
  from public.scan_collections
  where resident_user_id = auth.uid()
    and status in ('DRAFT', 'READY_TO_STAGE', 'STAGED_LOCKED')
  order by created_at desc
  limit 1;
  if not found then
    insert into public.scan_collections(resident_id, resident_user_id, status)
    values (v_resident.id, auth.uid(), 'DRAFT')
    returning * into v_collection;
  end if;
  return public.resident_collection_projection(v_collection.id);
end $$;

create or replace function public.resident_collection_get(p_collection_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_collection public.scan_collections%rowtype;
begin
  select * into v_collection
  from public.scan_collections
  where id = p_collection_id;
  if auth.uid() is null or not found or v_collection.resident_user_id <> auth.uid() then
    raise exception using errcode = '42501', message = 'Collection not authorized.';
  end if;
  return public.resident_collection_projection(v_collection.id);
end $$;

create or replace function public.resident_collection_start_new()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_resident public.residents%rowtype;
  v_collection public.scan_collections%rowtype;
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'Authentication required.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || ':resident_collection', 0));
  select * into v_resident
  from public.residents
  where user_id = auth.uid() and account_status = 'active';
  if not found then
    raise exception using errcode = '42501', message = 'Active Resident context required.';
  end if;
  select * into v_collection
  from public.scan_collections
  where resident_user_id = auth.uid()
    and status in ('DRAFT', 'READY_TO_STAGE')
  order by created_at desc
  limit 1;
  if not found then
    insert into public.scan_collections(resident_id, resident_user_id, status)
    values (v_resident.id, auth.uid(), 'DRAFT')
    returning * into v_collection;
  end if;
  return public.resident_collection_projection(v_collection.id);
end $$;

create or replace function public.resident_collection_add_item(
  p_resident_user_id uuid,
  p_collection_id uuid,
  p_item_id uuid,
  p_client_item_id uuid,
  p_evidence_id uuid,
  p_expected_version bigint,
  p_analysis_id uuid,
  p_analysis_model text,
  p_summary text,
  p_materials jsonb,
  p_estimated_low numeric,
  p_estimated_high numeric,
  p_confidence numeric default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_collection public.scan_collections%rowtype;
  v_item public.scan_collection_items%rowtype;
begin
  if coalesce(auth.jwt()->>'role', '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'Server boundary required.';
  end if;
  select * into v_collection
  from public.scan_collections
  where id = p_collection_id
  for update;
  if not found or v_collection.resident_user_id <> p_resident_user_id then
    raise exception using errcode = '42501', message = 'Collection not authorized.';
  end if;
  select * into v_item
  from public.scan_collection_items
  where collection_id = p_collection_id and client_item_id = p_client_item_id;
  if found then return public.resident_collection_projection(p_collection_id); end if;
  if v_collection.status not in ('DRAFT', 'READY_TO_STAGE') then
    raise exception using errcode = '55000', message = 'Collection is locked and immutable.';
  end if;
  if v_collection.version <> p_expected_version then
    raise exception using errcode = '40001', message = 'Collection version conflict.';
  end if;
  if not exists (
    select 1 from public.scan_capture_analyses a
    where a.capture_id = p_client_item_id
      and a.resident_user_id = p_resident_user_id
      and a.status = 'ANALYZED'
      and a.analysis->>'analysisId' = p_analysis_id::text
  ) then
    raise exception using errcode = '22023', message = 'Canonical capture analysis not found.';
  end if;
  if jsonb_typeof(p_materials) <> 'array' or jsonb_array_length(p_materials) = 0
    or p_estimated_low < 0 or p_estimated_high < p_estimated_low then
    raise exception using errcode = '22023', message = 'Invalid advisory analysis.';
  end if;

  insert into public.scan_collection_items(
    id, collection_id, client_item_id, analysis_id, analysis_model, summary,
    normalized_materials, estimated_value_low, estimated_value_high,
    estimated_resident_dollars, estimated_wtwr, confidence,
    evidence_id, evidence_object_path
  ) values (
    p_item_id, p_collection_id, p_client_item_id, p_analysis_id,
    p_analysis_model, left(p_summary, 2000), p_materials,
    p_estimated_low, p_estimated_high, 0, 0, p_confidence,
    p_evidence_id,
    p_resident_user_id::text || '/' || p_collection_id::text || '/'
      || p_item_id::text || '/' || p_evidence_id::text || '.jpg'
  );
  insert into public.collection_evidence_events(
    evidence_id, collection_item_id, event_type, actor_user_id, actor_context
  ) values (
    p_evidence_id, p_item_id, 'created', p_resident_user_id, 'personal_resident'
  );
  update public.scan_collections
  set version = version + 1
  where id = p_collection_id;
  perform public.recompute_resident_collection(p_collection_id);
  return public.resident_collection_projection(p_collection_id);
end $$;

create or replace function public.resident_collection_attach_evidence(
  p_resident_user_id uuid,
  p_collection_id uuid,
  p_item_id uuid,
  p_evidence_id uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare v_path text;
begin
  if coalesce(auth.jwt()->>'role', '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'Server boundary required.';
  end if;
  update public.scan_collection_items i
  set evidence_status = 'attached'
  from public.scan_collections c
  where i.id = p_item_id and i.collection_id = p_collection_id
    and i.evidence_id = p_evidence_id and c.id = i.collection_id
    and c.resident_user_id = p_resident_user_id
    and c.status in ('DRAFT', 'READY_TO_STAGE')
  returning i.evidence_object_path into v_path;
  if v_path is null then
    raise exception using errcode = '22023', message = 'Collection evidence item not found.';
  end if;
  insert into public.collection_evidence_events(
    evidence_id, collection_item_id, event_type, actor_user_id, actor_context
  )
  select p_evidence_id, p_item_id, 'attached', p_resident_user_id, 'personal_resident'
  where not exists (
    select 1 from public.collection_evidence_events
    where evidence_id = p_evidence_id and event_type = 'attached'
  );
  perform public.recompute_resident_collection(p_collection_id);
  return public.resident_collection_projection(p_collection_id);
end $$;

create or replace function public.resident_collection_remove_item(
  p_collection_id uuid,
  p_item_id uuid,
  p_expected_version bigint
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_collection public.scan_collections%rowtype;
  v_evidence uuid;
begin
  select * into v_collection
  from public.scan_collections
  where id = p_collection_id
  for update;
  if auth.uid() is null or not found or v_collection.resident_user_id <> auth.uid() then
    raise exception using errcode = '42501', message = 'Collection not authorized.';
  end if;
  if v_collection.status not in ('DRAFT', 'READY_TO_STAGE') then
    raise exception using errcode = '55000', message = 'Collection is locked and immutable.';
  end if;
  if v_collection.version <> p_expected_version then
    raise exception using errcode = '40001', message = 'Collection version conflict.';
  end if;
  update public.scan_collection_items
  set status = 'removed', removed_at = now(),
    evidence_cleanup_eligible_at = now() + interval '30 days'
  where id = p_item_id and collection_id = p_collection_id and status = 'accepted'
  returning evidence_id into v_evidence;
  if v_evidence is null then
    raise exception using errcode = '22023', message = 'Accepted item not found.';
  end if;
  insert into public.collection_evidence_events(
    evidence_id, collection_item_id, event_type, actor_user_id, actor_context
  ) values (
    v_evidence, p_item_id, 'cleanup_eligible', auth.uid(), 'personal_resident'
  );
  update public.scan_collections set version = version + 1 where id = p_collection_id;
  perform public.recompute_resident_collection(p_collection_id);
  return public.resident_collection_projection(p_collection_id);
end $$;

create or replace function public.resident_collection_stage(
  p_collection_id uuid,
  p_expected_version bigint,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception using errcode = '55000',
    message = 'Use resident_collection_lock with final staging evidence.';
end $$;

create or replace function public.resident_collection_lock(
  p_collection_id uuid,
  p_expected_version bigint,
  p_idempotency_key uuid,
  p_final_staging_capture_id uuid,
  p_final_staging_photo_path text,
  p_confirmed boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.scan_collections%rowtype;
  v_scan uuid;
  v_summary text;
  v_materials jsonb;
  v_estimated_low numeric;
  v_estimated_high numeric;
  v_policy jsonb;
begin
  select * into c
  from public.scan_collections
  where id = p_collection_id
  for update;
  if auth.uid() is null or not found or c.resident_user_id <> auth.uid() then
    raise exception using errcode = '42501', message = 'Collection not authorized.';
  end if;
  if c.status = 'STAGED_LOCKED' and c.stage_idempotency_key = p_idempotency_key then
    return public.resident_collection_projection(c.id);
  end if;
  if c.status <> 'READY_TO_STAGE' then
    raise exception using errcode = '55000', message = 'Collection is not ready to stage.';
  end if;
  if c.version <> p_expected_version then
    raise exception using errcode = '40001', message = 'Collection version conflict.';
  end if;
  if p_confirmed is not true or p_final_staging_capture_id is null
    or p_final_staging_photo_path <>
      auth.uid()::text || '/' || c.id::text || '/staging/' || p_final_staging_capture_id::text || '.jpg' then
    raise exception using errcode = '22023', message = 'Canonical final staging evidence is required.';
  end if;
  perform public.recompute_resident_collection(c.id);
  select * into c from public.scan_collections where id = c.id;
  if c.item_count = 0 or c.status <> 'READY_TO_STAGE' then
    raise exception using errcode = '55000', message = 'Collection evidence is incomplete.';
  end if;

  select string_agg(i.summary, '; ' order by i.captured_at),
    coalesce(jsonb_agg(distinct m.value), '[]'::jsonb),
    coalesce(sum(i.estimated_value_low), 0),
    coalesce(sum(i.estimated_value_high), 0)
  into v_summary, v_materials, v_estimated_low, v_estimated_high
  from public.scan_collection_items i
  cross join lateral jsonb_array_elements_text(i.normalized_materials) m(value)
  where i.collection_id = c.id and i.status = 'accepted';

  v_policy := jsonb_build_object(
    'name', 'advisory_only_v1',
    'financialAuthority', false,
    'pickupAuthority', false,
    'acceptedValueUsd', null,
    'wtwr', 0
  );
  insert into public.scans(
    resident_id, session_id, summary, items_seen,
    est_low, est_high, accepted_value, accepted,
    bounty_created, bounty_status
  ) values (
    c.resident_id, auth.uid()::text, v_summary, v_materials,
    v_estimated_low, v_estimated_high, null, true, false, null
  ) returning id into v_scan;

  update public.scan_collections
  set status = 'STAGED_LOCKED',
    version = version + 1,
    staged_scan_id = v_scan,
    stage_idempotency_key = p_idempotency_key,
    final_staging_capture_id = p_final_staging_capture_id,
    final_staging_photo_path = p_final_staging_photo_path,
    staging_confirmed_at = now(),
    locked_at = now(),
    staged_at = now(),
    updated_at = now(),
    estimated_resident_dollars = 0,
    estimated_wtwr = 0,
    estimate_policy = v_policy,
    staged_snapshot = jsonb_build_object(
      'items', public.resident_collection_projection(c.id)->'items',
      'estimatePolicy', v_policy,
      'finalStagingCaptureId', p_final_staging_capture_id,
      'finalStagingPhotoPath', p_final_staging_photo_path,
      'confirmed', true
    )
  where id = c.id;

  insert into public.material_events(
    event_type, collection_id, scan_id, actor_user_id, payload
  ) values (
    'material.staged', c.id, v_scan, auth.uid(),
    jsonb_build_object(
      'collectionId', c.id,
      'scanId', v_scan,
      'lifecycle', 'STAGED_LOCKED'
    )
  );
  return public.resident_collection_projection(c.id);
end $$;

create or replace function public.resident_collection_routing_policy(p_collection_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select case
    when c.status <> 'STAGED_LOCKED'
      or c.final_staging_photo_path is null
      or c.staging_confirmed_at is null
      then jsonb_build_object(
        'name', 'canonical_resident_routing_v1',
        'action', 'HOLD',
        'reason', 'The collection is missing a canonical locked staging checkpoint.'
      )
    else jsonb_build_object(
      'name', 'canonical_resident_routing_v1',
      'action', 'OPERATOR_REVIEW',
      'reason', 'Automated pickup eligibility is not approved in V1; an Operator must review canonical staged evidence.'
    )
  end
  from public.scan_collections c
  where c.id = p_collection_id;
$$;

create or replace function public.resident_collection_next_permitted_action(p_collection_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c public.scan_collections%rowtype;
  e public.material_events%rowtype;
  v_policy jsonb;
begin
  select * into c from public.scan_collections where id = p_collection_id;
  if auth.uid() is null or not found or c.resident_user_id <> auth.uid() then
    raise exception using errcode = '42501', message = 'Collection not authorized.';
  end if;
  select * into e from public.material_events where collection_id = c.id;
  if not found then
    raise exception using errcode = '55000', message = 'material.staged event not found.';
  end if;
  v_policy := public.resident_collection_routing_policy(c.id);
  return jsonb_build_object(
    'eventId', e.id,
    'collectionId', c.id,
    'scanId', c.staged_scan_id,
    'lifecycle', c.status,
    'finalStagingEvidenceAvailable', c.final_staging_photo_path is not null,
    'stagingConfirmed', c.staging_confirmed_at is not null,
    'itemCount', c.item_count,
    'nextPermittedAction', v_policy->>'action',
    'reason', v_policy->>'reason',
    'policy', v_policy
  );
end $$;

create or replace function public.resident_material_event_record_routing(
  p_event_id uuid,
  p_collection_id uuid,
  p_routing_action text,
  p_routing_reason text,
  p_policy jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  e public.material_events%rowtype;
  v_policy jsonb;
begin
  if coalesce(auth.jwt()->>'role', '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'Server boundary required.';
  end if;
  select * into e
  from public.material_events
  where id = p_event_id and collection_id = p_collection_id
  for update;
  if not found then
    raise exception using errcode = '22023', message = 'Canonical staged event not found.';
  end if;
  v_policy := public.resident_collection_routing_policy(p_collection_id);
  if p_routing_action <> v_policy->>'action' then
    raise exception using errcode = '42501', message = 'Routing action is not permitted by canonical policy.';
  end if;
  update public.material_events
  set routing_status = 'ROUTED',
    routing_action = p_routing_action,
    routing_reason = left(coalesce(p_routing_reason, v_policy->>'reason'), 1200),
    routing_policy = coalesce(p_policy, '{}'::jsonb) || v_policy,
    routed_at = now()
  where id = e.id;
  return public.resident_collection_projection(p_collection_id);
end $$;

create or replace function public.resident_collection_pickup_status(p_collection_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare c public.scan_collections%rowtype;
begin
  select * into c from public.scan_collections where id = p_collection_id;
  if auth.uid() is null or not found or c.resident_user_id <> auth.uid() then
    raise exception using errcode = '42501', message = 'Collection not authorized.';
  end if;
  return (
    select jsonb_build_object(
      'collectionId', c.id,
      'scanId', c.staged_scan_id,
      'pickupStatus', s.bounty_status,
      'pickupRequested', s.bounty_status is not null,
      'routingAction', e.routing_action,
      'job', case when j.id is null then null else jsonb_build_object(
        'id', j.id, 'status', j.status, 'updatedAt', j.updated_at
      ) end
    )
    from public.scans s
    left join public.material_events e on e.collection_id = c.id
    left join public.jobs j on j.scan_id = s.id and j.status <> 'CANCELLED'
    where s.id = c.staged_scan_id
  );
end $$;

create or replace function public.resident_collection_request_pickup(
  p_collection_id uuid,
  p_pickup_lat numeric,
  p_pickup_lng numeric,
  p_location_accuracy_m numeric,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception using errcode = '55000',
    message = 'Use the server-authorized pickup evidence transition.';
end $$;

create or replace function public.resident_collection_request_pickup_v1(
  p_collection_id uuid,
  p_pickup_lat numeric,
  p_pickup_lng numeric,
  p_location_accuracy_m numeric,
  p_idempotency_key uuid,
  p_pickup_photo_path text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.scan_collections%rowtype;
  s public.scans%rowtype;
  e public.material_events%rowtype;
begin
  select * into c
  from public.scan_collections
  where id = p_collection_id
  for update;
  if auth.uid() is null or not found or c.resident_user_id <> auth.uid() then
    raise exception using errcode = '42501', message = 'Collection not authorized.';
  end if;
  if c.status <> 'STAGED_LOCKED' or c.staged_scan_id is null then
    raise exception using errcode = '55000', message = 'Collection must be staged and locked first.';
  end if;
  select * into e from public.material_events where collection_id = c.id for update;
  if not found or e.routing_status <> 'ROUTED' or e.routing_action <> 'REQUEST_PICKUP' then
    raise exception using errcode = '42501', message = 'Pickup is not authorized by canonical routing policy.';
  end if;
  select * into s from public.scans where id = c.staged_scan_id for update;
  if c.pickup_idempotency_key = p_idempotency_key and s.bounty_status is not null then
    return public.resident_collection_pickup_status(c.id);
  end if;
  if s.bounty_status is not null then
    raise exception using errcode = '55000', message = 'Pickup has already transitioned.';
  end if;
  if p_pickup_lat is null or p_pickup_lat not between -90 and 90
    or p_pickup_lng is null or p_pickup_lng not between -180 and 180
    or p_location_accuracy_m is null or p_location_accuracy_m <= 0
    or p_location_accuracy_m > 100
    or p_pickup_photo_path <>
      auth.uid()::text || '/' || c.id::text || '/' || p_idempotency_key::text || '.jpg' then
    raise exception using errcode = '22023', message = 'Canonical pickup evidence and precise location are required.';
  end if;
  update public.scan_collections
  set pickup_idempotency_key = p_idempotency_key, updated_at = now()
  where id = c.id;
  update public.scans
  set pickup_photo_url = p_pickup_photo_path,
    pickup_photo_at = now(),
    pickup_lat = p_pickup_lat,
    pickup_lng = p_pickup_lng,
    lat = p_pickup_lat,
    lng = p_pickup_lng,
    location_accuracy_m = p_location_accuracy_m,
    bounty_created = true,
    bounty_status = 'open'
  where id = s.id;
  return public.resident_collection_pickup_status(c.id);
end $$;

-- Locked fields and items cannot be changed after the staging checkpoint.
create or replace function public.enforce_locked_collection_immutability()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and old.status = 'STAGED_LOCKED' then
    raise exception using errcode = '55000', message = 'Locked collection cannot be deleted.';
  end if;
  if tg_op = 'UPDATE' and old.status = 'STAGED_LOCKED'
    and (to_jsonb(new) - array['pickup_idempotency_key', 'updated_at']::text[])
      is distinct from
      (to_jsonb(old) - array['pickup_idempotency_key', 'updated_at']::text[]) then
    raise exception using errcode = '55000', message = 'Locked collection fields are immutable.';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

drop trigger if exists enforce_locked_collection_immutability on public.scan_collections;
create trigger enforce_locked_collection_immutability
before update or delete on public.scan_collections
for each row execute function public.enforce_locked_collection_immutability();

create or replace function public.enforce_locked_collection_items_immutability()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare v_collection_id uuid;
begin
  v_collection_id := case when tg_op = 'DELETE' then old.collection_id else new.collection_id end;
  if exists (
    select 1 from public.scan_collections
    where id = v_collection_id and status = 'STAGED_LOCKED'
  ) then
    raise exception using errcode = '55000', message = 'Locked collection items are immutable.';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

drop trigger if exists enforce_locked_collection_items_immutability on public.scan_collection_items;
create trigger enforce_locked_collection_items_immutability
before insert or update or delete on public.scan_collection_items
for each row execute function public.enforce_locked_collection_items_immutability();

-- Keep existing progression semantics aligned with the explicit lifecycle name.
-- The staging slice deliberately omits durable gamification. Install this
-- optional integration only when every prerequisite is present so the core
-- scanner lifecycle cannot be blocked by an unrelated schema slice.
do $optional_gamification$
begin
  if to_regclass('public.mission_definitions') is not null
    and to_regclass('public.material_discoveries') is not null
    and to_regclass('public.learning_completions') is not null
    and to_regclass('public.resident_mission_progress') is not null
    and to_regprocedure(
      'public.gamification_award_xp_internal(uuid,uuid,text,text,text,text,uuid,text,uuid,text,jsonb)'
    ) is not null
    and to_regprocedure(
      'public.gamification_grant_achievement_internal(uuid,uuid,text,text,text)'
    ) is not null then
    execute $mission_function$
      create or replace function public.gamification_refresh_missions_internal(
        p_recipient_user_id uuid,
        p_resident_id uuid
      )
      returns void
      language plpgsql
      security definer
      set search_path = ''
      as $function_body$
      declare
        m public.mission_definitions%rowtype;
        v_progress integer;
        v_target integer;
        v_status text;
        v_xp uuid;
        v_progress_id uuid;
      begin
        for m in select * from public.mission_definitions
          where status = 'active' and 'resident' = any(applicable_contexts)
        loop
          v_target := coalesce((m.criteria->>'target')::integer, 1);
          case m.criteria->>'kind'
            when 'material_category_count' then
              select count(*)::integer into v_progress
              from public.material_discoveries where recipient_user_id = p_recipient_user_id;
            when 'module_completion' then
              select count(*)::integer into v_progress
              from public.learning_completions
              where recipient_user_id = p_recipient_user_id
                and module_id = m.criteria->>'moduleId'
                and module_version = (m.criteria->>'moduleVersion')::integer;
            when 'staged_collection_count' then
              select count(*)::integer into v_progress
              from public.scan_collections
              where resident_user_id = p_recipient_user_id and status = 'STAGED_LOCKED';
            when 'completed_pickup_count' then
              select count(*)::integer into v_progress
              from public.scan_collections c
              join public.scans s on s.id = c.staged_scan_id
              where c.resident_user_id = p_recipient_user_id and s.bounty_status = 'completed';
            else v_progress := 0;
          end case;
          v_status := case when v_progress >= v_target then 'completed' else 'active' end;
          insert into public.resident_mission_progress(
            recipient_user_id, resident_id, mission_code, mission_version,
            progress_value, target_value, status, completed_at
          ) values (
            p_recipient_user_id, p_resident_id, m.mission_code, m.mission_version,
            v_progress, v_target, v_status,
            case when v_status = 'completed' then now() end
          )
          on conflict (recipient_user_id, mission_code, mission_version) do update set
            progress_value = greatest(public.resident_mission_progress.progress_value, excluded.progress_value),
            status = case when public.resident_mission_progress.status = 'completed'
              then 'completed' else excluded.status end,
            completed_at = coalesce(public.resident_mission_progress.completed_at, excluded.completed_at),
            updated_at = now()
          returning id, status, xp_entry_id into v_progress_id, v_status, v_xp;
          if v_status = 'completed' and v_xp is null then
            v_xp := (public.gamification_award_xp_internal(
              p_recipient_user_id, p_resident_id, 'resident', 'mission.completed',
              'mission', m.mission_code || ':' || m.mission_version,
              p_recipient_user_id, 'system_mission', gen_random_uuid(), 'verified',
              jsonb_build_object('missionCode', m.mission_code, 'missionVersion', m.mission_version)
            )).id;
            update public.resident_mission_progress
            set xp_entry_id = v_xp
            where id = v_progress_id and xp_entry_id is null;
          end if;
        end loop;
      end
      $function_body$
    $mission_function$;

    execute $staged_function$
      create or replace function public.gamification_on_collection_staged()
      returns trigger
      language plpgsql
      security definer
      set search_path = ''
      as $function_body$
      begin
        if new.status = 'STAGED_LOCKED' and old.status is distinct from new.status then
          perform public.gamification_award_xp_internal(
            new.resident_user_id, new.resident_id, 'resident', 'collection.staged',
            'collection', new.id::text, new.resident_user_id, 'resident_collection',
            gen_random_uuid(), 'verified', jsonb_build_object('scanId', new.staged_scan_id)
          );
          perform public.gamification_grant_achievement_internal(
            new.resident_user_id, new.resident_id, 'first_bounty_staged', 'collection', new.id::text
          );
          perform public.gamification_refresh_missions_internal(new.resident_user_id, new.resident_id);
        end if;
        return new;
      end
      $function_body$
    $staged_function$;

    drop trigger if exists gamification_collection_staged on public.scan_collections;
    create trigger gamification_collection_staged
    after update of status on public.scan_collections
    for each row
    when (new.status = 'STAGED_LOCKED' and old.status is distinct from new.status)
    execute function public.gamification_on_collection_staged();
  else
    drop trigger if exists gamification_collection_staged on public.scan_collections;
  end if;
end
$optional_gamification$;

-- Explicit function grants. Public defaults are not trusted.
revoke all on function public.resident_collection_stage(uuid, bigint, uuid),
  public.resident_collection_request_pickup(uuid, numeric, numeric, numeric, uuid)
  from public, anon, authenticated, service_role;

revoke all on function public.resident_collection_get(uuid),
  public.resident_collection_start_new(),
  public.resident_collection_lock(uuid, bigint, uuid, uuid, text, boolean),
  public.resident_collection_next_permitted_action(uuid),
  public.resident_collection_request_pickup_v1(uuid, numeric, numeric, numeric, uuid, text)
  from public, anon;
grant execute on function public.resident_collection_get(uuid),
  public.resident_collection_start_new(),
  public.resident_collection_lock(uuid, bigint, uuid, uuid, text, boolean),
  public.resident_collection_next_permitted_action(uuid),
  public.resident_collection_request_pickup_v1(uuid, numeric, numeric, numeric, uuid, text)
  to authenticated;

revoke all on function public.resident_collection_routing_policy(uuid),
  public.resident_material_event_record_routing(uuid, uuid, text, text, jsonb),
  public.enforce_locked_collection_immutability(),
  public.enforce_locked_collection_items_immutability()
  from public, anon, authenticated;
grant execute on function public.resident_collection_routing_policy(uuid),
  public.resident_material_event_record_routing(uuid, uuid, text, text, jsonb)
  to service_role;

grant execute on function public.resident_collection_projection(uuid),
  public.recompute_resident_collection(uuid)
  to service_role;
