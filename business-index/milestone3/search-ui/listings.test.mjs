// node search-ui/listings.test.mjs <fresh export>
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {join,extname} from 'node:path';
import {tmpdir} from 'node:os';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import worker from './listings-worker.mjs';

const root=process.argv[2], origin='https://directory.test';
const file=path=>readFileSync(join(root,path));
const records=JSON.parse(file('/business-index/assets/search-fl.json'));
const coords=JSON.parse(file('/business-index/assets/marion-coordinates.json'));
const [name,id]=records.slice(1,100).find(r=>coords[r[1]]);
const other=records[0][1];
// Isolation: a temporary file-backed SQLite database (never plain :memory:), removed in finally.
const dbDir=mkdtempSync(join(tmpdir(),'sentinel-listings-test-'));
const db=new DatabaseSync(join(dbDir,'listings.sqlite'));
for(const f of ['listings.sql','listings-hardening.proposed.sql'])db.exec(readFileSync(new URL(f,import.meta.url),'utf8'));
const seed=db.prepare("INSERT INTO listing_state(business_id,claim_status,claimed_by_name,claimed_by_email,claimed_by_phone,proof) VALUES(?,'pending','Example','fixture@example.org','555','<img src=x>')");
seed.run(id);seed.run(other);
const token='test-'.repeat(8),admission='private-admission-'.repeat(3);
const evidence={contact_verified:true,authority_verified:true,review_evidence:'Isolated owner review evidence'};
const env={LISTINGS_ADMIN_TOKEN:token,ASSETS:{fetch:req=>new Response(file(new URL(req.url).pathname))},
 LISTINGS:{batch(stmts){db.exec('BEGIN IMMEDIATE');try{const out=stmts.map(s=>s.run());db.exec('COMMIT');return out}catch(e){db.exec('ROLLBACK');throw e}},prepare:sql=>({first:()=>db.prepare(sql).get()??null,bind:(...values)=>({
  all:()=>({results:db.prepare(sql).all(...values)}),
  run:()=>({meta:db.prepare(sql).run(...values)}),
  first:()=>db.prepare(sql).get(...values)??null
 })})}};
const api='/api/directory-admin', pub='/api/directory-featured';
const call=(path,body,source=origin)=>worker.fetch(new Request(origin+path,{headers:{
 authorization:'Bearer '+token,origin:source,'content-type':'application/json'},
 method:body?'POST':'GET',body:JSON.stringify(body)}),env);
assert.equal((await worker.fetch(new Request(origin+api),env)).status,401);
assert.equal((await call(api,{},'https://foreign.test')).status,403);
assert.equal((await call(api,{action:'approve',revision:0,id})).status,409);
const feature={id,action:'feature',is_featured:true,featured_until:null,revision:1};
assert.equal((await call(api,{...feature,featured_until:'2099-02-30'})).status,400);
assert.equal((await call(api,{...feature,id:'place-aaaa'})).status,400);
const get=key=>db.prepare('SELECT * FROM listing_state WHERE business_id=?').get(key);
const browser=await chromium.launch({args:['--enable-unsafe-swiftshader']});
try{
 const page=await browser.newPage();
 // Allow slower isolated disk and software-rendered browser execution; this is not a latency SLA.
 page.setDefaultTimeout(20000);
 const errors=[];
 page.on('pageerror',err=>errors.push(err.message));
 await page.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.hostname==='tiles.openfreemap.org'&&url.pathname.startsWith('/styles/'))
   return route.fulfill({json:{version:8,sources:{},layers:[],glyphs:'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf'}});
  if(url.origin!==origin)return route.abort();
  if(url.pathname.endsWith('/maplibre-gl.js')){
   const instrument=";window.maplibregl.Map=class extends window.maplibregl.Map{constructor(o){super(o);window.testMap=this}}";
   return route.fulfill({body:file(url.pathname).toString()+'\n'+instrument,contentType:'text/javascript'});
  }
  if(url.pathname.startsWith('/api/')){
   const res=await worker.fetch(new Request(req.url(),{method:req.method(),headers:{...req.headers(),'CF-Connecting-IP':'192.0.2.2'},body:req.postData()||undefined}),env);
   return route.fulfill({status:res.status,body:await res.text(),contentType:'application/json'});
  }
  const path=url.pathname.endsWith('/')?url.pathname+'index.html':url.pathname;
  try{
   const type={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json'}[extname(path)];
   await route.fulfill({body:file(path),contentType:type||'application/octet-stream'});
  }catch{return route.fulfill({status:404})}
 });
 await page.goto(origin+'/admin/listings.html');
 await page.fill('#login input',token);await page.click('#login button');
 const card=page.locator('article').filter({hasText:id});
 await card.waitFor();
 assert.match(await card.innerText(),/fixture@example.org/);
 assert.equal(await card.locator('img').count(),0);
 await card.getByLabel('Verified contact independently').check();
 await card.getByLabel('Verified authority independently').check();
 await card.getByLabel('Private review evidence / decision reason').fill(evidence.review_evidence);
 await card.getByText('Approve',{exact:true}).click();
 await card.waitFor({state:'detached'});
 assert.equal(get(id).claim_status,'approved');
 const issued=await page.locator('.owner-token code').innerText();assert.match(issued,/^[a-f0-9]{64}$/);
 assert.equal(get(id).owner_token,null,'approval never stores plaintext owner credentials');
 assert.ok(db.prepare('SELECT token_hash FROM listing_owner_credentials WHERE business_id=?').get(id).token_hash);
 assert.ok(Date.parse(get(id).last_verified));
 assert.equal((await call(api,{id,action:'reject',revision:1})).status,409);
 await page.locator('article').getByLabel('Private review evidence / decision reason').fill('Isolated rejection review evidence');
 await page.click('.reject');
 await page.waitForSelector('article',{state:'detached'});
 assert.equal(get(other).claim_status,'rejected');
 assert.equal(get(other).last_verified,null);
 await page.click('#features');
 await page.waitForFunction(()=>document.getElementById('features').getAttribute('aria-pressed')==='true' && !document.getElementById('main').inert);
 await page.fill('#filter',id);
 await card.getByText('Feature',{exact:true}).click();
 await card.getByText('Remove feature').waitFor();
 assert.deepEqual(await (await call(pub)).json(),[id]);
 await page.goto(origin+'/business-index/');
 const listingStart=Date.now();
 try{
   await page.waitForSelector('#discovery-categories button',{state:'attached',timeout:20000});
   assert.ok(await page.locator('#category-discovery').isVisible(),'category discovery leads empty browse');
   await page.fill('[name=q]',name);await page.press('[name=q]','Enter');
   assert.equal(await page.locator('#category-discovery').isVisible(),false,'search clears discovery panel');
   await page.waitForSelector('.wt-card[data-id="'+id+'"] .featured-tag',{state:'attached',timeout:20000});
 }catch(error){
   console.error('Featured listing diagnostic',JSON.stringify(await page.evaluate(()=>({
     mapLibrary:!!window.maplibregl,map:!!window.testMap,cards:document.querySelectorAll('.wt-card').length,
     status:document.querySelector('#search-status')?.textContent||''
   }))),{errors});
   throw error;
 }
 console.log('Featured listing readiness ms',Date.now()-listingStart);
 assert.ok(await page.locator('.wt-card[data-id="'+id+'"] .featured-tag').count(),'Featured is an annotation, not a rank boost');
 await page.waitForFunction(()=>window.testMap?.getLayer('featured-halo'));
 await page.evaluate(pt=>window.testMap.jumpTo({center:[pt[1],pt[0]],zoom:19}),coords[id]);
 await page.waitForFunction(key=>window.testMap.queryRenderedFeatures({layers:['featured-halo']})
  .some(f=>f.properties.id===key),id);
 console.log('PASS featured WebGL map halo');
 // Submissions are gated off in this environment: no Claim, Contact or Edit controls may render.
 await page.waitForSelector('.wt-card');
 assert.equal(await page.locator('.listing-action').count(),0,'card actions hidden while submissions are disabled');
 await page.locator('.wt-card a').first().click();
 await page.waitForSelector('.business-panel');
 assert.equal(await page.locator('.business-button').count(),0,'detail actions hidden while submissions are disabled');
 assert.equal(await page.locator('.business-form').count(),0);
 console.log('PASS claim, contact and edit controls hidden while submissions are disabled');
 await page.goto(origin+'/business-index/locations/fl/12083.html');
 await page.waitForSelector('.listings .featured-tag');
 assert.equal(await page.locator('.listings a[href$="'+id+'"] .featured-tag').count(),1,'Featured badge appears in original organic page position');
 assert.deepEqual(errors,[]);
 db.prepare("UPDATE listing_state SET featured_until='2000-01-01' WHERE business_id=?").run(id);
 assert.deepEqual(await (await call(pub)).json(),[]);
 assert.equal((await call(api,{...feature,revision:get(id).revision,is_featured:false})).status,200);
 assert.equal(get(id).is_featured,0);
 const newId=records[10][1];
 assert.equal((await call(api,{...feature,id:newId,revision:0})).status,200);
 assert.equal((await call(api,{...feature,id:newId,revision:0})).status,409);
 assert.equal(get(newId).claim_status,'unclaimed');
 console.log('PASS private claims, approval timestamp, rejection, conflicts, proof escaping, featured annotation, pagination, expiry, toggle');

// Submission, ownership and public-state checks against the shipped worker.
const pubPost=(path,body,settings=env)=>worker.fetch(new Request(origin+path,{method:'POST',
 headers:{origin,'content-type':'application/json','CF-Connecting-IP':'192.0.2.1'},body:JSON.stringify(body)}),settings);
const stateRows=async()=>(await (await worker.fetch(new Request(origin+'/api/directory-state'),env)).json()).rows;
const claimId=records[20][1], leadId=records[21][1], missingId='place-00000000-0000-4000-8000-000000000000';
for(const path of ['/api/directory-claim','/api/directory-owner','/api/directory-lead']){
 const res=await pubPost(path,{id:claimId,name:'Gate',email:'gate@example.org',message:'Hello',token:'x'});
 assert.equal(res.status,403,path+' must be gated off by default');
 assert.match((await res.json()).error,/not enabled/);
}
assert.equal(get(claimId),undefined);
const stateOf=async settings=>(await worker.fetch(new Request(origin+'/api/directory-state'),settings)).json();
assert.equal((await stateOf(env)).submissionsEnabled,false);
assert.equal((await stateOf({...env,DIRECTORY_SUBMISSIONS_ENABLED:'false'})).submissionsEnabled,false);
assert.equal((await stateOf({...env,DIRECTORY_SUBMISSIONS_ENABLED:'true'})).submissionsEnabled,false);
assert.equal((await stateOf({...env,DIRECTORY_SUBMISSIONS_ENABLED:'1',DIRECTORY_ADMISSION_CODE:admission})).submissionsEnabled,true);
assert.equal((await stateOf({LISTINGS_ADMIN_TOKEN:token})).submissionsEnabled,false);
const open={...env,DIRECTORY_SUBMISSIONS_ENABLED:'true',DIRECTORY_ADMISSION_CODE:admission};
const claimBody={id:claimId,name:'Owner',email:'owner@example.org',proof:'Isolated ownership evidence',consent:true,admission};
assert.equal((await pubPost('/api/directory-claim',{id:missingId,name:'Nobody',email:'nobody@example.org'},open)).status,404);
assert.equal((await pubPost('/api/directory-claim',{id:'bad id',name:'Nobody',email:'nobody@example.org'},open)).status,400);
const first=await pubPost('/api/directory-claim',claimBody,open);
assert.equal(first.status,200);
const firstBody=await first.json();
assert.equal(firstBody.ok,true);assert.equal(firstBody.id,claimId);assert.equal(firstBody.claim_status,'pending');assert.ok(firstBody.receipt);
assert.equal('owner_token' in firstBody,false,'pending claim must not return owner_token');
assert.equal(get(claimId).owner_token,null);
assert.equal((await pubPost('/api/directory-owner',{id:claimId,token:'not-issued',phone:'555-0199'},open)).status,403,'owner credential is unavailable before approval');
assert.equal(get(claimId).claim_status,'pending');
const second=await pubPost('/api/directory-claim',{...claimBody,name:'Intruder',email:'intruder@example.org'},open);
assert.equal(second.status,409);
assert.equal(get(claimId).claimed_by_email,'owner@example.org');
assert.equal(get(claimId).owner_token,null);
assert.equal((await stateRows()).find(r=>r.business_id===claimId).claim_status,'unclaimed');
assert.equal((await pubPost('/api/directory-lead',{id:claimId,name:'Visitor',email:'visitor@example.org',message:'Hi'},open)).status,409);
const adminGet=query=>worker.fetch(new Request(origin+api+query,{headers:{authorization:'Bearer '+token}}),env);
const pendingAdmin=await (await adminGet('?view=claims')).json();
assert.equal('owner_token' in pendingAdmin.rows.find(r=>r.business_id===claimId),false,'pending claims view does not expose owner_token');
const approval=await call(api,{id:claimId,action:'approve',revision:get(claimId).revision,...evidence});
assert.equal(approval.status,200);
const approvalBody=await approval.json();
assert.equal(approvalBody.saved,true);
const ownerToken=approvalBody.owner_token;assert.match(ownerToken,/^[a-f0-9]{64}$/,'approval returns a one-time credential to the administrator');
assert.equal(get(claimId).claim_status,'approved');
const approvedAdmin=await (await adminGet('?view=features')).json();
assert.equal('owner_token' in approvedAdmin.rows.find(r=>r.business_id===claimId),false);
assert.equal((await (await worker.fetch(new Request(origin+'/api/directory-state'),env)).text()).includes(ownerToken),false,'public state never includes owner_token');
const reclaim=await pubPost('/api/directory-claim',claimBody,open);
assert.equal(reclaim.status,409);
assert.equal((await reclaim.json()).owner_token,undefined);
assert.equal(get(claimId).owner_token,null);
assert.equal((await pubPost('/api/directory-claim',{...claimBody,name:'Intruder',email:'intruder@example.org'},open)).status,409);
assert.equal(get(claimId).owner_token,null);
assert.equal((await pubPost('/api/directory-owner',{id:claimId,email:'owner@example.org',phone:'555-0100'},open)).status,403);
assert.equal((await pubPost('/api/directory-owner',{id:claimId,token:'wrong-token',phone:'555-0100'},open)).status,403);
assert.equal(get(claimId).phone,null);
assert.equal((await pubPost('/api/directory-owner',{id:claimId,token:ownerToken,website:'javascript:alert(1)'},open)).status,400);
assert.equal(get(claimId).website,null);
const edit=await pubPost('/api/directory-owner',{id:claimId,token:ownerToken,phone:'555-0100',website:'https://example.org/',consent:true},open);
assert.equal(edit.status,200);assert.equal(get(claimId).phone,null);
assert.equal((await call(api,{id:claimId,action:'approve_edit',revision:get(claimId).revision,edit_id:(await edit.json()).receipt,rights_verified:true,review_evidence:'Isolated verified public rights'})).status,200);
assert.equal(get(claimId).phone,'555-0100');assert.equal(get(claimId).website,'https://example.org/');
assert.equal((await pubPost('/api/directory-lead',{id:claimId,name:'Visitor',email:'visitor@example.org',message:'Hi'},open)).status,200);
assert.equal((await pubPost('/api/directory-lead',{id:leadId,name:'Visitor',email:'visitor@example.org',message:'Hi'},open)).status,404);
const one={...open,DIRECTORY_SUBMISSIONS_ENABLED:'1'};
assert.equal((await pubPost('/api/directory-owner',{id:claimId,token:ownerToken,hours:'9-5',consent:true},one)).status,200);
const approvedState=(await stateRows()).find(r=>r.business_id===claimId);
assert.equal(approvedState.claim_status,'approved');
assert.equal(approvedState.phone,'555-0100');
 await page.goto(origin+'/business-index/profiles/'+claimId+'.html');
 await page.waitForSelector('.owner-reviewed-details');
 assert.match(await page.locator('.owner-reviewed-details').innerText(),/555-0100/);
 assert.match(await page.locator('.owner-reviewed-details').innerText(),/example\.org/);
 assert.equal(await page.locator('.owner-reviewed-details').innerText().then(x=>x.includes('owner@example.org')),false,'private claimant email stays private');
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM leads').get().n,1);
db.prepare("UPDATE listing_state SET is_featured=1,featured_until='2000-01-01' WHERE business_id=?").run(claimId);
assert.equal((await stateRows()).find(r=>r.business_id===claimId).is_featured,0);
assert.equal((await (await call(pub)).json()).includes(claimId),false);
assert.equal((await pubPost('/api/directory-lead',{id:claimId,name:'Visitor',email:'visitor@example.org',message:'Hi'},open)).status,200);
db.prepare("UPDATE listing_state SET featured_until=NULL WHERE business_id=?").run(claimId);
assert.equal((await stateRows()).find(r=>r.business_id===claimId).is_featured,1);
assert.equal((await (await call(pub)).json()).includes(claimId),true);
console.log('PASS submissions gated by default, enabled by flag, directory membership, pending claim hides owner_token, one-time approval credential, reviewed owner edits, website scheme, leads, public state privacy, featured expiry');

// With submissions enabled, the public UI offers Claim and Contact, and a verified owner can enter the delivered token.
env.DIRECTORY_SUBMISSIONS_ENABLED='true';env.DIRECTORY_ADMISSION_CODE=admission;
const uiId=records[30][1];
await page.goto(origin+'/business-index/');
await page.waitForSelector('.listing-action');
const uiCard=page.locator('.wt-card[data-id="'+claimId+'"]');
await page.fill('[name=q]',records.find(r=>r[1]===claimId)[0]);
await page.press('[name=q]','Enter');
await uiCard.waitFor();
assert.equal(await uiCard.locator('.listing-action').innerText(),'Contact business');
await uiCard.locator('a').click();
await page.waitForSelector('.business-panel');
await page.locator('.business-button',{hasText:'Edit business'}).click();
await page.waitForSelector('form[data-form=owner-token]');
await page.fill('form[data-form=owner-token] input[name=token]',ownerToken);
await page.click('form[data-form=owner-token] button[type=submit]');
await page.waitForSelector('form[data-form=edit]');
console.log('PASS enabled UI shows contact and accepts the admin-delivered owner token');
const claimCard=page.locator('.wt-card').filter({has:page.locator('.listing-action',{hasText:'Claim this business'})}).first();
await page.goto(origin+'/business-index/');
await claimCard.waitFor();
const claimTarget=await claimCard.getAttribute('data-id');
await claimCard.locator('.listing-action').click();
await page.waitForSelector('form[data-form=claim]');
await page.fill('form[data-form=claim] input[name=name]','UI Owner');
await page.fill('form[data-form=claim] input[name=email]','ui-owner@example.org');
await page.fill('form[data-form=claim] textarea[name=proof]','Isolated proof fixture evidence');
await page.fill('form[data-form=claim] input[name=admission]',admission);
await page.check('form[data-form=claim] input[name=consent]');
await page.click('form[data-form=claim] button[type=submit]');
await page.waitForSelector('.business-success');
assert.match(await page.locator('.business-success').innerText(),/submitted for admin review/);
assert.equal(get(claimTarget).owner_token,null,'claim confirmation never creates plaintext owner token');
assert.equal((await page.locator('.business-panel').innerText()).includes(admission),false,'claim confirmation does not expose admission');
assert.equal(await page.evaluate(key=>sessionStorage.getItem('bi_owner_'+key),claimTarget),null,'pending claim does not store an owner token');
assert.deepEqual(errors,[]);
console.log('PASS claim confirmation reports admin review without an owner token');
}finally{await browser.close();db.close();rmSync(dbDir,{recursive:true,force:true})}
