-- Staging mxfpeayghriqoctjzqlz only. No public schema or website job changes.
create table business_index.registry_cursor (
 provider_key text primary key references business_index.ingest_providers,
 next_offset int not null default 12000 check(next_offset between 12000 and 24000),
 request_id bigint, requested_at timestamptz, failures int not null default 0,
 last_error text, finished boolean not null default false, enabled boolean not null default false
);
create table business_index.registry_payload (
 acquisition_id text primary key references business_index.ingest_acquisitions,
 raw_json text not null
);
alter table business_index.registry_cursor enable row level security;
alter table business_index.registry_payload enable row level security;
revoke all on business_index.registry_cursor,business_index.registry_payload from public,anon,authenticated,service_role;
insert into business_index.registry_cursor(provider_key)
select provider_key from business_index.ingest_acquisitions
where provider_key in ('ny-dos-active-corporations','co-sos-business-entities','ct-sos-business-master','tx-active-franchise-taxpayers','or-sos-active-businesses')
and source_url like '%offset=9000' and exists (select from business_index.ingest_evidence e where e.acquisition_id=ingest_acquisitions.acquisition_id);
do $$begin if (select count(*) from business_index.registry_cursor)<>5 then raise exception 'Page four incomplete'; end if; end$$;

create function business_index.registry_tick() returns text
language plpgsql security invoker set search_path=pg_catalog,business_index as $fn$
declare
 c registry_cursor%rowtype; resp record; url text; home text; cols text[]; scope text;
 r jsonb; data jsonb; payload jsonb:='[]'; f jsonb; ident text; label text; ymd date;
 acq text; digest text; pos int:=0; stamp timestamptz:=clock_timestamp(); day date:=(stamp at time zone 'UTC')::date;
begin
 if not pg_try_advisory_xact_lock(hashtext('business_index.registry_tick')) then return 'busy'; end if;
 select * into c from registry_cursor where enabled and not finished and failures<3 and next_offset<24000
 order by request_id nulls last,requested_at nulls first,provider_key limit 1 for update;
 if not found then return 'idle'; end if;
 select endpoint,homepage,fields,status_label into strict url,home,cols,scope from (values
 ('ny-dos-active-corporations','https://data.ny.gov/resource/n9v6-gdp6','https://data.ny.gov/d/n9v6-gdp6',array['dos_id','current_entity_name','initial_dos_filing_date','entity_type'],'listed_in_active_corporations'),
 ('co-sos-business-entities','https://data.colorado.gov/resource/4ykn-tg5h','https://data.colorado.gov/d/4ykn-tg5h',array['entityid','entityname','entityformdate','entitytype','entitystatus'],null),
 ('ct-sos-business-master','https://data.ct.gov/resource/n7gp-d28j','https://data.ct.gov/d/n7gp-d28j',array['accountnumber','name','date_registration','business_type','status','naics_code'],null),
 ('tx-active-franchise-taxpayers','https://data.texas.gov/resource/9cir-efmm','https://data.texas.gov/d/9cir-efmm',array['taxpayer_number','taxpayer_name','sos_charter_date','taxpayer_organizational_type','right_to_transact_business_code'],null),
 ('or-sos-active-businesses','https://data.oregon.gov/resource/tckn-sxa6','https://data.oregon.gov/d/tckn-sxa6',array['registry_number','business_name','registry_date','entity_type','associated_name_type'],'listed_in_active_businesses')
 ) t(provider,endpoint,homepage,fields,status_label) where provider=c.provider_key;
 url:=url||'.json?%24select='||array_to_string(cols,'%2C')||'&%24order=%3Aid&%24limit=250&%24offset='||c.next_offset;
 if c.request_id is null then
  update registry_cursor set request_id=net.http_get(url:=url,timeout_milliseconds:=20000), requested_at=stamp where provider_key=c.provider_key;
  return 'requested '||c.provider_key;
 end if;
 select * into resp from net._http_response where id=c.request_id;
 if not found and stamp-c.requested_at<interval '10 minutes' then return 'waiting'; end if;
 begin
  if resp.status_code is distinct from 200 or resp.content is null or octet_length(resp.content)>1500000 or resp.content_type not like 'application/json%' then
   raise exception 'HTTP %',coalesce(resp.status_code,0);
  end if;
  data:=resp.content::jsonb;
  if jsonb_typeof(data)<>'array' or jsonb_array_length(data)>250 then raise exception 'invalid response'; end if;
  if not pg_try_advisory_xact_lock(hashtext('business_index.ingestion')) then return 'busy'; end if;
  digest:=encode(sha256(convert_to(resp.content,'UTF8')),'hex');
  acq:=encode(sha256(convert_to(url||':'||digest,'UTF8')),'hex');
  insert into ingest_acquisitions(acquisition_id,provider_key,source_url,content_sha256,byte_count,archive_key,collected_at,source_date,parser_version,policy_version,rights_at_collection)
   select acq,c.provider_key,url,digest,octet_length(resp.content),digest,stamp,day,'registry-json:1',policy_version,redistribution from ingest_providers where provider_key=c.provider_key;
  insert into registry_payload values(acq,resp.content);
  for r in select value from jsonb_array_elements(data) loop
   pos:=pos+1;
   begin
    ident:=btrim(r->>cols[1]); label:=btrim(r->>cols[2]);
    if jsonb_typeof(r)<>'object' or not (r ? cols[1] or r ? cols[2]) then raise exception 'schema mismatch'; end if;
    if ident is null or ident !~ '^[A-Za-z0-9][A-Za-z0-9.-]{0,39}$' or label is null or length(label)>260 or label !~ '[[:alnum:]]' or label ~ '[[:cntrl:]]' then raise data_exception; end if;
    if nullif(r->>cols[3],'') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}(T[0-9:.]+)?$' then raise data_exception; end if;
    ymd:=left(nullif(r->>cols[3],''),10)::date;
    f:=jsonb_build_object('identifier',ident,'name',label,'registered_on',ymd,'entity_type',nullif(btrim(r->>cols[4]),''),'record_kind','legal_registration');
    if scope is not null then f:=f||jsonb_build_object('source_scope',scope); end if;
    for j in 4..cardinality(cols) loop
     if length(r->>cols[j])>100 or (r->>cols[j]) ~ '[[:cntrl:]]' then raise data_exception; end if;
     if j>4 then f:=f||jsonb_build_object(cols[j],nullif(btrim(r->>cols[j]),'')); end if;
    end loop;
    payload:=payload||jsonb_build_object('locator','json:'||(pos-1),'kind','legal_registration','date',day,'fact',f,'verification','publisher_extract','entity',c.provider_key||':'||ident,'entity_kind','registration','url',home,'review','registry_identity_only');
    if ymd is not null then payload:=jsonb_set(payload,array[(pos-1)::text,'effective'],to_jsonb(ymd)); end if;
   exception when data_exception then
    payload:=payload||jsonb_build_object('locator','json:'||(pos-1),'error','invalid registry fields');
   end;
  end loop;
  perform ingest_append(acq,payload);
  if (select count(*) from ingest_evidence where acquisition_id=acq)+(select count(*) from ingest_quarantine where acquisition_id=acq)<>pos or
    (select count(*) from ingest_quarantine where acquisition_id=acq)>pos/10 then raise exception 'coverage mismatch'; end if;
  update registry_cursor set next_offset=next_offset+pos,request_id=null,failures=0,last_error=null,finished=pos<250 or next_offset+pos>=24000 where provider_key=c.provider_key;
  return 'accepted '||c.provider_key||' '||pos;
 exception when others then
  update registry_cursor set failures=failures+1,last_error=case when sqlstate='P0001' then left(sqlerrm,60) else sqlstate end,request_id=null where provider_key=c.provider_key;
  return 'held '||c.provider_key||' '||sqlstate;
 end;
end $fn$;
revoke all on function business_index.registry_tick() from public,anon,authenticated,service_role;
