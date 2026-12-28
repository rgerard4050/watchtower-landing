'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const cheerio=require('cheerio');
const {publicProjection,createCommodityIndexHandler,stagingFlag,reviewRequest}=require('../server/commodity-index-service');
const {summarizeTickets,buildCsv}=require('../server/ticket-service');
const root=path.join(__dirname,'..'),read=file=>fs.readFileSync(path.join(root,file),'utf8');
const place='place-30000000-0000-4000-8000-000000000001';
const benchmark={region_county:'Marion, FL',material_id:'bare_copper_wire',grade_id:'copper_bare_bright',unit:'lb',status:'available',median:'2.25',
  independent_sources:3,independent_contributors:3,observation_count:5,from:'2025-01-01',through:'2025-01-31',owner_id:'TEST PRIVATE'};
test('Sprint 4 public index projection suppresses sparse groups, malformed prices and private fields; links approved active canonical records only',()=>{
  const active={yard_id:place,display_name:'TEST ONLY facility',region_county:'Marion, FL',active:true,operator_approved:true,owner_id:'TEST PRIVATE'};
  const result=publicProjection({benchmarks:[benchmark,{...benchmark,independent_sources:2},{...benchmark,independent_contributors:2},{...benchmark,median:'0'},{...benchmark,median:'=1'},{...benchmark,grade_id:'<script>'}],facilities:[active,{...active,active:false},{...active,operator_approved:false},{...active,yard_id:'place-forged'}],as_of:'2025-01-31'});
  assert.equal(result.benchmarks.length,1);assert.equal(result.facilities.length,1);
  assert.equal(result.facilities[0].url,'https://directory.ocalaassetsecurity.com/business-index/profiles/'+place);
  assert.doesNotMatch(JSON.stringify(result),/TEST PRIVATE|owner_id/);
  assert.equal(result.counties.length,5);
});
test('Sprint 4 feature gate denies production and mismatched Supabase projects before public RPC',async()=>{
  const env={WATCHTOWER_PUBLIC_COMMODITY_INDEX_ENABLED:'true',WATCHTOWER_SCALE_TICKETS_ENABLED:'true',SUPABASE_EXPECTED_PROJECT_REF:'mxfpeayghriqoctjzqlz',SUPABASE_URL:'https://mxfpeayghriqoctjzqlz.supabase.co'};
  assert.equal(stagingFlag('WATCHTOWER_PUBLIC_COMMODITY_INDEX_ENABLED',env),true);
  assert.equal(stagingFlag('WATCHTOWER_PUBLIC_COMMODITY_INDEX_ENABLED',{...env,VERCEL_ENV:'production'}),false);
  assert.equal(stagingFlag('WATCHTOWER_PUBLIC_COMMODITY_INDEX_ENABLED',{...env,SUPABASE_URL:'https://eypovuxuddiqgncjdpkq.supabase.co'}),false);
  let calls=0;const res={setHeader(){},status(code){this.code=code;return this;},json(data){this.body=data;return this;}};
  await createCommodityIndexHandler({enabled:()=>false,rpc:async()=>{calls++;}})({method:'GET',headers:{}},res);
  assert.equal(res.code,403);assert.equal(calls,0);
});
test('Sprint 4 exact bookkeeping arithmetic, formula-safe CSV, and operator input validation',()=>{
  const rows=[{ticket_id:'test',status:'needs_review',receipt:{ticket_date:'2025-01-01',yard_name:'\t=FORMULA()',ticket_total:'0.30',
    lines:[{raw_label:'@formula',line_total:'0.10',issues:[]},{raw_label:'=formula',line_total:'0.20',issues:[]}]}}];
  const book=summarizeTickets(rows);
  assert.equal(book.printed_receipt_total,'0.30000000');assert.equal(book.by_month[0].printed_line_total,'0.30000000');
  assert.equal(book.by_month[0].review_line_total,'0.30000000');assert.equal(book.review_receipt_count,1);
  const csv=buildCsv(rows);assert.match(csv,/'\t=FORMULA/);assert.match(csv,/'@formula/);assert.match(csv,/'=formula/);
  assert.throws(()=>reviewRequest({action:'ticket_review_bounds',operation:'approve',material_id:'unknown',unit:'lb',min_price:'1',max_price:'2',evidence_reference:'TEST',independent_confirmation:true},'test'),/catalog material/);
});
test('Sprint 4 standalone and console use shared scanner, auth, privacy-safe DOM and branch deployment guard',()=>{
  const $=cheerio.load(read('commodity-index.html')),operator=cheerio.load(read('commodity-review.html'));
  assert.equal($('body').attr('data-commodity-index'),'true');assert.equal($('#index-content').attr('hidden'),'hidden');
  assert.equal($('script[src="/ticket-scanner.js"]').length,1);assert.equal($('#camera-input').attr('capture'),'environment');
  assert.equal($('#file-input').attr('multiple'),'multiple');assert.equal($('#book-summary').attr('disabled'),'disabled');
  assert.equal(operator('script[src="/operator-auth.js"]').length,1);assert.equal(operator('#review-content').attr('hidden'),'hidden');
  for(const file of ['commodity-index.js','commodity-review.js','ticket-scanner.js'])assert.doesNotMatch(read(file),/\.innerHTML\s*=|insertAdjacentHTML|outerHTML\s*=/);
  const config=JSON.parse(read('vercel.json'));assert.equal(config.git.deploymentEnabled['feature/watchtower-scale-ticket-ingestion'],false);assert.ok(config.headers.every(route=>route.headers.every(header=>typeof header.key==='string'&&typeof header.value==='string')));
});

test('Sprint 4 material-bound proposal has no prices or activation and only three isolated migration proposals',()=>{
  const proposal=JSON.parse(read('docs/recovery/evidence/material-price-bounds.proposed.json'));
  assert.equal(proposal.status,'proposed_for_operator_approval');assert.equal(proposal.automatic_activation,false);
  assert.ok(proposal.rows.length>0&&proposal.rows.every(r=>r.status==='proposed_for_operator_approval'&&r.active===false&&r.min_price===null&&r.max_price===null&&r.approval_reference===null));
  const files=fs.readdirSync(path.join(root,'supabase/staging-only'));assert.equal(files.filter(f=>f.endsWith('.sql')).length,3);
  assert.ok(files.every(f=>!fs.existsSync(path.join(root,'supabase/migrations',f))));
});

test('review dependencies are integrity-pinned and inline styles are blocked',()=>{
  const $=cheerio.load(read('commodity-review.html'));
  const script=$('script[src*="supabase-js"]');
  assert.match(script.attr('src'),/supabase-js@\d+\.\d+\.\d+\//);
  assert.match(script.attr('integrity'),/^sha384-[a-zA-Z0-9+/]{64}$/);
  assert.equal(script.attr('crossorigin'),'anonymous');
  assert.equal($('style,[style]').length,0);
  const config=JSON.parse(read('vercel.json'));
  const csp=config.headers.find(h=>h.source.startsWith('/commodity-review')).headers.find(h=>h.key==='Content-Security-Policy');
  assert.match(csp.value,/style-src 'self';/);
  assert.equal(config.git.deploymentEnabled['feature/watchtower-scale-ticket-ingestion'],false);
});

test('USD formatting preserves cents and meaningful sub-cent prices',()=>{
  const source=read('commodity-index.js').match(/const money=[\s\S]*?\n};/)[0];
  const money=require('node:vm').runInNewContext(source+'\nmoney');
  assert.equal(money('3.50000000')+' / lb','$3.50 / lb');
  assert.equal(money('3'),'$3.00');assert.equal(money('0.03100'),'$0.031');
});
