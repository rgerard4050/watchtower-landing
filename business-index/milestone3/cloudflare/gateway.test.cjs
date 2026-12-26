'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {boot}=require('../serve_catalog.cjs');

test('directory hostname, public read gateway, MCP, review-only writes and independent search gate',async t=>{
  const dir=process.env.WT_BI_CLOUDFLARE_PACKAGE;
  const {default:worker}=await import(pathToFileURL(path.join(dir,'worker.mjs')).href);
  const local=await boot({site:process.env.WT_BI_CANDIDATE,seed:process.env.WT_BI_CANDIDATE_SEED});
  t.after(()=>local.close());
  const origin='https://directory.ocalaassetsecurity.com';
  const env={WT_BI_PUBLIC_APPROVED:'1',WT_BI_SUPABASE_URL:'https://bindingtest.supabase.co',WT_BI_SERVER_KEY:'test-only',
    ASSETS:{fetch:req=>new Response(new URL(req.url).pathname)}};
  const request=(route,opt={},bindings=env)=>worker.fetch(new Request(origin+route,opt),bindings);
  const calls=[];
  t.mock.method(globalThis,'fetch',async (url,opt)=>{
    const name=new URL(url).pathname.split('/').pop();
    assert.equal(new URL(url).origin,env.WT_BI_SUPABASE_URL);
    calls.push(name);
    const p=JSON.parse(opt.body);
    if(name==='wt_bi_directory_read'){
      return Response.json((await local.db.query('select public.wt_bi_directory_read($1,$2::jsonb) as data',[p.operation,JSON.stringify(p.parameters)])).rows[0].data);
    }
    assert.equal(name,'wt_bi_directory_feedback');
    return Response.json((await local.db.query('select public.wt_bi_directory_feedback($1,$2,$3,$4) as data',[p.profile_id,p.kind,p.email,p.detail])).rows[0].data);
  });
  assert.equal((await request('/api/v1/coverage',{},{})).status,503);
  assert.equal((await worker.fetch(new Request('https://other.invalid/api/v1/coverage'),env)).status,503);
  assert.equal(calls.length,0);
  const home=await request('/business-index/');
  assert.match(home.headers.get('x-robots-tag'),/noindex/);
  assert.equal(await home.text(),'/business-index/index.html');
  const approved={...env,WT_BI_INDEX_APPROVED:'1'};
  assert.equal((await request('/business-index/',{},approved)).headers.has('x-robots-tag'),false);
  assert.match(await (await request('/robots.txt')).text(),/Disallow: \//);
  assert.equal((await request('/operator')).status,404);
  const api=await request('/api/v1/coverage',{},approved);
  assert.equal((await api.json()).profiles,3265);
  assert.match(api.headers.get('x-robots-tag'),/noindex/);
  const rpc=async(method,params={},site=origin)=>request('/business-index/mcp',{method:'POST',headers:{origin:site,'content-type':'application/json',accept:'application/json, text/event-stream','mcp-protocol-version':'2025-11-25'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
  assert.equal((await rpc('tools/list',{},'https://example.test')).status,403);
  const tools=(await (await rpc('tools/list')).json()).result.tools;
  assert.equal(tools.length,9);
  const call=async(name,args={})=>{
    const body=await(await rpc('tools/call',{name,arguments:args})).json();
    assert.ok(body.result&&!body.result.isError,name);
    return body.result.structuredContent;
  };
  const rows=(await call('search_businesses',{city:'Ocala',limit:2})).items;
  assert.equal(rows.length,2);
  const {id,industry,latitude:lat,longitude:lon}=rows[0];
  for(const row of rows)assert.equal(new URL(row.canonical_url).origin,origin);
  for(const name of ['get_business_profile','verify_business_identity','get_business_history'])await call(name,{id});
  await call('compare_businesses',{ids:rows.map(r=>r.id)});
  await call('discover_suppliers',{industry,limit:2});
  await call('find_nearby_businesses',{lat,lon,km:1,limit:2});
  await call('search_commercial_activity');
  await call('get_directory_coverage');
  const denied=await(await rpc('tools/call',{name:'export_private_data',arguments:{}})).json();
  assert.equal(denied.error.code,-32602);
  for(const kind of ['claim','correct']){
    const form=new URLSearchParams({slug:'place-'+id,request:kind,email:'test@example.test',details:kind==='correct'?'Review local correction.':''});
    const response=await request('/business-index/intake',{method:'POST',body:form,headers:{origin}});
    assert.equal(response.status,303);
  }
  assert.equal(calls.filter(x=>x==='wt_bi_directory_feedback').length,2);
});
