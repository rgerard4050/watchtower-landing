begin;
create or replace function private.pilot_driver_visible(p_scan_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select not exists(select 1 from public.pilot_authorizations p where p.scan_id=p_scan_id)
 or exists(select 1 from public.pilot_authorizations p where p.scan_id=p_scan_id and p.payment_mode='nonpayable' and p.designated_driver_user_id=auth.uid() and (p.status='consumed' or (p.status='active' and p.expires_at>now())));
$$;
revoke all on function private.pilot_driver_visible(uuid) from public, anon, authenticated;
grant execute on function private.pilot_driver_visible(uuid) to authenticated;
alter policy scans_verified_driver_select on public.scans using (public.is_verified_driver() and (bounty_status='open' or claimed_by=auth.uid()) and private.pilot_driver_visible(id));
alter policy "drivers select own jobs" on public.jobs using (driver_id=auth.uid() and private.pilot_driver_visible(scan_id));
create or replace function public.claim_job(p_job_id bigint)
returns public.jobs language plpgsql security definer set search_path='' as $$
declare v_job public.jobs%rowtype; v_scan public.scans%rowtype; v_pilot public.pilot_authorizations%rowtype;
begin
 if not public.is_verified_driver() then raise exception using errcode='42501',message='Only a verified driver can claim a job.'; end if;
 select * into v_job from public.jobs where id=p_job_id for update;
 if not found then raise exception 'Job % not found.',p_job_id; end if;
 if v_job.status <> 'PENDING' then raise exception 'Job % is not PENDING (status: %).',p_job_id,v_job.status; end if;
 select * into v_scan from public.scans where id=v_job.scan_id for update;
 select * into v_pilot from public.pilot_authorizations where scan_id=v_job.scan_id for update;
 if found then
 if v_pilot.status <> 'active' or v_pilot.payment_mode <> 'nonpayable' or v_pilot.expires_at <= clock_timestamp() or v_pilot.designated_driver_user_id is distinct from auth.uid() or v_pilot.designated_driver_user_id is not distinct from v_pilot.resident_user_id or v_pilot.designated_driver_user_id is not distinct from v_pilot.authorized_operator_user_id then
 raise exception using errcode='42501',message='Valid designated pilot driver authorization required.';
 end if;
 end if;
 if v_scan.pickup_photo_url is null then raise exception 'Bounty has no staged pickup photo yet -- cannot claim.'; end if;
 if v_scan.bounty_status is distinct from 'open' then raise exception 'Underlying bounty is not open (status: %).',v_scan.bounty_status; end if;
 update public.scans set bounty_status='claimed',claimed_by=auth.uid(),claimed_at=now() where id=v_job.scan_id;
 update public.jobs set driver_id=auth.uid(),status='CLAIMED',claimed_at=now() where id=p_job_id returning * into v_job;
 return v_job;
end;
$$;
commit;
