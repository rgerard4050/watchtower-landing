begin;
create or replace function public.complete_pilot_job_custody(
  p_job_id bigint,
  p_operator_user_id uuid,
  p_gross_lb numeric,
  p_tare_lb numeric,
  p_estimated_gross_usd numeric default 150.00,
  p_manifest_id bigint default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.jobs%rowtype;
  v_pilot public.pilot_authorizations%rowtype;
  v_intake_id uuid;
  v_passport_id bigint;
  v_net_lb numeric(12,3);
  v_resident_usd numeric(12,2);
  v_driver_usd numeric(12,2);
  v_watchtower_usd numeric(12,2);
  v_settlement public.pilot_nonpayable_settlements%rowtype;
begin
  if coalesce(auth.role(), auth.jwt()->>'role', '') is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Server boundary required.';
  end if;
  if p_job_id is null or p_job_id <= 0 or p_operator_user_id is null then
    raise exception using errcode = '22023', message = 'Valid job and operator are required.';
  end if;
  if p_gross_lb is null or p_tare_lb is null or p_tare_lb < 0 or p_gross_lb <= p_tare_lb then
    raise exception using errcode = '22023', message = 'Gross weight must exceed tare weight with non-negative tare.';
  end if;
  if p_manifest_id is not null then
    raise exception using errcode = '22023', message = 'Manifest linkage is not available in this staging schema.';
  end if;
  select * into v_job from public.jobs where id = p_job_id for update;
  if not found then
    raise exception using errcode = '55000', message = 'Job not found.';
  end if;
  if v_job.status is distinct from 'PICKUP_VERIFIED' or v_job.scan_id is null or v_job.driver_id is null then
    raise exception using errcode = '55000', message = 'Job must be PICKUP_VERIFIED with an assigned driver.';
  end if;
  select * into v_pilot from public.pilot_authorizations
  where scan_id = v_job.scan_id and payment_mode = 'nonpayable'
    and status in ('active', 'consumed') for update;
  if not found then
    raise exception using errcode = '42501', message = 'Active or consumed nonpayable pilot authorization required.';
  end if;
  if v_pilot.authorized_operator_user_id is distinct from p_operator_user_id then
    raise exception using errcode = '42501', message = 'Operator does not match pilot authorization.';
  end if;
  if v_pilot.designated_driver_user_id is distinct from v_job.driver_id then
    raise exception using errcode = '42501', message = 'Driver does not match pilot authorization.';
  end if;
  if v_pilot.status = 'active' and v_pilot.expires_at <= clock_timestamp() then
    raise exception using errcode = '42501', message = 'Pilot authorization expired.';
  end if;
  v_net_lb := round(p_gross_lb - p_tare_lb, 3);
  v_resident_usd := round(coalesce(p_estimated_gross_usd, 0) * 0.30, 2);
  v_driver_usd := round(coalesce(p_estimated_gross_usd, 0) * 0.10, 2);
  v_watchtower_usd := round(coalesce(p_estimated_gross_usd, 0) * 0.60, 2);
  insert into public.intakes (weight_lb) values (v_net_lb) returning id into v_intake_id;
  insert into public.passports (intake_id) values (v_intake_id) returning id into v_passport_id;
  update public.jobs
  set status = 'COMPLETED', intake_id = v_intake_id, passport_id = v_passport_id,
      intake_at = coalesce(intake_at, now()), passport_at = coalesce(passport_at, now()), updated_at = now()
  where id = v_job.id returning * into v_job;
  insert into public.pilot_nonpayable_settlements (
    job_id, scan_id, pilot_authorization_id, intake_id, passport_id, manifest_id,
    payment_mode, payable, estimated_gross_usd, resident_allocation_usd,
    driver_allocation_usd, watchtower_allocation_usd, actual_funds_transferred_usd
  ) values (
    v_job.id, v_job.scan_id, v_pilot.authorization_id, v_intake_id, v_passport_id,
    p_manifest_id, 'nonpayable', false, round(coalesce(p_estimated_gross_usd, 0), 2),
    v_resident_usd, v_driver_usd, v_watchtower_usd, 0.00
  ) returning * into v_settlement;
  return jsonb_build_object('job_id', v_job.id, 'job_status', v_job.status,
    'intake_id', v_intake_id, 'passport_id', v_passport_id, 'manifest_id', p_manifest_id,
    'net_lb', v_net_lb, 'settlement', to_jsonb(v_settlement));
end;
$$;
revoke all on function public.complete_pilot_job_custody(bigint,uuid,numeric,numeric,numeric,bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.complete_pilot_job_custody(bigint,uuid,numeric,numeric,numeric,bigint)
  to service_role;
commit;
