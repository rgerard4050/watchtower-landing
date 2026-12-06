const test = require('node:test');
const assert = require('node:assert/strict');
const {handlerFor}=require('./api/commercial');
const env={SUPABASE_URL:'https://mxfpeayghriqoctjzqlz.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'fixture'};
const id='10000000-0000-4000-8000-000000000001';
const operator='10000000-0000-4000-8000-000000000002';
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
async function call(handler, resource, body, token) {
  const result={headers:{}};
  await handler({method:body?'POST':'GET',url:'/api/commercial?resource='+resource,body,
    headers:{'content-type':'application/json', ...(token?{authorization:'Bearer '+token}:{})}},{
    setHeader(k,v){result.headers[k]=v;},status(code){result.status=code;return this;},
    json(data){result.data=data;return this;}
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
  const advance=(action,version)=>call(h,'orders',{id,action,version,detail:'Synthetic evidence reference'},'test-staff');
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
test('production and unexpected database URLs fail closed before network I/O',async()=>{
  for(const config of [{...env,VERCEL_ENV:'production'},{...env,SUPABASE_URL:'https://different.supabase.co'}]){
    const h=handlerFor(config,()=>{throw Error('Unexpected network call');});
    assert.equal((await call(h,'intake',row)).status,503);
  }
});
