'use strict';
// ONLY disposable test vectors for quotes, tickets, auction sales and place IDs.
// Actual county formula inputs are documented separately; no test values are seeded.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { prepareCommodityEvidenceImport, prepareBuyerRateImport, prepareTicketObservations } = require('../server/buyer-rate-import');
const { verifyTicket } = require('../server/ticket-verifier');
const { matchFacility, resolveFacility } = require('../server/facility-crosswalk');
const { getMaterial } = require('../server/material-catalog');
const { reviewedQuote } = require('../server/operator-quote');
const { calculateRecovery } = require('../server/recovery-economics');
const countyInputs = require('../docs/recovery/evidence/county-contract-formulas.json');
const NOW = Date.parse('2025-02-01T12:00:00Z');
const id = '10000000-0000-4000-8000-000000000001';
const map = (raw_label,material_id,grade_id)=>({raw_label,material_id,grade_id,approval_reference:'TEST ONLY'});
const facility = {yard_id:'place-test-evidence',display_name:'TEST ONLY YARD',aliases:['TEST ALIAS'],city:'Ocala',state:'FL',zip:'34475',region_county:'Marion, FL',source_group:'test-only-group',approval_reference:'TEST ONLY',active:true,grade_mappings:[
  map('high-grade motherboard','circuit_board','pcb_high_grade'),map('bare bright copper','bare_copper_wire','copper_bare_bright'),map('steel','ferrous_steel','steel_mixed')
]};
const identity={name:'TEST ALIAS',city:'Ocala',state:'FL',zip:'34475'};
const rpc = async (name,args)=>{assert.equal(name,'ticket_resolve_facility');return matchFacility({name:args.p_name,city:args.p_city,state:args.p_state,zip:args.p_zip},[facility]).facility;};
const batch = (source_type,rows)=>({source_type,source_reference:'TEST ONLY SOURCE',authorization_reference:'TEST ONLY AUTHORIZATION',rows});
const prepare = input=>prepareCommodityEvidenceImport(input,{rpc,now:NOW});
const quote = {quote_id:'TEST-QUOTE',facility:identity,raw_label:'high-grade motherboard',quoted_on:'2025-01-15',effective_at:'2025-01-15T00:00:00Z',expires_at:'2025-01-31T00:00:00Z',currency:'USD',unit:'lb',unit_price:'2.50',min_weight_lb:'1',max_weight_lb:'1000',document_locator:'TEST ONLY SHEET ROW'};
const auction = {platform:'govdeals',lot_id:'TEST-LOT',state:'FL',county:'Marion, FL',material_label:'computer equipment',closed_at:'2025-01-15T00:00:00Z',sale_status:'sold',sale_price_usd:'100.00',price_basis:'hammer_price',document_locator:'TEST ONLY SOLD RECORD'};

test('documented county formulas retain percentage terms, flag Lake discrepancy and never produce payouts',async()=>{
  for (const source of countyInputs) {
    const result=await prepare(source);
    assert.ok(result.fingerprint);
    assert.ok(result.candidates.every(c=>c.source_type==='county_contract_formula'&&!c.active&&!c.verified&&!c.benchmark_eligible&&!c.acquisition_authorized&&!Object.hasOwn(c,'pricePerLb')));
    assert.equal((await prepare({...source,rows:[...source.rows].reverse()})).fingerprint,result.fingerprint);
  }
  const lake=await prepare(countyInputs[1]);
  assert.equal(lake.candidates.filter(c=>c.term_status==='conflicting_bid_terms').length,2);
  assert.ok((await prepare({...countyInputs[0],rows:[{...countyInputs[0].rows[0],realized_unit_price:'1'}]})).errors);
});
test('closed auction and voluntary quotes preserve separate units, provenance, dates and inactive status',async()=>{
  const a=(await prepare(batch('closed_surplus_auction',[auction]))).candidates[0];
  assert.equal(a.unit,'lot');assert.equal(a.sale_price_usd,'100.00');assert.equal(a.acquisition_authorized,false);
  assert.ok((await prepare(batch('closed_surplus_auction',[{...auction,county:'Orange, FL'}]))).fingerprint);
  assert.ok((await prepare(batch('closed_surplus_auction',[{...auction,county:'Fulton, GA'}]))).errors);
  for(const row of [{...auction,sale_status:'open'},{...auction,sale_status:'reserve_not_met'},{...auction,closed_at:'2025-02-30T00:00:00Z'},{...auction,realized_unit_price:'1'}]) assert.ok((await prepare(batch('closed_surplus_auction',[row]))).errors);
  assert.ok((await prepare(batch('closed_surplus_auction',[auction,auction]))).errors);
  const q=(await prepare(batch('voluntary_buyer_quote',[quote]))).candidates[0];
  assert.equal(q.yard_id,facility.yard_id);assert.equal(q.grade_id,'pcb_high_grade');assert.equal(q.expires_at,quote.expires_at);
  assert.equal(q.active,false);assert.equal(q.benchmark_eligible,false);
  assert.ok((await prepare(batch('voluntary_buyer_quote',[{...quote,expires_at:quote.effective_at}]))).errors);
  assert.ok((await prepare({...batch('voluntary_buyer_quote',[quote]),authorization_reference:''})).error);
  assert.ok(prepareBuyerRateImport({sourceKind:'manual_quote',sourceReference:'test',authorizationReference:'test',rows:[q]}).errors);
});
test('facility crosswalk accepts approved exact aliases, rejects ambiguity, fake identities and unresolved grade',async()=>{
  assert.equal(matchFacility({...identity,name:'  test   alias '},[facility]).yard_id,facility.yard_id);
  for(const i of [{...identity,city:'Tampa'},{...identity,zip:'344750000'},{...identity,state:'GA'},{...identity,name:'TEST YAR'}, {...identity,city:null,zip:null}]) assert.equal(matchFacility(i,[facility]).yard_id,null);
  assert.equal(matchFacility(identity,[facility,{...facility,yard_id:'place-other'}]).yard_id,null);
  assert.equal(matchFacility(identity,[{...facility,active:false}]).yard_id,null);
  assert.equal((await resolveFacility({...identity,name:'unmatched'},rpc)).facility_status,'unverified_facility');
  const unknown=(await prepare(batch('voluntary_buyer_quote',[{...quote,facility:{...identity,name:'UNMATCHED'}}]))).candidates[0];
  assert.equal(unknown.facility_status,'unverified_facility');assert.equal(unknown.yard_id,null);assert.equal(unknown.grade_id,null);
  const ungraded=(await prepare(batch('voluntary_buyer_quote',[{...quote,raw_label:'unmapped e-waste'}]))).candidates[0];
  assert.equal(ungraded.grade_status,'unverified_grade');assert.equal(ungraded.grade_id,null);
  assert.ok((await prepare(batch('voluntary_buyer_quote',[{...quote,facility:{...identity,yard_id:'place-forged'}}]))).errors);
});
function line(raw_label,material_class,net_wt,unit_price,line_total) {
  return {raw_label,material_class,net_wt,unit_price,line_total,gross_wt:null,tare_wt:null,wt_unit:'lb',price_unit:'lb',deductions:null,deduction_type:'none',deduction_unit:null,ocr_confidence:0.99};
}
function ticket(lines,ticket_total) {
  return {document_kind:'single_ticket',source_appearance:'camera_or_document',
    ticket_meta:{yard_name_raw:identity.name,yard_city:identity.city,yard_state:identity.state,yard_zip:identity.zip,ticket_number:'TEST ONLY',ticket_date:'2025-01-15',currency:'USD',payment_method:'check',ocr_confidence:0.99},
    line_items:lines,ticket_total,pii_detected_boxes:[]};
}
test('high-grade motherboard and mixed-metal settlement flow through verifier, catalog, importer and guarded recovery economics',async()=>{
  const board=verifyTicket(ticket([line('high-grade motherboard','ewaste_pcb','4','2.50','10.00')],'10.00'),{facility,now:NOW});
  const mixed=verifyTicket(ticket([line('bare bright copper','nonferrous','10','3.00','30.00'),line('steel','ferrous','20','0.10','2.00')],'32.00'),{facility,now:NOW});
  assert.equal(board.status,'verified_math_and_yard');assert.equal(mixed.status,'verified_math_and_yard');
  const bounds=['circuit_board','bare_copper_wire','ferrous_steel'].map(material_id=>({material_id,unit:'lb',min_price:'0.01',max_price:'100',approval_reference:'TEST ONLY'}));
  const observations=[...prepareTicketObservations(board,{bounds,now:NOW}),...prepareTicketObservations(mixed,{bounds,now:NOW})];
  assert.deepEqual(observations.map(o=>o.material_id),['circuit_board','bare_copper_wire','ferrous_steel']);
  assert.ok(observations.every(o=>getMaterial(o.material_id)&&o.source_type==='user_scale_ticket'));
  const nonQuotes=[...(await prepare(countyInputs[0])).candidates,...(await prepare(batch('closed_surplus_auction',[auction]))).candidates,...(await prepare(batch('voluntary_buyer_quote',[quote]))).candidates];
  for (const observation of observations) {
    // Independently confirmed, TEST ONLY quote differs from the historical receipt.
    const live={sourceType:'confirmed_buyer_quote',rateId:'TEST-INDEPENDENT-LIVE',buyerId:facility.yard_id,materialId:observation.material_id,tradeGrade:observation.grade_id,evidenceReference:'TEST ONLY independent quote',verified:true,active:true,verifiedBy:'TEST ONLY operator',currency:'USD',unit:'lb',pricePerLb:5,minWeightLb:1,maxWeightLb:1000,effectiveAt:'2025-02-01T00:00:00Z',expiresAt:'2025-02-02T00:00:00Z'};
    const input={buyerRate:live,tradeGrade:observation.grade_id,materialAssessment:{material:observation.material_id,specialistConfirmed:true,safetyConfirmed:true,hazardDetected:false,confidence:0.95,preparationRequired:false,purchasingEnabled:true},weightLowLb:10,weightHighLb:12,nonPayablePercent:10,processingCostCents:100,transportCostCents:100,additionalCostCents:100,minimumContributionCents:500};
    const eligible=calculateRecovery(input,NOW);
    assert.equal(eligible.eligible,true,JSON.stringify(eligible));assert.equal(eligible.offerAuthorized,false);
    assert.equal(eligible.estimatedGrossCents,4500);assert.equal(eligible.estimatedContributionCents,2400);
    for(const evidence of [observation,...nonQuotes]) {
      assert.equal(calculateRecovery({...input,buyerRate:evidence},NOW).eligible,false);
      assert.equal(calculateRecovery({...input,buyerRate:{...evidence,...live}},NOW).reason,'HISTORICAL_OR_UNAPPROVED_EVIDENCE');
      assert.equal(reviewedQuote({...evidence,...live,confirmedQuote:true},'TEST-OP','TEST-REQ'),null);
    }
    assert.equal(calculateRecovery({...input,transportCostCents:3000},NOW).reason,'INSUFFICIENT_CONTRIBUTION');
    assert.equal(calculateRecovery({...input,tradeGrade:'other-grade'},NOW).reason,'TRADE_GRADE_MISMATCH');
    assert.equal(calculateRecovery(input,Date.parse(live.expiresAt)).reason,'RATE_EXPIRED');
    assert.equal(calculateRecovery({...input,materialAssessment:{...input.materialAssessment,hazardDetected:true}},NOW).reason,'RESTRICTED_HANDLING');
    if(observation.material_id==='circuit_board') assert.equal(calculateRecovery({...input,materialAssessment:{...input.materialAssessment,specialistConfirmed:false}},NOW).reason,'SPECIALIST_REQUIRED');
  }
});
test('actual migration extends private ledger, enforces lanes and facility crosswalk, and records idempotently',async t=>{
  const db=new PGlite();t.after(()=>db.close());
  const sql=name=>fs.readFileSync(path.join(__dirname,name.startsWith('20261228')?'../supabase/staging-only':'../supabase/migrations',name),'utf8');
  const old=sql('20261127181026_operator_saved_asset_revaluation.sql');
  await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;
    create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
    create table public.operators(id uuid primary key);insert into public.operators values ('${id}');`);
  // Use the exact old table / guard / RPC definitions, without unrelated Resident dependencies.
  await db.exec(old.slice(old.indexOf('create table public.buyer_rate_import_batches'),old.indexOf('create table public.resident_asset_revaluation_audit')));
  await db.exec(old.slice(old.indexOf('create function public.operator_require_valuation_access'),old.indexOf('create function public.operator_saved_asset_valuation_context')));
  await db.exec('alter table public.buyer_rate_import_batches enable row level security;revoke all on public.buyer_rate_import_batches from public,anon,authenticated,service_role;revoke all on function public.operator_record_buyer_rate_import(uuid,text,text,text,text,jsonb) from public;grant execute on function public.operator_record_buyer_rate_import(uuid,text,text,text,text,jsonb) to service_role;');
  await db.exec(sql('20261228090000_private_ticket_intelligence.sql'));
  await db.exec(sql('20261228100000_commodity_evidence_import.sql'));
  await db.exec(sql('20261228110000_ticket_guest_review.sql'));
  await db.query('insert into public.ticket_facility_links(yard_id,display_name,aliases,city,state,zip,region_county,source_group,approval_reference,grade_mappings,active) values($1,$2,$3::text[],$4,$5,$6,$7,$8,$9,$10::jsonb,true)',[facility.yard_id,facility.display_name,'{"TEST ALIAS"}',facility.city,facility.state,facility.zip,facility.region_county,facility.source_group,facility.approval_reference,JSON.stringify(facility.grade_mappings)]);
  await db.exec("set role service_role;set request.jwt.claims='{\"role\":\"service_role\"}';");
  const record=(b,name='operator_record_commodity_evidence_import')=>db.query('select public.'+name+'($1::uuid,$2,$3,$4,$5,$6::jsonb) as result',[id,b.fingerprint,b.sourceKind,b.sourceReference,b.authorizationReference,JSON.stringify(b.candidates)]);
  const fixtures=require('./fixtures/commodity-evidence-sprint4.json');
  const inputs=[...countyInputs,...fixtures.auction_inputs,batch('voluntary_buyer_quote',[quote])];
  const batches=await Promise.all(inputs.map(prepare));
  assert.ok(batches.every(b=>b.fingerprint&&b.candidates.every(c=>!c.active&&!c.benchmark_eligible&&!c.acquisition_authorized)));
  assert.deepEqual(batches.slice(2,4).map(b=>b.candidates[0].platform),['govdeals','gsa']);
  assert.ok(batches[1].candidates.some(c=>c.contract_id==='24-913'&&c.term_status==='conflicting_bid_terms'));
  for(const b of batches) {const first=await record(b);const retry=await record(b);assert.deepEqual(first.rows,retry.rows);}
  await assert.rejects(record({...batches[0],candidates:[{...batches[0].candidates[0],active:true}]}),/Invalid or cross-lane/);
  await assert.rejects(record({...batches[0],sourceKind:'closed_surplus_auction'}),/Invalid or cross-lane/);
  await assert.rejects(record(batches[0],'operator_record_buyer_rate_import'),/inactive candidates/);
  await assert.rejects(record({...batches[4],candidates:[{...batches[4].candidates[0],yard_id:'place-forged'}]}),/mapping changed/);
  await assert.rejects(record({...batches[4],candidates:[{...batches[4].candidates[0],sourceType:'confirmed_buyer_quote'}]}),/Invalid or cross-lane/);
  await assert.rejects(db.query('select * from public.buyer_rate_import_batches'),/permission denied/);
  await db.exec('reset role');
  assert.equal((await db.query('select count(*)::int as n from public.buyer_rate_import_batches')).rows[0].n,5);
  assert.equal((await db.query('select count(*)::int as n from public.ticket_price_observations')).rows[0].n,0);
  await db.exec('set role anon');
  await assert.rejects(record(batches[0]),/permission denied/);
  await db.exec('reset role');
  for(const file of ['20261228110000_ticket_guest_review','20261228100000_commodity_evidence_import','20261228090000_private_ticket_intelligence']){
    await db.exec(fs.readFileSync(path.join(__dirname,'../supabase/rollbacks/'+file+'.rollback.sql'),'utf8'));
  }
  assert.equal((await db.query('select count(*)::int as n from public.buyer_rate_import_batches')).rows[0].n,5);
  await db.exec('set role service_role');
  await assert.rejects(record(batches[0]),/permission denied/);
  await assert.rejects(db.query('select public.ticket_public_index()'),/permission denied/);
});

test('operator valuation route requires staging enablement, authentication and matching preview fingerprint',async t=>{
  const handler=require('../api/marketplace');
  const env={SUPABASE_URL:'https://mxfpeayghriqoctjzqlz.supabase.co',SUPABASE_EXPECTED_PROJECT_REF:'mxfpeayghriqoctjzqlz',
    SUPABASE_ANON_KEY:'test-anon-key',SUPABASE_SERVICE_ROLE_KEY:'test-service-role-key',SUPABASE_SECRET_KEY:undefined,SUPABASE_PUBLISHABLE_KEY:undefined,
    VERCEL:undefined,VERCEL_ENV:undefined,WATCHTOWER_COMMODITY_EVIDENCE_ENABLED:undefined,WATCHTOWER_COMMODITY_REVIEW_ENABLED:undefined,WATCHTOWER_SCALE_TICKETS_ENABLED:undefined};
  const old=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]])), originalFetch=global.fetch;
  const apply=values=>Object.entries(values).forEach(([k,v])=>{if(v===undefined)delete process.env[k];else process.env[k]=v;});
  apply(env);t.after(()=>{apply(old);global.fetch=originalFetch;});
  let writes=0, operator=true, ticketReviews=0;
  const json=body=>new Response(JSON.stringify(body),{status:200,headers:{'content-type':'application/json'}});
  global.fetch=async(url,options)=>{
    if(String(url).endsWith('/auth/v1/user')) return json({id});
    if(String(url).includes('/rest/v1/operators?')) return json(operator?[{id}]:[]);
    if(String(url).endsWith('/rpc/operator_record_commodity_evidence_import')) {
      writes++;const args=JSON.parse(options.body);assert.equal(args.p_source_kind,'county_contract_formula');
      assert.ok(args.p_candidates.every(c=>c.active===false&&c.benchmark_eligible===false));
      return json({fingerprint:args.p_fingerprint,candidateCount:args.p_candidates.length});
    }
    if(String(url).endsWith('/rpc/ticket_clear_near_duplicate')||String(url).endsWith('/rpc/ticket_confirm_settlement')){ticketReviews++;const args=JSON.parse(options.body);assert.equal(args.p_operator,id);return json({status:'verified_math_and_yard'});}
    throw new Error('Unexpected fetch: '+url);
  };
  async function invoke(body,token=true) {
    const res={statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v;},status(code){this.statusCode=code;return this;},json(data){this.body=data;return this;}};
    await handler({method:'POST',query:{resource:'valuation'},headers:token?{authorization:'Bearer test'}:{},body},res);
    return res;
  }
  const preview={action:'preview_commodity_evidence_import',batch:countyInputs[0]};
  assert.equal((await invoke(preview)).statusCode,403);
  process.env.WATCHTOWER_COMMODITY_EVIDENCE_ENABLED='true';
  assert.equal((await invoke(preview,false)).statusCode,401);
  operator=false;assert.equal((await invoke(preview)).statusCode,403);operator=true;
  const p=await invoke(preview);assert.equal(p.statusCode,200,JSON.stringify(p.body));
  assert.equal(p.headers['Cache-Control'],'no-store');assert.equal(writes,0);
  const record={...preview,action:'record_commodity_evidence_import'};
  assert.equal((await invoke({...record,fingerprint:'wrong'})).statusCode,409);assert.equal(writes,0);
  assert.equal((await invoke({...record,fingerprint:p.body.batch.fingerprint})).statusCode,200);assert.equal(writes,1);
  const review={action:'ticket_clear_near_duplicate',ticket_id:'22222222-2222-4222-8222-222222222222',evidence_reference:'TEST ONLY evidence',independent_confirmation:true};
  assert.equal((await invoke(review)).statusCode,403);
  process.env.WATCHTOWER_SCALE_TICKETS_ENABLED='true';
  for(const action of ['ticket_confirm_settlement','ticket_clear_near_duplicate'])
    assert.equal((await invoke({...review,action})).statusCode,403);
  assert.equal(ticketReviews,0);
  process.env.WATCHTOWER_COMMODITY_REVIEW_ENABLED='true';
  assert.equal((await invoke({...review,independent_confirmation:false})).statusCode,422);
  operator=false;assert.equal((await invoke(review)).statusCode,403);operator=true;
  assert.equal((await invoke(review)).statusCode,200);
  assert.equal((await invoke({...review,action:'ticket_confirm_settlement'})).statusCode,200);
  assert.equal(ticketReviews,2);
});
