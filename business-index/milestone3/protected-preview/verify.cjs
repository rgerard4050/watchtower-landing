const http=require('http'),assert=require('assert/strict'),fs=require('fs');
const {spawnSync}=require('child_process');
const target=process.argv[2];
const server=http.createServer(require(require('node:path').resolve(process.env.WT_INDEX_PACKAGE,'api/bi.js')));
(async()=>{
 let origin=target;
 if(!target){
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
 process.env.VERCEL_URL='127.0.0.1:'+server.address().port;origin='http://'+process.env.VERCEL_URL;
 assert.equal((await fetch(origin+'/api/v1/coverage')).status,404);process.env.VERCEL_ENV='preview';
 }else assert.match(origin,/^https:\/\/watchtower-landing-[a-z0-9]+-gerard-2859s-projects\.vercel\.app$/);
 const results={origin,tools:[]};
 async function request(path,opt={}){
 if(!target)return fetch(origin+path,opt);
 const args=['curl',path,'--deployment',origin,'--','-sS','-w','\n%{http_code}'];
 for(const [k,v] of Object.entries(opt.headers||{}))args.push('-H',k+': '+v);
 if(opt.body)args.push('--data-binary','@-');
 const r=spawnSync(process.execPath,[process.env.APPDATA+'/npm/node_modules/vercel/dist/vc.js',...args],{encoding:'utf8',input:opt.body||'',timeout:35000,windowsHide:true});
 assert.equal(r.status,0,'Vercel request failed');
 const i=r.stdout.lastIndexOf('\n');
 const status=Number(r.stdout.slice(i+1));console.log(path,status);
 return new Response(r.stdout.slice(0,i),{status});
 }
 const api=await request('/api/v1/coverage');assert.equal(api.status,200);
 results.coverage=await api.json();assert.equal(results.coverage.profiles,3265);
 const county=await (await request('/api/v1/businesses/search?county=12083&limit=1')).json();
 assert.equal(county.total,865);results.marion=county.total;
const rpc=async(method,params={},site=origin.replace('http:','https:'))=>request('/business-index/mcp',{method:'POST',headers:{origin:site,'content-type':'application/json',accept:'application/json, text/event-stream','mcp-protocol-version':'2025-11-25'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
  assert.equal((await rpc('tools/list',{},'https://example.test')).status,403);
  const tools=(await (await rpc('tools/list')).json()).result.tools;
  assert.equal(tools.length,9);
  const call=async(name,args={})=>{
    const body=await(await rpc('tools/call',{name,arguments:args})).json();
    assert.ok(body.result&&!body.result.isError,name);
    results.tools.push(name);return body.result.structuredContent;
  };
  const rows=(await call('search_businesses',{city:'Ocala',limit:2})).items;
  assert.equal(rows.length,2);
  const {id,industry,latitude:lat,longitude:lon}=rows[0];
  for(const row of rows)assert.equal(new URL(row.canonical_url).origin,'https://directory.ocalaassetsecurity.com');
  for(const name of ['get_business_profile','verify_business_identity','get_business_history'])await call(name,{id});
  await call('compare_businesses',{ids:rows.map(r=>r.id)});
  await call('discover_suppliers',{industry,limit:2});
  await call('find_nearby_businesses',{lat,lon,km:1,limit:2});
  await call('search_commercial_activity');
  await call('get_directory_coverage');
  const denied=await(await rpc('tools/call',{name:'export_private_data',arguments:{}})).json();
  assert.equal(denied.error.code,-32602);
   assert.equal(new Set(results.tools).size,9);results.denied=true;
 fs.writeFileSync(process.cwd()+'/'+(target?'hosted':'local')+'-index-phase4.json',JSON.stringify(results,null,2));console.log("accepted",results.tools.length)
})().catch(e=>{console.log(e.message.slice(0,160));process.exitCode=1}).finally(()=>server.close());
