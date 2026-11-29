-- Disabled candidate: isolated rehearsal only; no publication, payout or legacy transition changes.
begin;
create table public.recovery_yard_receipts (
 request_id uuid primary key,
 job_id bigint not null unique references public.jobs(id),
 scan_id uuid not null unique references public.scans(id),
 collection_id uuid not null unique references public.scan_collections(id),
 pickup_evidence_id uuid not null references public.job_pickup_evidence(id),
 operator_id uuid not null references public.operators(id),
 yard_reference text not null check(length(btrim(yard_reference)) between 1 and 500),
 scale_ticket text not null unique check(length(btrim(scale_ticket)) between 1 and 500),
 yard_photo_path text not null unique,
 gross_lb numeric(12,3) not null,
 tare_lb numeric(12,3) not null,
 net_lb numeric(12,3) generated always as(gross_lb-tare_lb) stored,
 material text not null check(length(btrim(material)) between 1 and 200),
 grade text not null check(length(btrim(grade)) between 1 and 200),
 buyer_quote_reference text not null check(length(btrim(buyer_quote_reference)) between 1 and 500),
 intake_id uuid unique references public.intakes(id),
 passport_id bigint unique references public.passports(id),
 created_at timestamptz not null default clock_timestamp(),
 check(gross_lb>tare_lb and tare_lb>=0)
);
alter table public.recovery_yard_receipts enable row level security;
revoke all on public.recovery_yard_receipts from public,anon,authenticated,service_role;
create function public.operator_receive_recovery_load(
 p_operator_id uuid,p_job_id bigint,p_request_id uuid,p_yard_reference text,p_scale_ticket text,
 p_yard_photo_path text,p_gross_lb numeric,p_tare_lb numeric,p_material text,p_grade text,p_buyer_quote_reference text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare j public.jobs%rowtype; c public.scan_collections%rowtype; e public.job_pickup_evidence%rowtype;
 r public.recovery_yard_receipts%rowtype;
begin
 perform public.operator_require_valuation_access(p_operator_id);
 if p_job_id is null or p_job_id<=0 or p_request_id is null
 or coalesce(length(btrim(p_yard_reference)),0) not between 1 and 500
 or coalesce(length(btrim(p_scale_ticket)),0) not between 1 and 500
 or coalesce(length(btrim(p_material)),0) not between 1 and 200
 or coalesce(length(btrim(p_grade)),0) not between 1 and 200
 or coalesce(length(btrim(p_buyer_quote_reference)),0) not between 1 and 500
 or p_gross_lb is null or p_tare_lb is null or p_gross_lb>999999999 or p_tare_lb<0
 or p_gross_lb<=p_tare_lb or p_gross_lb<>round(p_gross_lb,3) or p_tare_lb<>round(p_tare_lb,3)
 or p_yard_photo_path is distinct from p_operator_id::text||'/'||p_job_id::text||'/'||p_request_id::text||'.jpg'
 then raise exception using errcode='22023',message='Document receiving, scale and buyer evidence.';end if;
 select * into j from public.jobs where id=p_job_id for update;
 if not found then raise exception using errcode='55000',message='Job unavailable.';end if;
 select * into r from public.recovery_yard_receipts where request_id=p_request_id;
 if found then
 if (r.job_id,r.operator_id,r.yard_reference,r.scale_ticket,r.yard_photo_path,r.gross_lb,r.tare_lb,r.material,r.grade,r.buyer_quote_reference)
 is distinct from(p_job_id,p_operator_id,btrim(p_yard_reference),btrim(p_scale_ticket),p_yard_photo_path,p_gross_lb,p_tare_lb,btrim(p_material),btrim(p_grade),btrim(p_buyer_quote_reference))
 then raise exception using errcode='23505',message='Receiving request conflict.';end if;
 return to_jsonb(r);end if;
 if j.status<>'PICKUP_VERIFIED' or j.scan_id is null or j.driver_id is null or j.pickup_verified_at is null or j.intake_id is not null or j.passport_id is not null
 then raise exception using errcode='55000',message='Verified active load required.';end if;
 select * into c from public.scan_collections where staged_scan_id=j.scan_id and status='STAGED_LOCKED';
 if not found then raise exception using errcode='55000',message='Canonical collection required.';end if;
 select * into e from public.job_pickup_evidence where job_id=j.id and scan_id=j.scan_id and driver_user_id=j.driver_id and verification_status='VERIFIED' and captured_at=j.pickup_verified_at;
 if not found or not exists(select 1 from storage.objects where bucket_id='driver-pickup-evidence' and name=e.object_path)
 then raise exception using errcode='55000',message='Stored verified pickup evidence required.';end if;
 if not exists(select 1 from storage.objects where bucket_id='intake-evidence' and name=p_yard_photo_path)
 then raise exception using errcode='55000',message='Independent stored yard evidence required.';end if;
 insert into public.recovery_yard_receipts(request_id,job_id,scan_id,collection_id,pickup_evidence_id,operator_id,yard_reference,scale_ticket,yard_photo_path,gross_lb,tare_lb,material,grade,buyer_quote_reference)
 values(p_request_id,j.id,j.scan_id,c.id,e.id,p_operator_id,btrim(p_yard_reference),btrim(p_scale_ticket),p_yard_photo_path,p_gross_lb,p_tare_lb,btrim(p_material),btrim(p_grade),btrim(p_buyer_quote_reference)) returning * into r;
 return to_jsonb(r);
end $$;
-- Receiving records are evidence, not authority to acquire, create documents or settle.
revoke all on function public.operator_receive_recovery_load(uuid,bigint,uuid,text,text,text,numeric,numeric,text,text,text) from public,anon,authenticated,service_role;
commit;
