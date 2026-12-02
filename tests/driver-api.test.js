const assert = require('node:assert/strict');
const test = require('node:test');

function response(status, body) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function createRes() {
  return {
    statusCode: 200,
    headers: {},
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

function freshHandler() {
  for (const modulePath of ['../api/driver', '../server/pickup-verification']) {
    delete require.cache[require.resolve(modulePath)];
  }
  return require('../api/driver');
}

test.beforeEach(() => {
  process.env.VERCEL_ENV = 'preview';
  process.env.SUPABASE_EXPECTED_PROJECT_REF = 'mxfpeayghriqoctjzqlz';
  process.env.SUPABASE_URL = 'https://mxfpeayghriqoctjzqlz.supabase.co';
  process.env.SUPABASE_PUBLISHABLE_KEY = 'anon-key';
  process.env.SUPABASE_SECRET_KEY = 'service-key';
  process.env.SUPABASE_ANON_KEY = 'anon-key';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
  process.env.ANTHROPIC_API_KEY = 'anthropic-key';
});

test.afterEach(() => {
  delete global.fetch;
});

test('Driver map rejects a missing session', async () => {
  const res = createRes();
  await freshHandler()({ method: 'GET', query: { resource: 'map' }, headers: {} }, res);
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.error.code, 'unauthorized');
});

test('Driver map returns only persisted open, located bounties and Active Load', async () => {
  const calls = [];
  global.fetch = async (url, options = {}) => {
    const value = String(url); calls.push({ url: value, options });
    if (value.includes('/auth/v1/user')) return response(200, { id: 'driver-1' });
    if (value.includes('/drivers?')) return response(200, [{ user_id: 'driver-1' }]);
    if (value.includes('/jobs?status=eq.PENDING')) return response(200, [{ id: 9, scan_id: 'scan-open', status: 'PENDING' }, { id: 10, scan_id: 'scan-stale', status: 'PENDING' }]);
    if (value.includes('/jobs?driver_id=eq.driver-1')) return response(200, [{ id: 7, scan_id: 'scan-load', status: 'PICKUP_VERIFIED', pickup_verified_at: '2026-08-09T12:00:00Z' }]);
    if (value.includes('/rest/v1/scans?id=in.(scan-load)')) return response(200, [{ id: 'scan-load', summary: 'Steel', items_seen: ['Steel'], pickup_lat: 29.1, pickup_lng: -82.1, bounty_status: 'claimed' }]);
    if (value.includes('/rest/v1/scans?id=in.(scan-open,scan-stale)')) return response(200, [
      { id: 'scan-open', items_seen: ['Copper'], pickup_lat: 29.2, pickup_lng: -82.2, pickup_photo_url: 'resident/collection/item/evidence.jpg', bounty_status: 'open' },
      { id: 'scan-stale', items_seen: ['Aluminum'], pickup_lat: 29.3, pickup_lng: -82.3, bounty_status: 'claimed' },
    ]);
    if (value.includes('/scan_offer_estimates_private?scan_id=in.(scan-load)')) return response(200, [{ scan_id: 'scan-load', driver_offer_usd: 2 }]);
    if (value.includes('/scan_offer_estimates_private?scan_id=in.(scan-open,scan-stale)')) return response(200, [
      { scan_id: 'scan-open', driver_offer_usd: 1.2 }, { scan_id: 'scan-stale', driver_offer_usd: 0.8 },
    ]);
    if (value.includes('/pilot_authorizations?')) return response(200, []);
    if (value.includes('/object/sign/collection-evidence/')) return response(200, { signedURL: '/object/sign/collection-evidence/token' });
    throw new Error(`Unexpected fetch ${value}`);
  };
  const res = createRes();
  await freshHandler()({ method: 'GET', query: { resource: 'map' }, headers: { authorization: 'Bearer driver-token' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.bounties.length, 1);
  assert.equal(res.body.bounties[0].jobId, 9);
  assert.equal(res.body.activeLoad.count, 1);
  assert.equal(res.body.activeLoad.estimatedDriverOfferUsd, 2);
  assert.equal(res.body.bounties[0].estimatedDriverOfferUsd, 1.2);
  assert.equal('estimatedRecoverableUsd' in res.body.bounties[0], false);
  assert.equal('residentOfferUsd' in res.body.bounties[0], false);
  assert.equal('watchtowerShareUsd' in res.body.bounties[0], false);
  assert.equal('est_high' in res.body.activeLoad.pickups[0].scan, false);
  assert.ok(calls.some((call) => call.url.includes('/object/sign/collection-evidence/')));
});

test('Legacy single-image submission is rejected without mutation', async () => {
  const calls=[];
  global.fetch=async url=>{
    const v=String(url);calls.push(v);
    if(v.includes('/auth/v1/user'))return response(200,{id:'driver-1'});
    if(v.includes('/drivers?'))return response(200,[{user_id:'driver-1'}]);
    throw new Error('Unexpected fetch '+v);
  };
  const res=createRes();
  await freshHandler()({method:'POST',query:{resource:'verify'},headers:{authorization:'Bearer driver-token'},body:{jobId:22,imageBase64:'YWJj'}},res);
  assert.equal(res.statusCode,422);
  assert.equal(calls.length,2);
});

for (const [name, overrides, expected, lookupStatus] of [
  ['designated driver', {}, true, 200],
  ['non-designated driver', { designated_driver_user_id: 'driver-2' }, false, 200],
  ['expired authorization', { expires_at: '2000-01-01T00:00:00Z' }, false, 200],
  ['revoked authorization', { status: 'revoked' }, false, 200],
  ['consumed authorization', { status: 'consumed' }, false, 200],
  ['failed authorization lookup', {}, false, 503],
]) {
  test('Pilot map: ' + name, async () => {
    const calls = [];
    const pilot = { scan_id: 'pilot-scan', designated_driver_user_id: 'driver-1',
      payment_mode: 'nonpayable', status: 'active',
      expires_at: new Date(Date.now() + 3600000).toISOString(), ...overrides };
    global.fetch = async (url) => {
      const value = String(url); calls.push(value);
      if (value.includes('/auth/v1/user')) return response(200, { id: 'driver-1' });
      if (value.includes('/drivers?')) return response(200, [{ user_id: 'driver-1' }]);
      if (value.includes('/jobs?status=eq.PENDING')) return response(200, [{ id: 44, scan_id: 'pilot-scan', status: 'PENDING' }]);
      if (value.includes('/jobs?driver_id=')) return response(200, []);
      if (value.includes('/rest/v1/scans?')) return response(200, [{ id: 'pilot-scan', bounty_status: 'open', pickup_lat: 29, pickup_lng: -82, pickup_photo_url: 'test/pilot.jpg' }]);
      if (value.includes('/scan_offer_estimates_private?')) return response(200, [{ scan_id: 'pilot-scan', driver_offer_usd: 15 }]);
      if (value.includes('/pilot_authorizations?')) return response(lookupStatus, lookupStatus === 200 ? [pilot] : { message: 'Lookup unavailable' });
      if (value.includes('/object/sign/collection-evidence/')) return response(200, { signedURL: '/test-signed-preview' });
      throw new Error('Unexpected fetch ' + value);
    };
    const res = createRes();
    await freshHandler()({ method: 'GET', query: { resource: 'map' }, headers: { authorization: 'Bearer driver-token' } }, res);
    assert.equal(res.statusCode, lookupStatus);
    if (lookupStatus === 200) assert.equal(res.body.bounties.length, expected ? 1 : 0);
    else assert.equal(res.body.bounties, undefined);
    assert.equal(calls.some(url => url.includes('/object/sign/collection-evidence/')), expected);
  });
}

const jpeg = require('jpeg-js');
const crypto = require('node:crypto');
function testJpeg(kind, quality=90) {
  const width=128,height=128,data=Buffer.alloc(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const i=(y*width+x)*4;
    const v=kind===0?(x<64?20:230):kind===1?(y<64?20:230):kind===2?((x<64)===(y<64)?20:230):kind===3?(x<y?20:230):((Math.floor(x/16)+Math.floor(y/16))%2?20:230);
    data[i]=data[i+1]=data[i+2]=v;data[i+3]=255;
  }
  return Buffer.from(jpeg.encode({width,height,data},quality).data);
}
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
for(const scenario of ['valid two','valid four','single','missing detail','duplicate hash','bad GPS','wrong path','missing object','empty object','hash mismatch','staging reuse','resident reuse','near duplicate','corrupt image','AI rejected','resident review hash rejected']){
 test('Multi-angle pickup: '+scenario,async()=>{
  const calls=[],objects=new Map();
  const reference=testJpeg(4), resident=testJpeg(3);
  const angles=['wide','detail','side','rear'];
  const frames=Array.from({length:scenario==='valid four'?4:2},(_,i)=>{
    const captureId=crypto.randomUUID();
    const bytes=testJpeg(i);
    const objectPath='driver-1/22/'+captureId+'/image.jpg';
    objects.set(objectPath,bytes);
    return {captureId,captureAngle:angles[i],objectPath,sha256:digest(bytes),latitude:29,longitude:-82,gpsAccuracyM:8};
  });
  if(scenario==='single')frames.pop();
  if(scenario==='missing detail')frames[1].captureAngle='side';
  if(scenario==='duplicate hash')frames[1].sha256=frames[0].sha256;
  if(scenario==='bad GPS')frames[0].gpsAccuracyM=101;
  if(scenario==='wrong path')frames[0].objectPath='other/22/image.jpg';
  if(scenario==='missing object')objects.delete(frames[1].objectPath);
  if(scenario==='empty object')objects.set(frames[1].objectPath,Buffer.alloc(0));
  if(scenario==='hash mismatch')objects.set(frames[1].objectPath,testJpeg(2));
  if(scenario==='staging reuse')frames[1].sha256=digest(reference);
  if(scenario==='resident reuse')frames[1].sha256=digest(resident);
  if(scenario==='near duplicate'){const b=testJpeg(0,55);objects.set(frames[1].objectPath,b);frames[1].sha256=digest(b);}
  if(scenario==='corrupt image'){const b=Buffer.from('not a jpeg');objects.set(frames[1].objectPath,b);frames[1].sha256=digest(b);}
  global.fetch=async(url,options={})=>{
    const v=String(url);calls.push({v,options});
    if(v.includes('/auth/v1/user'))return response(200,{id:'driver-1'});
    if(v.includes('/drivers?'))return response(200,[{user_id:'driver-1'}]);
    if(v.includes('/jobs?id=eq.22'))return response(200,[{id:22,scan_id:'s1'}]);
    if(v.includes('/pilot_authorizations?'))return response(200,[]);
    if(v.includes('/scan_collections?'))return response(200,[{id:'c1',status:'STAGED_LOCKED',final_staging_photo_path:'stage.jpg'}]);
    if(v.includes('/scan_collection_items?'))return response(200,scenario==='valid four'?[]:[{evidence_object_path:'resident.jpg'}]);
    if(v.includes('/object/collection-evidence/stage.jpg'))return new Response(reference);
    if(v.includes('/object/collection-evidence/resident.jpg'))return new Response(resident);
    if(v.includes('/object/driver-pickup-evidence/')){
      const b=objects.get(v.split('/object/driver-pickup-evidence/')[1]);return b?new Response(b):response(404,{});
    }
    if(v.includes('api.anthropic.com'))return response(200,{content:[{type:'text',text:JSON.stringify({looks_like_staged_material:scenario!=='AI rejected',note:'synthetic unit fixture'})}]});
    if(v.endsWith('/rpc/job_verify_pickup_multi'))return scenario==='resident review hash rejected'?response(400,{code:'22023',message:'Reused evidence hash or identity'}):response(200,{job_id:22,job_status:'PICKUP_VERIFIED',verified_count:frames.length,pickup_verified_at:'2026-12-02T04:00:00Z'});
    if(v.includes('/jobs?driver_id='))return response(200,[]);
    throw new Error('Unexpected fetch '+v);
  };
  const res=createRes();
  await freshHandler()({method:'POST',query:{resource:'verify'},headers:{authorization:'Bearer driver-token'},body:{jobId:22,pickupEvidence:frames}},res);
  const positive=scenario.startsWith('valid');
  assert.equal(res.statusCode,positive?200:422,JSON.stringify(res.body));
  const rpc=calls.filter(c=>c.v.endsWith('/rpc/job_verify_pickup_multi'));
  assert.equal(rpc.length,positive||scenario==='resident review hash rejected'?1:0);
  assert.equal(calls.some(c=>c.v.endsWith('/rpc/job_verify_pickup')),false);
  if(positive){const b=JSON.parse(rpc[0].options.body);assert.equal(b.p_captures.length,frames.length);assert.equal(b.p_ai_verification.visually_distinct,true);assert.equal(rpc[0].options.headers.Authorization,'Bearer service-key');assert.equal(res.body.job.job_status,'PICKUP_VERIFIED');}
 });
}
