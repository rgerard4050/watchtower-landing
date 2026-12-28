'use strict';

// Disposable, test-only evidence vectors. No real settlement tickets were supplied;
// the provider is stubbed. Database RPCs, transaction boundaries and access rights
// are exercised against an isolated PostgreSQL WASM instance, not production/staging.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { encode } = require('jpeg-js');
const { createTicketHandler, buildCsv, compare } = require('../server/ticket-service');
const { prepareBuyerRateImport } = require('../server/buyer-rate-import');
const migration = fs.readFileSync(path.join(__dirname, '../supabase/staging-only/20261228090000_private_ticket_intelligence.sql'), 'utf8');

const owner = '10000000-0000-4000-8000-000000000001';
const other = '10000000-0000-4000-8000-000000000002';
const third = '10000000-0000-4000-8000-000000000003';
const operator = '10000000-0000-4000-8000-000000000004';
const facilityName = 'TEST ONLY YARD A';
const date = new Date().toISOString().slice(0,10);
const gradeMappings = [
  { raw_label: 'bare bright copper', material_id: 'bare_copper_wire', grade_id: 'copper_bare_bright', approval_reference: 'test-only-grade-proof' },
  { raw_label: 'steel', material_id: 'ferrous_steel', grade_id: 'steel_mixed', approval_reference: 'test-only-grade-proof' },
  { raw_label: 'motherboard', material_id: 'circuit_board', grade_id: 'motherboard_test_grade', approval_reference: 'test-only-grade-proof' },
];

function line(label, materialClass, weight, price, total) {
  return { raw_label: label, material_class: materialClass, gross_wt: null, tare_wt: null,
    net_wt: weight, wt_unit: 'lb', unit_price: price, price_unit: 'lb',
    deductions: null, deduction_type: 'none', deduction_unit: null, line_total: total, ocr_confidence: 0.99 };
}
function extraction(number, lines, total, yardName = facilityName) {
  return { document_kind: 'single_ticket', source_appearance: 'camera_or_document',
    ticket_meta: { yard_name_raw: yardName, yard_city: 'Ocala', yard_state: 'FL', yard_zip: '34475',
      ticket_number: number, ticket_date: date, currency: 'USD', payment_method: 'check', ocr_confidence: 0.99 },
    line_items: lines, ticket_total: total,
    pii_detected_boxes: [{ kind: 'seller_name', page: 1, x: 0.1, y: 0.1, width: 0.2, height: 0.1 }] };
}
function photo(seed, quality=80) {
  const width=64,height=64,data=Buffer.alloc(width*height*4);
  for(let y=0;y<height;y++) for(let x=0;x<width;x++){
    const i=(y*width+x)*4,v=(x*seed*13+y*seed*3+Math.floor(x/8)*40)%256;
    data[i]=data[i+1]=data[i+2]=v;data[i+3]=255;
  }
  return { mime_type:'image/jpeg',data:Buffer.from(encode({data,width,height},quality).data).toString('base64') };
}
function pdf(seed) {
  // Header and distinct bytes exercise file dispatch/hash checks only; OCR is explicitly stubbed.
  return { mime_type:'application/pdf',data:Buffer.from('%PDF-1.4\n% TEST ONLY '+seed+'\n%%EOF\n').toString('base64') };
}
function response() {
  return { statusCode:200,headers:{},body:undefined,setHeader(k,v){this.headers[k.toLowerCase()]=v;},
    status(code){this.statusCode=code;return this;},json(body){this.body=body;return this;},end(body){this.body=body;return this;} };
}
const rpcSpecs = {
  ticket_document_seen: ['uuid','text'],
  ticket_guest_active:['uuid'], ticket_start_guest:['uuid','text'],
  ticket_guest_upload:['uuid','integer','text'], ticket_claim_guest:['uuid','uuid'],
  ticket_reserve_upload: ['uuid','integer','boolean'],
  ticket_read_price_bounds: [],
  ticket_acknowledge_review: ['uuid','uuid'],
  ticket_clear_near_duplicate: ['uuid','uuid','text'],
  ticket_resolve_facility: ['text','text','text','text'],
  ticket_record_ingestion: ['uuid','jsonb','jsonb','jsonb','boolean','text'],
  ticket_region_benchmark: ['text','text','text','text','date'],
  ticket_export_owner: ['uuid','uuid[]','date','date'],
  ticket_confirm_settlement: ['uuid','uuid','text'],
  ticket_public_index: [],
  ticket_operator_review_queue: ['uuid','integer'],
  ticket_operator_review_facility: ['uuid','text','jsonb','text'],
  ticket_operator_review_bounds: ['uuid','text','jsonb','text'],
};
async function setup(t) {
  const db = new PGlite();
  t.after(()=>db.close());
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.jwt() returns jsonb language sql stable as
      $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
    create table public.operators(id uuid primary key);
    insert into public.operators values ('${operator}');
  `);
  const valuationSql=fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261127181026_operator_saved_asset_revaluation.sql'),'utf8');
  await db.exec(valuationSql.slice(valuationSql.indexOf('create function public.operator_require_valuation_access'),valuationSql.indexOf('create function public.operator_record_buyer_rate_import')));
  await db.exec(migration);
  await db.exec(fs.readFileSync(path.join(__dirname,'../supabase/staging-only/20261228110000_ticket_guest_review.sql'),'utf8'));
  for(const material of ['circuit_board','bare_copper_wire','ferrous_steel']) await db.query("insert into public.ticket_material_price_bounds(material_id,unit,min_price,max_price,approval_reference,active) values($1,'lb',0.01,100,'TEST ONLY',true)",[material]);
  for (const [suffix,name] of [['a',facilityName],['b','TEST ONLY YARD B'],['c','TEST ONLY YARD C']]) {
    await db.query('insert into public.ticket_facility_links(yard_id,display_name,city,state,zip,region_county,source_group,approval_reference,grade_mappings,active) values($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,true)',
      ['place-test-'+suffix,name,'Ocala','FL','34475','Marion, FL','test-group-'+suffix,'test-only-directory-proof',JSON.stringify(gradeMappings)]);
  }
  await db.exec("set role service_role; set request.jwt.claims = '{\"role\":\"service_role\"}';");
  const queue = [];
  let extractCalls=0;
  async function rpc(name,args) {
    const types=rpcSpecs[name];
    assert.ok(types,name);
    assert.equal(Object.keys(args).length,types.length);
    const vals=Object.values(args).map((value,i)=>types[i]==='jsonb'?JSON.stringify(value):types[i]==='uuid[]' && value!==null?'{'+value.join(',')+'}':value);
    const result = await db.query('select public.'+name+'('+types.map((type,i)=>'$'+(i+1)+'::'+type).join(',')+') as result',vals);
    return result.rows[0].result;
  }
  const handle = createTicketHandler({
    enabled:()=>true,
    auth:async req=>({user:req.headers.authorization?{id:req.headers.authorization}:null}),
    rpc,
    extract:async()=>{ extractCalls++; assert.ok(queue.length,'unexpected OCR call');return {extraction:queue.shift(),model:'test-only-stub'}; },
  });
  async function invoke(body, actor=owner) {
    const res=response();
    await handle({method:'POST',headers:{authorization:actor},body},res);
    return res;
  }
  async function upload(docs, inputs, actor=owner, consent=true) {
    queue.push(...inputs);
    const res=await invoke({action:'upload',consent_to_process:true,publication_consent:consent,documents:docs},actor);
    assert.equal(res.statusCode,200,JSON.stringify(res.body));
    assert.equal(queue.length,0,'all expected OCR inputs consumed');
    return res.body.results;
  }
  async function adminQuery(sql, params=[]) {
    await db.exec('reset role');
    try{return (await db.query(sql,params)).rows;}
    finally{await db.exec('set role service_role');}
  }
  return { db, rpc, invoke, upload, adminQuery, calls:()=>extractCalls };
}

test('01 mixed metal and motherboard PDF route into private historical observations; corroborated three-group benchmark',async t=>{
  const s=await setup(t);
  const mixed=extraction('TEST-MIX',[line('bare bright copper','nonferrous','10','2.25','22.50'),line('steel','ferrous','20','0.10','2.00')],'24.50');
  const board=extraction('TEST-PCB',[line('motherboard','ewaste_pcb','4','1.25','5.00')],'5.00');
  const results=await s.upload([photo(3),pdf('pcb')],[mixed,board]);
  assert.deepEqual(results.map(r=>r.status),['verified_math_and_yard','verified_math_and_yard']);
  assert.ok(results.every(r=>r.reward_status==='pending_corroboration'));
  assert.equal(results[0].lines[0].benchmark.status,'building_baseline');
  const rows=await s.adminQuery('select source_type,material_id,grade_id,realized_unit_price,verification_tier from public.ticket_price_observations order by material_id');
  assert.equal(rows.length,3);
  assert.ok(rows.some(r=>r.material_id==='circuit_board'&&r.grade_id==='motherboard_test_grade'));
  assert.ok(rows.every(r=>r.source_type==='user_scale_ticket'&&r.verification_tier==='verified_math_and_yard'));
  assert.ok(prepareBuyerRateImport({sourceKind:'user_scale_ticket',rows}).error,'historical tickets cannot become quote imports');
  for (const [actor,yard,price,total] of [[other,'TEST ONLY YARD B','2.50','25.00'],[third,'TEST ONLY YARD C','3.00','30.00']]) {
    const [r]=await s.upload([pdf(yard)],[extraction('TEST-'+yard,[line('bare bright copper','nonferrous','10',price,total)],total,yard)],actor);
    assert.equal(r.status,'verified_math_and_yard');
    await s.rpc('ticket_confirm_settlement',{p_ticket:r.ticket_id,p_operator:operator,p_evidence_reference:'test-only-independent-confirmation'});
  }
  const before=await s.rpc('ticket_region_benchmark',{p_county:'Marion, FL',p_material:'bare_copper_wire',p_grade:'copper_bare_bright',p_unit:'lb',p_through:date});
  assert.equal(before.status,'building_baseline');
  const review=await s.rpc('ticket_confirm_settlement',{p_ticket:results[0].ticket_id,p_operator:operator,p_evidence_reference:'test-only-independent-confirmation'});
  assert.equal(review.reward_status,'eligible_dry_run');
  const median=await s.rpc('ticket_region_benchmark',{p_county:'Marion, FL',p_material:'bare_copper_wire',p_grade:'copper_bare_bright',p_unit:'lb',p_through:date});
  assert.equal(median.status,'available');assert.equal(Number(median.median),2.5);assert.equal(median.independent_sources,3);
  const comparison = compare(results[0].lines[0], median);
  assert.equal(comparison.relation, 'below_median');
  assert.equal(comparison.payout_minus_median_comparison, '-2.50');
  const retry=await s.rpc('ticket_confirm_settlement',{p_ticket:results[0].ticket_id,p_operator:operator,p_evidence_reference:'test-only-independent-confirmation'});
  assert.equal(retry.already_reviewed,true);
  for (let index=0;index<5;index++) {
    const [r]=await s.upload([pdf('cap-'+index)],[extraction('TEST-CAP-'+index,[line('steel','ferrous',String(index+1),'1',String(index+1))],String(index+1))]);
    const approval=await s.rpc('ticket_confirm_settlement',{p_ticket:r.ticket_id,p_operator:operator,p_evidence_reference:'test-only-independent-confirmation'});
    assert.equal(approval.reward_status,index<4?'eligible_dry_run':'ineligible_cap');
  }
});

test('02 exact and composite duplicate blocked; image near-match quarantined',async t=>{
  const s=await setup(t);
  const ticket=extraction('TEST-DUP',[line('steel','ferrous','20','0.1','2.00')],'2.00');
  const original=photo(7);
  const [a]=await s.upload([original],[ticket]);
  assert.equal(a.status,'verified_math_and_yard');
  const calls=s.calls();
  const [repeat]=await s.upload([original],[]);
  assert.equal(repeat.status,'duplicate');assert.equal(s.calls(),calls);
  const [exact]=await s.upload([original],[ticket],other);
  assert.equal(exact.status,'duplicate_private_copy');assert.ok(exact.ticket_id);assert.equal(exact.reward_status,'ineligible_duplicate');
  const copyExport=await s.invoke({action:'export',ticket_ids:[exact.ticket_id]},other);
  assert.match(copyExport.body,/duplicate_private_copy/);
  const deniedCopy=await s.invoke({action:'export',ticket_ids:[exact.ticket_id]},owner);assert.equal(deniedCopy.body.trim().split('\r\n').length,1);
  const [composite]=await s.upload([pdf('different-bytes')],[ticket],other);
  assert.equal(composite.status,'duplicate');assert.equal(composite.reward_status,'ineligible_duplicate');
  const [near]=await s.upload([photo(7,90)],[extraction('TEST-NEAR',[line('steel','ferrous','20','0.1','2.00')],'2.00')]);
  assert.equal(near.status,'needs_review');assert.ok(near.reasons.includes('NEAR_DUPLICATE_REVIEW'));
  assert.equal((await s.adminQuery('select count(*)::int as n from public.ticket_price_observations'))[0].n,1);
});

test('03 invalid weight, arithmetic or unit produces needs_review; no observations or reward eligibility',async t=>{
  const s=await setup(t);
  const row=line('bare bright copper','nonferrous','10','2.25','99.99');
  row.gross_wt='12';row.tare_wt='1';
  const [r]=await s.upload([photo(9)],[extraction('TEST-BAD',[row],'99.99')]);
  assert.equal(r.status,'needs_review');assert.equal(r.reward_status,'ineligible_review');
  assert.ok(r.lines[0].issues.includes('WEIGHT_MISMATCH_OR_INCOMPLETE'));
  assert.ok(r.lines[0].issues.includes('LINE_TOTAL_MISMATCH'));
  assert.equal((await s.adminQuery('select count(*)::int as n from public.ticket_price_observations'))[0].n,0);
  await assert.rejects(s.rpc('ticket_confirm_settlement',{p_ticket:r.ticket_id,p_operator:operator,p_evidence_reference:'test-only'}),/cannot be corroborated/);
  const ambiguous=line('steel','ferrous','2','10','20');ambiguous.price_unit='ton';
  const [u]=await s.upload([pdf('ambiguous')],[extraction('TEST-TON',[ambiguous],'20')]);
  assert.equal(u.status,'needs_review');
});

test('04 private owner export; PII-free observations, publication opt-in, no public row access',async t=>{
  const s=await setup(t);
  const ticket=extraction('PRIVATE-TEST-NUMBER',[line('steel','ferrous','10','0.1','1')],'1');
  const [yes]=await s.upload([pdf('privacy')],[ticket]);
  const [no]=await s.upload([pdf('no-consent')],[extraction('TEST-NO-CONSENT',[line('steel','ferrous','11','0.1','1.1')],'1.1')],owner,false);
  assert.equal(no.status,'verified_math_and_yard');assert.equal(no.reward_status,'ineligible_review');
  const observation=await s.adminQuery('select to_jsonb(p) as p from public.ticket_price_observations p');
  assert.equal(observation.length,1);
  const encoded=JSON.stringify(observation);
  for (const forbidden of ['PRIVATE-TEST-NUMBER','seller_name','license_plate','dl_number','payment_method','ticket_number','pii_detected_boxes',owner]) assert.ok(!encoded.includes(forbidden),forbidden);
  await s.db.exec('set role anon');
  await assert.rejects(s.db.query('select * from public.ticket_price_observations'),/permission denied/);
  await assert.rejects(s.db.query("select public.ticket_region_benchmark('Marion, FL','ferrous_steel','steel_mixed','lb','2025-01-15')"),/permission denied/);
  await s.db.exec('set role service_role');
  const exported=await s.invoke({action:'export',ticket_ids:[yes.ticket_id,no.ticket_id]});
  assert.equal(exported.statusCode,200);assert.match(exported.body,/TEST ONLY YARD A/);assert.doesNotMatch(exported.body,/PRIVATE-TEST-NUMBER/);
  const otherExport=await s.invoke({action:'export',ticket_ids:[yes.ticket_id]},other);
  assert.equal(otherExport.body.trim().split('\r\n').length,1);
  const denied=await s.invoke({action:'export',ticket_ids:[yes.ticket_id]},null);
  assert.equal(denied.statusCode,401);
  const formulaCsv=buildCsv([{ticket_id:'test',status:'needs_review',receipt:{yard_name:'=CMD()',lines:[{raw_label:'@TEST'}]}}]);
  assert.ok(formulaCsv.includes("'=CMD()"));assert.ok(formulaCsv.includes("'@TEST"));
});

test('05 same-sale near duplicate, punctuation normalization, private review and independent override',async t=>{
  const s=await setup(t);
  const original=extraction('SALE-123',[line('steel','ferrous','25','1','25')],'25');
  const [one]=await s.upload([pdf('sale-original')],[original]);assert.equal(one.status,'verified_math_and_yard');
  const [duplicate]=await s.upload([pdf('sale-punctuation')],[extraction('SALE 123',[line('steel','ferrous','25','1','25')],'25')],other);
  assert.equal(duplicate.status,'duplicate_private_copy');
  const [near]=await s.upload([pdf('sale-different-number')],[extraction('SALE-456',[line('steel','ferrous','25','1','25')],'25')],third);
  assert.equal(near.status,'needs_review');assert.ok(near.reasons.includes('NEAR_DUPLICATE_REVIEW'));
  const ack=await s.invoke({action:'review',ticket_id:near.ticket_id,acknowledge:true},third);
  assert.equal(ack.statusCode,200);assert.equal(ack.body.reward_status,'ineligible_review');
  const no=await s.invoke({action:'review',ticket_id:near.ticket_id,acknowledge:true},owner);assert.notEqual(no.statusCode,200);
  assert.equal((await s.adminQuery('select count(*)::int n from public.ticket_price_observations'))[0].n,1);
  await assert.rejects(s.rpc('ticket_confirm_settlement',{p_ticket:near.ticket_id,p_operator:operator,p_evidence_reference:'TEST ONLY'}),/cannot be corroborated/);
  const cleared=await s.rpc('ticket_clear_near_duplicate',{p_ticket:near.ticket_id,p_operator:operator,p_evidence_reference:'TEST ONLY independently confirmed separate sale'});
  assert.equal(cleared.status,'verified_math_and_yard');assert.equal(cleared.reward_status,'pending_corroboration');
  assert.equal((await s.adminQuery('select count(*)::int n from public.ticket_duplicate_overrides'))[0].n,1);
  assert.equal((await s.adminQuery('select count(*)::int n from public.ticket_price_observations'))[0].n,2);
  await assert.rejects(s.rpc('ticket_clear_near_duplicate',{p_ticket:duplicate.ticket_id,p_operator:operator,p_evidence_reference:'TEST ONLY'}),/cannot be cleared/);
});

test('06 backfill, absent/invalid price bounds, failed attempts and daily quota remain private/ineligible',async t=>{
  const s=await setup(t);
  const old=extraction('TEST-OLD',[line('steel','ferrous','10','0.1','1')],'1');
  old.ticket_meta.ticket_date=new Date(Date.now()-91*86400000).toISOString().slice(0,10);
  const [backfill]=await s.upload([pdf('very-old')],[old]);
  assert.equal(backfill.status,'verified_math_and_yard');assert.equal(backfill.reward_status,'backfill_bookkeeping_only');
  assert.match((await s.invoke({action:'export',ticket_ids:[backfill.ticket_id]})).body,new RegExp(old.ticket_meta.ticket_date));
  await assert.rejects(s.rpc('ticket_confirm_settlement',{p_ticket:backfill.ticket_id,p_operator:operator,p_evidence_reference:'TEST ONLY'}),/cannot be corroborated/);
  const [outside]=await s.upload([pdf('bound')],[extraction('TEST-HIGH',[line('steel','ferrous','2','101','202')],'202')]);
  assert.equal(outside.status,'verified_math_and_yard');assert.equal(outside.reward_status,'ineligible_review');
  await s.adminQuery("update public.ticket_material_price_bounds set active=false where material_id='ferrous_steel'");
  const [missing]=await s.upload([pdf('no-bound')],[extraction('TEST-NO-BOUND',[line('steel','ferrous','3','1','3')],'3')]);
  assert.equal(missing.reward_status,'ineligible_review');
  assert.equal((await s.adminQuery('select count(*)::int n from public.ticket_price_observations'))[0].n,0);
  const bad=await s.invoke({action:'upload',consent_to_process:true,publication_consent:true,documents:[{mime_type:'image/jpeg',data:'bad'}]});
  assert.equal(bad.body.results[0].status,'failed');
  assert.equal((await s.adminQuery('select reserved from public.ticket_upload_usage where owner_id=$1',[owner]))[0].reserved,4);
  assert.equal(await s.rpc('ticket_reserve_upload',{p_owner:owner,p_count:26,p_guest:false}),true);
  const before=s.calls();
  const blocked=await s.invoke({action:'upload',consent_to_process:true,publication_consent:true,documents:[pdf('blocked')]});
  assert.equal(blocked.statusCode,429);assert.equal(s.calls(),before);
  assert.equal(await s.rpc('ticket_reserve_upload',{p_owner:other,p_count:30,p_guest:true}),true);
  assert.equal(await s.rpc('ticket_reserve_upload',{p_owner:other,p_count:1,p_guest:true}),false);
  for(let i=10;i<14;i++)assert.equal(await s.rpc('ticket_reserve_upload',{p_owner:'10000000-0000-4000-8000-0000000000'+i,p_count:30,p_guest:true}),true);
  assert.equal(await s.rpc('ticket_reserve_upload',{p_owner:third,p_count:1,p_guest:true}),false);
});

test('07 benchmark contributor dominance, material isolation and active facility checks',async t=>{
  const s=await setup(t);
  async function settled(actor,yard,num,weight,price){
    const amount=(Number(weight)*Number(price)).toFixed(2);
    const [r]=await s.upload([pdf('benchmark-'+num)],[extraction('TEST-'+num,[line('bare bright copper','nonferrous',weight,price,amount)],amount,yard)],actor);
    assert.equal(r.status,'verified_math_and_yard',JSON.stringify(r));
    await s.rpc('ticket_confirm_settlement',{p_ticket:r.ticket_id,p_operator:operator,p_evidence_reference:'TEST ONLY evidence'});
  }
  await settled(owner,facilityName,'a1','10','2');
  await settled(other,'TEST ONLY YARD B','b1','11','3');
  await settled(third,'TEST ONLY YARD C','c1','12','4');
  const args={p_county:'Marion, FL',p_material:'bare_copper_wire',p_grade:'copper_bare_bright',p_unit:'lb',p_through:date};
  assert.equal(Number((await s.rpc('ticket_region_benchmark',args)).median),3);
  assert.equal((await s.rpc('ticket_region_benchmark',{...args,p_material:'ferrous_steel'})).status,'building_baseline');
  await s.adminQuery("update public.ticket_facility_links set active=false where yard_id='place-test-c'");
  assert.equal((await s.rpc('ticket_region_benchmark',args)).status,'building_baseline');
  await s.adminQuery("update public.ticket_facility_links set active=true where yard_id='place-test-c'");
  await settled(owner,facilityName,'a2','13','2.1');
  await settled(owner,facilityName,'a3','14','2.2');
  assert.equal((await s.rpc('ticket_region_benchmark',args)).status,'building_baseline');
  const fourth='10000000-0000-4000-8000-000000000005',fifth='10000000-0000-4000-8000-000000000006';
  await settled(fourth,facilityName,'a4','15','2.5');
  await settled(fifth,'TEST ONLY YARD B','b2','16','99');
  const robust=await s.rpc('ticket_region_benchmark',args);
  assert.equal(robust.status,'available');assert.equal(Number(robust.median),3);assert.equal(robust.observation_count,6);
});

test('Sprint 4: authenticated review API, self-approval denial, independent override and real benchmark deactivation',async t=>{
  const s=await setup(t),handler=require('../api/marketplace');
  const {createCommodityIndexHandler}=require('../server/commodity-index-service');
  const env={SUPABASE_URL:'https://mxfpeayghriqoctjzqlz.supabase.co',SUPABASE_EXPECTED_PROJECT_REF:'mxfpeayghriqoctjzqlz',
    SUPABASE_ANON_KEY:'test-anon-key',SUPABASE_SERVICE_ROLE_KEY:'test-service-role-key',SUPABASE_SECRET_KEY:undefined,SUPABASE_PUBLISHABLE_KEY:undefined,
    VERCEL:undefined,VERCEL_ENV:undefined,WATCHTOWER_SCALE_TICKETS_ENABLED:'true',WATCHTOWER_COMMODITY_REVIEW_ENABLED:'true'};
  const old=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]])),originalFetch=global.fetch;
  const apply=values=>Object.entries(values).forEach(([k,v])=>{if(v===undefined)delete process.env[k];else process.env[k]=v;});apply(env);
  t.after(()=>{apply(old);global.fetch=originalFetch;});
  await s.adminQuery('insert into public.operators values ($1)',[owner]);
  let actor=operator;
  const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}});
  global.fetch=async(url,opts)=>{
    if(url.endsWith('/auth/v1/user'))return json({id:actor});
    if(url.includes('/rest/v1/operators?'))return json(await s.adminQuery('select id from public.operators where id=$1',[actor]));
    const name=url.split('/rpc/')[1];
    if(name){try{return json(await s.rpc(name,JSON.parse(opts.body)));}catch(e){return json({code:e.code,message:e.message},400);}}
    throw Error('Unexpected fetch '+url);
  };
  async function invoke(body,authenticated=true){
    const res=response();await handler({method:'POST',query:{resource:'valuation'},headers:authenticated?{authorization:'Bearer test'}:{},body},res);return res;
  }
  const queue={action:'ticket_list_review'};
  assert.equal((await invoke(queue,false)).statusCode,401);
  actor=other;assert.equal((await invoke(queue)).statusCode,403);actor=operator;
  delete process.env.WATCHTOWER_COMMODITY_REVIEW_ENABLED;assert.equal((await invoke(queue)).statusCode,403);
  for(const action of ['ticket_confirm_settlement','ticket_clear_near_duplicate'])
    assert.equal((await invoke({action})).statusCode,403);
  process.env.WATCHTOWER_COMMODITY_REVIEW_ENABLED='true';

  // Use the operator API and the canonical export loader, not direct SQL
  // activation. All identities, amounts and documents below are test-only.
  const names=['TEST ONLY SPRINT4 A','TEST ONLY SPRINT4 B','TEST ONLY SPRINT4 C'];
  const ids=names.map((_,i)=>'place-20000000-0000-4000-8000-00000000000'+(i+1));
  for(let i=0;i<3;i++){
    const record={id:ids[i].slice(6),slug:ids[i],name:names[i],industry:'Scrap Metal Recycling',city:'Ocala',county:'Marion',state_code:'FL',postal_code:'34475',
      verification_status:'publisher_listed',sources:['TEST ONLY'],canonical_url:'https://directory.ocalaassetsecurity.com/business-index/profiles/'+ids[i]};
    const body={action:'ticket_review_facility',operation:'approve',record,source_reference:'TEST ONLY directory export',
      approval:{yard_id:ids[i],confirmed_name:names[i],confirmed_city:'Ocala',confirmed_zip:'34475',source_group:'sprint4-test-group-'+i,aliases:[],grade_mappings:gradeMappings},
      evidence_reference:'TEST ONLY independent approval',independent_confirmation:true};
    assert.equal((await invoke({...body,record:{...record,canonical_url:'https://untrusted.example/business-index/profiles/'+ids[i]}})).statusCode,422);
    const approved=await invoke(body);assert.equal(approved.statusCode,200,JSON.stringify(approved.body));assert.equal(approved.body.review.active,true);
  }
  const bound={action:'ticket_review_bounds',operation:'approve',material_id:'bare_copper_wire',unit:'lb',min_price:'0.01',max_price:'100',evidence_reference:'TEST ONLY independent bound evidence',independent_confirmation:true};
  assert.equal((await invoke({...bound,min_price:'0'})).statusCode,422);
  assert.equal((await invoke(bound)).statusCode,200);
  const reviewBody=(action,ticket)=>({action,ticket_id:ticket,evidence_reference:'TEST ONLY independent documents',independent_confirmation:true});
  const [first]=await s.upload([pdf('s4-a')],[extraction('S4-A',[line('bare bright copper','nonferrous','10','2','20')],'20',names[0])],owner);
  const [near]=await s.upload([pdf('s4-near')],[extraction('S4-NEAR',[line('bare bright copper','nonferrous','10','2','20')],'20',names[0])],third);
  assert.equal(near.status,'needs_review');
  const [privateReceipt]=await s.upload([pdf('s4-private')],[extraction('S4-PRIVATE',[line('steel','ferrous','10','1','10')],'10',names[0])],owner,false);
  const queued=(await invoke(queue)).body.review;
  assert.ok(queued.tickets.some(q=>q.ticket_id===near.ticket_id&&q.near_duplicate));
  assert.ok(queued.tickets.some(q=>q.ticket_id===first.ticket_id));
  assert.ok(!JSON.stringify(queued).includes(privateReceipt.ticket_id));
  assert.ok(!JSON.stringify(queued.tickets).includes(owner));
  actor=owner;
  assert.equal((await invoke(reviewBody('ticket_confirm_settlement',first.ticket_id))).statusCode,409);
  assert.ok((await invoke(queue)).body.review.tickets.some(q=>q.ticket_id===first.ticket_id&&q.self_uploaded));
  await s.adminQuery('insert into public.operators values ($1)',[third]);actor=third;
  assert.equal((await invoke(reviewBody('ticket_clear_near_duplicate',near.ticket_id))).statusCode,409);
  actor=operator;assert.equal((await invoke(reviewBody('ticket_clear_near_duplicate',near.ticket_id))).statusCode,200);
  assert.equal((await s.adminQuery('select count(*)::int n from public.ticket_duplicate_overrides'))[0].n,1);
  assert.ok(!(await invoke(queue)).body.review.tickets.find(q=>q.ticket_id===near.ticket_id).near_duplicate);
  assert.equal((await invoke(reviewBody('ticket_confirm_settlement',first.ticket_id))).statusCode,200);
  for(const [i,contributor] of [[1,other],[2,third]]){
    const [r]=await s.upload([pdf('s4-'+i)],[extraction('S4-'+i,[line('bare bright copper','nonferrous','10',String(i+2),String(10*(i+2)))],String(10*(i+2)),names[i])],contributor);
    assert.equal((await invoke(reviewBody('ticket_confirm_settlement',r.ticket_id))).statusCode,200);
  }
  const publicApi=createCommodityIndexHandler({rpc:s.rpc,enabled:()=>true});
  async function overview(){const res=response();await publicApi({method:'GET',headers:{}},res);assert.equal(res.statusCode,200,JSON.stringify(res.body));return res.body;}
  const before=await overview();
  assert.equal(before.benchmarks.length,1);assert.equal(Number(before.benchmarks[0].median),3);
  assert.equal(before.benchmarks[0].independent_sources,3);assert.equal(before.benchmarks[0].independent_contributors,3);
  assert.equal(before.facilities.length,3);assert.ok(before.facilities.every(f=>ids.includes(f.yard_id)));
  assert.ok(!JSON.stringify(before).includes(first.ticket_id));
  const deactivate={action:'ticket_review_facility',operation:'deactivate',yard_id:ids[2],evidence_reference:'TEST ONLY facility deactivation',independent_confirmation:true};
  assert.equal((await invoke(deactivate)).statusCode,200);
  const after=await overview();assert.equal(after.benchmarks.length,0);assert.equal(after.facilities.length,2);
  assert.equal((await s.rpc('ticket_region_benchmark',{p_county:'Marion, FL',p_material:'bare_copper_wire',p_grade:'copper_bare_bright',p_unit:'lb',p_through:date})).status,'building_baseline');
  const deactivateBound={...bound,operation:'deactivate'};assert.equal((await invoke(deactivateBound)).statusCode,200);
  assert.equal((await s.adminQuery('select count(*)::int n from public.ticket_operator_config_audit'))[0].n,6);
  await assert.rejects(s.db.query('select * from public.ticket_operator_config_audit'),/permission denied/);
  await s.db.exec('set role anon');await assert.rejects(s.db.query('select public.ticket_public_index()'),/permission denied/);
});

test('Sprint 4: private range bookkeeping includes backfill, exact decimal totals and held records; no cross-owner data',async t=>{
  const s=await setup(t);
  const historical=extraction('S4-OLD',[line('steel','ferrous','1','0.1','0.10')],'0.10');
  historical.ticket_meta.ticket_date=new Date(Date.now()-100*86400000).toISOString().slice(0,10);
  const [old]=await s.upload([pdf('s4-old')],[historical]);assert.equal(old.reward_status,'backfill_bookkeeping_only');
  await s.upload([pdf('s4-current')],[extraction('S4-CURRENT',[line('steel','ferrous','2','0.1','0.20')],'0.20')]);
  await s.upload([pdf('s4-held')],[extraction('S4-HELD',[line('steel','ferrous','1','0.1','0.30')],'0.30')]);
  await s.upload([pdf('s4-other')],[extraction('S4-OTHER',[line('steel','ferrous','3','1','3.00')],'3.00')],other,false);
  const range={from:historical.ticket_meta.ticket_date,to:date};
  const result=await s.invoke({action:'bookkeeping',...range});assert.equal(result.statusCode,200);
  assert.equal(result.body.receipt_count,3);assert.equal(result.body.printed_receipt_total,'0.60000000');assert.equal(result.body.review_receipt_count,1);
  assert.equal(result.body.by_month.length,2);
  assert.equal(result.body.by_material_month.at(-1).review_line_total,'0.30000000');
  assert.equal((await s.invoke({action:'bookkeeping',...range},other)).body.printed_receipt_total,'3.00000000');
  assert.equal((await s.invoke({action:'bookkeeping',...range},null)).statusCode,401);
  const csv=await s.invoke({action:'export',...range});assert.match(csv.body,new RegExp(historical.ticket_meta.ticket_date));assert.doesNotMatch(csv.body,/3\.00/);
});

test('pHash checks only stored base hashes and requires supporting receipt evidence',async t=>{
  const s=await setup(t);
  const zero='0'.repeat(64),one='1'.repeat(64),stripe='10'.repeat(32);
  async function record(key,base,variants,day,total){
    const r=await s.rpc('ticket_record_ingestion',{
      p_owner:owner,p_fingerprint:{document_hash:key.repeat(64),perceptual_hash:base,
        perceptual_hash_variants:variants,fingerprint_method:'sha256+dct_phash64'},
      p_receipt:{status:'needs_review',ticket_date:day,ticket_total:total},p_candidates:[],
      p_consent:false,p_extraction_version:'ticket-extraction-v1'
    });
    return (await s.adminQuery('select near_duplicate from public.ticket_ingestions where id=$1',[r.ticket_id]))[0].near_duplicate;
  }
  assert.equal(await record('a',zero,[zero,one],'2025-01-01','10'),false);
  assert.equal(await record('b',stripe,[stripe,one],'2025-01-01','11'),false);
  assert.equal(await record('c',zero,[zero],'2025-01-02','12'),false);
  assert.equal(await record('d',one,[one,zero],'2025-01-01','13'),true);
  assert.equal(await record('e',zero,[zero],'2025-01-03','10.00'),true);
});

test('durable network limits, one-time guest transfer, expiry and private copy retention',async t=>{
  const s=await setup(t),ip='A'.repeat(43);
  const start=id=>s.rpc('ticket_start_guest',{p_owner:id,p_ip:ip});
  const reserve=(id,n)=>s.rpc('ticket_guest_upload',{p_owner:id,p_count:n,p_ip:ip});
  assert.equal(await start(owner),true);assert.equal(await start(other),true);
  assert.equal(await start(third),true);assert.equal(await start(operator),false);
  assert.equal(await reserve(owner,29),true);assert.equal(await reserve(other,2),false);
  assert.equal(await reserve(other,1),true);
  const input=extraction('GUEST',[line('steel','ferrous','10','1','10')],'10');
  const [ticket]=await s.upload([pdf('guest-test')],[input],owner);
  assert.ok(ticket.ticket_id);
  const claim=()=>s.rpc('ticket_claim_guest',{p_guest:owner,p_user:operator});
  assert.equal(await claim(),1);assert.equal(await claim(),-1);
  assert.equal(await reserve(owner,1),false);
  assert.equal((await s.adminQuery('select owner_id from public.ticket_ingestions where id=$1',[ticket.ticket_id]))[0].owner_id,operator);
  const partial=extraction('PARTIAL',[line('steel','ferrous','10','1','10'),
    {...line('steel','ferrous',null,'1',null),ocr_confidence:0.1}],'12');
  const [held]=await s.upload([pdf('guest-expire')],[partial],other);
  assert.equal(held.status,'needs_review');
  const [copy]=await s.upload([pdf('guest-expire')],[partial],operator);
  assert.equal(copy.status,'duplicate_private_copy');
  await s.adminQuery('update public.ticket_guest_sessions set expires_at=now() where owner_id=$1',[other]);
  assert.equal(await s.rpc('ticket_guest_active',{p_owner:other}),false);
  await assert.rejects(s.db.query('select public.ticket_purge_guests()'),/permission denied/);
  await s.adminQuery('select public.ticket_purge_guests()');
  assert.equal((await s.adminQuery('select * from public.ticket_ingestions where owner_id=$1',[other])).length,0);
  const kept=await s.adminQuery('select id,status from public.ticket_ingestions where owner_id=$1',[operator]);
  assert.equal(kept.length,2);assert.equal(kept.find(r=>r.id===copy.ticket_id).status,'needs_review');
});

test('guest expiry retains only opted-in, checked anonymous weight lines and no identifiers',async t=>{
  const s=await setup(t),ip='B'.repeat(43);
  for(const id of [owner,other,third])assert.equal(await s.rpc('ticket_start_guest',{p_owner:id,p_ip:ip}),true);
  const stats=()=>s.adminQuery('select * from public.ticket_anonymous_market_stats');
  const purge=()=>s.adminQuery('select public.ticket_purge_guests()');
  async function scan(actor,name,weight,choice,price='2',total=String(Number(weight)*Number(price))){
    const input=extraction(name,[line('steel','ferrous',weight,price,total)],total);
    const handler=createTicketHandler({enabled:()=>true,rpc:s.rpc,guestAccess:async()=>({owner:actor,ip}),
      extract:async()=>({extraction:input})});
    const res=response();
    await handler({method:'POST',headers:{},body:{guest:true,action:'upload',consent_to_process:true,
      publication_consent:true,anonymous_stats_consent:choice,documents:[pdf(name)]}},res);
    if(typeof choice==='string'){assert.equal(res.statusCode,422);return;}
    assert.equal(res.statusCode,200);return res.body.results[0].status;
  }
  await scan(owner,'forged','9','true');
  assert.equal(await scan(owner,'PRIVATE-TICKET-5551234','10',true),'verified_math_and_yard');
  assert.equal(await scan(other,'PRIVATE-TICKET-5551234','10',true),'duplicate_private_copy');
  assert.equal(await scan(owner,'declined','11',false),'verified_math_and_yard');
  assert.equal(await scan(owner,'legacy','12',undefined),'verified_math_and_yard');
  assert.equal(await scan(owner,'math','13',true,'2','99'),'needs_review');
  assert.equal(await scan(owner,'same-sale','10',true),'needs_review');
  assert.equal(await scan(owner,'outside-bounds','14',true,'200'),'verified_math_and_yard');
  assert.equal(await scan(third,'claimed','15',true),'verified_math_and_yard');
  assert.equal(await s.rpc('ticket_claim_guest',{p_guest:third,p_user:operator}),1);
  assert.deepEqual(await s.adminQuery('select * from public.ticket_price_observations'),[]);
  await purge();assert.deepEqual(await stats(),[]);
  await s.adminQuery('update public.ticket_guest_sessions set expires_at=now()');
  await purge();await purge();
  const rows=await stats();
  assert.equal(rows.length,1);
  assert.deepEqual(Object.keys(rows[0]).sort(),['commodity_category','normalized_weight_lb','region_county','source_kind','ticket_date','total_payout_usd','unit_price_usd_lb']);
  const row=rows[0];
  assert.equal(row.source_kind,'guest_opt_in_anonymous');assert.equal(row.commodity_category,'ferrous_steel');
  assert.equal(row.region_county,'Marion, FL');assert.equal(new Date(row.ticket_date).toISOString().slice(0,10),date);
  assert.deepEqual([row.normalized_weight_lb,row.unit_price_usd_lb,row.total_payout_usd].map(Number),[10,2,20]);
  assert.deepEqual(await s.adminQuery('select owner_id,guest_stats_eligible from public.ticket_ingestions'),[{owner_id:operator,guest_stats_eligible:false}]);
  await assert.rejects(s.db.query('select * from public.ticket_anonymous_market_stats'),/permission denied/);
  await s.db.exec('set role anon');
  await assert.rejects(s.db.query('select * from public.ticket_anonymous_market_stats'),/permission denied/);
});
