begin;
alter table public.job_pickup_evidence add column if not exists sha256_hex text, add column if not exists capture_angle text;
create unique index if not exists job_pickup_evidence_job_sha256_uniq on public.job_pickup_evidence(job_id,sha256_hex) where sha256_hex is not null;
create unique index if not exists job_pickup_evidence_object_path_uniq on public.job_pickup_evidence(object_path);
create or replace function public.job_verify_pickup_multi(p_job_id bigint,p_driver_user_id uuid,p_captures jsonb,p_ai_verification jsonb default '{}'::jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare j public.jobs%rowtype; p public.pilot_authorizations%rowtype; c uuid; f jsonb; eid uuid; path text; h text; a text; lat numeric; lng numeric; acc numeric; ts timestamptz; ids uuid[]:='{}'; hashes text[]:='{}'; angles text[]:='{}';
begin
if auth.role() is distinct from 'service_role' then raise exception using errcode='42501',message='Server boundary required'; end if;
if p_job_id is null or p_job_id<=0 or p_driver_user_id is null then raise exception using errcode='22023',message='Invalid job or driver'; end if;
if jsonb_typeof(p_captures) is distinct from 'array' then raise exception using errcode='22023',message='Capture array required'; end if;
if jsonb_array_length(p_captures) not between 2 and 4 then raise exception using errcode='22023',message='Two to four captures required'; end if;
if p_ai_verification->'verified' is distinct from 'true'::jsonb or p_ai_verification->'visually_distinct' is distinct from 'true'::jsonb then raise exception using errcode='22023',message='Affirmative batch visual verification required'; end if;
if not exists(select 1 from public.drivers where user_id=p_driver_user_id and verification_status='verified') then raise exception using errcode='42501',message='Verified driver required'; end if;
select * into j from public.jobs where id=p_job_id for update;
if not found or j.status is distinct from 'ARRIVED' or j.driver_id is distinct from p_driver_user_id or j.scan_id is null then raise exception using errcode='55000',message='Assigned ARRIVED job required'; end if;
select * into p from public.pilot_authorizations where scan_id=j.scan_id for update;
if found and (p.status is distinct from 'active' or p.payment_mode is distinct from 'nonpayable' or p.expires_at<=clock_timestamp() or p.designated_driver_user_id is distinct from p_driver_user_id) then raise exception using errcode='42501',message='Active pilot authorization required'; end if;
select id into c from public.scan_collections where staged_scan_id=j.scan_id order by created_at desc limit 1;
for f in select * from jsonb_array_elements(p_captures) loop
eid:=(f->>'capture_id')::uuid; path:=f->>'object_path'; h:=lower(f->>'sha256_hex'); a:=lower(trim(f->>'capture_angle')); lat:=(f->>'latitude')::numeric; lng:=(f->>'longitude')::numeric; acc:=(f->>'gps_accuracy_m')::numeric; ts:=coalesce((f->>'captured_at')::timestamptz,clock_timestamp());
if eid is null or path is distinct from format('%s/%s/%s/image.jpg',p_driver_user_id,p_job_id,eid) then raise exception using errcode='22023',message='Invalid capture path'; end if;
if h is null or h !~ '^[0-9a-f]{64}$' or a is null or a not in ('wide','detail','side','rear') then raise exception using errcode='22023',message='Invalid hash or angle'; end if;
if lat is null or lng is null or acc is null or not(lat between -90 and 90 and lng between -180 and 180 and acc>0 and acc<=100) then raise exception using errcode='22023',message='Invalid GPS'; end if;
if eid=any(ids) or h=any(hashes) or a=any(angles) then raise exception using errcode='22023',message='Duplicate capture, hash or angle'; end if;
if exists(select 1 from public.job_pickup_evidence e where e.id=eid or e.object_path=path or e.sha256_hex=h) or exists(select 1 from public.resident_capture_valuation_inputs v where lower(v.image_sha256)=h or lower(v.additional_image_sha256)=h) or exists(select 1 from public.resident_operator_requests r where r.collection_id=c and lower(r.image_sha256)=h) or exists(select 1 from public.resident_secondary_reviews r where r.collection_id=c and lower(r.followup_sha256)=h) or exists(select 1 from public.resident_secondary_review_evidence_history x join public.resident_secondary_reviews r on r.capture_id=x.capture_id where r.collection_id=c and lower(x.followup_sha256)=h) then raise exception using errcode='22023',message='Reused evidence hash or identity'; end if;
if not exists(select 1 from storage.objects o where o.bucket_id='driver-pickup-evidence' and o.name=path) then raise exception using errcode='22023',message='Missing storage object'; end if;
ids:=array_append(ids,eid); hashes:=array_append(hashes,h); angles:=array_append(angles,a);
insert into public.job_pickup_evidence(id,job_id,scan_id,driver_user_id,object_path,captured_at,latitude,longitude,gps_accuracy_m,sha256_hex,capture_angle,ai_verification,verification_status) values(eid,p_job_id,j.scan_id,p_driver_user_id,path,ts,lat,lng,acc,h,a,p_ai_verification,'VERIFIED');
end loop;
if not ('wide'=any(angles) and 'detail'=any(angles)) then raise exception using errcode='22023',message='Wide and detail views required'; end if;
update public.jobs set status='PICKUP_VERIFIED',pickup_verified_at=now(),updated_at=now() where id=p_job_id returning * into j;
return jsonb_build_object('job_id',j.id,'job_status',j.status,'pickup_verified_at',j.pickup_verified_at,'verified_count',cardinality(ids));
end; $$;
revoke all on function public.job_verify_pickup_multi(bigint,uuid,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.job_verify_pickup_multi(bigint,uuid,jsonb,jsonb) to service_role;
commit;
