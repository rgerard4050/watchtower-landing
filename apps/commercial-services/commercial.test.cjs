const test = require('node:test');
const assert = require('node:assert/strict');
const {handlerFor}=require('./api/commercial');
const env={SUPABASE_URL:'https://mxfpeayghriqoctjzqlz.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'fixture'};
const id='10000000-0000-4000-8000-000000000001';
const operator='ec2c7e60-c705-4306-889a-fcefc1cc382b';
const row={id,sku:'OAS-SVC-099-WBR',business:'TEST ONLY',name:'Tester',email:'test@example.test',
  scope:'Verify the intake workflow only.',confirm:true};
function fixture() {
  const orders=new Map();
  const request=async(url,options)=>{
    const {pathname,searchParams}=new URL(url);
    if(pathname==='/auth/v1/token') return Response.json({access_token:'test-staff',expires_in:600});
    if(pathname==='/auth/v1/user') return options.headers.Authorization==='Bearer invalid'
      ? Response.json({}, {status:401}) : Response.json({id:operator,app_metadata:{operator:true}});
    if(pathname.endsWith('/oas_service_staff')) return Response.json([{user_id:operator}]);
    assert.ok(pathname.endsWith('/oas_service_orders'));
    if(options.method==='POST'){
      const data=JSON.parse(options.body);
      if(!orders.has(data.id))orders.set(data.id,{...data,state:'requested',version:0});
      return new Response(null,{status:201});
    }
    const stored=orders.get(searchParams.get('id')?.slice(3));
    if(options.method==='PATCH') {
      if(!stored || Number(searchParams.get('version').slice(3))!==stored.version)return Response.json([]);
      Object.assign(stored,JSON.parse(options.body));
      return Response.json([stored]);
    }
    return Response.json(searchParams.has('id')?(stored?[stored]:[]):[...orders.values()]);
  };
  return {orders,request};
}
async function call(handler, resource, body, token, extraHeaders={}) {
  const result={headers:{}};
  const url=resource.startsWith('/api/')?resource:'/api/commercial?resource='+resource;
  await handler({method:body?'POST':'GET',url,body,
    headers:{'content-type':'application/json', ...(token?{authorization:'Bearer '+token}:{}),...extraHeaders}},{
    setHeader(k,v){result.headers[k]=v;},status(code){result.status=code;return this;},
    json(data){result.data=data;return this;},end(){return this;}
  });
  return result;
}
test('intake validates, retries idempotently, persists across handler instances and returns only a receipt',async()=>{
  const db=fixture();
  const h=handlerFor(env,db.request);
  assert.equal((await call(h,'intake',{...row,email:'bad'})).status,400);
  assert.equal((await call(h,'intake',{...row,confirm:false})).status,400);
  const accepted=await call(h,'intake',row);
  assert.equal(accepted.status,202);
  assert.deepEqual(accepted.data,{reference:id});
  await call(handlerFor(env,db.request),'intake',{...row,business:'different'});
  assert.equal(db.orders.size,1);
  assert.equal(db.orders.get(id).intake.business,'TEST ONLY');
});

test('passwordless flow binds the designated account, exact callback and browser PKCE cookie',async()=>{
  const db=fixture();
  const host='watchtower-landing-test-gerard-2859s-projects.vercel.app';
  const config={...env,VERCEL_ENV:'preview',VERCEL_URL:host,
    SUPABASE_SECRET_KEY:'sb_secret_fixture',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture'};
  const code='12345678-1234-4000-8000-000000000000';
  let sent, exchanged;
  const h=handlerFor(config,(url,opts)=>{
    const parsed=new URL(url);
    if(parsed.pathname==='/auth/v1/admin/users/'+operator) {
      assert.equal(opts.headers.apikey,config.SUPABASE_SECRET_KEY);
      assert.equal(opts.headers.Authorization,undefined);
      return Response.json({id:operator,email:'operator@example.test',email_confirmed_at:'fixture'});
    }
    if(parsed.pathname.startsWith('/auth/v1/')) {
      assert.equal(opts.headers.apikey,config.SUPABASE_PUBLISHABLE_KEY);
      assert.equal(opts.headers.Authorization,
        parsed.pathname==='/auth/v1/user'?'Bearer fixture-operator':undefined);
    } else {
      assert.equal(opts.headers.apikey,config.SUPABASE_SECRET_KEY);
      assert.equal(opts.headers.Authorization,undefined);
    }
    if(parsed.pathname==='/auth/v1/otp'){
      sent={...JSON.parse(opts.body),redirect:parsed.searchParams.get('redirect_to')};
      return Response.json({});
    }
    if(parsed.searchParams.get('grant_type')==='pkce'){
      exchanged=JSON.parse(opts.body);
      if(exchanged.auth_code!==code)return Response.json({}, {status:400});
      return Response.json({access_token:'fixture-operator'});
    }
    if(parsed.pathname==='/rest/v1/operators')return Response.json([{id:operator}]);
    if(parsed.pathname==='/rest/v1/oas_service_staff')return Response.json([]);
    return db.request(url,opts);
  });
  const body={email:'operator@example.test',redirect:'https://untrusted.example'};
  assert.equal((await call(h,'email-start',body)).status,403);
  const headers={origin:'https://'+host};
  assert.equal((await call(h,'email-start',{email:'someone@example.test'},null,headers)).status,403);
  const begin=await call(h,'email-start',body,null,headers);
  assert.equal(begin.status,202);
  assert.equal(sent.create_user,false);
  assert.equal(sent.redirect,'https://'+host+'/api/operator-email-callback');
  assert.equal(sent.code_challenge_method,'s256');
  const cookie=begin.headers['Set-Cookie'].split(';')[0];
  const callback='/api/operator-email-callback';
  assert.equal((await call(h,callback+'?code='+code)).status,303);
  const noCode=await call(h,callback,null,null,{cookie});
  assert.equal(noCode.headers.Location,'/?view=operator&verify=operator&email=retry');
  assert.equal(noCode.headers['Set-Cookie'],undefined);
  assert.equal(exchanged,undefined);
  const rejected=await call(h,callback+'?code=00000000-0000-4000-8000-000000000000',null,null,{cookie});
  assert.equal(rejected.headers.Location,noCode.headers.Location);
  assert.equal(rejected.headers['Set-Cookie'],undefined);
  const done=await call(h,callback+'?code='+code,null,null,{cookie});
  assert.equal(done.status,303);
  assert.equal(done.headers.Location,'/?view=operator&verify=operator');
  assert.equal(exchanged.code_verifier,cookie.split('=')[1]);
  assert.match(done.headers['Set-Cookie'][0],/^__Host-oas-email-verifier=; .*Max-Age=0$/);
  const proof=done.headers['Set-Cookie'][1].split(';')[0];
  assert.equal((await call(h,'email-identity',null,null,{cookie:proof})).data.verified,true);
  assert.equal((await call(h,'orders',null,null,{cookie:proof})).status,403);
});
test('operator authorization denies anonymous, invalid and unassigned users',async()=>{
  const db=fixture();
  const h=handlerFor(env,db.request);
  assert.equal((await call(h,'orders')).status,401);
  assert.equal((await call(h,'orders',null,'invalid')).status,401);
  const unassigned=handlerFor(env,(url,opts)=>url.includes('/oas_service_staff')?Response.json([]):db.request(url,opts));
  assert.equal((await call(unassigned,'orders',null,'test-staff')).status,403);
  const login=await call(h,'session',{email:'staff@example.test',password:'test fixture'});
  assert.equal(login.status,200);
  assert.match(login.headers['Set-Cookie'],/HttpOnly; Secure; SameSite=Strict/);
  assert.deepEqual(login.data,{signedIn:true});
});
test('advances through all manual gates and rejects skips or stale updates',async()=>{
  const db=fixture();
  const h=handlerFor(env,db.request);
  await call(h,'intake',row);
  const advance=(action,version)=>call(h,'orders',{id,action,version,detail:action==="record_invoice"?"INV-123":'Synthetic evidence reference',...(action==="verify_payment"?{invoice:"INV-123",confirmed:true,amount_cents:9900,currency:"USD"}:{})},'test-staff');
  assert.equal((await advance('verify_payment',0)).status,409);
  const actions=['quote','record_approval','record_invoice','verify_payment','start','verify_delivery','deliver'];
  for(const [version,action] of actions.entries()) assert.equal((await advance(action,version)).status,200);
  assert.equal((await advance('deliver',6)).status,409);
  const [final]= (await call(handlerFor(env,db.request),'orders',null,'test-staff')).data.orders;
  assert.equal(final.state,'delivered');
  assert.equal(final.quote.amount_cents,9900);
  assert.equal(final.history.length,8);
  assert.equal(final.history.at(-1).actor,operator);
});
test('advances $49 audit SKU through full manual invoice and delivery workflow',async()=>{
  const db=fixture();
  const h=handlerFor(env,db.request);
  const auditId='20000000-0000-4000-8000-000000000002';
  const auditRow={...row,id:auditId,sku:'OAS-SVC-049-AUD',business:'TEST ONLY â€” $49 Audit',scope:'Verify $49 audit intake and manual invoice workflow.'};
  const created=await call(h,'intake',auditRow);
  assert.equal(created.status,202);
  assert.deepEqual(created.data,{reference:auditId});
  const advance=(action,version)=>call(h,'orders',{id:auditId,action,version,detail:action==="record_invoice"?"INV-123":'$49 audit step '+action,...(action==="verify_payment"?{invoice:"INV-123",confirmed:true,amount_cents:4900,currency:"USD"}:{})},'test-staff');
  const actions=['quote','record_approval','record_invoice','verify_payment','start','verify_delivery','deliver'];
  for(const [version,action] of actions.entries()) assert.equal((await advance(action,version)).status,200);
  const [final]=(await call(handlerFor(env,db.request),'orders',null,'test-staff')).data.orders;
  assert.equal(final.sku,'OAS-SVC-049-AUD');
  assert.equal(final.state,'delivered');
  assert.equal(final.quote.amount_cents,4900);
  assert.equal(final.history.length,8);
});
test('production and unexpected database URLs fail closed before network I/O',async()=>{
  for(const config of [{...env,VERCEL_ENV:'production'},{...env,SUPABASE_URL:'https://different.supabase.co'}]){
    const h=handlerFor(config,()=>{throw Error('Unexpected network call');});
    assert.equal((await call(h,'intake',row)).status,503);
  }
});

test('existing-operator password verification persists proof cookie across reloads without granting commercial session',async()=>{
  const db=fixture();
  for(const matching of [true,false]) {
    const calls=[];
    const h=handlerFor(env,(url,opts)=>{
      calls.push(url);
      if(url.includes('/rest/v1/operators?')) return Response.json(matching?[{id:operator}]:[]);
      if(url.includes('/rest/v1/oas_service_staff?')) return Response.json([]);
      return db.request(url,opts);
    });
    const response=await call(h,'session',{
      action:'verify_existing_operator',email:'staff@example.test',password:'test fixture'
    });
    assert.equal(response.status,matching?200:403);
    assert.ok(calls.some(url=>url.endsWith('/auth/v1/user')));
    assert.ok(calls.some(url=>url.endsWith('/operators?select=id&id=eq.'+operator)));
    if(!matching) {
      assert.equal(response.headers['Set-Cookie'],undefined);
      assert.ok(!calls.some(url=>url.includes('/oas_service_')));
    } else {
      assert.deepEqual(response.data,{verified:true,role:'Watchtower Operator'});
      assert.match(response.headers['Set-Cookie'],/^__Host-oas-operator-proof=test-staff; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=600$/);
      const proofCookie=response.headers['Set-Cookie'].split(';')[0];
      assert.equal((await call(h,'email-identity',null,null,{cookie:proofCookie})).data.verified,true);
      assert.equal((await call(h,'orders',null,null,{cookie:proofCookie})).status,403);
    }
  }
});

test('rolling PKCE verifiers allow an earlier email link to succeed after requesting a second email',async()=>{
  const db=fixture();
  const host='watchtower-landing-test-gerard-2859s-projects.vercel.app';
  const config={...env,VERCEL_ENV:'preview',VERCEL_URL:host,
    SUPABASE_SECRET_KEY:'sb_secret_fixture',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture'};
  const sentChallenges=[];
  const h=handlerFor(config,(url,opts)=>{
    const parsed=new URL(url);
    if(parsed.pathname==='/auth/v1/admin/users/'+operator) {
      return Response.json({id:operator,email:'operator@example.test',email_confirmed_at:'fixture'});
    }
    if(parsed.pathname==='/auth/v1/otp') {
      sentChallenges.push(JSON.parse(opts.body).code_challenge);
      return Response.json({});
    }
    if(parsed.searchParams.get('grant_type')==='pkce') {
      const {auth_code,code_verifier}=JSON.parse(opts.body);
      const expectedIndex=auth_code==='11111111-1111-4000-8000-000000000001'?0:1;
      const digest=require('node:crypto').createHash('sha256').update(code_verifier).digest('base64url');
      if(digest!==sentChallenges[expectedIndex]) return Response.json({}, {status:400});
      return Response.json({access_token:'fixture-operator'});
    }
    if(parsed.pathname==='/auth/v1/user') return Response.json({id:operator});
    if(parsed.pathname==='/rest/v1/operators') return Response.json([{id:operator}]);
    return db.request(url,opts);
  });
  const headers={origin:'https://'+host};
  const first=await call(h,'email-start',{email:'operator@example.test'},null,headers);
  const firstCookie=first.headers['Set-Cookie'].split(';')[0];
  const second=await call(h,'email-start',{email:'operator@example.test'},null,{...headers,cookie:firstCookie});
  const rollingCookie=second.headers['Set-Cookie'].split(';')[0];
  assert.equal(rollingCookie.split('=')[1].split('.').length,2);
  const done=await call(h,'/api/operator-email-callback?code=11111111-1111-4000-8000-000000000001',null,null,{cookie:rollingCookie});
  assert.equal(done.status,303);
  assert.equal(done.headers.Location,'/?view=operator&verify=operator');
});

test('same-tab email-verify supports 6-digit OTP without cookies and pasted callback URL with rolling PKCE',async()=>{
  const db=fixture();
  const host='watchtower-landing-test-gerard-2859s-projects.vercel.app';
  const config={...env,VERCEL_ENV:'preview',VERCEL_URL:host,
    SUPABASE_SECRET_KEY:'sb_secret_fixture',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture'};
  const h=handlerFor(config,(url,opts)=>{
    const parsed=new URL(url);
    if(parsed.pathname==='/auth/v1/admin/users/'+operator) {
      return Response.json({id:operator,email:'operator@example.test',email_confirmed_at:'fixture'});
    }
    if(parsed.pathname==='/auth/v1/otp') return Response.json({});
    if(parsed.pathname==='/auth/v1/verify') {
      const payload=JSON.parse(opts.body);
      if(payload.token==='123456' && payload.type==='email') return Response.json({access_token:'otp-access-token'});
      if(payload.token==='429429' && payload.type==='email') return Response.json({}, {status:429});
      return Response.json({}, {status:401});
    }
    if(parsed.searchParams.get('grant_type')==='pkce') {
      const payload=JSON.parse(opts.body);
      if(payload.auth_code==='22222222-2222-4000-8000-000000000002') return Response.json({access_token:'pkce-access-token'});
      return Response.json({}, {status:400});
    }
    if(parsed.pathname==='/auth/v1/user') return Response.json({id:operator});
    if(parsed.pathname==='/rest/v1/operators') return Response.json([{id:operator}]);
    if(parsed.pathname==='/rest/v1/oas_service_staff') return Response.json([]);
    return db.request(url,opts);
  });

  // Wrong email / bad OTP / rate limit rejected
  assert.equal((await call(h,'email-verify',{email:'other@example.test',token:'123456'})).status,403);
  assert.equal((await call(h,'email-verify',{email:'operator@example.test',token:'999999'})).status,401);
  assert.equal((await call(h,'email-verify',{email:'operator@example.test',token:'429429'})).status,429);
  assert.equal((await call(h,'email-verify',{email:'operator@example.test',token:'abc'})).status,400);

  // Exact preview origin and rate limiting on email-start
  assert.equal((await call(h,'email-start',{email:'operator@example.test'},null,{origin:'https://untrusted.example'})).status,403);
  assert.equal((await call(handlerFor({...config,VERCEL_ENV:'development'},()=>Response.json({})),'email-start',{email:'operator@example.test'},null,{origin:'https://'+host})).status,403);
  const rateLimited=handlerFor(config,url=>new URL(url).pathname==='/auth/v1/admin/users/'+operator
    ? Response.json({id:operator,email:'operator@example.test',email_confirmed_at:'fixture'})
    : Response.json({}, {status:429}));
  assert.equal((await call(rateLimited,'email-start',{email:'operator@example.test'},null,{origin:'https://'+host})).status,429);

  // Valid 6-digit OTP succeeds with zero pre-existing PKCE cookies
  const otpOk=await call(h,'email-verify',{email:'operator@example.test',token:'123456'});
  assert.equal(otpOk.status,200);
  assert.deepEqual(otpOk.data,{verified:true,role:'Watchtower Operator'});
  const otpProof=otpOk.headers['Set-Cookie'].split(';')[0];
  assert.match(otpProof,/^__Host-oas-operator-proof=otp-access-token$/);
  assert.equal((await call(h,'email-identity',null,null,{cookie:otpProof})).data.verified,true);
  assert.equal((await call(h,'orders',null,null,{cookie:otpProof})).status,403);

  // Logout clears session, proof, and verifier cookies
  const loggedOut=await call(h,'session',{action:'logout'});
  assert.equal(loggedOut.status,200);
  assert.match(loggedOut.headers['Set-Cookie'][0],/^oas_commercial_session=; .*Max-Age=0$/);
  assert.match(loggedOut.headers['Set-Cookie'][1],/^__Host-oas-operator-proof=; .*Max-Age=0$/);
  assert.match(loggedOut.headers['Set-Cookie'][2],/^__Host-oas-email-verifier=; .*Max-Age=0$/);

  // Pasted callback URL succeeds in the same tab with PKCE cookie
  const started=await call(h,'email-start',{email:'operator@example.test'},null,{origin:'https://'+host});
  const verifierCookie=started.headers['Set-Cookie'].split(';')[0];
  const pasted=await call(h,'email-verify',{
    callbackUrl:'https://'+host+'/api/operator-email-callback?code=22222222-2222-4000-8000-000000000002'
  },null,{cookie:verifierCookie});
  assert.equal(pasted.status,200);
  assert.deepEqual(pasted.data,{verified:true,role:'Watchtower Operator'});
  assert.match(pasted.headers['Set-Cookie'][0],/^__Host-oas-email-verifier=; .*Max-Age=0$/);
  assert.match(pasted.headers['Set-Cookie'][1],/^__Host-oas-operator-proof=pkce-access-token;/);
});

test('review excludes duplicates and never qualifies missing domains for a sale',()=>{
  const {reviewWebsiteEvidence}=require('./api/commercial');
  const row={ref:'BIZ-001',active:true,registration:'example',missing:true};
  assert.deepEqual(reviewWebsiteEvidence([{identity:true,category:true,duplicate:true,id,site:'missing'}],
    [row,row,{...row,ref:'BIZ-002',registration:'other',active:false}]),
    {sku:'OAS-SVC-049-AUD',queue:[{ref:'BIZ-001',reason:'verify_domain'}],qualified:false});
});

test('a responding domain and denied access both require human qualification',()=>{
 const {reviewWebsiteEvidence}=require('./api/commercial');
 const row={ref:'BIZ-016',active:true,registration:'test',missing:true};
 for(const status of [200,403]){
   const result=reviewWebsiteEvidence([], [row], [{ref:row.ref,status,host:'example.org',checked:'2026-12-13',cityMatch:true}]);
   assert.equal(result.queue[0].disposition,status===200?'website_found':'access_unconfirmed');
   assert.equal(result.qualified,false);
   assert.equal(result.sku,'OAS-SVC-049-AUD');
 }
});

test('settlement requires a matching invoice, independently checked amount and separate evidence',()=>{
  const {transition}=require('./api/_lib/orders.cjs');
  const current={version:3,state:'invoiced',sku:'OAS-SVC-049-AUD',history:[{state:'invoiced',detail:'INV-123'}],quote:{amount_cents:4900,currency:'USD'}};
  const entry={version:3,action:'verify_payment',invoice:'INV-123',amount_cents:4900,currency:'USD',detail:'PAY-123',confirmed:true};
  for(const diff of [{invoice:'INV-456'},{amount_cents:4899},{currency:'EUR'},{detail:'INV-123'},{confirmed:false}])
    assert.throws(()=>transition(current,{...entry,...diff},'staff'),/Match the invoice/);
  assert.equal(transition(current,entry,'staff').state,'paid');
});
