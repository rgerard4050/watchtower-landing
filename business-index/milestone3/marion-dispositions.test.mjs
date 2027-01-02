import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {dispositions,historic,blocked,projectRows,projectCoords,projectProfile,projectPage,projectMappedAddresses,publicProjection,renderProjectionWorker} from './marion-dispositions.mjs';
const artifact=process.env.BI_ACCEPTED_ARTIFACT;if(!artifact)throw Error('Set BI_ACCEPTED_ARTIFACT to exact retained cbb0c20 artifact');
const dir=join(artifact,'business-index');
const read=p=>readFileSync(join(dir,p)),json=p=>JSON.parse(read(p));
const ld=h=>[...h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].flatMap(m=>[JSON.parse(m[1])].flat());
test('all 33 exact reviewed records project without loss of identity or private contact',()=>{
 for(const d of dispositions.values()){
  const before=read('profiles/'+d.id+'.html'),after=projectProfile(before,d);
  const data=ld(after).find(x=>x['@id']?.endsWith(d.id));
  assert.equal(data['@type'],d.historical?'WebPage':'LocalBusiness');
  assert.equal(data.name,d.display_name);assert.equal(data.url,'https://directory.ocalaassetsecurity.com/business-index/profiles/'+d.id);
  assert(!data.telephone&&!data.sameAs&&!data.openingHours&&!after.includes('href="tel:'));
  assert(after.includes('data-reviewed-disposition="'+(d.historical?'historical':'operator')+'"'));
  if(d.historical){assert(!data.address);assert(after.includes('historical record')||after.includes('Historical directory record'));}
  assert(!after.includes('?claim='+d.id));assert(!after.includes('Visit business website</a>'));assert(after.includes('Suggest a correction'));
  assert(after.includes('data-qr-url="'+data.url+'"'));
  assert(after.includes('Review dated 2027-01-01'));assert.doesNotMatch(after,/search\.sunbiz\.org|myfloridalicense\.com|api\.fdic\.gov/);if(d.kind==='historical_location_reference')assert(after.includes('Preferred directory listing'));for(const id of d.related)assert(after.includes('/profiles/'+id));
 }assert.equal(historic.size,29);assert.equal(dispositions.size,33);
});
test('freeze old row/pin digest; preserve 10464 IDs, remove exactly 27 active pins, update four display names only',()=>{
 const original=json('assets/search-fl.json'),rows=projectRows(read('assets/search-fl.json')),oldMap=json('assets/marion-coordinates.json'),coords=projectCoords(read('assets/marion-coordinates.json'));
 assert.deepEqual(rows.map(x=>x[1]),original.map(x=>x[1]));assert.equal(rows.length-historic.size,10435);assert.equal(Object.keys(coords).length,7435);
 const changed=rows.filter((r,i)=>JSON.stringify(r)!==JSON.stringify(original[i]));assert.equal(changed.length,4);
 for(const r of changed)assert.deepEqual(r.slice(1),original.find(x=>x[1]===r[1]).slice(1));
 const removed=Object.keys(oldMap).filter(id=>!coords[id]);assert.equal(removed.length,27);assert(removed.every(id=>historic.has(id)));
 assert(Object.keys(coords).every(id=>JSON.stringify(coords[id])===JSON.stringify(oldMap[id])));
 const addresses=projectMappedAddresses(read('assets/mapped-addresses.json'));assert(addresses.every(([,id])=>!historic.has(id)));
 assert.throws(()=>projectRows(Buffer.from('[]')),/baseline changed/);
 assert(!JSON.stringify(publicProjection()).includes('source_urls'));assert.equal(publicProjection().operator.length,4);
});
test('actual county pager keeps historical links separate and preserves stable routes, correct operator names',()=>{
 const county=join(dir,'locations/fl/12083'),pages=[join(dir,'locations/fl/12083.html'),...readdirSync(join(county,'page')).filter(f=>f.endsWith('.html')).map(f=>join(county,'page',f))];
 let seen=new Set(),operators=new Set();for(const p of pages){const h=readFileSync(p,'utf8'),next=projectPage(h,'county.html');const active=next.match(/<ul class="directory-links listings"[^>]*>[\s\S]*?<\/ul>/)?.[0]||'';
  for(const d of dispositions.values()){const link='/profiles/'+d.id;if(!h.includes(link))continue;if(d.historical){assert(!active.includes(link),d.id);assert(next.includes(link),d.id);seen.add(d.id);}else{assert(active.includes(d.id));assert(active.includes(d.display_name));operators.add(d.id);}}
 }assert.equal(seen.size,29);assert.equal(operators.size,4);
});
test('actual worker projection closure rejects write and suppresses stale owner/featured state',async()=>{
 const source=readFileSync(new URL('./search-ui/listings-worker.mjs',import.meta.url),'utf8');
 const worker=(await import('data:text/javascript;base64,'+Buffer.from(renderProjectionWorker(source)).toString('base64'))).default;
 const affected=[...blocked][0],other='place-11111111-1111-1111-1111-111111111111';
 const db={prepare(sql){return {bind(){return this},async first(){return {}},async all(){return {results:[{business_id:affected,claim_status:'approved',is_featured:1,phone:'synthetic stale field'},{business_id:other,claim_status:'unclaimed'}]}}}}};
 const env={LISTINGS:db,DIRECTORY_SUBMISSIONS_ENABLED:'true',DIRECTORY_ADMISSION_CODE:'a'.repeat(40),LISTINGS_ADMIN_TOKEN:'b'.repeat(40)};
 const origin='https://example.test';const get=p=>worker.fetch(new Request(origin+p),env);
 const f=await(await get('/api/directory-featured')).json();assert.deepEqual(f,[other]);
 const s=await(await get('/api/directory-state')).json();assert.equal(s.rows.length,1);assert.equal(s.rows[0].business_id,other);
 for(const id of blocked){for(const route of ['claim','owner','lead']){const res=await worker.fetch(new Request(origin+'/api/directory-'+route,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({id})}),env);assert.equal(res.status,403,id+' '+route);}}
 const a=await worker.fetch(new Request(origin+'/api/directory-admin',{method:'POST',headers:{origin,'content-type':'application/json',authorization:'Bearer '+'b'.repeat(40)},body:JSON.stringify({id:affected,action:'feature'})}),env);assert.equal(a.status,403);
});
