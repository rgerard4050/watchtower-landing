begin;

alter table public.scan_collections
  add constraint scan_collections_id_staged_scan_key unique (id, staged_scan_id);
alter table public.scan_collection_items
  add constraint scan_collection_items_id_collection_key unique (id, collection_id);
alter table public.jobs
  add constraint jobs_id_scan_driver_identity_key unique (id, scan_id, driver_id);

create table public.driver_active_loads (
  id uuid primary key default gen_random_uuid(),
  job_id bigint not null unique,
  scan_id uuid not null,
  collection_id uuid not null,
  driver_user_id uuid not null,
  staging_verification_id uuid not null references public.resident_staging_verifications(id),
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'INTAKE_RECEIVED')),
  pickup_verification_report jsonb not null,
  started_at timestamptz not null default now(),
  intake_id uuid unique references public.intakes(id),
  received_by uuid references public.operators(id),
  received_at timestamptz,
  destination text,
  receipt_reference text,
  gross_lb numeric(12,3),
  tare_lb numeric(12,3),
  net_lb numeric(12,3),
  transfer_idempotency_key uuid unique,
  created_at timestamptz not null default now(),
  unique (id, collection_id),
  constraint driver_active_load_job_identity_fkey
    foreign key (job_id, scan_id, driver_user_id)
    references public.jobs(id, scan_id, driver_id) on delete restrict,
  constraint driver_active_load_collection_scan_fkey
    foreign key (collection_id, scan_id)
    references public.scan_collections(id, staged_scan_id) on delete restrict,
  constraint driver_active_load_transfer_state_check check (
    (status = 'ACTIVE' and intake_id is null and received_by is null and received_at is null
      and destination is null and receipt_reference is null and gross_lb is null and tare_lb is null
      and net_lb is null and transfer_idempotency_key is null)
    or
    (status = 'INTAKE_RECEIVED' and intake_id is not null and received_by is not null
      and received_at is not null and destination is not null and receipt_reference is not null
      and gross_lb > tare_lb and tare_lb >= 0 and net_lb = gross_lb - tare_lb
      and transfer_idempotency_key is not null)
  )
);

create table public.driver_active_load_items (
  id uuid primary key default gen_random_uuid(),
  active_load_id uuid not null references public.driver_active_loads(id) on delete restrict,
  collection_id uuid not null,
  collection_item_id uuid not null unique,
  material_snapshot jsonb not null,
  verification_report jsonb not null,
  created_at timestamptz not null default now(),
  unique (id, active_load_id),
  unique (active_load_id, collection_item_id),
  foreign key (active_load_id, collection_id)
    references public.driver_active_loads(id, collection_id) on delete restrict,
  foreign key (collection_item_id, collection_id)
    references public.scan_collection_items(id, collection_id) on delete restrict
);

create table public.driver_active_load_item_evidence (
  active_load_item_id uuid not null,
  active_load_id uuid not null,
  pickup_evidence_id uuid not null references public.job_pickup_evidence(id) on delete restrict,
  created_at timestamptz not null default now(),
  primary key (active_load_item_id, pickup_evidence_id),
  foreign key (active_load_item_id, active_load_id)
    references public.driver_active_load_items(id, active_load_id) on delete restrict
);

create table public.active_load_events (
  id uuid primary key default gen_random_uuid(),
  active_load_id uuid not null references public.driver_active_loads(id) on delete restrict,
  event_type text not null check (event_type in ('DRIVER_CUSTODY_CONFIRMED', 'CUSTODY_TRANSFERRED_TO_INTAKE')),
  actor_user_id uuid not null references auth.users(id) on delete restrict,
  actor_role text not null check (actor_role in ('driver', 'operator')),
  idempotency_key uuid not null unique,
  metadata jsonb not null,
  created_at timestamptz not null default now()
);

create table public.intake_materials (
  id uuid primary key default gen_random_uuid(),
  intake_id uuid not null references public.intakes(id) on delete restrict,
  passport_id bigint not null references public.passports(id) on delete restrict,
  active_load_id uuid not null,
  active_load_item_id uuid not null unique,
  collection_item_id uuid not null references public.scan_collection_items(id) on delete restrict,
  material_snapshot jsonb not null,
  received_by uuid not null references public.operators(id) on delete restrict,
  received_at timestamptz not null default now(),
  foreign key (active_load_item_id, active_load_id)
    references public.driver_active_load_items(id, active_load_id) on delete restrict
);

create index driver_active_loads_driver_status_idx
  on public.driver_active_loads(driver_user_id, status, started_at desc);
create index driver_active_load_items_load_idx
  on public.driver_active_load_items(active_load_id, created_at);
create index active_load_events_load_idx
  on public.active_load_events(active_load_id, created_at);
create index intake_materials_intake_idx
  on public.intake_materials(intake_id, received_at);

revoke insert, update, delete on public.job_pickup_evidence from service_role;

alter table public.driver_active_loads enable row level security;
alter table public.driver_active_load_items enable row level security;
alter table public.driver_active_load_item_evidence enable row level security;
alter table public.active_load_events enable row level security;
alter table public.intake_materials enable row level security;

revoke all on public.driver_active_loads, public.driver_active_load_items,
  public.driver_active_load_item_evidence, public.active_load_events, public.intake_materials
  from public, anon, authenticated, service_role;
grant select on public.driver_active_loads, public.driver_active_load_items,
  public.driver_active_load_item_evidence, public.active_load_events, public.intake_materials
  to authenticated, service_role;

create policy driver_or_operator_read_active_loads on public.driver_active_loads
  for select to authenticated
  using (
    public.is_operator()
    or (driver_user_id = auth.uid() and exists (
      select 1 from public.drivers d
      where d.user_id = auth.uid() and d.verification_status = 'verified'
    ))
  );

create policy driver_or_operator_read_active_load_items on public.driver_active_load_items
  for select to authenticated
  using (
    public.is_operator()
    or exists (
      select 1 from public.driver_active_loads l
      where l.id = active_load_id and l.driver_user_id = auth.uid()
    )
  );

create policy driver_or_operator_read_active_load_evidence on public.driver_active_load_item_evidence
  for select to authenticated
  using (
    public.is_operator()
    or exists (
      select 1 from public.driver_active_loads l
      where l.id = active_load_id and l.driver_user_id = auth.uid()
    )
  );

create policy driver_or_operator_read_active_load_events on public.active_load_events
  for select to authenticated
  using (
    public.is_operator()
    or exists (
      select 1 from public.driver_active_loads l
      where l.id = active_load_id and l.driver_user_id = auth.uid()
    )
  );

create policy driver_or_operator_read_intake_materials on public.intake_materials
  for select to authenticated
  using (
    public.is_operator()
    or exists (
      select 1 from public.driver_active_loads l
      where l.id = active_load_id and l.driver_user_id = auth.uid()
    )
  );

create function public.reject_active_load_history_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception using errcode = '55000', message = 'Custody history is append-only.';
end;
$$;

create trigger driver_active_load_items_immutable
  before update or delete on public.driver_active_load_items
  for each row execute function public.reject_active_load_history_mutation();
create trigger driver_active_load_item_evidence_immutable
  before update or delete on public.driver_active_load_item_evidence
  for each row execute function public.reject_active_load_history_mutation();
create trigger active_load_events_immutable
  before update or delete on public.active_load_events
  for each row execute function public.reject_active_load_history_mutation();
create trigger intake_materials_immutable
  before update or delete on public.intake_materials
  for each row execute function public.reject_active_load_history_mutation();
revoke all on function public.reject_active_load_history_mutation() from public, anon, authenticated, service_role;

create function public.record_active_load_after_verified_pickup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_collection public.scan_collections%rowtype;
  v_pilot public.pilot_authorizations%rowtype;
  v_staging public.resident_staging_verifications%rowtype;
  v_report jsonb;
  v_load_id uuid := gen_random_uuid();
  v_item record;
  v_load_item_id uuid;
begin
  if coalesce(auth.role(), auth.jwt()->>'role', '') is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Server boundary required.';
  end if;
  if new.scan_id is null or new.driver_id is null then
    raise exception using errcode = '55000', message = 'Verified pickup requires an assigned Driver and Scan.';
  end if;

  select * into v_collection
  from public.scan_collections
  where staged_scan_id = new.scan_id and status = 'STAGED_LOCKED'
  for share;
  if not found then
    raise exception using errcode = '55000', message = 'Locked collection required for Driver custody.';
  end if;

  select * into v_pilot
  from public.pilot_authorizations
  where scan_id = new.scan_id
  for share;
  if not found or v_pilot.status is distinct from 'active'
    or v_pilot.payment_mode is distinct from 'nonpayable'
    or v_pilot.expires_at <= clock_timestamp()
    or v_pilot.designated_driver_user_id is distinct from new.driver_id then
    raise exception using errcode = '42501', message = 'Active nonpayable designated Driver authorization required.';
  end if;

  select * into v_staging
  from public.resident_staging_verifications
  where id = v_pilot.staging_verification_reference
    and collection_id = v_collection.id;
  if not found or v_staging.report->'visuallyMatched' is distinct from 'true'::jsonb then
    raise exception using errcode = '55000', message = 'Verified staging evidence required for Driver custody.';
  end if;

  if v_collection.item_count <= 0
    or jsonb_typeof(v_collection.staged_snapshot->'items') is distinct from 'array'
    or jsonb_array_length(v_collection.staged_snapshot->'items') <> v_collection.item_count
    or (select count(*) from public.scan_collection_items i
        where i.collection_id = v_collection.id and i.status = 'accepted'
          and i.evidence_status = 'attached' and i.review_state is distinct from 'rejected'
          and jsonb_typeof(i.normalized_materials) = 'array'
          and jsonb_array_length(i.normalized_materials) > 0) <> v_collection.item_count
    or exists (
      select 1 from public.scan_collection_items i
      where i.collection_id = v_collection.id and i.status = 'accepted'
        and not exists (
          select 1 from jsonb_array_elements(v_collection.staged_snapshot->'items') s
          where s->>'id' = i.id::text
        )
    )
    or (select count(*) from jsonb_array_elements(v_staging.report->'items')) <> v_collection.item_count
    or exists (
      select 1 from jsonb_array_elements(v_staging.report->'items') s
      where s->>'outcome' is distinct from 'matched'
        or not exists (
          select 1 from public.scan_collection_items i
          where i.collection_id = v_collection.id and i.status = 'accepted'
            and i.id::text = s->>'assetId'
        )
    )
    or exists (
      select 1 from public.scan_collection_items i
      where i.collection_id = v_collection.id and i.status = 'accepted'
        and not exists (
          select 1 from jsonb_array_elements(v_staging.report->'items') s
          where s->>'assetId' = i.id::text and s->>'outcome' = 'matched'
        )
    ) then
    raise exception using errcode = '55000', message = 'Staged material membership is incomplete or changed.';
  end if;

  select e.ai_verification into v_report
  from public.job_pickup_evidence e
  where e.job_id = new.id and e.driver_user_id = new.driver_id
    and e.verification_status = 'VERIFIED'
  order by e.captured_at, e.id
  limit 1;
  if v_report is null or v_report->'verified' is distinct from 'true'::jsonb
    or v_report->'visually_distinct' is distinct from 'true'::jsonb
    or v_report->'collectionId' is distinct from to_jsonb(v_collection.id::text)
    or v_report->'report'->>'phase' is distinct from 'pickup'
    or v_report->'report'->'visuallyMatched' is distinct from 'true'::jsonb
    or v_report->'report'->'findings' is distinct from '[]'::jsonb
    or jsonb_typeof(v_report->'report'->'items') is distinct from 'array'
    or jsonb_array_length(v_report->'report'->'items') <> v_collection.item_count
    or (select count(*) from public.job_pickup_evidence e
        where e.job_id = new.id and e.driver_user_id = new.driver_id
          and e.verification_status = 'VERIFIED') not between 2 and 4
    or exists (
      select 1 from jsonb_array_elements(v_report->'report'->'items') r
      where r->>'outcome' is distinct from 'matched'
        or jsonb_typeof(r->'checkpointPhotoIds') is distinct from 'array'
        or jsonb_array_length(r->'checkpointPhotoIds') = 0
        or not exists (
          select 1 from public.scan_collection_items i
          where i.collection_id = v_collection.id and i.status = 'accepted'
            and i.id::text = r->>'assetId'
        )
        or exists (
          select 1 from jsonb_array_elements_text(r->'checkpointPhotoIds') p(id)
          where not exists (
            select 1 from public.job_pickup_evidence e
            where e.id::text = p.id and e.job_id = new.id
              and e.driver_user_id = new.driver_id and e.verification_status = 'VERIFIED'
          )
        )
    )
    or exists (
      select 1 from public.scan_collection_items i
      where i.collection_id = v_collection.id and i.status = 'accepted'
        and not exists (
          select 1 from jsonb_array_elements(v_report->'report'->'items') r
          where r->>'assetId' = i.id::text and r->>'outcome' = 'matched'
        )
    )
    or exists (
      select 1 from public.job_pickup_evidence e
      where e.job_id = new.id and e.driver_user_id = new.driver_id
        and e.verification_status = 'VERIFIED'
        and not exists (
          select 1
          from jsonb_array_elements(v_report->'report'->'items') r,
               jsonb_array_elements_text(r->'checkpointPhotoIds') p(id)
          where p.id = e.id::text
        )
    ) then
    raise exception using errcode = '55000', message = 'Pickup comparison must match every staged material to stored Driver evidence.';
  end if;

  insert into public.driver_active_loads (
    id, job_id, scan_id, collection_id, driver_user_id,
    staging_verification_id, pickup_verification_report
  ) values (
    v_load_id, new.id, new.scan_id, v_collection.id, new.driver_id,
    v_staging.id, v_report->'report'
  );

  for v_item in
    select i.id, i.summary, i.normalized_materials, i.client_item_id,
      i.analysis_id, i.evidence_id, i.evidence_object_path, r.value as verification
    from public.scan_collection_items i
    join lateral jsonb_array_elements(v_report->'report'->'items') r(value)
      on r.value->>'assetId' = i.id::text
    where i.collection_id = v_collection.id and i.status = 'accepted'
    order by i.id
  loop
    v_load_item_id := gen_random_uuid();
    insert into public.driver_active_load_items (
      id, active_load_id, collection_id, collection_item_id,
      material_snapshot, verification_report
    ) values (
      v_load_item_id, v_load_id, v_collection.id, v_item.id,
      jsonb_build_object(
        'summary', v_item.summary,
        'materials', v_item.normalized_materials,
        'clientItemId', v_item.client_item_id,
        'analysisId', v_item.analysis_id,
        'evidenceId', v_item.evidence_id,
        'sourceEvidencePath', v_item.evidence_object_path
      ),
      v_item.verification
    );

    insert into public.driver_active_load_item_evidence (
      active_load_item_id, active_load_id, pickup_evidence_id
    )
    select v_load_item_id, v_load_id, p.id::uuid
    from jsonb_array_elements_text(v_item.verification->'checkpointPhotoIds') p(id);
  end loop;

  insert into public.active_load_events (
    active_load_id, event_type, actor_user_id, actor_role, idempotency_key, metadata
  ) values (
    v_load_id, 'DRIVER_CUSTODY_CONFIRMED', new.driver_id, 'driver', gen_random_uuid(),
    jsonb_build_object(
      'jobId', new.id, 'scanId', new.scan_id, 'collectionId', v_collection.id,
      'stagingVerificationId', v_staging.id, 'itemCount', v_collection.item_count,
      'pickupVerifiedAt', new.pickup_verified_at
    )
  );
  return new;
end;
$$;

create trigger record_active_load_after_verified_pickup
  after update of status on public.jobs
  for each row
  when (new.status = 'PICKUP_VERIFIED' and old.status is distinct from new.status)
  execute function public.record_active_load_after_verified_pickup();
revoke all on function public.record_active_load_after_verified_pickup() from public, anon, authenticated, service_role;

create function public.receive_driver_active_load(
  p_active_load_id uuid,
  p_operator_user_id uuid,
  p_gross_lb numeric,
  p_tare_lb numeric,
  p_destination text,
  p_receipt_reference text,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_load public.driver_active_loads%rowtype;
  v_job public.jobs%rowtype;
  v_pilot public.pilot_authorizations%rowtype;
  v_intake_id uuid;
  v_passport_id bigint;
  v_net_lb numeric(12,3);
begin
  if coalesce(auth.role(), auth.jwt()->>'role', '') is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Server boundary required.';
  end if;
  if p_active_load_id is null or p_operator_user_id is null or p_idempotency_key is null
    or p_gross_lb is null or p_tare_lb is null or p_tare_lb < 0 or p_gross_lb <= p_tare_lb
    or p_destination is null or length(btrim(p_destination)) not between 1 and 200
    or p_receipt_reference is null or length(btrim(p_receipt_reference)) not between 1 and 200 then
    raise exception using errcode = '22023', message = 'Valid load, receiving details, weights, and idempotency key are required.';
  end if;

  select * into v_load from public.driver_active_loads
  where id = p_active_load_id for update;
  if not found then
    raise exception using errcode = '55000', message = 'Active Load not found.';
  end if;
  if v_load.status = 'INTAKE_RECEIVED' then
    if v_load.transfer_idempotency_key is distinct from p_idempotency_key then
      raise exception using errcode = '23505', message = 'Active Load was already received with another idempotency key.';
    end if;
    return jsonb_build_object(
      'active_load_id', v_load.id, 'status', v_load.status,
      'intake_id', v_load.intake_id,
      'passport_id', (select p.id from public.passports p where p.intake_id = v_load.intake_id),
      'net_lb', v_load.net_lb, 'idempotent_replay', true
    );
  end if;
  if v_load.status is distinct from 'ACTIVE' then
    raise exception using errcode = '55000', message = 'Active Load is not available for Intake transfer.';
  end if;

  select * into v_job from public.jobs where id = v_load.job_id for update;
  if not found or v_job.status is distinct from 'PICKUP_VERIFIED'
    or v_job.scan_id is distinct from v_load.scan_id
    or v_job.driver_id is distinct from v_load.driver_user_id then
    raise exception using errcode = '55000', message = 'Active Load no longer matches its verified Driver job.';
  end if;
  select * into v_pilot from public.pilot_authorizations
  where scan_id = v_load.scan_id for update;
  if not found or v_pilot.status is distinct from 'active'
    or v_pilot.payment_mode is distinct from 'nonpayable'
    or v_pilot.expires_at <= clock_timestamp()
    or v_pilot.designated_driver_user_id is distinct from v_load.driver_user_id
    or v_pilot.authorized_operator_user_id is distinct from p_operator_user_id then
    raise exception using errcode = '42501', message = 'Active designated nonpayable pilot authorization required.';
  end if;
  if not exists (select 1 from public.operators where id = p_operator_user_id)
    or (select count(*) from public.driver_active_load_items where active_load_id = v_load.id)
       <> (select item_count from public.scan_collections where id = v_load.collection_id) then
    raise exception using errcode = '55000', message = 'Complete verified material membership and an authorized operator are required.';
  end if;

  v_net_lb := round(p_gross_lb - p_tare_lb, 3);
  insert into public.intakes (weight_lb, material, operator)
  values (
    v_net_lb,
    (select string_agg(i.material_snapshot->>'summary', ', ' order by i.collection_item_id)
      from public.driver_active_load_items i where i.active_load_id = v_load.id),
    p_operator_user_id::text
  ) returning id into v_intake_id;
  insert into public.passports (intake_id) values (v_intake_id) returning id into v_passport_id;

  insert into public.intake_materials (
    intake_id, passport_id, active_load_id, active_load_item_id,
    collection_item_id, material_snapshot, received_by
  )
  select v_intake_id, v_passport_id, i.active_load_id, i.id,
    i.collection_item_id, i.material_snapshot, p_operator_user_id
  from public.driver_active_load_items i
  where i.active_load_id = v_load.id;

  update public.driver_active_loads
  set status = 'INTAKE_RECEIVED', intake_id = v_intake_id,
    received_by = p_operator_user_id, received_at = now(),
    destination = btrim(p_destination), receipt_reference = btrim(p_receipt_reference),
    gross_lb = p_gross_lb, tare_lb = p_tare_lb, net_lb = v_net_lb,
    transfer_idempotency_key = p_idempotency_key
  where id = v_load.id
  returning * into v_load;

  update public.jobs
  set status = 'COMPLETED', intake_id = v_intake_id, passport_id = v_passport_id,
    intake_at = coalesce(intake_at, now()), passport_at = coalesce(passport_at, now()),
    updated_at = now()
  where id = v_job.id;

  update public.pilot_authorizations
  set status = 'consumed', consumed_at = coalesce(consumed_at, now())
  where authorization_id = v_pilot.authorization_id;

  insert into public.active_load_events (
    active_load_id, event_type, actor_user_id, actor_role, idempotency_key, metadata
  ) values (
    v_load.id, 'CUSTODY_TRANSFERRED_TO_INTAKE', p_operator_user_id, 'operator',
    p_idempotency_key,
    jsonb_build_object(
      'jobId', v_job.id, 'intakeId', v_intake_id, 'passportId', v_passport_id,
      'destination', v_load.destination, 'receiptReference', v_load.receipt_reference,
      'grossLb', v_load.gross_lb, 'tareLb', v_load.tare_lb, 'netLb', v_load.net_lb,
      'materialCount', (select count(*) from public.intake_materials where active_load_id = v_load.id)
    )
  );

  insert into public.pilot_nonpayable_settlements (
    job_id, scan_id, pilot_authorization_id, intake_id, passport_id, manifest_id,
    payment_mode, payable, estimated_gross_usd, resident_allocation_usd,
    driver_allocation_usd, watchtower_allocation_usd, actual_funds_transferred_usd
  ) values (
    v_job.id, v_job.scan_id, v_pilot.authorization_id, v_intake_id, v_passport_id,
    null, 'nonpayable', false, 0, 0, 0, 0, 0
  );

  return jsonb_build_object(
    'active_load_id', v_load.id, 'status', v_load.status,
    'intake_id', v_intake_id, 'passport_id', v_passport_id,
    'net_lb', v_net_lb, 'idempotent_replay', false
  );
end;
$$;

revoke all on function public.receive_driver_active_load(uuid,uuid,numeric,numeric,text,text,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.receive_driver_active_load(uuid,uuid,numeric,numeric,text,text,uuid)
  to service_role;
revoke all on function public.complete_pilot_job_custody(bigint,uuid,numeric,numeric,numeric,bigint)
  from public, anon, authenticated, service_role;

notify pgrst, 'reload schema';
commit;
