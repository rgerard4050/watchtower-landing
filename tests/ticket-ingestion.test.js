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
const migration = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261228090000_private_ticket_intelligence.sql'), 'utf8');

const owner = '10000000-0000-4000-8000-000000000001';
const other = '10000000-0000-4000-8000-000000000002';
const third = '10000000-0000-4000-8000-000000000003';
const operator = '10000000-0000-4000-8000-000000000004';
const facilityName = 'TEST ONLY YARD A';
const date = '2025-01-15';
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
  ticket_document_seen: ['text'],
  ticket_resolve_facility: ['text','text','text','text'],
  ticket_record_ingestion: ['uuid','jsonb','jsonb','jsonb','boolean','text'],
  ticket_region_benchmark: ['text','text','text','date'],
  ticket_export_owner: ['uuid','uuid[]','date','date'],
  ticket_confirm_settlement: ['uuid','uuid','text'],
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
  await db.exec(migration);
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
  const before=await s.rpc('ticket_region_benchmark',{p_county:'Marion, FL',p_grade:'copper_bare_bright',p_unit:'lb',p_through:date});
  assert.equal(before.status,'building_baseline');
  const review=await s.rpc('ticket_confirm_settlement',{p_ticket:results[0].ticket_id,p_operator:operator,p_evidence_reference:'test-only-independent-confirmation'});
  assert.equal(review.reward_status,'eligible_dry_run');
  const median=await s.rpc('ticket_region_benchmark',{p_county:'Marion, FL',p_grade:'copper_bare_bright',p_unit:'lb',p_through:date});
  assert.equal(median.status,'available');assert.equal(Number(median.median),2.5);assert.equal(median.independent_sources,3);
  const comparison = compare(results[0].lines[0], median);
  assert.equal(comparison.relation, 'below_median');
  assert.equal(comparison.payout_minus_median_comparison, '-2.50');
  const retry=await s.rpc('ticket_confirm_settlement',{p_ticket:results[0].ticket_id,p_operator:operator,p_evidence_reference:'test-only-independent-confirmation'});
  assert.equal(retry.already_reviewed,true);
  for (let index=0;index<5;index++) {
    const [r]=await s.upload([pdf('cap-'+index)],[extraction('TEST-CAP-'+index,[line('steel','ferrous','1','1','1')],'1')]);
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
  const [exact]=await s.upload([original],[],other);
  assert.equal(exact.status,'duplicate');assert.equal(s.calls(),calls);assert.equal(exact.ticket_id,undefined);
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
  const [no]=await s.upload([pdf('no-consent')],[extraction('TEST-NO-CONSENT',[line('steel','ferrous','10','0.1','1')],'1')],owner,false);
  assert.equal(no.status,'verified_math_and_yard');assert.equal(no.reward_status,'ineligible_review');
  const observation=await s.adminQuery('select to_jsonb(p) as p from public.ticket_price_observations p');
  assert.equal(observation.length,1);
  const encoded=JSON.stringify(observation);
  for (const forbidden of ['PRIVATE-TEST-NUMBER','seller_name','license_plate','dl_number','payment_method','ticket_number','pii_detected_boxes',owner]) assert.ok(!encoded.includes(forbidden),forbidden);
  await s.db.exec('set role anon');
  await assert.rejects(s.db.query('select * from public.ticket_price_observations'),/permission denied/);
  await assert.rejects(s.db.query("select public.ticket_region_benchmark('Marion, FL','steel_mixed','lb','2025-01-15')"),/permission denied/);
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
