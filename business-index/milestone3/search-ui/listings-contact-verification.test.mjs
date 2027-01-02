
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createHmac} from 'node:crypto';
import worker from './listings-worker.mjs';
const id='place-0c0e6eb0-774d-55d4-8fa2-b8e6d1c68846', other='place-22222222-2222-4222-8222-222222222222';
const origin='https://directory.test', adminKey='test-admin-'.repeat(5), hmacKey='test-contact-hmac-'.repeat(3), mail='owner@example.test';
const digest=(...fields)=>createHmac('sha256',hmacKey).update(JSON.stringify(fields)).digest('hex');
const contactHash=digest('contact-v1',mail);
function fixture(options={}){
 const sqlite=new DatabaseSync(':memory:');
 for(const f of ['listings.sql','listings-hardening.proposed.sql','listings-contact-verification.proposed.sql'])sqlite.exec(readFileSync(new URL(f,import.meta.url),'utf8'));
 const db={prepare(sql){return {first:()=>sqlite.prepare(sql).get()??null,bind(...args){const stmt=sqlite.prepare(sql);return{first:()=>stmt.get(...args)??null,all:()=>({results:stmt.all(...args)}),run:()=>({meta:stmt.run(...args)})}}}},batch(statements){sqlite.exec('BEGIN IMMEDIATE');try{const out=statements.map(x=>x.run());sqlite.exec('COMMIT');return out}catch(e){sqlite.exec('ROLLBACK');throw e}}};
 const sent=[],pending=[];
 const env={LISTINGS:db,LISTINGS_ADMIN_TOKEN:adminKey,DIRECTORY_SELF_SERVICE_ENABLED:'true',DIRECTORY_CONTACT_HMAC:hmacKey,DIRECTORY_TURNSTILE_SECRET:'test-turnstile-secret',DIRECTORY_CONTACT_TRANSPORT:{fetch:async request=>{assert.equal(request.url,'https://directory-contact-transport.internal/send');const body=await request.json();sent.push(body);return Response.json(options.badSend?{accepted:true,challenge:'wrong'}:{accepted:true,challenge:body.challenge});}},ASSETS:{fetch:()=>Response.json([['Sentinel / Ocala Asset Security',id,'Ocala','Marion County','Software Development'],['fixture',other,'Ocala','Marion County','Software Development']])}};
 const oldFetch=globalThis.fetch;globalThis.fetch=async(url,init)=>{assert.equal(url,'https://challenges.cloudflare.com/turnstile/v0/siteverify');const data=JSON.parse(init.body);assert.equal(data.secret,env.DIRECTORY_TURNSTILE_SECRET);return Response.json({success:data.response==='test-bot-ok',hostname:options.badHost?'wrong.test':'directory.test',action:'directory-contact',challenge_ts:new Date().toISOString()});};
 const call=async(path,body,settings=env,headers={})=>{const r=await worker.fetch(new Request(origin+'/api/directory-'+path,{method:body?'POST':'GET',headers:{'content-type':'application/json',origin,'CF-Connecting-IP':'192.0.2.1',...headers},body:body?JSON.stringify(body):undefined}),settings,{waitUntil:p=>pending.push(p)});return {status:r.status,body:await r.json(),cookie:r.headers.get('set-cookie')}};
 const drain=async()=>{await Promise.all(pending.splice(0))};
 const authorize=(listing=id,contact=contactHash,receipt='fixture-reviewed-contact-receipt')=>sqlite.prepare('INSERT INTO listing_contact_authorizations VALUES(?,?,?,?,NULL)').run(listing,contact,receipt,Date.now()+900000);
 const row=()=>sqlite.prepare('SELECT * FROM listing_state WHERE business_id=?').get(id);
 const start={id,email:mail,turnstile:'test-bot-ok'};
 const confirm=c=>({...start,challenge:c.challenge,secret:c.secret,name:'Test claimant',proof:'Test independent ownership evidence',consent:true});
 const cleanup=()=>{globalThis.fetch=oldFetch;sqlite.close()};
 return {sqlite,env,sent,call,drain,authorize,row,start,confirm,cleanup};
}
test('default closed, no arbitrary email or unreviewed contact, exact Turnstile and origin checks',async()=>{const f=fixture();try{
 assert.equal((await f.call('state',undefined,{...f.env,DIRECTORY_SELF_SERVICE_ENABLED:undefined})).body.selfServiceAvailable,false);
 assert.equal((await f.call('contact-start',f.start,{...f.env,DIRECTORY_SELF_SERVICE_ENABLED:undefined})).status,403);
 assert.equal((await f.call('contact-start',f.start,{...f.env,DIRECTORY_CONTACT_TRANSPORT:undefined})).status,403);
 assert.equal((await f.call('contact-start',{...f.start,turnstile:'fake'})).status,403);
 assert.equal((await f.call('contact-start',f.start,f.env,{origin:'https://outside.test'})).status,403);
 assert.equal((await f.call('contact-start',f.start)).status,202); await f.drain();assert.equal(f.sent.length,0);
 f.authorize();assert.equal((await f.call('contact-start',{...f.start,email:'attacker@example.test'})).status,202);await f.drain();assert.equal(f.sent.length,0);
 assert.equal(f.sqlite.prepare("SELECT count(*) n FROM listing_request_limits WHERE action='contact-start'").get().n,0,'unvetted contacts cannot drain global send capacity');
 assert.equal((await f.call('state')).body.selfServiceAvailable,true);
 f.sqlite.exec('DROP TABLE listing_contact_challenges');
 assert.equal((await f.call('state')).body.selfServiceAvailable,false);
 assert.equal((await f.call('contact-start',f.start)).status,403);
 }finally{f.cleanup()}});
test('exact contact binding, one accepted private send, concurrent confirm one pending claim and no OTP-only approval',async()=>{const f=fixture();try{
 f.authorize();
 const results=await Promise.all([f.call('contact-start',f.start),f.call('contact-start',f.start)]);
 assert.deepEqual(results.map(r=>r.status),[202,202]);await f.drain();assert.equal(f.sent.length,1);
 const c=f.sent[0];assert.equal(c.to,mail);assert.equal(c.business_id,id);
 const challenge=f.sqlite.prepare('SELECT * FROM listing_contact_challenges').get();
 assert.ok(challenge.sent_at);assert.ok(!JSON.stringify(challenge).includes(c.secret));assert.ok(!JSON.stringify(challenge).includes(mail));
 assert.equal((await f.call('contact-confirm',{...f.confirm(c),id:other})).status,403);
 assert.equal((await f.call('contact-confirm',{...f.confirm(c),email:'attacker@example.test'})).status,403);
 assert.equal((await f.call('contact-confirm',{...f.confirm(c),consent:false})).status,400);
 const confirm={...f.confirm(c),contact_verified:true,authority_verified:true};
 const done=await Promise.all([f.call('contact-confirm',confirm),f.call('contact-confirm',confirm)]);
 assert.deepEqual(done.map(r=>r.status).sort(),[200,403]);
 const win=done.find(r=>r.status===200).body;assert.equal(win.claim_status,'pending');assert.equal(win.contact_verified,true);assert.equal(win.authority_verified,false);assert.equal(win.owner_token,undefined);
 assert.equal(f.row().claim_status,'pending');assert.equal(f.row().owner_token,null);
 const history=f.sqlite.prepare('SELECT event,evidence FROM listing_claim_history').all();assert.equal(history.length,1);assert.equal(history[0].event,'submitted');assert.equal(JSON.parse(history[0].evidence).authority_verified,false);
 assert.equal(f.sqlite.prepare('SELECT count(*) n FROM listing_owner_credentials').get().n,0);
 const pub=await f.call('state?id='+id);assert.equal(pub.body.rows[0].claim_status,'unclaimed');assert.ok(!JSON.stringify(pub.body).includes(mail));assert.ok(!JSON.stringify(pub.body).includes(c.secret));
 assert.equal((await f.call('contact-confirm',confirm)).status,403);
 assert.equal((await f.call('claim',{...confirm,admission:'fake'})).status,403);
 }finally{f.cleanup()}});
test('ambiguous transport response cannot be confirmed; reservation blocks retry',async()=>{const f=fixture({badSend:true});try{f.authorize();assert.equal((await f.call('contact-start',f.start)).status,202);await f.drain();const c=f.sent[0];assert.equal(f.sqlite.prepare('SELECT sent_at FROM listing_contact_challenges').get().sent_at,null);assert.equal((await f.call('contact-confirm',f.confirm(c))).status,403);assert.equal((await f.call('contact-start',f.start)).status,202);await f.drain();assert.equal(f.sent.length,1);assert.equal(f.row(),undefined)}finally{f.cleanup()}});
test('expired challenge, revoked/rotated authority and five invalid attempts deny and never create claim',async()=>{for(const mode of ['expired','revoked','rotated','attempts']){const f=fixture();try{
 f.authorize();await f.call('contact-start',f.start);await f.drain();const c=f.sent[0];
 if(mode==='expired')f.sqlite.prepare('UPDATE listing_contact_challenges SET expires_at=?').run(Date.now()-1);
 if(mode==='revoked')f.sqlite.prepare('UPDATE listing_contact_authorizations SET revoked_at=?').run(Date.now());
 if(mode==='rotated')f.sqlite.exec("UPDATE listing_contact_authorizations SET receipt='rotated-receipt'");
 if(mode==='attempts')for(let i=0;i<5;i++)assert.equal((await f.call('contact-confirm',{...f.confirm(c),secret:'a'.repeat(64)})).status,403);
 assert.equal((await f.call('contact-confirm',f.confirm(c))).status,403,mode);assert.equal(f.row(),undefined);
 }finally{f.cleanup()}}});
test('atomic listing/contact/global/IP quota admission and no sends after cap',async()=>{const f=fixture();try{
 f.authorize();const reqs=await Promise.all(Array.from({length:4},()=>f.call('contact-start',f.start)));await f.drain();assert.deepEqual(reqs.map(r=>r.status).sort(),[202,202,202,429]);assert.equal(f.sent.length,1);
 const counts=f.sqlite.prepare("SELECT count FROM listing_request_limits WHERE action='contact-start' ORDER BY count").all().map(r=>r.count);assert.deepEqual(counts,[3,3,3,3]);
 }finally{f.cleanup()}});

test('wrong Turnstile hostname cannot reserve or send',async()=>{const f=fixture({badHost:true});try{f.authorize();assert.equal((await f.call('contact-start',f.start)).status,403);await f.drain();assert.equal(f.sent.length,0);assert.equal(f.sqlite.prepare('SELECT count(*) n FROM listing_contact_challenges').get().n,0)}finally{f.cleanup()}});

test('authority withdrawal revokes public status and surplus contact action, preserves private history, invalidates stale edits and requires fresh consent',async()=>{
 const f=fixture();try{
 const admin=data=>f.call('admin',data,f.env,{authorization:'Bearer '+adminKey});
 const vet={id,email:mail,action:'vet_owner',method:'signed_mandate',contact_verified:true,authority_verified:true,review_evidence:'Independent signed authority fixture'};
 async function login(start=f.start){
  assert.equal((await f.call('contact-start',start)).status,202);await f.drain();
  const c=f.sent.at(-1),r=await f.call('contact-confirm',{...f.confirm(c),...start});
  assert.equal(r.status,200);assert.match(r.cookie,/HttpOnly; Secure; SameSite=Strict/);
  return r.cookie.split(';')[0];
 }
 assert.equal((await admin(vet)).status,200);
 const cookie=await login();
 assert.equal((await f.call('owner',{id:other,action:'resume'},f.env,{cookie})).body.expires,null);
 const first=await f.call('owner',{id,website:'https://former-owner.example.test',consent:true},f.env,{cookie});
 assert.equal(first.status,200);
 const review={id,action:'approve_edit',rights_verified:true,review_evidence:'Independent rights and consent review fixture'};
 assert.equal((await admin({...review,revision:f.row().revision,edit_id:first.body.receipt})).status,200);
 assert.equal((await f.call('state?id='+id)).body.rows[0].website,'https://former-owner.example.test');
 const pending=await f.call('owner',{id,website:'https://stale-pending.example.test',consent:true},f.env,{cookie});
 assert.equal(pending.status,200);
 // Outstanding recovery code must be unusable after authority withdrawal.
 assert.equal((await f.call('contact-start',f.start)).status,202);await f.drain();
 const outstanding=f.sent.at(-1),revision=f.row().revision;
 const withdraw=await admin({id,action:'withdraw_authority',review_evidence:'Independent authority withdrawn'});
 assert.equal(withdraw.status,200);
 assert.equal(f.row().revision,revision+1);
 assert.equal((await f.call('owner',{id,action:'resume'},f.env,{cookie})).body.expires,null);
 assert.equal((await f.call('owner',{id,phone:'555-0100',consent:true},f.env,{cookie})).status,403);
 assert.equal((await f.call('contact-confirm',f.confirm(outstanding))).status,403);
 const pub=(await f.call('state?id='+id)).body.rows[0];
 assert.equal(pub.claim_status,'unclaimed');assert.equal(pub.last_verified,null);assert.equal(pub.website,null);
 assert.ok(!JSON.stringify(pub).includes(mail));
 assert.equal((await admin({...review,revision,edit_id:pending.body.receipt})).status,409);
 assert.equal((await admin({...review,revision:f.row().revision,edit_id:pending.body.receipt})).status,409);
 const history=(await f.call('admin?view=audit&id='+id,undefined,f.env,{authorization:'Bearer '+adminKey})).body.rows;
 const receipt=history.find(r=>r.id===withdraw.body.receipt);
 const previous=JSON.parse(receipt.evidence).previous;
 assert.equal(previous.website,'https://former-owner.example.test');
 assert.equal(f.sqlite.prepare('SELECT status FROM listing_edit_requests WHERE id=?').get(first.body.receipt).status,'approved');
 assert.equal(f.sqlite.prepare('SELECT status FROM listing_edit_requests WHERE id=?').get(pending.body.receipt).status,'rejected');
 // Fresh representative uses a separately reviewed inbox. Old approved rights
 // cannot reappear merely because listing_state becomes approved again.
 const nextMail='new-owner@example.test';
 assert.equal((await admin({...vet,email:nextMail})).status,200);
 const nextCookie=await login({...f.start,email:nextMail});
 assert.equal((await f.call('state?id='+id)).body.rows[0].website,null);
 assert.equal((await f.call('owner',{id,action:'resume'},f.env,{cookie})).body.expires,null);
 assert.ok((await f.call('owner',{id,action:'resume'},f.env,{cookie:nextCookie})).body.expires);
 const fresh=await f.call('owner',{id,website:'https://former-owner.example.test',consent:true},f.env,{cookie:nextCookie});
 assert.equal(fresh.status,200);
 assert.equal((await admin({...review,revision:f.row().revision,edit_id:fresh.body.receipt})).status,200);
 assert.equal((await f.call('state?id='+id)).body.rows[0].website,'https://former-owner.example.test');
 // Credential-only revoke does not assert that business authority was withdrawn.
 assert.equal((await admin({id,revision:f.row().revision,action:'revoke',review_evidence:'Credential-only revocation fixture'})).status,200);
 assert.equal((await f.call('owner',{id,action:'resume'},f.env,{cookie:nextCookie})).body.expires,null);
 const current=(await f.call('state?id='+id)).body.rows[0];assert.equal(current.claim_status,'approved');assert.equal(current.website,'https://former-owner.example.test');
 }finally{f.cleanup()}
});
