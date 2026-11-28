-- Isolated fixture database only.
begin;
do $$
declare
  base_time timestamptz := now() - interval '1 hour';
  report jsonb;
  result jsonb;
begin
  if has_table_privilege('authenticated','public.buyer_public_catalog_state','select')
    or has_column_privilege('authenticated','public.scan_collection_items','estimated_value_high','select')
    or has_column_privilege('authenticated','public.scan_collections','estimated_high_recoverable_usd','select')
    or has_function_privilege('authenticated','public.current_buyer_public_catalog()','execute')
    or has_function_privilege('authenticated','public.resident_collection_release_projection_internal(uuid)','execute') then
    raise exception 'Resident can bypass financial redaction.';
  end if;
  result := public.resident_public_collection_view('{"collectionId":"fixture","advisoryEstimateHighUsd":400,"routing":{"policy":"private","action":"REQUEST_PICKUP"},"items":[{"estimatedValueHigh":400,"identification":{"indicativeValuation":{"kind":"indicative_market","residentLowUsd":120,"grossHighUsd":400,"pricePerLb":5}}},{"identification":null}]}');
  if result::text ~ 'advisoryEstimateHighUsd|estimatedValueHigh|grossHighUsd|pricePerLb|"policy"'
    or result#>>'{routing,action}' is distinct from 'REQUEST_PICKUP'
    or result#>>'{items,0,identification,indicativeValuation,residentLowUsd}' is distinct from '120' then
    raise exception 'Collection projection leaked pricing data or removed the Resident estimate.';
  end if;
  report := jsonb_build_object('sourceId','cmc-orlando','facility','Apopka, FL','url','fixture',
    'approval','fixture permission','observedAt',base_time,'effectiveOn',current_date,'status','available',
    'contentHash',repeat('a',64),'rows',jsonb_build_array(jsonb_build_object('key',repeat('c',64),'rawPrice','1/LB')));
  perform set_config('request.jwt.claims','{"role":"authenticated"}',true);
  begin
    perform public.record_buyer_public_catalog(report);
    raise exception 'Resident can record pricing data.';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  result := public.record_buyer_public_catalog(report);
  if result->>'added' is distinct from '1' then raise exception 'Initial catalog failed: %',result; end if;
  result := public.record_buyer_public_catalog(report);
  if result->>'status' is distinct from 'already_observed' then raise exception 'Retry was not deduplicated.'; end if;
  perform public.record_buyer_public_catalog(report || jsonb_build_object('observedAt',base_time + interval '1 second'));
  result := public.record_buyer_public_catalog(report || jsonb_build_object('observedAt',base_time + interval '2 seconds',
    'contentHash',repeat('b',64),'rows',jsonb_build_array(jsonb_build_object('key',repeat('c',64),'rawPrice','2/LB'))));
  if result->>'changed' is distinct from '1' then raise exception 'Price change was missed: %',result; end if;
  result := public.record_buyer_public_catalog(report || jsonb_build_object('observedAt',base_time + interval '3 seconds'));
  if result->>'changed' is distinct from '1' then raise exception 'Reverted price was missed: %',result; end if;
  if (select count(*) from public.buyer_public_catalog_snapshots) <> 2
    or (select count(*) from public.buyer_public_catalog_changes) <> 3 then
    raise exception 'Historical revisions duplicated or disappeared.';
  end if;
  perform public.record_buyer_public_catalog((report - array['rows','contentHash']) || jsonb_build_object(
    'observedAt',base_time + interval '4 seconds','status','unavailable'));
  if public.current_buyer_public_catalog() <> '[]'::jsonb
    or (select count(*) from public.buyer_public_catalog_snapshots) <> 2 then
    raise exception 'Unavailable source remained active or lost its history.';
  end if;
end $$;
select 'private pricing ACLs, intake deduplication, change and reversion history, outage and Resident redaction passed' as result;
rollback;
