-- Production Slice 1: immutable Driver pickup evidence and verified Active Load.
-- Detailed pickup execution belongs to jobs. scans.bounty_status remains the
-- coarse availability/claim state and is intentionally not changed here.

alter table public.jobs drop constraint if exists jobs_status_check;
alter table public.jobs add constraint jobs_status_check check (status in (
  'PENDING','CLAIMED','EN_ROUTE','ARRIVED','PICKUP_VERIFIED','SCANNING','INTAKE',
  'PASSPORT','MARKETPLACE','COMPLETED','CANCELLED'
));
alter table public.jobs add column if not exists pickup_verified_at timestamptz;

alter table public.job_events drop constraint if exists job_events_event_type_check;
alter table public.job_events add constraint job_events_event_type_check check (event_type in (
  'CREATED','CLAIMED','EN_ROUTE','ARRIVED','PICKUP_VERIFIED','SCANNING','INTAKE',
  'PASSPORT','MARKETPLACE','COMPLETED','CANCELLED'
));

create table public.job_pickup_evidence (
  id uuid primary key,
  job_id bigint not null references public.jobs(id) on delete restrict,
  scan_id uuid not null references public.scans(id) on delete restrict,
  driver_user_id uuid not null references public.drivers(user_id) on delete restrict,
  evidence_type text not null default 'DRIVER_PICKUP'
    check (evidence_type = 'DRIVER_PICKUP'),
  object_path text not null unique,
  captured_at timestamptz not null,
  latitude numeric(10,7) not null check (latitude between -90 and 90),
  longitude numeric(10,7) not null check (longitude between -180 and 180),
  gps_accuracy_m numeric(10,2) not null check (gps_accuracy_m > 0 and gps_accuracy_m <= 100),
  ai_verification jsonb not null check (jsonb_typeof(ai_verification) = 'object'),
  verification_status text not null check (verification_status in ('VERIFIED','REJECTED')),
  created_at timestamptz not null default now(),
  unique (job_id, evidence_type),
  unique (id, job_id, scan_id, driver_user_id)
);

create index job_pickup_evidence_driver_idx
  on public.job_pickup_evidence(driver_user_id, captured_at desc);

alter table public.job_pickup_evidence enable row level security;

create policy driver_reads_own_pickup_evidence on public.job_pickup_evidence
for select to authenticated
using (
  coalesce((select auth.jwt()->>'is_anonymous')::boolean, false) = false
  and driver_user_id = (select auth.uid())
);

create policy operators_read_pickup_evidence on public.job_pickup_evidence
for select to authenticated
using (public.is_operator());

revoke all on public.job_pickup_evidence from public, anon, authenticated;
grant select on public.job_pickup_evidence to authenticated;
grant select, insert on public.job_pickup_evidence to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('driver-pickup-evidence', 'driver-pickup-evidence', false, 10485760, array['image/jpeg'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Browser clients may read only evidence attached to their own Driver jobs.
-- Uploads stay behind the authenticated server boundary and use no upsert.
create policy driver_reads_own_pickup_objects on storage.objects
for select to authenticated
using (
  bucket_id = 'driver-pickup-evidence'
  and coalesce((select auth.jwt()->>'is_anonymous')::boolean, false) = false
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and exists (
    select 1 from public.job_pickup_evidence e
    where e.object_path = name and e.driver_user_id = (select auth.uid())
  )
);

create or replace function public.job_verify_pickup(
  p_evidence_id uuid,
  p_job_id bigint,
  p_driver_user_id uuid,
  p_object_path text,
  p_captured_at timestamptz,
  p_latitude numeric,
  p_longitude numeric,
  p_gps_accuracy_m numeric,
  p_ai_verification jsonb
)
returns public.jobs
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_job public.jobs%rowtype;
  v_existing public.job_pickup_evidence%rowtype;
begin
  if coalesce(auth.jwt()->>'role', '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'Server boundary required.';
  end if;

  select * into v_existing from public.job_pickup_evidence where id = p_evidence_id;
  if found then
    if v_existing.job_id <> p_job_id or v_existing.driver_user_id <> p_driver_user_id then
      raise exception using errcode = '42501', message = 'Evidence identity conflict.';
    end if;
    select * into v_job from public.jobs where id = p_job_id;
    return v_job;
  end if;

  select * into v_job from public.jobs where id = p_job_id for update;
  if not found then raise exception using errcode = '22023', message = 'Job not found.'; end if;
  if v_job.driver_id is distinct from p_driver_user_id then
    raise exception using errcode = '42501', message = 'Driver does not own this job.';
  end if;
  if v_job.status <> 'ARRIVED' then
    raise exception using errcode = '55000', message = 'Job must be ARRIVED before pickup verification.';
  end if;
  if not exists (
    select 1 from public.drivers d
    where d.user_id = p_driver_user_id and d.verification_status = 'verified'
  ) then
    raise exception using errcode = '42501', message = 'Verified Driver privilege required.';
  end if;
  if p_object_path <> p_driver_user_id::text || '/' || p_job_id::text || '/' || p_evidence_id::text || '.jpg' then
    raise exception using errcode = '22023', message = 'Invalid Driver evidence path.';
  end if;
  if p_gps_accuracy_m is null or p_gps_accuracy_m <= 0 or p_gps_accuracy_m > 100 then
    raise exception using errcode = '22023', message = 'A precise Driver GPS fix is required.';
  end if;
  if coalesce((p_ai_verification->>'looks_like_staged_material')::boolean, false) is not true then
    raise exception using errcode = '22023', message = 'Pickup evidence could not be verified.';
  end if;

  insert into public.job_pickup_evidence (
    id, job_id, scan_id, driver_user_id, object_path, captured_at,
    latitude, longitude, gps_accuracy_m, ai_verification, verification_status
  ) values (
    p_evidence_id, v_job.id, v_job.scan_id, p_driver_user_id, p_object_path, p_captured_at,
    p_latitude, p_longitude, p_gps_accuracy_m, p_ai_verification, 'VERIFIED'
  );

  update public.jobs
  set status = 'PICKUP_VERIFIED', pickup_verified_at = p_captured_at
  where id = p_job_id
  returning * into v_job;

  return v_job;
end;
$function$;

revoke all on function public.job_verify_pickup(uuid,bigint,uuid,text,timestamptz,numeric,numeric,numeric,jsonb)
  from public, anon, authenticated;
grant execute on function public.job_verify_pickup(uuid,bigint,uuid,text,timestamptz,numeric,numeric,numeric,jsonb)
  to service_role;
