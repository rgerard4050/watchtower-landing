const assert = require('node:assert/strict');
const test = require('node:test');
const { createHash, randomUUID } = require('node:crypto');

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

function driverFixture(context, overrides = {}) {
  const config = {
    SUPABASE_URL: 'https://mxfpeayghriqoctjzqlz.supabase.co',
    SUPABASE_ANON_KEY: 'anon-key',
    SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    ANTHROPIC_API_KEY: 'anthropic-key',
    SUPABASE_PUBLISHABLE_KEY: undefined,
    SUPABASE_SECRET_KEY: undefined,
    SUPABASE_EXPECTED_PROJECT_REF: 'mxfpeayghriqoctjzqlz',
    VERCEL_ENV: undefined,
    ...overrides,
  };
  const previousFetch = global.fetch;
  const setEnv = (values) => {
    for (const [name, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  };
  const previous = Object.fromEntries(Object.keys(config).map((name) => [name, process.env[name]]));
  setEnv(config);
  context.after(() => {
    global.fetch = previousFetch;
    setEnv(previous);
  });
}

test('Driver map rejects a missing session', async (context) => {
  driverFixture(context);
  const res = createRes();
  await freshHandler()({ method: 'GET', query: { resource: 'map' }, headers: {} }, res);
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.error.code, 'unauthorized');
});

test('Driver map keeps pickup evidence separate and reads only the authenticated driver Active Load', async (context) => {
  const calls = [];
  driverFixture(context, { SUPABASE_SECRET_KEY: 'sb_secret_test-only' });
  global.fetch = async (url, options = {}) => {
    const value = String(url); calls.push({ url: value, options });
    if (value.includes('/auth/v1/user')) return response(200, { id: 'driver-1' });
    if (value.includes('/drivers?')) return response(200, [{ user_id: 'driver-1' }]);
    if (value.includes('/jobs?status=eq.PENDING')) return response(200, [{ id: 9, scan_id: 'scan-open', status: 'PENDING' }, { id: 10, scan_id: 'scan-stale', status: 'PENDING' }]);
    if (value.includes('/pilot_authorizations?')) return response(200,[{status:'active',payment_mode:'nonpayable',designated_driver_user_id:'driver-1',expires_at:'2099-01-01T00:00:00Z'}]);
    if (value.includes('/jobs?driver_id=eq.driver-1')) return response(200, [{ id: 7, scan_id: 'scan-load', status: 'PICKUP_VERIFIED', pickup_verified_at: '2026-08-09T12:00:00Z' }]);
    if (value.includes('/driver_active_loads?driver_user_id=eq.driver-1')) return response(200, [{
      id: '00000000-0000-4000-8000-000000000033', job_id: 7, scan_id: 'scan-load',
      collection_id: 'collection-1', status: 'ACTIVE', started_at: '2026-08-09T12:00:00Z',
    }]);
    if (value.includes('/driver_active_load_items?active_load_id=in.(')) return response(200, [{
      id: '00000000-0000-4000-8000-000000000034',
      active_load_id: '00000000-0000-4000-8000-000000000033',
      collection_item_id: '00000000-0000-4000-8000-000000000035',
      material_snapshot: { summary: 'Steel beam', materials: ['steel'] },
      verification_report: { outcome: 'matched' },
    }]);
    if (value.includes('/rest/v1/scans?id=in.(scan-load)')) return response(200, [{ id: 'scan-load', summary: 'Steel', items_seen: ['Steel'], pickup_lat: 29.1, pickup_lng: -82.1, bounty_status: 'claimed' }]);
    if (value.includes('/rest/v1/scans?id=in.(scan-open,scan-stale)')) return response(200, [
      { id: 'scan-open', items_seen: ['Copper'], pickup_lat: 29.2, pickup_lng: -82.2, pickup_photo_url: 'resident/collection/item/evidence.jpg', bounty_status: 'open' },
      { id: 'scan-stale', items_seen: ['Aluminum'], pickup_lat: 29.3, pickup_lng: -82.3, bounty_status: 'claimed' },
    ]);
    if (value.includes('/scan_offer_estimates_private?scan_id=in.(scan-load)')) return response(200, [{ scan_id: 'scan-load', driver_offer_usd: 2 }]);
    if (value.includes('/scan_offer_estimates_private?scan_id=in.(scan-open,scan-stale)')) return response(200, [
      { scan_id: 'scan-open', driver_offer_usd: 1.2 }, { scan_id: 'scan-stale', driver_offer_usd: 0.8 },
    ]);
    if (value.includes('/object/sign/collection-evidence/')) return response(200, { signedURL: '/object/sign/collection-evidence/token' });
    throw new Error(`Unexpected fetch ${value}`);
  };
  const res = createRes();
  await freshHandler()({ method: 'GET', query: { resource: 'map' }, headers: { authorization: 'Bearer driver-token' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.bounties.length, 1);
  assert.equal(res.body.bounties[0].jobId, 9);
  assert.equal(res.body.verifiedPickups.count, 1);
  assert.equal(res.body.verifiedPickups.estimatedDriverOfferUsd, 2);
  assert.equal(res.body.activeLoads.count, 1);
  assert.equal(res.body.activeLoads.loads[0].items[0].material_snapshot.materials[0], 'steel');
  assert.equal('activeLoad' in res.body, false);
  assert.equal(res.body.bounties[0].estimatedDriverOfferUsd, 1.2);
  assert.equal('estimatedRecoverableUsd' in res.body.bounties[0], false);
  assert.equal('residentOfferUsd' in res.body.bounties[0], false);
  assert.equal('watchtowerShareUsd' in res.body.bounties[0], false);
  assert.equal('est_high' in res.body.verifiedPickups.pickups[0].scan, false);
  assert.equal(calls[0].options.headers.apikey, 'anon-key');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer driver-token');
  assert.equal(calls[1].options.headers.apikey, 'sb_secret_test-only');
  assert.equal(calls[1].options.headers.Authorization, undefined);
  assert.ok(calls.some((call) => call.url.includes('/object/sign/collection-evidence/')));
  assert.ok(calls.some((call) => call.url.includes('/driver_active_loads?driver_user_id=eq.driver-1')
    && call.url.includes('status=in.(ACTIVE,INTAKE_RECEIVED)')));
});

test('Driver verification uploads immutable evidence and invokes the server-only atomic RPC', async (context) => {
  driverFixture(context);
  const [evidenceId, resident, collection, scan, item, capture, analysis, driver, operator, detailId] = Array.from({ length: 10 }, () => randomUUID());
  const jpeg = require('jpeg-js');
  const picture = kind => {const width=128,height=128,data=Buffer.alloc(width*height*4);for(let y=0;y<height;y++)for(let x=0;x<width;x++){const i=(y*width+x)*4;const v=[x<64,y<64,x<y,(Math.floor(x/16)+Math.floor(y/16))%2===0][kind]?20:230;data[i]=data[i+1]=data[i+2]=v;data[i+3]=255;}return Buffer.from(jpeg.encode({width,height,data},90).data);};
  const [original, staged, pickup, detailPhoto] = [0,1,2,3].map(picture);
  const hash = (value) => createHash('sha256').update(value).digest('hex');
  const prefix = resident + '/' + collection + '/';
  const calls = [];
  let verified = false;
  let pilot = {status:"active",payment_mode:"nonpayable",designated_driver_user_id:driver,expires_at:"2099-01-01T00:00:00Z"};
  let receipts = [];
  global.fetch = async (url, options = {}) => {
    const value = String(url); calls.push({ url: value, options });
    if (value.includes('/auth/v1/user')) return response(200, { id: options.headers.Authorization === 'Bearer operator-token' ? operator : driver });
    if (value.includes('/drivers?')) return response(200, [{ user_id: driver }]);
    if (value.includes('/operators?')) return response(200, value.includes(operator) ? [{ id: operator }] : []);
    if (value.includes('/pilot_authorizations?')) return response(200,pilot?[pilot]:[]);
    if (value.includes('/jobs?id=eq.99')) return response(200, []);
    if (value.includes('/jobs?id=eq.22')) return response(200, [{
      id: 22, scan_id: scan, driver_id: driver, status: verified ? 'PICKUP_VERIFIED' : 'ARRIVED',
    }]);
    if (value.includes('/scan_collections?staged_scan_id=eq.' + scan)) return response(200, [{
      id: collection, resident_user_id: resident, item_count: 1, final_staging_photo_path: prefix + 'staging/final.jpg',
    }]);
    if (value.includes('/scan_collection_items?collection_id=eq.' + collection)) return response(200, [{
      id: item, summary: 'Copper pipe', client_item_id: capture, analysis_id: analysis,
      evidence_object_path: prefix + 'original.jpg', evidence_status: 'attached',
    }]);
    if (value.includes('/scan_capture_analyses?resident_user_id=eq.' + resident)) return response(200, [{
      capture_id: capture, analysis: { analysisId: analysis, residentUserId: resident,
        collectionId: collection, captureId: capture, imageSha256: hash(original) },
    }]);
    if (value.includes('/storage/v1/object/sign/collection-evidence/')) {
      return response(200, { signedURL: '/object/sign/fixture/' + (value.endsWith('final.jpg') ? 'staged.jpg' : 'original.jpg') });
    }
    if (value.endsWith('/object/sign/fixture/staged.jpg')) return new Response(staged);
    if (value.endsWith('/object/sign/fixture/original.jpg')) return new Response(original);
    if (value.includes('/object/sign/driver-pickup-evidence/')) {
      return response(200, { signedURL: '/object/sign/fixture/pickup.jpg' });
    }
    if (value.includes('api.anthropic.com')) {
      const content = JSON.parse(options.body).messages[0].content;
      assert.deepEqual(content.filter((part) => part.type === 'image').map((part) => part.source.data),
        [staged,original,pickup,detailPhoto].map((photo) => photo.toString('base64')));
      return response(200, { content: [{ type: 'text', text: JSON.stringify({
        items: [{ assetId: item, photoIds: [evidenceId,detailId], outcome: 'matched', confidence: 0.98,
          apparentQuantity: 1, distinguishable: true, materialConsistency: 'consistent' }],
        allVisibleMaterialsAccountedFor: true, findings: [],
      }) }] });
    }
    if (value.includes('/object/driver-pickup-evidence/')) return response(200, {});
    if (value.endsWith('/rest/v1/rpc/job_verify_pickup_multi')) {
      verified=true; receipts=JSON.parse(options.body).p_captures.map(f=>({id:f.capture_id,sha256_hex:f.sha256_hex,capture_angle:f.capture_angle,object_path:f.object_path}));
      return response(200,{job_id:22,job_status:'PICKUP_VERIFIED'});
    }
    if (value.includes('/job_pickup_evidence?job_id=eq.22')) return response(200,receipts);
    if (value.includes('/jobs?driver_id=eq.' + driver)) return response(200, [{ id: 22, scan_id: scan, status: 'PICKUP_VERIFIED' }]);
    if (value.includes('/rest/v1/scans?id=in.(' + scan + ')')) return response(200, [{ id: scan, bounty_status: 'claimed' }]);
    if (value.includes('/scan_offer_estimates_private?scan_id=in.(' + scan + ')')) return response(200, [{ scan_id: scan, driver_offer_usd: 3 }]);
    throw new Error(`Unexpected fetch ${value}`);
  };
  const handler = freshHandler();
  const headers = { authorization: 'Bearer driver-token' };
  const denied = createRes();
  await handler({ method: 'GET', query: { resource: 'evidence', jobId: '99' }, headers }, denied);
  assert.equal(denied.statusCode, 404);
  assert.ok(!calls.some(({ url }) => url.includes('/scan_collections')));
  const detail = createRes();
  await handler({ method: 'GET', query: { resource: 'evidence', jobId: '22' }, headers }, detail);
  assert.equal(detail.statusCode, 200);
  assert.equal(detail.body.collectionId, collection);
  assert.equal(detail.body.items[0].assetId, item);
  assert.equal(detail.body.ready, true);
  assert.equal(Object.hasOwn(detail.body.items[0], 'estimatedGrossHigh'), false);

  const frame=(id,angle,bytes)=>({captureId:id,captureAngle:angle,objectPath:driver+'/22/'+id+'/image.jpg',sha256:hash(bytes),latitude:29.1,longitude:-82.1,gpsAccuracyM:8,imageBase64:bytes.toString('base64')});
  const body={jobId:22,pickupEvidence:[frame(evidenceId,'wide',pickup),frame(detailId,'detail',detailPhoto)]};
  const savedPilot=pilot;
  for(const invalid of [null,{...savedPilot,expires_at:'2000-01-01T00:00:00Z'},{...savedPilot,designated_driver_user_id:operator}]){
    pilot=invalid;const deniedPilot=createRes();await handler({method:'POST',query:{resource:'verify'},headers,body},deniedPilot);assert.equal(deniedPilot.statusCode,403);
  }
  pilot=savedPilot;
  const copied=createRes();await handler({method:'POST',query:{resource:'verify'},headers,body:{...body,pickupEvidence:[frame(evidenceId,'wide',original),body.pickupEvidence[1]]}},copied);assert.equal(copied.statusCode,422);assert.ok(!calls.some(({url})=>url.includes('api.anthropic.com')));
  const res=createRes();await handler({method:'POST',query:{resource:'verify'},headers,body},res);assert.equal(res.statusCode,200,JSON.stringify(res.body));assert.equal(res.body.job.job_status,'PICKUP_VERIFIED');
  const completion = createRes();
  await handler({ method: 'POST', query: { resource: 'complete' }, headers, body }, completion);
  assert.equal(completion.statusCode, 405);
  assert.deepEqual(calls.filter(({ url }) => url.includes('/rest/v1/rpc/')).map(({ url }) => new URL(url).pathname), [
    '/rest/v1/rpc/job_verify_pickup_multi',
  ]);
  const uploads=calls.filter(call=>call.url.includes('/object/driver-pickup-evidence/'));assert.equal(uploads.length,2);assert.ok(uploads.every(u=>u.options.headers['x-upsert']==='false'));
  const rpc=calls.find(call=>call.url.endsWith('/rest/v1/rpc/job_verify_pickup_multi'));const rpcBody=JSON.parse(rpc.options.body);assert.equal(rpcBody.p_driver_user_id,driver);assert.equal(rpcBody.p_captures.length,2);assert.equal(rpcBody.p_ai_verification.report.items[0].assetId,item);assert.equal(rpcBody.p_ai_verification.visually_distinct,true);
  const replay=createRes();await handler({method:'POST',query:{resource:'verify'},headers,body},replay);assert.equal(replay.statusCode,200);assert.equal(calls.filter(({url})=>url.endsWith('/rest/v1/rpc/job_verify_pickup_multi')).length,1);
  const operatorHandler = require('../api/marketplace');
  const query = { resource: 'recovery' };
  const action = { action: 'job_evidence', jobId: 22 };
  const forbidden = createRes();
  await operatorHandler({ method: 'POST', query, headers, body: action }, forbidden);
  assert.equal(forbidden.statusCode, 403);
  const custody = createRes();
  await operatorHandler({ method: 'POST', query, headers: { authorization: 'Bearer operator-token' }, body: action }, custody);
  assert.equal(custody.statusCode, 200);
  assert.equal(custody.body.scanId, scan);
  assert.equal(custody.body.collection.collectionId, collection);
  assert.equal(custody.body.collection.items[0].assetId, item);
  assert.equal(custody.body.pickup.id, evidenceId);
  assert.match(custody.body.pickup.photo, /pickup\.jpg$/);
});
