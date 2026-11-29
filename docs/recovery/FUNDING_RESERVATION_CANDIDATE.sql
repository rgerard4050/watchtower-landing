-- Candidate only: disposable PostgreSQL rehearsal. Do not apply to hosted databases.
-- A single reconciled budget prevents overlapping balance snapshots from becoming separate funding pools.
begin;
create table public.recovery_funding_budget (
 singleton boolean primary key default true check(singleton),
 available_cents bigint not null check(available_cents>=0),
 external_obligations_cents bigint not null check(external_obligations_cents>=0),
 evidence_reference text not null check(length(btrim(evidence_reference)) between 1 and 500),
 observed_at timestamptz not null,
 expires_at timestamptz not null check(expires_at>observed_at),
 reconciled_by uuid not null references public.operators(id)
);
create table public.recovery_funding_reservations (
 request_id uuid primary key,
 scan_id uuid not null unique references public.scans(id),
 collection_id uuid not null unique references public.scan_collections(id),
 operator_id uuid not null references public.operators(id),
 review_id uuid not null references public.operator_collection_reviews(id),
 resident_cents bigint not null check(resident_cents>=4000),
 driver_cents bigint not null check(driver_cents>=0),
 operating_cents bigint not null check(operating_cents>=0),
 cost_reference text not null check(length(btrim(cost_reference)) between 1 and 500),
 budget_reference text not null,
 reserved_at timestamptz not null default clock_timestamp()
);
alter table public.recovery_funding_budget enable row level security;
alter table public.recovery_funding_reservations enable row level security;
revoke all on public.recovery_funding_budget,public.recovery_funding_reservations from public,anon,authenticated,service_role;
-- No production budget writer or release/settlement command is authorized in this candidate.
create function public.operator_reserve_recovery_funding(
 p_operator_id uuid,p_collection_id uuid,p_request_id uuid,p_operating_cents bigint,p_cost_reference text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare b public.recovery_funding_budget%rowtype; c public.scan_collections%rowtype;
 r public.recovery_funding_reservations%rowtype; v_review public.operator_collection_reviews%rowtype;
 v_resident bigint; v_driver bigint; v_committed numeric;
begin
 perform public.operator_require_valuation_access(p_operator_id);
 if p_request_id is null or p_collection_id is null or p_operating_cents is null or p_operating_cents<0
 or coalesce(length(btrim(p_cost_reference)),0) not between 1 and 500 then
 raise exception using errcode='22023',message='Document recovery operating costs.'; end if;
 -- Serialize all reservations against the same account budget before checking remaining capacity.
 select * into b from public.recovery_funding_budget where singleton for update;
 if not found then raise exception using errcode='55000',message='No reconciled acquisition budget.'; end if;
 select * into c from public.scan_collections where id=p_collection_id for update;
 if not found then raise exception using errcode='55000',message='Collection unavailable.'; end if;
 select * into r from public.recovery_funding_reservations where request_id=p_request_id;
 if found then
 if (r.collection_id,r.operator_id,r.operating_cents,r.cost_reference) is distinct from
 (p_collection_id,p_operator_id,p_operating_cents,btrim(p_cost_reference)) then
 raise exception using errcode='23505',message='Reservation request conflict.'; end if;
 return to_jsonb(r);
 end if;
 if b.observed_at>clock_timestamp() or b.expires_at<=clock_timestamp() then
 raise exception using errcode='55000',message='Funding evidence is stale.'; end if;
 if c.status<>'STAGED_LOCKED' or c.staged_scan_id is null then
 raise exception using errcode='55000',message='Locked collection required.'; end if;
 if not exists(select 1 from public.scans where id=c.staged_scan_id and bounty_status is null)
 or not exists(select 1 from public.material_events where collection_id=c.id and routing_status='ROUTED' and routing_action='OPERATOR_REVIEW') then
 raise exception using errcode='55000',message='Private staged routing required.'; end if;
 select * into v_review from public.operator_collection_reviews where collection_id=c.id order by created_at desc,id desc limit 1;
 if not found or v_review.decision<>'approve' or not v_review.final_photo_reviewed then
 raise exception using errcode='55000',message='Latest Operator review must approve staged evidence.'; end if;
 select (resident_offer_usd*100)::bigint,(driver_offer_usd*100)::bigint into v_resident,v_driver
 from public.scan_offer_estimates_private where scan_id=c.staged_scan_id;
 if not found or v_resident<4000 or v_driver<0 then
 raise exception using errcode='55000',message='Eligible private estimate required.'; end if;
 select coalesce(sum(resident_cents::numeric+driver_cents+operating_cents),0) into v_committed from public.recovery_funding_reservations;
 if v_resident::numeric+v_driver+p_operating_cents+v_committed+b.external_obligations_cents>b.available_cents then
 raise exception using errcode='55000',message='Insufficient reconciled funding.'; end if;
 insert into public.recovery_funding_reservations(request_id,scan_id,collection_id,operator_id,review_id,resident_cents,driver_cents,operating_cents,cost_reference,budget_reference)
 values(p_request_id,c.staged_scan_id,c.id,p_operator_id,v_review.id,v_resident,v_driver,p_operating_cents,btrim(p_cost_reference),b.evidence_reference) returning * into r;
 return to_jsonb(r);
end $$;
revoke all on function public.operator_reserve_recovery_funding(uuid,uuid,uuid,bigint,text) from public,anon,authenticated,service_role;
-- Intentionally no execute grant. The existing publication guard is unchanged.
commit;
