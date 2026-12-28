-- Staging proposal only. Extend the existing private import ledger; no new pricing table.
begin;
create function public.commodity_evidence_batch_valid(p_kind text,p_candidates jsonb)
returns boolean language plpgsql immutable set search_path='' as $$
declare c jsonb; allowed text[]; required text[];
begin
  if p_kind is null or jsonb_typeof(p_candidates) is distinct from 'array' or jsonb_array_length(p_candidates) not between 1 and 200 then return false; end if;
  -- Legacy quote input stays in its original lane.
  if p_kind in ('manual_quote','spreadsheet','scheduled_report') then
    return not exists(select 1 from jsonb_array_elements(p_candidates) r(c)
      where r.c ? 'source_type' or r.c->>'sourceType' is distinct from 'import_candidate'
      or r.c->'verified' is distinct from 'false'::jsonb or r.c->'active' is distinct from 'false'::jsonb);
  end if;
  if p_kind='county_contract_formula' then
    required:=array['contract_id','county','material_label','index_name','index_basis','percentage','transport_arrangement','term_status','document_locator','material_id'];
  elsif p_kind='closed_surplus_auction' then
    required:=array['platform','lot_id','state','county','material_label','closed_at','sale_status','sale_price_usd','price_basis','document_locator','unit','material_id'];
  elsif p_kind='voluntary_buyer_quote' then
    required:=array['quote_id','raw_label','quoted_on','effective_at','expires_at','currency','unit','unit_price','min_weight_lb','max_weight_lb','document_locator','facility_identity','facility_status','yard_id','material_id','grade_id','region_county','grade_status'];
  else return false; end if;
  allowed:=required||array['source_type','verified','active','benchmark_eligible','acquisition_authorized','catalog_version'];
  for c in select value from jsonb_array_elements(p_candidates) loop
    if jsonb_typeof(c) is distinct from 'object' or not (c ?& allowed) or (c-allowed) <> '{}'::jsonb
      or c->>'source_type' is distinct from p_kind or c->'verified' is distinct from 'false'::jsonb
      or c->'active' is distinct from 'false'::jsonb or c->'benchmark_eligible' is distinct from 'false'::jsonb
      or c->'acquisition_authorized' is distinct from 'false'::jsonb then return false; end if;
    if p_kind='county_contract_formula' then
      if c->>'percentage' is null or c->>'percentage' !~ '^\d{1,12}(\.\d{1,8})?$' then return false; end if;
      if (c->>'percentage')::numeric not between 0.00000001 and 100
        or coalesce(c->>'term_status','') not in ('documented_formula','conflicting_bid_terms')
        or coalesce(c->>'index_basis','') not in ('gross_ton','unit_not_explicit') then return false; end if;
    elsif p_kind='closed_surplus_auction' then
      if c->>'sale_status' is distinct from 'sold' or c->>'unit' is distinct from 'lot'
        or c->>'state' is distinct from 'FL' or coalesce(c->>'platform','') not in ('govdeals','gsa')
        or coalesce(c->>'price_basis','') not in ('hammer_price','documented_total')
        or coalesce(c->>'sale_price_usd','') !~ '^\d{1,12}(\.\d{1,8})?$' then return false; end if;
      if (c->>'sale_price_usd')::numeric<=0 then return false; end if;
    else
      if c->>'unit' is distinct from 'lb' or c->>'currency' is distinct from 'USD'
        or coalesce(c->>'unit_price','') !~ '^\d{1,12}(\.\d{1,8})?$'
        or coalesce(c->>'min_weight_lb','') !~ '^\d{1,12}(\.\d{1,8})?$'
        or coalesce(c->>'max_weight_lb','') !~ '^\d{1,12}(\.\d{1,8})?$'
        or jsonb_typeof(c->'facility_identity') is distinct from 'object'
        or not (c->'facility_identity' ?& array['name','city','state','zip'])
        or ((c->'facility_identity')-array['name','city','state','zip'])<>'{}'::jsonb
        or coalesce(c->>'facility_status','') not in ('verified_facility','unverified_facility')
        or coalesce(c->>'grade_status','') not in ('approved_mapping','unverified_grade') then return false; end if;
      if (c->>'unit_price')::numeric<=0 or (c->>'max_weight_lb')::numeric<=0
        or (c->>'max_weight_lb')::numeric<(c->>'min_weight_lb')::numeric then return false; end if;
      if c->>'facility_status'='unverified_facility' and (c->>'yard_id' is not null or c->>'grade_id' is not null or c->>'region_county' is not null) then return false; end if;
      if c->>'facility_status'='verified_facility' and coalesce(c->>'yard_id','') !~ '^place-[a-zA-Z0-9_-]{1,100}$' then return false; end if;
      if (c->>'grade_status'='approved_mapping') is distinct from (c->>'grade_id' is not null) then return false; end if;
    end if;
  end loop;
  return true;
end $$;
alter table public.buyer_rate_import_batches drop constraint buyer_rate_import_batches_source_kind_check;
alter table public.buyer_rate_import_batches add constraint buyer_rate_import_batches_source_kind_check
  check(source_kind in ('manual_quote','spreadsheet','scheduled_report','county_contract_formula','closed_surplus_auction','voluntary_buyer_quote'));
alter table public.buyer_rate_import_batches add constraint buyer_rate_import_batches_evidence_lane_check
  check(public.commodity_evidence_batch_valid(source_kind,candidates));

create function public.operator_record_commodity_evidence_import(
  p_operator_id uuid,p_fingerprint text,p_source_kind text,p_source_reference text,p_authorization_reference text,p_candidates jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare b public.buyer_rate_import_batches%rowtype; c jsonb; f jsonb; ident jsonb;
begin
  perform public.operator_require_valuation_access(p_operator_id);
  if p_source_kind not in ('county_contract_formula','closed_surplus_auction','voluntary_buyer_quote')
    or not public.commodity_evidence_batch_valid(p_source_kind,p_candidates)
    or nullif(trim(p_source_reference),'') is null or nullif(trim(p_authorization_reference),'') is null then
    raise exception using errcode='22023',message='Invalid or cross-lane evidence batch.';
  end if;
  if p_source_kind='voluntary_buyer_quote' then
    for c in select value from jsonb_array_elements(p_candidates) loop
      ident:=c->'facility_identity';
      f:=public.ticket_resolve_facility(ident->>'name',ident->>'city',ident->>'state',ident->>'zip');
      if c->>'yard_id' is distinct from f->>'yard_id' or c->>'region_county' is distinct from f->>'region_county'
        or (c->>'grade_id' is not null and not exists(select 1 from jsonb_array_elements(f->'grade_mappings') g
          where lower(regexp_replace(trim(g->>'raw_label'),'\s+',' ','g'))=lower(regexp_replace(trim(c->>'raw_label'),'\s+',' ','g'))
          and g->>'grade_id'=c->>'grade_id' and g->>'material_id'=c->>'material_id' and nullif(trim(g->>'approval_reference'),'') is not null)) then
        raise exception using errcode='22023',message='Facility or grade mapping changed; review again.';
      end if;
    end loop;
  end if;
  insert into public.buyer_rate_import_batches(fingerprint,source_kind,source_reference,authorization_reference,candidates,recorded_by)
    values(p_fingerprint,p_source_kind,p_source_reference,p_authorization_reference,p_candidates,p_operator_id)
    on conflict(fingerprint) do nothing returning * into b;
  if not found then
    select * into strict b from public.buyer_rate_import_batches where fingerprint=p_fingerprint;
    if (b.source_kind,b.source_reference,b.authorization_reference,b.candidates)
      is distinct from (p_source_kind,p_source_reference,p_authorization_reference,p_candidates) then
      raise exception using errcode='23505',message='Import fingerprint was used for another evidence batch.';
    end if;
  end if;
  return jsonb_build_object('fingerprint',b.fingerprint,'recordedAt',b.recorded_at,'candidateCount',jsonb_array_length(b.candidates));
end $$;
revoke all on function public.operator_record_commodity_evidence_import(uuid,text,text,text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.operator_record_commodity_evidence_import(uuid,text,text,text,text,jsonb) to service_role;
commit;
