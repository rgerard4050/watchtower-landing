-- Staging nonpayable pilot. Requires the multi-angle and authorization RPCs.
begin;

-- Install the replacement invariant before removing the legacy single-row key.
-- NULL is reserved for an existing legacy evidence row. Keep those rows intact.
create unique index job_pickup_evidence_job_type_angle_uidx
  on public.job_pickup_evidence (job_id, evidence_type, capture_angle) nulls not distinct;

alter table public.job_pickup_evidence
  add constraint job_pickup_evidence_supported_angle
    check (capture_angle in ('wide','detail','side','rear')),
  drop constraint if exists job_pickup_evidence_job_id_evidence_type_key;

-- The old verifier does not enforce pilot authorization or multi-angle proof.
revoke all on function public.job_verify_pickup(uuid,bigint,uuid,text,timestamptz,numeric,numeric,numeric,jsonb)
  from public,anon,authenticated,service_role;

notify pgrst,'reload schema';
commit;
