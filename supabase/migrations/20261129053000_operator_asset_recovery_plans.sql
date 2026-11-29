-- Private operator recovery preparation; does not change custody, valuation or funding.
begin;
create table public.operator_asset_recovery_plans (
 request_id uuid primary key,
 collection_id uuid not null references public.scan_collections(id),
 item_id uuid not null references public.scan_collection_items(id),
 operator_id uuid not null references public.operators(id),
 analysis_id uuid not null,
 collection_version bigint not null check(collection_version>=0),
 pathway text not null check(pathway in ('whole_asset_resale','parts_recovery','material_recycling','specialist_review','hold')),
 buyer_prospect text not null check(length(buyer_prospect)<=500),
 evidence_needed text not null check(length(evidence_needed)<=2000),
 commercial_notes text not null check(length(commercial_notes)<=2000),
 next_action text not null check(length(btrim(next_action)) between 1 and 1000),
 created_at timestamptz not null default clock_timestamp()
);
create index operator_asset_recovery_plans_history_idx on public.operator_asset_recovery_plans(item_id,created_at desc,request_id);
alter table public.operator_asset_recovery_plans enable row level security;
revoke all on public.operator_asset_recovery_plans from public,anon,authenticated,service_role;
create function public.operator_read_asset_recovery_plans(p_operator_id uuid,p_item_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform public.operator_require_valuation_access(p_operator_id);
 return coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc,r.request_id) from
 (select * from public.operator_asset_recovery_plans where item_id=p_item_id order by created_at desc,request_id limit 50) r),'[]'::jsonb);
end $$;
create function public.operator_record_asset_recovery_plan(
 p_operator_id uuid,p_item_id uuid,p_request_id uuid,p_expected_version bigint,
 p_pathway text,p_buyer_prospect text,p_evidence_needed text,p_commercial_notes text,p_next_action text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c public.scan_collections%rowtype; i public.scan_collection_items%rowtype;
 r public.operator_asset_recovery_plans%rowtype;
begin
 perform public.operator_require_valuation_access(p_operator_id);
 if p_item_id is null or p_request_id is null or p_expected_version is null or p_expected_version<0
 or coalesce(p_pathway,'') not in ('whole_asset_resale','parts_recovery','material_recycling','specialist_review','hold')
 or p_buyer_prospect is null or length(p_buyer_prospect)>500 or p_evidence_needed is null or length(p_evidence_needed)>2000
 or p_commercial_notes is null or length(p_commercial_notes)>2000
 or coalesce(length(btrim(p_next_action)),0) not between 1 and 1000 then
 raise exception using errcode='22023',message='Invalid recovery preparation.';
 end if;
 select c0.* into c from public.scan_collections c0 join public.scan_collection_items i0 on i0.collection_id=c0.id
 where i0.id=p_item_id for update of c0;
 if not found then raise exception using errcode='55000',message='Asset unavailable.'; end if;
 select * into i from public.scan_collection_items where id=p_item_id and collection_id=c.id for update;
 if not found then raise exception using errcode='55000',message='Asset unavailable.'; end if;
 select * into r from public.operator_asset_recovery_plans where request_id=p_request_id;
 if not found then
 if c.version<>p_expected_version then raise exception using errcode='40001',message='Collection changed. Refresh the asset.'; end if;
 if c.status not in ('DRAFT','READY_TO_STAGE','STAGED_LOCKED') or i.status<>'accepted' or i.evidence_status<>'attached' then
 raise exception using errcode='55000',message='Asset is not eligible for private recovery preparation.';
 end if;
 insert into public.operator_asset_recovery_plans(request_id,collection_id,item_id,operator_id,analysis_id,collection_version,pathway,buyer_prospect,evidence_needed,commercial_notes,next_action)
 values(p_request_id,c.id,i.id,p_operator_id,i.analysis_id,p_expected_version,p_pathway,btrim(p_buyer_prospect),btrim(p_evidence_needed),btrim(p_commercial_notes),btrim(p_next_action))
 on conflict(request_id) do nothing returning * into r;
 if not found then select * into strict r from public.operator_asset_recovery_plans where request_id=p_request_id; end if;
 end if;
 if (r.item_id,r.collection_id,r.operator_id,r.collection_version,r.pathway,r.buyer_prospect,r.evidence_needed,r.commercial_notes,r.next_action)
 is distinct from (p_item_id,c.id,p_operator_id,p_expected_version,p_pathway,btrim(p_buyer_prospect),btrim(p_evidence_needed),btrim(p_commercial_notes),btrim(p_next_action)) then
 raise exception using errcode='23505',message='Recovery request ID was used for another plan.';
 end if;
 return to_jsonb(r);
end $$;
revoke all on function public.operator_read_asset_recovery_plans(uuid,uuid),public.operator_record_asset_recovery_plan(uuid,uuid,uuid,bigint,text,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.operator_read_asset_recovery_plans(uuid,uuid),public.operator_record_asset_recovery_plan(uuid,uuid,uuid,bigint,text,text,text,text,text) to service_role;
notify pgrst,'reload schema';
commit;
