import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {chromium} from 'playwright';
import {ownerSubmissionRow as row} from '../marion-owner-submission.mjs';
import {blocked,renderProjectionWorker} from '../marion-dispositions.mjs';
import mail from './verification-mail.mjs';

const read=file=>readFileSync(new URL(file,import.meta.url),'utf8');
const origin='https://directory.test',id=row[1],email='owner@example.test';
const admin=crypto.randomUUID();
async function setup(t){
 const messages=[];
 const mf=new Miniflare(await convertV4MiniflareOptions({
  modules:true,script:renderProjectionWorker(read('listings-worker.mjs')),compatibilityDate:'2026-06-01',
  d1Databases:['LISTINGS'],d1Persist:false,
  bindings:{LISTINGS_ADMIN_TOKEN:admin,DIRECTORY_SELF_SERVICE_ENABLED:'true',
   DIRECTORY_CONTACT_HMAC:crypto.randomUUID(),DIRECTORY_TURNSTILE_SECRET:crypto.randomUUID(),DIRECTORY_TURNSTILE_SITEKEY:'test'},
  outboundService:async req=>{
   assert.equal(req.url,'https://challenges.cloudflare.com/turnstile/v0/siteverify');
   return Response.json({success:(await req.json()).response==='pass',hostname:'directory.test',action:'directory-contact',challenge_ts:new Date().toISOString()});
  },
  serviceBindings:{
   ASSETS:()=>Response.json([row]),
   DIRECTORY_CONTACT_TRANSPORT:async req=>{
    const message=await req.json();
    messages.push(message);
    return Response.json({accepted:true,challenge:message.challenge});
   }
  }
 }));
 t.after(()=>mf.dispose());
 const db=await mf.getD1Database('LISTINGS');
 for(const file of ['listings.sql','listings-hardening.proposed.sql','listings-contact-verification.proposed.sql']){
  const sql=read(file).replace(/^--.*$/gm,'').trim();
  for(const stmt of sql.split(/;\s*(?=CREATE|UPDATE listing_state SET owner_token)/))await db.prepare(stmt).run();
 }
 async function call(path,data,key='',cookie=''){
  const res=await mf.dispatchFetch(origin+'/api/directory-'+path,{method:data?'POST':'GET',
   headers:{origin,cookie,'content-type':'application/json','CF-Connecting-IP':'192.0.2.1',Authorization:'Bearer '+key},
   body:data?JSON.stringify(data):undefined});
  const body=await res.json();
  assert.notEqual(res.status,503,path+' '+JSON.stringify(body));
  return {status:res.status,...body,setCookie:res.headers.get('set-cookie')};
 }
 const vet={action:'vet_owner',id,email,method:'signed_mandate',review_evidence:'Independent signed mandate review',authority_verified:true,contact_verified:true};
 const sent=async n=>{
  for(let i=0;i<80;i++){
   const result=await db.prepare('SELECT count(*) n FROM listing_contact_challenges WHERE sent_at IS NOT NULL').first();
   if(result.n===n)return messages[n-1];
   await new Promise(r=>setTimeout(r,25));
  }
  throw Error('Missing delivery receipt');
 };
 return {call,vet,messages,sent,db};
}
test('Worker and D1 enforce independent authority, single use, recovery rotation and revocation',async t=>{
 const {call,vet,sent,messages,db}=await setup(t);
 assert.equal((await call('admin',vet)).status,401);
 assert.equal((await call('admin',{...vet,method:'website'},admin)).status,400);
 const start={id,email,turnstile:'pass'};
 assert.equal((await call('contact-start',start)).status,202);
 assert.equal(messages.length,0);
 assert.ok((await call('admin',vet,admin)).receipt);
 assert.equal((await call('contact-start',{...start,turnstile:'bad'})).status,403);
 const login=async n=>{
  assert.equal((await call('contact-start',start)).status,202);
  const {challenge,secret}=await sent(n);
  const confirm=()=>call('contact-confirm',{...start,challenge,secret,name:'Owner',proof:'Authorized representative',consent:true});
  const results=await Promise.all([confirm(),confirm()]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,403]);
  const result=results.find(r=>r.setCookie);
  assert.equal(result.token,undefined);
  assert.match(result.setCookie,/HttpOnly; Secure; SameSite=Strict/);
  return result.setCookie.split(';')[0];
 };
 const first=await login(1),second=await login(2);
 const edit=token=>call('owner',{id,phone:'555-0100',consent:true},'',token);
 assert.equal((await edit(first)).status,403);
 assert.ok((await call('owner',{id,action:'resume'},'',second)).expires);
 assert.ok((await edit(second)).receipt);
 const state=await db.prepare('SELECT * FROM listing_state').first();
 assert.equal(state.phone,null);
 assert.equal(state.owner_token,null);
 assert.ok((await call('admin',{id,revision:state.revision,action:'revoke',review_evidence:'Operator revoked access'},admin)).saved);
 assert.equal((await edit(second)).status,403);
 const audit=await call('admin?view=audit&id='+id,null,admin);
 assert.equal(audit.rows.length,4);
 assert.ok(!JSON.stringify(audit).includes(second));
});
for(const width of [390,1366])test('Owner browser through Worker and D1 at '+width,async t=>{
 const {call,vet,sent}=await setup(t);
 assert.ok((await call('admin',vet,admin)).receipt);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium'});
 t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width,height:844}});
 page.setDefaultTimeout(4500);
 page.on('pageerror',err=>t.diagnostic(err.message));
 await page.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url()),path=url.pathname;
  if(url.hostname==='challenges.cloudflare.com')return route.fulfill({contentType:'text/javascript',body:"window.turnstile={render:()=>1,remove(){},reset(){},getResponse:()=>'pass'}"});
  if(url.origin!==origin)return route.abort();
  if(path.endsWith('/owner'))return route.fulfill({contentType:'text/html',body:read('owner.html')});
  if(path.endsWith('/owner.js'))return route.fulfill({contentType:'text/javascript',body:read('owner.js')});
  if(path.endsWith('/search-fl.json'))return route.fulfill({json:[row]});
  const response=await call(path.split('directory-')[1],req.postDataJSON(),'',await req.headerValue('cookie')||'');
  const headers=response.setCookie?{'set-cookie':response.setCookie}:{};
  delete response.setCookie;
  return route.fulfill({headers,status:typeof response.status==='number'?response.status:200,json:response});
 });
 await page.goto(origin+'/business-index/owner');
 await page.fill('#search','Sentinel');
 await page.fill('[name=email]',email);
 await page.click('#start button');
 const msg=await sent(1);
 await page.fill('[name=code]',msg.challenge+'.'+msg.secret);
 await page.fill('[name=name]','Owner');
 await page.fill('[name=proof]','Authorized representative');
 await page.check('#confirm input[type=checkbox]');
 await page.click('#confirm button');
 await page.fill('[name=hours]','Weekdays');
 await page.check('#edit input[type=checkbox]');
 await page.click('#edit button');
 await page.getByText('Update pending review.',{exact:false}).waitFor();
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&!localStorage.length&&!sessionStorage.length));
 assert.ok(!await page.evaluate(()=>document.cookie.includes('sentinel-owner')));
 await page.click('#logout');
 await page.getByText('Signed out.',{exact:false}).waitFor();
});

test('isolated mail adapter defaults off and pins inbox with mocked fetch',async t=>{
 let calls=0;
 t.mock.method(globalThis,'fetch',async(url,init)=>{
  calls++;
  assert.equal(url,'https://api.agentmail.to/v0/inboxes/sentinel-ocala-verify%40agentmail.to/messages/send');
  assert.equal(init.redirect,'error');
  assert.deepEqual(JSON.parse(init.body).to,[email]);
  return Response.json({message_id:'test'});
 });
 const challenge=crypto.randomUUID();
 const send=env=>mail.fetch(new Request('https://directory-contact-transport.internal/send',{method:'POST',
  body:JSON.stringify({business_id:id,to:email,challenge,secret:'a'.repeat(64),expires_at:Date.now()+60000})}),env);
 const binding={AGENTMAIL_SENTINEL_INBOX_KEY:crypto.randomUUID()};
 assert.equal((await send(binding)).status,503);
 assert.equal(calls,0);
 assert.deepEqual(await (await send({...binding,ALLOW_EXTERNAL_DELIVERY:'true'})).json(),{accepted:true,challenge});
 assert.equal(calls,1);
});

test('D1 withdrawal cancels an outstanding code and keeps review evidence private',async t=>{
 const {call,vet,sent}=await setup(t);
 await call('admin',vet,admin);
 const start={id,email,turnstile:'pass'};
 await call('contact-start',start);
 const {challenge,secret}=await sent(1);
 assert.ok((await call('admin',{id,action:'withdraw_authority',review_evidence:'Independent authority withdrawn'},admin)).receipt);
 assert.equal((await call('contact-confirm',{...start,challenge,secret,name:'Owner',proof:'Authorized representative',consent:true})).status,403);
 assert.equal((await call('admin?view=audit&id='+id)).status,401);
 assert.ok(!JSON.stringify(await call('state?id='+id)).includes(email));
});
test('D1 contact-only grant can submit for review but cannot issue a session or badge',async t=>{
 const {call,vet,sent,db}=await setup(t);
 assert.ok((await call('admin',{...vet,action:'vet_contact',authority_verified:false},admin)).receipt);
 const start={id,email,turnstile:'pass'};
 await call('contact-start',start);
 const {challenge,secret}=await sent(1);
 const result=await call('contact-confirm',{...start,challenge,secret,name:'Owner',proof:'Website control only',consent:true});
 assert.equal(result.claim_status,'pending');
 assert.equal(result.token,undefined);
 assert.equal((await db.prepare('SELECT count(*) n FROM listing_owner_credentials').first()).n,0);
 assert.ok(!(await call('state?id='+id)).rows.some(r=>r.claim_status==='approved'));
});

test('projected Worker keeps reviewed listings on manual hold',async t=>{
 const {call,vet,messages}=await setup(t);
 assert.equal(blocked.size,33);
 for(const id of blocked){
  assert.equal((await call('admin',{...vet,id},admin)).status,403);
  assert.equal((await call('contact-start',{id,email,turnstile:'pass'})).status,403);
 }
 assert.equal(messages.length,0);
});
