const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const Stripe = require('stripe');

const stripe = new Stripe('sk_test_fixture');
const checkoutPrototype = Object.getPrototypeOf(stripe.checkout.sessions);
const subscriptionPrototype = Object.getPrototypeOf(stripe.subscriptions);
const originalCreate = checkoutPrototype.create;
const originalRetrieve = subscriptionPrototype.retrieve;
const originalFetch = global.fetch;
const userId = '22222222-2222-4222-8222-222222222222';
const businessId = '11111111-1111-4111-8111-111111111111';
const attemptId = '33333333-3333-4333-8333-333333333333';
const reservation = { status:'reserved',business_id:businessId,customer_id:null,attempt_id:attemptId,expires_at:1800007200 };
const priceIds = ['price_fixture','price_boost'].sort();

function response() {
  return { headers:{},statusCode:200,
    setHeader(name,value){this.headers[name]=value;},
    status(code){this.statusCode=code;return this;},
    json(body){this.body=body;return this;} };
}
function fresh(path) { delete require.cache[require.resolve(path)]; return require(path); }
function webhookRequest(event,secret='whsec_test') {
  const payload=JSON.stringify({livemode:false,...event}),req=Readable.from([payload]);
  req.method='POST';req.headers={'stripe-signature':Stripe.webhooks.generateTestHeaderString({payload,secret})};return req;
}
function checkoutRequest(overrides={}) {
  const key=crypto.randomUUID();
  return {method:'POST',headers:{authorization:'Bearer resident-token','idempotency-key':key},
    body:{tier:'Enforcer',interval:'monthly',addons:['boost'],idempotencyKey:key,...overrides}};
}
test.beforeEach(()=>{
  Object.assign(process.env,{WATCHTOWER_BUSINESS_BILLING:'test',SUPABASE_EXPECTED_PROJECT_REF:'mxfpeayghriqoctjzqlz',SUPABASE_URL:'https://mxfpeayghriqoctjzqlz.supabase.co',SUPABASE_ANON_KEY:'anon',SUPABASE_SERVICE_ROLE_KEY:'service',
    STRIPE_SECRET_KEY:'sk_test_watchtower',STRIPE_WEBHOOK_SECRET:'whsec_test',VERCEL_URL:'watchtower-preview.vercel.app',
    WATCHTOWER_SITE_URL:'https://watchtower-preview.vercel.app',STRIPE_PRICE_ENFORCER_MONTHLY:'price_fixture',STRIPE_PRICE_AD_BOOST:'price_boost'});
  for(const key of ['SUPABASE_SECRET_KEY','SUPABASE_PUBLISHABLE_KEY','VERCEL_ENV','VERCEL'])delete process.env[key];
  // Never contact Stripe or a real database in this suite.
  global.fetch=async()=>{throw Error('Unexpected network request');};
  checkoutPrototype.create=async()=>{throw Error('Unexpected Stripe checkout');};
  subscriptionPrototype.retrieve=async()=>{throw Error('Unexpected Stripe subscription lookup');};
});
test.afterEach(()=>{global.fetch=originalFetch;checkoutPrototype.create=originalCreate;subscriptionPrototype.retrieve=originalRetrieve;});

function mockReservation(value=reservation,ok=true) {
  const requests=[];
  global.fetch=async(url,options={})=>{
    requests.push({url:String(url),options});
    if(String(url).endsWith('/auth/v1/user'))return {ok:true,json:async()=>({id:userId,email:'owner@example.test'})};
    assert.match(String(url),/rpc\/reserve_business_checkout$/);
    return {ok,json:async()=>value};
  };
  return requests;
}
test('authenticated checkout uses server reservation and identical Stripe idempotency across independent client clicks',async()=>{
  const requests=mockReservation();const stripeCalls=[];
  checkoutPrototype.create=async(...args)=>{stripeCalls.push(args);return {url:'https://checkout.stripe.test/session'};};
  for(let i=0;i<2;i++){
    const res=response();
    await fresh('../server/create-business-checkout')(checkoutRequest({priceId:'untrusted_price'}),res);
    assert.equal(res.statusCode,200);assert.equal(res.body.url,'https://checkout.stripe.test/session');
  }
  assert.equal(requests[0].options.headers.Authorization,'Bearer resident-token');
  const reserve=JSON.parse(requests[1].options.body);
  assert.equal(reserve.p_auth_id,userId);assert.deepEqual(reserve.p_request.prices,priceIds);
  assert.deepEqual(stripeCalls[0],stripeCalls[1]);
  const [params,options]=stripeCalls[0];
  assert.equal(params.mode,'subscription');assert.equal(params.metadata.business_id,businessId);
  assert.equal(params.metadata.checkout_attempt_id,attemptId);assert.equal(params.metadata.billing_scope,'watchtower_business_v1');
  assert.equal(params.expires_at,reservation.expires_at);assert.deepEqual(params.subscription_data.metadata,params.metadata);
  assert.equal(options.idempotencyKey,`business-checkout-${businessId}-${attemptId}`);
  assert.deepEqual(params.line_items.map(x=>x.price).sort(),priceIds);
  assert.match(params.success_url,/checkout=returned/);assert.ok(requests.every(x=>x.options.method!=='PATCH'));
});
test('missing reservation schema fails before checkout',async()=>{
  mockReservation(null,false);const res=response();await fresh('../server/create-business-checkout')(checkoutRequest(),res);
  assert.equal(res.statusCode,503);
});
test('missing, active, conflicting and expired reservations cannot create another checkout',async()=>{
  for(const status of ['missing','blocked','conflict','reconcile']){
    mockReservation({status});const res=response();await fresh('../server/create-business-checkout')(checkoutRequest(),res);assert.equal(res.statusCode,409,status);
  }
});
test('invalid reservation response fails closed',async()=>{
  mockReservation({...reservation,attempt_id:'bad'});const res=response();await fresh('../server/create-business-checkout')(checkoutRequest(),res);assert.equal(res.statusCode,503);
});
test('invalid auth is rejected before reservation',async()=>{
  global.fetch=async url=>{assert.match(String(url),/auth\/v1\/user$/);return {ok:false};};
  const res=response();await fresh('../server/create-business-checkout')(checkoutRequest(),res);assert.equal(res.statusCode,401);
});
test('client-supplied unsupported add-ons cannot create a checkout',async()=>{
  const res=response();await fresh('../server/create-business-checkout')(checkoutRequest({addons:['unknown']}),res);assert.equal(res.statusCode,422);
});
function checkoutEvent(type='checkout.session.completed',payment='paid'){
  return {id:'evt_fixture',type,created:1800000000,data:{object:{id:'cs_fixture',mode:'subscription',payment_status:payment,
    customer:'cus_fixture',subscription:'sub_fixture',metadata:{business_id:businessId,checkout_attempt_id:attemptId,
      billing_scope:'watchtower_business_v1',tier:'Enforcer',interval:'monthly',addons:'boost'}}}};
}
function invoiceEvent(type='invoice.payment_succeeded'){
  return {id:'evt_invoice',type,created:1800000001,data:{object:{id:'in_fixture',customer:'cus_fixture',
    status:'paid',amount_paid:10000,parent:{subscription_details:{subscription:'sub_fixture'}}}}};
}
async function dispatch(event,options={}){
  let payload;let calls=0;let lookupCalls=0;let stripeCalls=0;
  const object=event.data.object;
  global.fetch=async(url,request={})=>{
    if(String(url).includes('/businesses?')){lookupCalls++;return {ok:true,json:async()=>options.linked===false?[]:[{id:businessId}]};}
    assert.match(String(url),/rpc\/apply_business_billing_event$/);
    calls++;payload=JSON.parse(request.body);return {ok:options.rpcOk!==false,json:async()=>options.result||'applied'};
  };
  subscriptionPrototype.retrieve=async(id,params)=>{
    stripeCalls++;assert.equal(id,'sub_fixture');assert.deepEqual(params.expand,['latest_invoice']);
    return {id,customer:options.customer||'cus_fixture',status:options.status||'active',
      latest_invoice:{id:options.invoiceId||'in_fixture',status:options.invoiceStatus||'paid'},
      metadata:options.metadata||object.metadata||{},
      items:{has_more:false,data:(options.prices||priceIds).map(id=>({quantity:1,price:{id}}))}};
  };
  const res=response();await fresh('../server/stripe-webhook')(webhookRequest(event),res);
  return {res,payload,calls,lookupCalls,stripeCalls};
}
test('paid checkout verifies current subscription and forwards one atomic write',async()=>{
  const {res,payload,calls,stripeCalls}=await dispatch(checkoutEvent());
  assert.equal(res.statusCode,200);assert.equal(calls,1);assert.equal(stripeCalls,1);
  assert.equal(payload.p_patch.paid,true);assert.equal(payload.p_patch.purchased_tier,'Enforcer');
  assert.equal(payload.p_patch.purchased_interval,'monthly');assert.deepEqual(payload.p_patch.purchased_addons,['boost']);
  assert.deepEqual(payload.p_patch.purchased_prices,priceIds);assert.equal(payload.p_patch.attempt_id,attemptId);
});
test('unpaid checkout cannot activate privileges',async()=>{
  const {payload}=await dispatch(checkoutEvent('checkout.session.completed','unpaid'));
  assert.equal(payload.p_patch.status,'payment_pending');assert.equal(payload.p_patch.paid,false);
});
test('failed checkout revokes entitlement',async()=>{
  const {payload}=await dispatch(checkoutEvent('checkout.session.async_payment_failed','unpaid'));
  assert.equal(payload.p_patch.status,'payment_failed');assert.equal(payload.p_patch.paid,false);
});
test('asynchronous success without paid evidence fails closed',async()=>{
  const {res,calls}=await dispatch(checkoutEvent('checkout.session.async_payment_succeeded','unpaid'));
  assert.equal(res.statusCode,500);assert.equal(calls,0);
});
test('late paid checkout for canceled subscription cannot grant access',async()=>{
  const {payload}=await dispatch(checkoutEvent(),{status:'canceled'});
  assert.equal(payload.p_patch.status,'canceled');assert.equal(payload.p_patch.paid,false);
});
test('wrong subscription metadata or customer prevents billing update',async()=>{
  for(const options of [{metadata:{}},{customer:'cus_wrong'},{status:'past_due'},{invoiceStatus:'open'}]){
    const {res,calls}=await dispatch(checkoutEvent(),options);assert.equal(res.statusCode,500);assert.equal(calls,0);
  }
});
test('duplicate and stale events acknowledge atomic result',async()=>{
  for(const result of ['duplicate','stale']){const {res}=await dispatch(checkoutEvent(),{result});assert.equal(res.statusCode,200);assert.equal(res.body.result,result);}
});
test('database failure returns retryable response with no receipt deletion',async()=>{
  const {res,calls}=await dispatch(checkoutEvent(),{rpcOk:false});assert.equal(res.statusCode,500);assert.equal(calls,1);
});
test('one-time and unscoped legacy checkout events do not grant subscriptions',async()=>{
  const oneTime=checkoutEvent();oneTime.data.object.mode='payment';
  const legacy=checkoutEvent();delete legacy.data.object.metadata.checkout_attempt_id;
  for(const event of [oneTime,legacy]){const {res,calls,stripeCalls}=await dispatch(event);assert.equal(res.body.result,'ignored');assert.equal(calls,0);assert.equal(stripeCalls,0);}
});
test('subscription active state alone does not activate entitlement',async()=>{
  const event=checkoutEvent('customer.subscription.updated');event.data.object.status='active';
  const {res,calls}=await dispatch(event);assert.equal(res.body.result,'ignored');assert.equal(calls,0);
});
test('verified invoice payment uses current matching subscription and price evidence',async()=>{
  const {res,payload,lookupCalls}=await dispatch(invoiceEvent());assert.equal(res.statusCode,200);assert.equal(lookupCalls,1);
  assert.equal(payload.p_subscription_id,'sub_fixture');assert.equal(payload.p_patch.paid,true);assert.deepEqual(payload.p_patch.purchased_prices,priceIds);
});
test('unrelated invoices skip Stripe and billing writes',async()=>{
  const {res,calls,stripeCalls}=await dispatch(invoiceEvent(),{linked:false});
  assert.equal(res.body.result,'ignored');assert.equal(calls,0);assert.equal(stripeCalls,0);
});
test('manual, zero-value and outdated invoice payments do not grant entitlement',async()=>{
  const zero=invoiceEvent();zero.data.object.amount_paid=0;
  for(const [event,options] of [[invoiceEvent('invoice.paid'),{}],[zero,{}],[invoiceEvent(),{invoiceId:'in_newer'}]]){
    const {res,calls}=await dispatch(event,options);assert.equal(res.body.result,'ignored');assert.equal(calls,0);
  }
});
test('failed latest invoice revokes access but a settled invoice cannot be revoked by older failure',async()=>{
  const event=invoiceEvent('invoice.payment_failed');
  const failed=await dispatch(event,{invoiceStatus:'open',status:'past_due'});assert.equal(failed.payload.p_patch.status,'past_due');
  const settled=await dispatch(event);assert.equal(settled.res.body.result,'ignored');assert.equal(settled.calls,0);
});
test('verified expiry targets only the matching checkout attempt',async()=>{
  const event=checkoutEvent('checkout.session.expired','unpaid');
  const {payload,stripeCalls}=await dispatch(event);assert.equal(payload.p_patch.kind,'expired');assert.equal(payload.p_patch.attempt_id,attemptId);assert.equal(stripeCalls,0);
});
test('invalid signature rejected before any database access',async()=>{
  const res=response();await fresh('../server/stripe-webhook')(webhookRequest(checkoutEvent(),'wrong_secret'),res);assert.equal(res.statusCode,400);
});
test('webhook preserves raw body configuration on exported handler',()=>assert.equal(fresh('../server/stripe-webhook').config.api.bodyParser,false));

test('signed live events cannot reach test billing', async () => {
  const {res, calls, lookupCalls, stripeCalls} = await dispatch({...checkoutEvent(), livemode:true});
  assert.equal(res.statusCode, 400);
  assert.equal(calls + lookupCalls + stripeCalls, 0);
});
