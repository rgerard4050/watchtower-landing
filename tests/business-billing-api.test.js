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
  const payload=JSON.stringify(event),req=Readable.from([payload]);
  req.method='POST';req.headers={'stripe-signature':Stripe.webhooks.generateTestHeaderString({payload,secret})};return req;
}
function checkoutRequest(overrides={}) {
  const key=crypto.randomUUID();
  return {method:'POST',headers:{authorization:'Bearer resident-token','idempotency-key':key},
    body:{tier:'Enforcer',interval:'monthly',addons:['boost'],idempotencyKey:key,...overrides}};
}
test.beforeEach(()=>{
  Object.assign(process.env,{SUPABASE_URL:'https://mxfpeayghriqoctjzqlz.supabase.co',SUPABASE_EXPECTED_PROJECT_REF:'mxfpeayghriqoctjzqlz',SUPABASE_ANON_KEY:'anon',SUPABASE_SERVICE_ROLE_KEY:'service',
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
    await fresh('../api/create-business-checkout')(checkoutRequest({priceId:'untrusted_price'}),res);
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
  mockReservation(null,false);const res=response();await fresh('../api/create-business-checkout')(checkoutRequest(),res);
  assert.equal(res.statusCode,503);
});
test('missing, active, conflicting and expired reservations cannot create another checkout',async()=>{
  for(const status of ['missing','blocked','conflict','reconcile']){
    mockReservation({status});const res=response();await fresh('../api/create-business-checkout')(checkoutRequest(),res);assert.equal(res.statusCode,409,status);
  }
});
test('invalid reservation response fails closed',async()=>{
  mockReservation({...reservation,attempt_id:'bad'});const res=response();await fresh('../api/create-business-checkout')(checkoutRequest(),res);assert.equal(res.statusCode,503);
});
test('invalid auth is rejected before reservation',async()=>{
  global.fetch=async url=>{assert.match(String(url),/auth\/v1\/user$/);return {ok:false};};
  const res=response();await fresh('../api/create-business-checkout')(checkoutRequest(),res);assert.equal(res.statusCode,401);
});
test('client-supplied unsupported add-ons cannot create a checkout',async()=>{
  const res=response();await fresh('../api/create-business-checkout')(checkoutRequest({addons:['unknown']}),res);assert.equal(res.statusCode,422);
});
test('nonpayable pilot denies signed payment events before any billing work', async () => {
  for (const type of ['checkout.session.completed', 'invoice.payment_succeeded']) {
    const event = { id: 'evt_fixture', type, data: { object: {} } };
    const res = response();
    await fresh('../api/stripe-webhook')(webhookRequest(event), res);
    assert.equal(res.statusCode, 403, type);
    assert.match(res.body.error, /nonpayable/i);
  }
});
test('webhook preserves raw body configuration on exported handler',()=>assert.equal(fresh('../api/stripe-webhook').config.api.bodyParser,false));
