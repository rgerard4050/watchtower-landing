import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import worker from './listings-worker.mjs';
const id='place-11111111-1111-4111-8111-111111111111',origin='https://directory.test',key='admin-test-'.repeat(5),code='private-admission-'.repeat(3);
function fixture(){
 const sqlite=new DatabaseSync(':memory:');
 for(const f of ['listings.sql','listings-hardening.proposed.sql'])sqlite.exec(readFileSync(new URL(f,import.meta.url),'utf8'));
 const db={prepare(sql){return {bind(...args){const stmt=sqlite.prepare(sql);return{first:()=>stmt.get(...args)??null,all:()=>({results:stmt.all(...args)}),run:()=>({meta:stmt.run(...args)})}}}},batch(statements){sqlite.exec('BEGIN IMMEDIATE');try{const out=statements.map(x=>x.run());sqlite.exec('COMMIT');return out}catch(e){sqlite.exec('ROLLBACK');throw e}}};
 // Some D1 queries use an unbound prepare.
 const prepare=db.prepare;db.prepare=sql=>Object.assign(prepare(sql),{first:()=>sqlite.prepare(sql).get()??null});
 const env={LISTINGS:db,LISTINGS_ADMIN_TOKEN:key,DIRECTORY_SUBMISSIONS_ENABLED:'true',DIRECTORY_ADMISSION_CODE:code,ASSETS:{fetch:()=>Response.json([['Owned test listing',id,'Ocala','Marion County','Test']])}};
 const row=()=>sqlite.prepare('SELECT * FROM listing_state WHERE business_id=?').get(id);
 const call=async(path,body,headers={},settings=env)=>{const r=await worker.fetch(new Request(origin+'/api/directory-'+path,{method:body?'POST':'GET',headers:{'content-type':'application/json',origin,'CF-Connecting-IP':'192.0.2.1',...headers},body:body?JSON.stringify(body):undefined}),settings);return {status:r.status,body:await r.json()}};
 const admin=(body,query='')=>call('admin'+query,body,{authorization:'Bearer '+key});
 return {sqlite,env,row,call,admin};
}
const request={id,name:'Test Owner',email:'owner@example.test',proof:'Test ownership proof fixture',consent:true,admission:code};
const evidence={contact_verified:true,authority_verified:true,review_evidence:'Isolated test review receipt'};
test('private admission, owner consent, approval, credential rotation, reviewed edits and rollback',async()=>{
 const f=fixture();try{
 assert.equal((await f.call('state')).body.submissionsEnabled,true);
 assert.equal((await f.call('claim',request,{}, {...f.env,DIRECTORY_ADMISSION_CODE:''})).status,403);
 assert.equal((await f.call('claim',{...request,id:'place-22222222-2222-4222-8222-222222222222'})).status,404);
 assert.equal((await f.call('claim',{...request,admission:'wrong'})).status,403);
 assert.equal((await f.call('claim',{...request,consent:false})).status,400);
 assert.equal((await f.call('claim',request,{origin:'https://outside.test'})).status,403);
 const pending=await f.call('claim',request);assert.equal(pending.status,200);assert.ok(pending.body.receipt);assert.equal(f.row().owner_token,null);
 assert.equal((await f.call('claim',request)).status,409);
 assert.equal((await f.call('state')).body.rows[0].claim_status,'unclaimed');
 assert.equal((await f.admin({id,action:'approve',revision:f.row().revision})).status,400);
 const approve=await f.admin({id,action:'approve',revision:f.row().revision,...evidence});
 assert.equal(approve.status,200);const token=approve.body.owner_token;assert.match(token,/^[a-f0-9]{64}$/);
 assert.equal(f.row().owner_token,null);
 assert.ok(!JSON.stringify((await f.admin(undefined,'?view=features')).body).includes(token));
 assert.ok(!JSON.stringify((await f.call('state')).body).includes(request.email));
 const badEdit=await f.call('owner',{id,token:'invalid',consent:true,phone:'555-0100'});assert.equal(badEdit.status,403);
 assert.equal((await f.call('owner',{id,token,consent:true,website:'javascript:alert(1)'})).status,400);
 assert.equal((await f.call('owner',{id,token,phone:'555-0100',consent:false})).status,400);
 const edit=await f.call('owner',{id,token,consent:true,phone:'555-0100'});assert.equal(edit.status,200);assert.equal(f.row().phone,null);
 assert.equal((await f.admin({id,action:'approve_edit',edit_id:edit.body.receipt,revision:f.row().revision,review_evidence:'Rights review test evidence'})).status,400);
 assert.equal((await f.admin({id,action:'approve_edit',edit_id:edit.body.receipt,revision:f.row().revision,review_evidence:'Rights review test evidence',rights_verified:true})).status,200);
 assert.equal(f.row().phone,'555-0100');
 assert.equal((await f.call('state')).body.rows.find(r=>r.business_id===id).phone,'555-0100','only consented rights-reviewed value is public');
 assert.equal((await f.admin({id,action:'rollback_edit',edit_id:edit.body.receipt,revision:f.row().revision,review_evidence:'Isolated rollback test reason'})).status,200);assert.equal(f.row().phone,null);
 assert.equal((await f.call('state')).body.rows.find(r=>r.business_id===id).phone,null);
 const rotate=await f.admin({id,action:'rotate',revision:f.row().revision,...evidence});assert.equal(rotate.status,200);assert.notEqual(rotate.body.owner_token,token);
 assert.equal((await f.call('owner',{id,token,consent:true,phone:'555-0101'})).status,403);
 assert.equal((await f.admin({id,action:'revoke',revision:f.row().revision,review_evidence:'Revoked in isolated test'})).status,200);
 assert.equal((await f.call('owner',{id,token:rotate.body.owner_token,consent:true,phone:'555-0101'})).status,403);
 assert.equal(f.sqlite.prepare('SELECT count(*) n FROM listing_claim_history').get().n,4);
 }finally{f.sqlite.close()}
});
test('missing hardening schema fails closed and per-IP admission is bounded',async()=>{
 const f=fixture();try{
 for(let i=0;i<5;i++)assert.equal((await f.call('claim',{...request,consent:false})).status,400);
 assert.equal((await f.call('claim',request)).status,429);
 f.sqlite.exec('DROP TABLE listing_owner_credentials');
 assert.equal((await f.call('state')).body.submissionsEnabled,false);
 assert.equal((await f.call('claim',request)).status,403);
 }finally{f.sqlite.close()}
});

test('owner contact fields require an exact approved consent-and-rights receipt, including legacy rows',async()=>{
 const f=fixture();try{
 f.sqlite.prepare("INSERT INTO listing_state(business_id,claim_status,claimed_by_email,phone,website) VALUES(?,'approved','owner@example.test','555-0199','https://private.example.test/')").run(id);
 const state=async()=>(await f.call('state')).body.rows.find(r=>r.business_id===id);
 assert.equal((await state()).phone,null);assert.equal((await state()).website,null);
 const edit={id,action:'edit',revision:f.row().revision,phone:'555-0102',rights_verified:true,review_evidence:'Verified publication rights fixture'};
 assert.equal((await f.admin(edit)).status,400,'operator review is not owner consent');
 const ok=await f.admin({...edit,owner_consent:true});assert.equal(ok.status,200);
 assert.equal((await state()).phone,'555-0102');assert.equal((await state()).website,null);
 const exact=await f.call('state?id='+id);assert.equal(exact.status,200);assert.equal(exact.body.rows.length,1);assert.equal(exact.body.rows[0].phone,'555-0102');assert.equal(exact.body.next,null);
 assert.equal((await f.call('state?id=invalid')).status,400);
 assert.deepEqual((await f.call('state?id=place-eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee')).body.rows,[]);
 f.sqlite.prepare('UPDATE listing_state SET phone=? WHERE business_id=?').run('555-0999',id);
 assert.equal((await state()).phone,null,'unrecorded replacement cannot inherit old rights receipt');
 f.sqlite.exec('DROP TABLE listing_edit_requests');
 assert.equal((await state()).phone,null,'missing migration still hides private dynamic fields');
 }finally{f.sqlite.close()}
});
