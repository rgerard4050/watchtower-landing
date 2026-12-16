'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const guard = require('../server/pilot-isolation');
const { cors } = require('../server/resident');
const config = require('../vercel.json');

function response() {
  return { headers:{}, setHeader(k,v){this.headers[k]=v;},
    status(code){ this.statusCode=code; return this; }, json(body){this.body=body;} };
}

test('production build requires explicit mode, exact project, typed keys and scanner credentials', () => {
  const prod = {VERCEL_ENV:'production', WATCHTOWER_RELEASE_MODE:'rc1-nonpayable',
    SUPABASE_EXPECTED_PROJECT_REF:guard.PRODUCTION_REF,
    SUPABASE_URL:'https://' + guard.PRODUCTION_REF + '.supabase.co',
    SUPABASE_SECRET_KEY:'sb_secret_fixture', SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',
    ANALYSIS_SIGNING_SECRET:'fixture', ANTHROPIC_API_KEY:'fixture'};
  guard.assertPilotPreviewBuild(prod);
  for (const key of Object.keys(prod)) assert.throws(() => guard.assertPilotPreviewBuild({...prod,[key]:undefined}), key);
  for (const values of [{VERCEL_ENV:'preview'}, {SCANNER_VISION_PROVIDER:'cloudflare'},
    {SUPABASE_EXPECTED_PROJECT_REF:'other',SUPABASE_URL:'https://other.supabase.co'},
    {STRIPE_SECRET_KEY:'sk_'+'live_fixture'}]) {
    assert.throws(() => guard.assertPilotPreviewBuild({...prod,...values}));
  }
  const publicValues = require('../server/supabase-config').getBrowserSupabaseConfig(prod);
  assert.deepEqual(Object.keys(publicValues).sort(),['SUPABASE_ANON_KEY','SUPABASE_URL']);
});

test('cross-origin access never reflects an arbitrary origin', () => {
  for (const origin of ['null','https://app.ocalaassetsecurity.com.invalid',undefined,'https://app.ocalaassetsecurity.com']) {
    const res=response();
    cors({headers:{origin}},res);
    assert.equal(res.headers['Access-Control-Allow-Origin'],origin === 'https://app.ocalaassetsecurity.com' ? origin : undefined);
  }
});

test('legacy inference and money routes deny direct calls before reading input', async () => {
  for (const name of ['grade','scan-operator','generate-listing','verify-pickup','pay-driver',
    'create-business-checkout','create-checkout','create-checkout/route','driver-connect-return',
    'driver-connect-onboarding','stripe-webhook','buyers','listings','offers','transactions']) {
    for (const suffix of ['', '.js']) assert.equal(config.rewrites.find(r=>r.source==='/api/'+name+suffix)?.destination,'/api/pilot-denied',name);
    const res = response();
    await require('../api/'+name)({get method(){throw Error('read request');}},res);
    assert.equal(res.statusCode,403,name);
  }
});

test('business billing requires local opt-in, staging and test credentials', () => {
  const local={WATCHTOWER_BUSINESS_BILLING:'test',SUPABASE_EXPECTED_PROJECT_REF:guard.STAGING_REF,STRIPE_SECRET_KEY:'sk_test_fixture'};
  assert.ok(guard.billingTestAllowed(local));
  for (const change of [{VERCEL_ENV:'preview'},{VERCEL_ENV:'production'},{WATCHTOWER_BUSINESS_BILLING:undefined},
    {STRIPE_SECRET_KEY:'sk_'+'live_fixture'}, {SUPABASE_EXPECTED_PROJECT_REF:guard.PRODUCTION_REF}]) {
    assert.equal(guard.billingTestAllowed({...local,...change}),false);
  }
});

test('cold catalog starts without loading payment SDKs and gate denies execution', async t => {
  execFileSync(process.execPath,['-e', [
    "const Module = require('node:module'), load = Module._load;",
    "Module._load = function(id,...args) { if(id.startsWith('@coinbase/') || id.startsWith('@x402/')) throw Error(id); return load.call(this,id,...args); };",
    "require('./api/agent-hub');"
  ].join('\n')],{cwd:require('node:path').resolve(__dirname,'..')});
  const server=require('node:http').createServer(require('../api/agent-hub'));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const url='http://127.0.0.1:'+server.address().port;
  const catalog=await (await fetch(url+'/api/agent-hub?resource=catalog')).json();
  assert.equal(catalog.execution_allowed,false);
  assert.ok(catalog.endpoints.refine);
  const res=response();
  await require('../server/agent/x402-agent').x402PaymentGate({},res);
  assert.equal(res.statusCode,403);
});

test('signed-in scanner is required before any provider request', async t => {
  const original = global.fetch;
  let calls = 0;
  global.fetch = async () => { calls++; throw Error('Unexpected request'); };
  t.after(() => {global.fetch = original;});
  const env = {SUPABASE_URL:'https://' + guard.STAGING_REF + '.supabase.co',
    SUPABASE_EXPECTED_PROJECT_REF:guard.STAGING_REF,SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',VERCEL_ENV:'preview'};
  for (const [name,value] of Object.entries(env)) {
    const old = process.env[name];
    process.env[name] = value;
    t.after(() => { if (old === undefined) delete process.env[name]; else process.env[name] = old; });
  }
  const res = response();
  await require('../api/scan')({method:'POST',headers:{},body:{}},res);
  assert.equal(res.statusCode,401);
  assert.equal(calls,0);
});

test('driver custody counts are scoped, read-only and never inferred from pickup', async () => {
  const window = {};
  const file = require.resolve('../active-load-count');
  require('node:vm').runInNewContext(require('node:fs').readFileSync(file, 'utf8'), {window});
  const calls = [];
  let result = {count:0};
  const client = {
    from(table){calls.push(table);return this;},
    select(fields,options){calls.push([fields, options.head, options.count]);return this;},
    eq(field,value){calls.push([field,value]);return this;},
    then(resolve){resolve(result);},
  };
  const count = () => window.watchtowerActiveLoadCount(client,'driver-1');
  assert.equal(await count(),0);
  assert.deepEqual(calls,['driver_active_loads',['id',true,'exact'],['status','ACTIVE'],['driver_user_id','driver-1']]);
  for (result of [{error:{code:'42501'},count:3},{status:403,count:0},{count:-1},{count:null}]) {
    assert.equal(await count(),null);
  }
  result = {count:2};
  assert.equal(await count(),2);
  result = {status:404};
  assert.equal(await count(),null);
  const attempts = calls.length;
  assert.equal(await count(),null);
  assert.equal(calls.length,attempts);
});
