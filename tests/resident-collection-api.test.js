const test=require('node:test'); const assert=require('node:assert/strict'); const crypto=require('node:crypto');

function response(){return {headers:{},statusCode:200,setHeader(k,v){this.headers[k]=v;},status(n){this.statusCode=n;return this;},json(v){this.body=v;return this;},send(v){this.body=v;return this;},end(){return this;}};}
function fresh(path){for(const dependency of new Set([path,'../api/resident','../server/resident']))delete require.cache[require.resolve(dependency)];return require(path);}
function residentRequest(overrides={}){return {query:{resource:'collection'},...overrides};}
function analysisToken(payload){return require('../server/resident').signAnalysis(payload);}
function captureInput(residentUserId, captureId) {
  const collectionId = crypto.randomUUID();
  const captureProof = analysisToken({
    kind: 'resident_camera_v1', residentUserId, collectionId, captureId, view: 'primary',
    parentId: null, challengeId: crypto.randomUUID(), expiresAt: Date.now() + 60000,
  });
  const imageBase64 = Buffer.from('ffd8ffe0' + '00'.repeat(32) + 'ffd9', 'hex').toString('base64');
  return { captureId, collectionId, captureProof, imageBase64, mediaType: 'image/jpeg' };
}

function cameraReceipt(collectionId) {
  return { kind: 'resident_asset_analysis_v1', captureProtocol: 'resident_camera_v1', collectionId,
    identification: { recoverableObject: true, evidenceOrigin: 'camera_scene', acquisition: { inventoryAllowed: true } } };
}

test.beforeEach(()=>{
  process.env.SUPABASE_URL='https://mxfpeayghriqoctjzqlz.supabase.co';
  process.env.SUPABASE_ANON_KEY='anon';
  process.env.SUPABASE_SERVICE_ROLE_KEY='service';
  delete process.env.SUPABASE_PUBLISHABLE_KEY;
  delete process.env.SUPABASE_SECRET_KEY;
  process.env.SUPABASE_EXPECTED_PROJECT_REF='mxfpeayghriqoctjzqlz';
  delete process.env.VERCEL_ENV;
  process.env.VERCEL='';
});

test('Supabase configuration fails closed and browser config exposes only public values',async()=>{
  const {getSupabaseConfig}=require('../server/supabase-config');
  assert.throws(()=>getSupabaseConfig({}),/Pilot requires the exact staging Supabase project/);
  const res=response();
  await fresh('../api/resident')({method:'GET',query:{resource:'config'},headers:{}},res);
  assert.deepEqual(Object.keys(res.body).sort(),['SUPABASE_ANON_KEY','SUPABASE_URL']);
  assert.equal(JSON.stringify(res.body).includes('service'),false);
});

test('Browser configuration does not require the server-only service key',async()=>{
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  const res=response();
  await fresh('../api/resident')({method:'GET',query:{resource:'config'},headers:{}},res);
  assert.equal(res.statusCode,200);
  assert.deepEqual(Object.keys(res.body).sort(),['SUPABASE_ANON_KEY','SUPABASE_URL']);
});

test('Browser script configuration exposes only public values and disables caching',async()=>{
  const res=response();
  await fresh('../api/resident')({method:'GET',query:{resource:'config',format:'script'},headers:{}},res);
  assert.equal(res.statusCode,200);
  assert.equal(res.headers['Content-Type'],'application/javascript; charset=utf-8');
  assert.equal(res.headers['Cache-Control'],'no-store');
  assert.equal(res.headers['X-Content-Type-Options'],'nosniff');
  assert.match(res.body,/^window\.WatchtowerRuntimeConfig=Object\.freeze\(/);
  assert.equal(res.body.includes('service'),false);
});

test('Vercel Preview requires an explicit matching Supabase project ref',()=>{
  const {getBrowserSupabaseConfig}=require('../server/supabase-config');
  const stagingProject='mxfpeayghriqoctjzqlz';
  const preview={
    VERCEL_ENV:'preview',
    SUPABASE_URL:`https://${stagingProject}.supabase.co`,
    SUPABASE_ANON_KEY:'sb_publishable_test',
  };
  assert.throws(()=>getBrowserSupabaseConfig(preview),/Pilot requires the exact staging Supabase project/);
  assert.throws(()=>getBrowserSupabaseConfig({...preview,SUPABASE_EXPECTED_PROJECT_REF:'productionref'}),/Pilot requires the exact staging Supabase project/);
  assert.equal(
    getBrowserSupabaseConfig({...preview,SUPABASE_EXPECTED_PROJECT_REF:stagingProject}).SUPABASE_URL,
    preview.SUPABASE_URL
  );
  assert.throws(()=>getBrowserSupabaseConfig({
    ...preview,
    SUPABASE_URL:'https://productionref.supabase.co',
    SUPABASE_EXPECTED_PROJECT_REF:'productionref',
  }),/Pilot requires the exact staging Supabase project/);
  assert.throws(()=>getBrowserSupabaseConfig({
    ...preview,
    VERCEL_ENV:'production',
    SUPABASE_EXPECTED_PROJECT_REF:stagingProject,
  }),/Pilot requires the exact staging Supabase project/);
});

test('Browser configuration returns a visible JSON error instead of crashing the function',async()=>{
  delete process.env.SUPABASE_URL;
  const res=response();
  await fresh('../api/resident')({method:'GET',query:{resource:'config'},headers:{}},res);
  assert.equal(res.statusCode,500);
  assert.equal(res.body.error.code,'server_configuration');
  assert.match(res.body.error.message,/configuration is unavailable/i);
});

test('hosted environments fail closed on missing identity, invalid origins and misplaced keys',()=>{
  const {getBrowserSupabaseConfig,getSupabaseConfig}=require('../server/supabase-config');
  const valid={
    VERCEL:'1',
    VERCEL_ENV:'preview',
    SUPABASE_URL:'https://mxfpeayghriqoctjzqlz.supabase.co',
    SUPABASE_EXPECTED_PROJECT_REF:'mxfpeayghriqoctjzqlz',
    SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test',
    SUPABASE_SECRET_KEY:'sb_secret_test',
  };
  assert.equal(getSupabaseConfig(valid).SUPABASE_URL,valid.SUPABASE_URL);
  assert.throws(()=>getSupabaseConfig({...valid,VERCEL_ENV:'production'}),/Pilot requires the exact staging Supabase project/);
  assert.throws(()=>getSupabaseConfig({...valid,VERCEL_ENV:'production',SUPABASE_URL:'https://productionref.supabase.co',SUPABASE_EXPECTED_PROJECT_REF:'productionref'}),/Pilot requires the exact staging Supabase project/);
  assert.throws(()=>getSupabaseConfig({...valid,VERCEL_ENV:''}),/recognized Vercel environment/);
  assert.throws(()=>getSupabaseConfig({...valid,SUPABASE_EXPECTED_PROJECT_REF:''}),/Pilot requires the exact staging Supabase project/);
  assert.throws(()=>getSupabaseConfig({...valid,SUPABASE_EXPECTED_PROJECT_REF:'other'}),/Pilot requires the exact staging Supabase project/);
  for(const SUPABASE_URL of ['http://mxfpeayghriqoctjzqlz.supabase.co','https://mxfpeayghriqoctjzqlz.supabase.co:9999','https://mxfpeayghriqoctjzqlz.supabase.co/path','https://mxfpeayghriqoctjzqlz.supabase.co.invalid']) {
    assert.throws(()=>getBrowserSupabaseConfig({...valid,SUPABASE_URL}),/Pilot requires the exact staging Supabase project/);
  }
  assert.throws(()=>getBrowserSupabaseConfig({...valid,SUPABASE_PUBLISHABLE_KEY:'sb_secret_test'}),/key type/);
  assert.throws(()=>getSupabaseConfig({...valid,SUPABASE_SECRET_KEY:'sb_publishable_test'}),/key type/);
  const legacy = (role,ref) => 'header.'+Buffer.from(JSON.stringify({role,ref})).toString('base64url')+'.signature';
  assert.throws(()=>getBrowserSupabaseConfig({...valid,SUPABASE_PUBLISHABLE_KEY:legacy('anon','other')}),/role or project/);
  assert.throws(()=>getBrowserSupabaseConfig({...valid,SUPABASE_PUBLISHABLE_KEY:legacy('service_role','mxfpeayghriqoctjzqlz')}),/role or project/);
  assert.doesNotThrow(()=>getBrowserSupabaseConfig({...valid,SUPABASE_PUBLISHABLE_KEY:legacy('anon','mxfpeayghriqoctjzqlz')}));
});

test('Supabase publishable and secret key names are supported without exposing the secret',()=>{
  delete process.env.SUPABASE_ANON_KEY;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_PUBLISHABLE_KEY='sb_publishable_test';
  process.env.SUPABASE_SECRET_KEY='sb_secret_test';
  const {getBrowserSupabaseConfig,getSupabaseConfig}=require('../server/supabase-config');
  assert.equal(getBrowserSupabaseConfig().SUPABASE_ANON_KEY,'sb_publishable_test');
  assert.equal(getSupabaseConfig().SUPABASE_SERVICE_ROLE_KEY,'sb_secret_test');
});

test('Modern Supabase keys take precedence over stale legacy keys',()=>{
  process.env.SUPABASE_ANON_KEY='stale-anon';
  process.env.SUPABASE_PUBLISHABLE_KEY='sb_publishable_current';
  process.env.SUPABASE_SERVICE_ROLE_KEY='stale-service';
  process.env.SUPABASE_SECRET_KEY='sb_secret_current';
  const {getBrowserSupabaseConfig,getSupabaseConfig}=require('../server/supabase-config');
  assert.equal(getBrowserSupabaseConfig().SUPABASE_ANON_KEY,'sb_publishable_current');
  assert.equal(getSupabaseConfig().SUPABASE_SERVICE_ROLE_KEY,'sb_secret_current');
});

test('Modern Supabase secret keys are sent only as API keys, never as bearer JWTs',async()=>{
  process.env.SUPABASE_SERVICE_ROLE_KEY='sb_secret_test';
  let headers;
  global.fetch=async(_url,options)=>{headers=options.headers;return {ok:true,json:async()=>({ok:true})};};
  const result=await fresh('../server/resident').serviceRpc('test_operation');
  assert.deepEqual(result,{ok:true});
  assert.equal(headers.apikey,'sb_secret_test');
  assert.equal('Authorization' in headers,false);
});

test('analysis returns a signed advisory result with only a read-only approved valuation lookup and no WTWR calculation',async()=>{
  process.env.ANTHROPIC_API_KEY='test';process.env.ANALYSIS_SIGNING_SECRET='secret';
  const residentUserId=crypto.randomUUID(),captureId=crypto.randomUUID();const calls=[];
  global.fetch=async(url,options={})=>{
    calls.push({url:String(url),options});
    if(String(url).includes('/auth/v1/user'))return {ok:true,json:async()=>({id:residentUserId})};
    if(String(url).includes('/rpc/resident_capture_analysis_begin'))return {ok:true,json:async()=>({status:'ANALYZING',processAnalysis:true})};
    if(String(url).includes('api.anthropic.com'))return {ok:true,json:async()=>({content:[{type:'text',text:JSON.stringify(({ recoverable_object: true, evidence_origin: 'camera_scene', acquisition_category: 'raw_metal', object_name: 'Copper wire', primary_material: 'Copper wire', secondary_materials: [], assembly_state: 'loose_material', recovery_pathway: 'material_recycling', confidence: 0.91 }))}]})};
    if(String(url).includes('/rpc/resident_capture_analysis_complete')){
      const body=JSON.parse(options.body);return {ok:true,json:async()=>({status:'ANALYZED',analysis:body.p_analysis})};
    }
    if(String(url).endsWith('/rpc/resident_capture_approved_valuation'))return {ok:true,json:async()=>null};
    throw new Error(`Unexpected fetch: ${url}`);
  };
  const res=response();await fresh('../api/scan')({method:'POST',headers:{authorization:'Bearer user'},body:captureInput(residentUserId, captureId)},res);
  assert.equal(res.statusCode,200);assert.ok(res.body.analysis_id);assert.match(res.body.analysis_token,/\./);assert.equal('estimated_wtwr' in res.body,false);
  assert.equal(calls.filter(call=>call.url.includes('api.anthropic.com')).length,1);
  const lookups=calls.filter(call=>call.url.includes('/rpc/'));assert.equal(lookups.length,1);assert.ok(lookups[0].url.endsWith('/rpc/resident_capture_approved_valuation'));assert.equal(res.body.resident_offer,null);assert.equal(res.body.can_add,false);assert.equal(res.body.can_add_unvalued,true);assert.equal(JSON.parse(lookups[0].options.body).p_resident_user_id,residentUserId);assert.equal(JSON.parse(lookups[0].options.body).p_capture_id,captureId);
});

test('analysis is returned from the provider without claiming a durable retry cache',async()=>{
  process.env.ANTHROPIC_API_KEY='test';process.env.ANALYSIS_SIGNING_SECRET='secret';
  const residentUserId=crypto.randomUUID(),captureId=crypto.randomUUID();let modelCalls=0;
  global.fetch=async(url)=>{
    if(String(url).includes('/auth/v1/user'))return {ok:true,json:async()=>({id:residentUserId})};
    if(String(url).includes('api.anthropic.com')){modelCalls++;return {ok:true,json:async()=>({content:[{type:'text',text:JSON.stringify(({ recoverable_object: true, evidence_origin: 'camera_scene', acquisition_category: 'raw_metal', object_name: 'Copper wire', primary_material: 'Copper wire', secondary_materials: [], assembly_state: 'loose_material', recovery_pathway: 'material_recycling', confidence: 0.91 }))}]})};}
    throw new Error(`Unexpected fetch: ${url}`);
  };
  const res=response();await fresh('../api/scan')({method:'POST',headers:{authorization:'Bearer user'},body:captureInput(residentUserId, captureId)},res);
  assert.equal(res.statusCode,200);assert.equal(res.body.summary,'Copper wire');assert.equal(modelCalls,1);
});

test('analysis requires Resident authentication before capture registration',async()=>{
  process.env.ANTHROPIC_API_KEY='test';process.env.ANALYSIS_SIGNING_SECRET='secret';let fetchCalled=false;
  global.fetch=async()=>{fetchCalled=true;throw new Error('Unexpected fetch.');};
  const res=response();await fresh('../api/scan')({method:'POST',headers:{},body:{captureId:crypto.randomUUID(),imageBase64:'abc'}},res);
  assert.equal(res.statusCode,401);assert.equal(res.body.error.code,'unauthorized');assert.equal(fetchCalled,false);
});

test('invalid analysis token is rejected before a collection RPC',async()=>{
  process.env.SUPABASE_ANON_KEY='anon';process.env.ANALYSIS_SIGNING_SECRET='secret';
  let rpcCalled=false;global.fetch=async url=>{if(url.includes('/auth/v1/user'))return {ok:true,json:async()=>({id:'u'})};rpcCalled=true;return {ok:false,json:async()=>({})};};
  const res=response();await fresh('../api/resident')(residentRequest({method:'POST',headers:{authorization:'Bearer user'},body:{action:'add_item',acceptOffer:true,collectionId:crypto.randomUUID(),expectedVersion:0,clientItemId:crypto.randomUUID(),analysisToken:'bad',imageBase64:'abc'}}),res);
  assert.equal(res.statusCode,422);assert.equal(rpcCalled,false);
});

test('signed analysis cannot be attached to a different capture',async()=>{
  process.env.ANALYSIS_SIGNING_SECRET='secret';
  const analysisId=crypto.randomUUID(),captureId=crypto.randomUUID(),clientItemId=crypto.randomUUID();
  const payload={captureId,analysisId,model:'test-model',issuedAt:Date.now(),expiresAt:Date.now()+60000,summary:'Wire',itemsSeen:['Copper'],containsRecyclableMaterial:true,estimatedValueLow:1,estimatedValueHigh:2};
  const token=analysisToken(payload);
  let operationCalled=false;global.fetch=async url=>{if(String(url).includes('/auth/v1/user'))return {ok:true,json:async()=>({id:crypto.randomUUID()})};operationCalled=true;throw new Error('Unexpected operation.');};
  const res=response();await fresh('../api/resident')(residentRequest({method:'POST',headers:{authorization:'Bearer user'},body:{action:'add_item',acceptOffer:true,collectionId:crypto.randomUUID(),expectedVersion:0,clientItemId,analysisToken:token,imageBase64:'YWJj'}}),res);
  assert.equal(res.statusCode,422);assert.equal(res.body.error.message,'Analysis does not match this capture.');assert.equal(operationCalled,false);
});

test('unvalued inventory binds both photographs and ignores browser prices', async () => {
  process.env.ANALYSIS_SIGNING_SECRET = 'secret';
  const userId = crypto.randomUUID();
  const collectionId = crypto.randomUUID();
  const captureId = crypto.randomUUID();
  const analysisId = crypto.randomUUID();
  const hash = (photo) => crypto.createHash('sha256').update(photo).digest('hex');
  const evidence = `${userId}/${collectionId}/${captureId}/${analysisId}`;
  const receipt = analysisToken({
    ...cameraReceipt(collectionId),
    captureId, analysisId, residentUserId: userId, imageSha256: hash('primary'), additionalImageSha256: hash('second'),
    mediaType: 'image/jpeg', expiresAt: Date.now() + 60000, summary: 'Screwdriver', itemsSeen: [],
    valuationStatus: 'unavailable',
  });
  const writes = [];
  let migrationReady = false;
  global.fetch = async (url, options = {}) => {
    const path = new URL(url).pathname;
    if (path.endsWith('/auth/v1/user')) return Response.json({ id: userId });
    if (path.endsWith('/resident_collection_prepare_asset')) return migrationReady
      ? Response.json({ alreadySaved: false })
      : Response.json({ code: 'PGRST202' }, { status: 404 });
    if (path.includes('/storage/v1/object/sign/')) return Response.json({}, { status: 404 });
    if (path.startsWith('/storage/v1/object/')) {
      writes.push(path);
      return Response.json({});
    }
    assert.match(path, /\/resident_collection_commit_item_release$/);
    const analysis = JSON.parse(options.body).p_analysis;
    assert.equal(analysis.estimatedValueHigh, undefined);
    assert.equal(analysis.additionalImageSha256, hash('second'));
    return Response.json({ collectionId, status: 'READY_TO_STAGE', version: 1, itemCount: 1,
      estimatedResidentDollars: null, items: [{ evidenceObjectPath: `${evidence}.jpg`, additionalEvidenceObjectPath: `${evidence}-additional.jpg` }] });
  };
  const submit = async (additionalPhoto) => {
    const res = response();
    await fresh('../api/resident')(residentRequest({
      method: 'POST', headers: { authorization: 'Bearer resident-token' }, body: {
        action: 'add_item', collectionId, expectedVersion: 0, clientItemId: captureId, confirmAsset: true,
        analysisToken: receipt, imageBase64: Buffer.from('primary').toString('base64'),
        additionalImageBase64: Buffer.from(additionalPhoto).toString('base64'), estimatedValueHigh: 900,
      },
    }), res);
    return res;
  };
  assert.equal((await submit('changed')).body.error.code, 'analysis_evidence_mismatch');
  assert.equal((await submit('second')).body.error.code, 'asset_recording_unavailable');
  assert.deepEqual(writes, []);
  migrationReady = true;
  const saved = await submit('second');
  assert.equal(saved.statusCode, 200);
  assert.equal(saved.body.estimatedResidentDollars, null);
  assert.equal(saved.body.meetsMinimumOffer, false);
  assert.deepEqual(writes, [`/storage/v1/object/collection-evidence/${evidence}.jpg`, `/storage/v1/object/collection-evidence/${evidence}-additional.jpg`]);
});

test('Resident API rejects missing authentication with normalized error',async()=>{
  process.env.SUPABASE_ANON_KEY='anon';const res=response();await fresh('../api/resident')(residentRequest({method:'GET',headers:{}}),res);
  assert.equal(res.statusCode,401);assert.equal(res.body.error.code,'unauthorized');
});

test('Resident API reports an invalid server API key as configuration failure',async()=>{
  global.fetch=async url=>{
    assert.match(String(url),/\/auth\/v1\/user$/);
    return {ok:false,json:async()=>({code:'UNAUTHORIZED_INVALID_API_KEY',message:'Invalid API key'})};
  };
  const res=response();
  await fresh('../api/resident')(residentRequest({method:'GET',headers:{authorization:'Bearer valid-user-token'}}),res);
  assert.equal(res.statusCode,500);
  assert.equal(res.body.error.code,'server_configuration');
  assert.match(res.body.error.message,/authentication service is unavailable/i);
});

test('Collection initialization rejects a null RPC contract instead of returning success',async()=>{
  global.fetch=async url=>{
    if(String(url).includes('/auth/v1/user'))return {ok:true,json:async()=>({id:crypto.randomUUID()})};
    if(String(url).includes('/rpc/resident_collection_open_release'))return {ok:true,json:async()=>null};
    throw new Error(`Unexpected fetch: ${url}`);
  };
  const res=response();
  await fresh('../api/resident')(residentRequest({method:'GET',headers:{authorization:'Bearer resident-token'}}),res);
  assert.equal(res.statusCode,502);
  assert.equal(res.body.error.code,'invalid_collection_contract');
});

test('collection projections preserve only supported asset lifecycle states', async () => {
  const collectionId = crypto.randomUUID();
  let invalidItem = { id: crypto.randomUUID(), lifecycleStatus: 'CUSTODY_COMPLETED' };
  global.fetch = async (url) => {
    if (String(url).includes('/auth/v1/user')) return { ok: true, json: async () => ({ id: crypto.randomUUID() }) };
    if (String(url).includes('/rpc/resident_collection_release_projection')) return {
      ok: true,
      json: async () => ({
        collectionId, status: 'READY_TO_STAGE', version: 1, itemCount: 1,
        estimatedResidentDollars: 42, meetsMinimumOffer: true,
        items: [{ id: crypto.randomUUID(), lifecycleStatus: 'STAGING_ELIGIBLE', valuationStatus: 'approved', estimatedResidentDollars: 42 }],
      }),
    };
    throw new Error(`Unexpected fetch: ${url}`);
  };
  const res = response();
  await fresh('../api/resident')({
    method: 'GET', query: { resource: 'collection', collectionId }, headers: { authorization: 'Bearer resident-token' },
  }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.items[0].lifecycleStatus, 'STAGING_ELIGIBLE');

  global.fetch = async (url) => {
    if (String(url).includes('/auth/v1/user')) return { ok: true, json: async () => ({ id: crypto.randomUUID() }) };
    if (String(url).includes('/rpc/resident_collection_release_projection')) return {
      ok: true,
      json: async () => ({
        collectionId, status: 'READY_TO_STAGE', version: 1, itemCount: 1,
        estimatedResidentDollars: 42, meetsMinimumOffer: true,
        items: [invalidItem],
      }),
    };
    throw new Error(`Unexpected fetch: ${url}`);
  };
  for (const item of [invalidItem, null]) {
    invalidItem = item;
    const invalid = response();
    await fresh('../api/resident')({
      method: 'GET', query: { resource: 'collection', collectionId }, headers: { authorization: 'Bearer resident-token' },
    }, invalid);
    assert.equal(invalid.statusCode, 502);
    assert.equal(invalid.body.error.code, 'invalid_collection_contract');
  }
});

test('First collection initialization retries one concurrent unique conflict',async()=>{
  const collectionId=crypto.randomUUID();let attempts=0;
  const projection={collectionId,status:'open',version:0,itemCount:0,estimatedResidentDollars:0,items:[]};
  global.fetch=async url=>{
    if(String(url).includes('/auth/v1/user'))return {ok:true,json:async()=>({id:crypto.randomUUID()})};
    if(String(url).includes('/rpc/resident_collection_open_release')){
      attempts++;
      if(attempts===1)return {ok:false,json:async()=>({code:'23505',message:'duplicate open collection'})};
      return {ok:true,json:async()=>projection};
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };
  const res=response();
  await fresh('../api/resident')(residentRequest({method:'GET',headers:{authorization:'Bearer resident-token'}}),res);
  assert.equal(res.statusCode,200);
  assert.equal(res.body.collectionId,collectionId);
  assert.equal(attempts,2);
});

test('Add Item binds signed analysis to Resident and bytes before committing evidence and value',async()=>{
  process.env.SUPABASE_ANON_KEY='anon';process.env.SUPABASE_SERVICE_ROLE_KEY='service';process.env.ANALYSIS_SIGNING_SECRET='secret';
  const userId=crypto.randomUUID(),collectionId=crypto.randomUUID(),itemId=crypto.randomUUID(),analysisId=crypto.randomUUID();
  const approvalId = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + 60000).toISOString();
  const record = {
    id: approvalId, approved_by: 'operator', expires_at: expiresAt,
    buyer_rate: { rateId: 'verified', buyerId: 'fixture', buyerName: 'Fixture buyer', materialId: 'copper_wire',
      sourceType: 'confirmed_buyer_quote', tradeGrade: 'Fixture grade', evidenceReference: 'buyer quote', verifiedBy: 'operator',
      verified: true, active: true, currency: 'USD', unit: 'lb', pricePerLb: 2, minWeightLb: 0, maxWeightLb: 50,
      effectiveAt: new Date(Date.now() - 60000).toISOString(), expiresAt },
    measurement: { weightBasis: 'verified_scale', weightLb: 5, nonPayablePercent: 0, evidenceReference: 'scale receipt',
      verifiedBy: 'operator', tradeGrade: 'Fixture grade', safetyConfirmed: true, hazardDetected: false, preparationRequired: false },
    recovery_costs: { evidenceReference: 'cost worksheet', processingCostCents: 0, transportCostCents: 0,
      additionalCostCents: 0, minimumContributionCents: 1 },
  };
  const receipt = cameraReceipt(collectionId);
  const payload={...receipt, identification: {...receipt.identification, acquisitionCategory: 'raw_metal', materialCatalogIds:['copper_wire']}, approvedAcquisition: { approvalId },
    captureId:itemId,analysisId,residentUserId:userId,imageSha256:crypto.createHash('sha256').update('abc').digest('hex'),mediaType:'image/jpeg',model:'test-model',issuedAt:Date.now(),expiresAt:Date.now()+60000,summary:'Copper wire',itemsSeen:['Copper'],containsRecyclableMaterial:true,estimatedValueLow:10,estimatedValueHigh:10,valuationStatus:'approved'};
  const token=analysisToken(payload);
  const calls=[];
  let approvedRecord = record;
  const projection={collectionId,status:'READY_TO_STAGE',version:1,itemCount:1,estimatedResidentDollars:3,items:[{id:itemId,clientItemId:itemId,evidenceId:analysisId,evidenceObjectPath:`${userId}/${collectionId}/${itemId}/${analysisId}.jpg`} ]};
  global.fetch=async(url,options={})=>{
    calls.push({url:String(url),options});
    if(String(url).includes('/auth/v1/user'))return {ok:true,json:async()=>({id:userId})};
    if(String(url).endsWith('/rpc/resident_capture_approved_valuation')) {
      const binding = JSON.parse(options.body);
      assert.equal(binding.p_image_hash, payload.imageSha256);
      assert.equal(binding.p_capture_id, itemId);
      return { ok: true, json: async () => approvedRecord };
    }
    if(String(url).includes('/rpc/resident_collection_commit_item_release'))return {ok:true,json:async()=>projection};
    if(String(url).includes('/object/collection-evidence/'))return {ok:true,json:async()=>({})};
    if(String(url).includes('/object/sign/'))return {ok:false,json:async()=>({})};
    throw new Error(`Unexpected fetch: ${url}`);
  };
  const handler=fresh('../api/resident');
  const req={method:'POST',headers:{authorization:'Bearer user'},body:{action:'add_item',acceptOffer:true,collectionId,expectedVersion:0,clientItemId:itemId,analysisToken:token,imageBase64:'YWJj',estimatedValueHigh:1000}};
  const otherCollection = response();
  await fresh('../api/resident')(residentRequest({ ...req, body: { ...req.body, collectionId: crypto.randomUUID() } }), otherCollection);
  assert.equal(otherCollection.body.error.code, 'capture_proof_required');
  for(const change of [{imageBase64:'eHl6'}, {analysisToken:analysisToken({...payload,residentUserId:crypto.randomUUID()})}]){
    const rejected=response();
    await handler(residentRequest({...req,body:{...req.body,...change}}),rejected);
    assert.equal(rejected.body.error.code,'analysis_evidence_mismatch');
  }
  assert.equal(calls.every(call=>call.url.includes('/auth/v1/user')),true);
  const res=response();
  await handler(residentRequest(req),res);
  assert.equal(res.statusCode,200);
  const addCall=calls.find(call=>call.url.includes('/rpc/resident_collection_commit_item_release'));
  assert.equal(addCall.options.headers.apikey,'service');
  const rpcBody=JSON.parse(addCall.options.body);
  assert.equal(rpcBody.p_resident_user_id,userId);
  assert.equal(rpcBody.p_analysis.estimatedValueHigh,10);
  assert.ok(calls.findIndex(call=>call.url.includes('/object/collection-evidence/'))<calls.indexOf(addCall));
  approvedRecord = { ...record, revoked_at: new Date().toISOString() };
  const revoked = response();
  await handler(residentRequest(req), revoked);
  assert.equal(revoked.statusCode, 409);
  assert.equal(revoked.body.error.code, 'approved_offer_unavailable');
  assert.equal(calls.filter(call => call.url.includes('/rpc/resident_collection_commit_item_release')).length, 1);
});

test('Stage sends the original idempotency key and version directly to the atomic lock',async()=>{
  process.env.SUPABASE_ANON_KEY='anon';
  const collectionId=crypto.randomUUID(),key=crypto.randomUUID(),captureId=crypto.randomUUID();const calls=[];
  const projection={collectionId,status:'STAGED_LOCKED',version:3,scanId:crypto.randomUUID(),itemCount:1,estimatedResidentDollars:40,items:[]};
  let locked = false;
  global.fetch=async(url,options={})=>{
    calls.push({url:String(url),options});
    if(String(url).includes('/auth/v1/user'))return {ok:true,json:async()=>({id:'resident'})};
    if(String(url).endsWith('/rpc/resident_collection_release_projection'))return Response.json(
      locked ? projection : { ...projection, status: 'READY_TO_STAGE', version: 2,
        items: [{ valuationStatus: 'approved', estimatedResidentDollars: 40 }] });
    if(String(url).includes('/object/collection-evidence/'))return {ok:true,json:async()=>({})};
    if(String(url).includes('/rpc/resident_collection_lock_release')) {
      locked = true;
      return {ok:true,json:async()=>projection};
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };
  const handler=fresh('../api/resident');
  for(let attempt=0;attempt<2;attempt++){
    const res=response();
    await handler(residentRequest({method:'POST',headers:{authorization:'Bearer resident-token'},body:{action:'stage',collectionId,expectedVersion:2,idempotencyKey:key,finalStagingCaptureId:captureId,imageBase64:'YWJj',confirmStage:true}}),res);
    assert.equal(res.statusCode,200);
    assert.equal(res.body.scanId,projection.scanId);
  }
  const stageCalls=calls.filter(call=>call.url.includes('/rpc/resident_collection_lock_release'));
  assert.equal(stageCalls.length,2);
  assert.equal(calls.filter(call=>call.url.includes('/object/collection-evidence/')).length,1);
  for(const call of stageCalls)assert.deepEqual(JSON.parse(call.options.body),{p_collection_id:collectionId,p_expected_version:2,p_idempotency_key:key,p_capture_id:captureId});
});

test('Stage rejects missing confirmation before transition',async()=>{
  let operationCalled=false;global.fetch=async url=>{if(String(url).includes('/auth/v1/user'))return {ok:true,json:async()=>({id:crypto.randomUUID()})};operationCalled=true;throw new Error('Unexpected operation.');};
  const res=response();await fresh('../api/resident')(residentRequest({method:'POST',headers:{authorization:'Bearer resident-token'},body:{action:'stage',collectionId:crypto.randomUUID(),expectedVersion:1,idempotencyKey:crypto.randomUUID(),confirmStage:false}}),res);
  assert.equal(res.statusCode,422);assert.equal(operationCalled,false);
});

test('Stage preserves the database threshold rejection',async()=>{
  const collectionId=crypto.randomUUID();
  global.fetch=async url=>{
    if(String(url).includes('/auth/v1/user'))return {ok:true,json:async()=>({id:crypto.randomUUID()})};
    if(String(url).endsWith('/rpc/resident_collection_release_projection'))return Response.json(
      {collectionId,status:'READY_TO_STAGE',version:1,itemCount:1,estimatedResidentDollars:40,
        items:[{valuationStatus:'approved',estimatedResidentDollars:40}]});
    if(String(url).includes('/object/collection-evidence/'))return {ok:true,json:async()=>({})};
    if(String(url).includes('/rpc/resident_collection_lock_release'))return {ok:false,json:async()=>({code:'22023',message:'Estimated Resident offer must reach $40.00.'})};
    throw new Error(`Unexpected fetch: ${url}`);
  };
  const res=response();
  await fresh('../api/resident')(residentRequest({method:'POST',headers:{authorization:'Bearer resident-token'},body:{action:'stage',collectionId,expectedVersion:1,idempotencyKey:crypto.randomUUID(),finalStagingCaptureId:crypto.randomUUID(),imageBase64:'YWJj',confirmStage:true}}),res);
  assert.equal(res.statusCode,422);
  assert.match(res.body.error.message,/\$40\.00/);
});

test('two unvalued assets remain open even when indicative value exceeds $40', async () => {
  const collectionId = crypto.randomUUID();
  const projection = { collectionId, status: 'READY_TO_STAGE', version: 2, itemCount: 2, estimatedResidentDollars: null, items: [
    { valuationStatus: 'unavailable', identification: { indicativeValuation: { kind: 'indicative_market',
      expiresAt: new Date(Date.now() + 60_000).toISOString(), residentLowUsd: 45, residentHighUsd: 50,
      grossLowUsd: 150, grossHighUsd: 166.66, pricePerLb: 9, companyContributionLowUsd: 50 } } },
    { valuationStatus: 'unavailable' },
  ] };
  const calls = [];
  global.fetch = async (url) => {
    calls.push(String(url));
    if (String(url).endsWith('/auth/v1/user')) return Response.json({ id: 'resident' });
    if (/\/rpc\/resident_collection_(?:release_projection|open_release)$/.test(String(url))) return Response.json(projection);
    throw new Error('Staging must not upload or lock this inventory.');
  };
  const handler = fresh('../api/resident');
  const headers = { authorization: 'Bearer resident-token' };
  const get = response();
  await handler(residentRequest({ method: 'GET', headers }), get);
  assert.equal(get.body.status, 'open');
  assert.equal(get.body.stagingEligibility, 'awaiting_valuation');
  assert.equal(get.body.awaitingValuationCount, 2);
  assert.equal(get.body.approvedAssetCount, 0);
  assert.deepEqual(get.body.indicativeResidentEstimate, { lowUsd: 45, highUsd: 50, assetCount: 1 });
  assert.doesNotMatch(JSON.stringify(get.body), /grossLowUsd|grossHighUsd|pricePerLb|companyContributionLowUsd/);
  assert.equal(get.body.meetsMinimumOffer, false);
  const stage = response();
  await handler(residentRequest({ method: 'POST', headers, body: { action: 'stage', collectionId, expectedVersion: 2,
    finalStagingCaptureId: crypto.randomUUID(), idempotencyKey: crypto.randomUUID(), imageBase64: 'YWJj', confirmStage: true } }), stage);
  assert.equal(stage.statusCode, 422);
  assert.equal(calls.length, 4);
  projection.estimatedResidentDollars = 42;
  projection.items = [{ valuationStatus: 'approved', estimatedResidentDollars: 2 },
    { valuationStatus: 'historical_estimate', estimatedResidentDollars: 40 }];
  const mixed = response();
  await handler(residentRequest({ method: 'GET', headers }), mixed);
  assert.equal(mixed.body.estimatedResidentDollars, null);
  assert.equal(mixed.body.meetsMinimumOffer, false);
  assert.equal(mixed.body.historicalEstimateCount, 1);
  assert.equal(mixed.body.awaitingValuationCount, 0);

  projection.meetsMinimumOffer = true;
  projection.estimatedResidentDollars = 45;
  projection.items[0].estimatedResidentDollars = 45;
  const approved = response();
  await handler(residentRequest({ method: 'GET', headers }), approved);
  assert.equal(approved.body.historicalEstimateCount, 1);
  assert.equal(approved.body.approvedAssetCount, 1);
  assert.equal(approved.body.estimatedResidentDollars, 45);
  assert.equal(approved.body.stagingEligibility, 'eligible');
});

test('verified staging waits for every current approval even after reaching $40', async (context) => {
  const flag = 'WATCHTOWER_STAGING_VERIFICATION_ENABLED';
  const prior = process.env[flag];
  process.env[flag] = 'true';
  context.after(() => { if (prior === undefined) delete process.env[flag]; else process.env[flag] = prior; });
  const collectionId = crypto.randomUUID();
  const projection = { collectionId, status: 'READY_TO_STAGE', version: 2, itemCount: 2,
    estimatedResidentDollars: 45, meetsMinimumOffer: true, items: [
      { lifecycleStatus: 'VALUED', valuationStatus: 'approved', estimatedResidentDollars: 45 },
      { lifecycleStatus: 'SCANNED', valuationStatus: 'unavailable' },
    ] };
  const calls = [];
  global.fetch = async (url) => {
    calls.push(String(url));
    if (String(url).endsWith('/auth/v1/user')) return Response.json({ id: 'resident' });
    if (/\/rpc\/resident_collection_(?:release_projection|open_release)$/.test(String(url))) return Response.json(projection);
    throw new Error('Staging must not request verification or upload mixed inventory.');
  };
  const handler = fresh('../api/resident');
  const headers = { authorization: 'Bearer resident-token' };
  const get = response();
  await handler(residentRequest({ method: 'GET', headers }), get);
  assert.equal(get.body.meetsMinimumOffer, true);
  assert.equal(get.body.stagingEligibility, 'awaiting_valuation');
  const stage = response();
  await handler(residentRequest({ method: 'POST', headers, body: { action: 'stage', collectionId, expectedVersion: 2,
    finalStagingCaptureId: crypto.randomUUID(), idempotencyKey: crypto.randomUUID(), stageEvidence: [], confirmStage: true } }), stage);
  assert.equal(stage.statusCode, 409);
  assert.equal(stage.body.error.code, 'valuation_required');
  assert.equal(calls.length, 4);
});

test('a targeted collection refresh uses the owner-bound read and hides expired approvals', async () => {
  const collectionId = crypto.randomUUID();
  const headers = { authorization: 'Bearer resident-token' };
  const reads = [];
  global.fetch = async (url, options) => {
    if (String(url).endsWith('/auth/v1/user')) return Response.json({ id: 'resident' });
    assert.ok(String(url).endsWith('/rpc/resident_collection_release_projection'));
    assert.equal(options.headers.Authorization, 'Bearer resident-token');
    const { p_collection_id } = JSON.parse(options.body);
    reads.push(p_collection_id);
    if (p_collection_id !== collectionId) {
      return Response.json({ code: '42501', message: 'Collection not authorized.' }, { status: 403 });
    }
    return Response.json({
      collectionId, status: 'open', version: 3, itemCount: 1, estimatedResidentDollars: 42, meetsMinimumOffer: true,
      items: [{ valuationStatus: 'approved', estimatedResidentDollars: 42, evidenceObjectPath: 'owner/collection/photo.jpg',
        identification: { approvedValuationExpiresAt: '2020-01-01T00:00:00Z' } }],
    });
  };
  const handler = fresh('../api/resident');
  const request = (id) => ({ method: 'GET', query: { resource: 'collection', collectionId: id }, headers });
  const result = response();
  await handler(request(collectionId), result);
  assert.equal(result.statusCode, 200);
  assert.equal(result.body.approvedAssetCount, 0);
  assert.equal(result.body.awaitingValuationCount, 1);
  assert.equal(result.body.items[0].valuationStatus, 'unavailable');
  assert.equal(result.body.items[0].estimatedResidentDollars, null);
  assert.equal(result.body.meetsMinimumOffer, false);
  const other = crypto.randomUUID();
  const denied = response();
  await handler(request(other), denied);
  assert.equal(denied.statusCode, 403);
  const invalid = response();
  await handler(request('invalid'), invalid);
  assert.equal(invalid.statusCode, 422);
  assert.deepEqual(reads, [collectionId, other]);
});

test('A locked collection below the current minimum can be preserved while starting a new one',async()=>{
  process.env.SUPABASE_ANON_KEY='anon';
  const projection={collectionId:crypto.randomUUID(),status:'open',version:0,itemCount:0,estimatedResidentDollars:0,items:[]};
  let rpcCalled=false;
  global.fetch=async (url,options)=>{
    if(String(url).includes('/auth/v1/user'))return {ok:true,json:async()=>({id:'resident'})};
    if(String(url).includes('/rpc/resident_collection_open_release')){rpcCalled=JSON.parse(options.body).p_start_new===true;return {ok:true,json:async()=>projection};}
    throw new Error(`Unexpected fetch: ${url}`);
  };
  const res=response();
  await fresh('../api/resident')({method:'POST',query:{resource:'collection'},headers:{authorization:'Bearer resident-token'},body:{action:'new',confirmNew:true}},res);
  assert.equal(res.statusCode,200);assert.equal(res.body.collectionId,projection.collectionId);assert.equal(rpcCalled,true);
});

test('Stage does not fall back when the database rejects an invalid lifecycle transition',async()=>{
  process.env.SUPABASE_ANON_KEY='anon';
  const collectionId=crypto.randomUUID(),key=crypto.randomUUID();const calls=[];
  global.fetch=async(url,options={})=>{
    calls.push({url:String(url),options});
    if(String(url).includes('/auth/v1/user'))return {ok:true,json:async()=>({id:crypto.randomUUID()})};
    if(String(url).endsWith('/rpc/resident_collection_release_projection'))return Response.json(
      {collectionId,status:'READY_TO_STAGE',version:1,itemCount:1,estimatedResidentDollars:40,
        items:[{valuationStatus:'approved',estimatedResidentDollars:40}]});
    if(String(url).includes('/object/collection-evidence/'))return {ok:true,json:async()=>({})};
    if(String(url).includes('/rpc/resident_collection_lock_release'))return {ok:false,json:async()=>({code:'55000',message:'Collection is not ready to stage.'})};
    throw new Error(`Unexpected fetch: ${url}`);
  };
  const res=response();await fresh('../api/resident')(residentRequest({method:'POST',headers:{authorization:'Bearer resident-token'},body:{action:'stage',collectionId,expectedVersion:1,idempotencyKey:key,finalStagingCaptureId:crypto.randomUUID(),imageBase64:'YWJj',confirmStage:true}}),res);
  assert.equal(res.statusCode,409);assert.equal(res.body.error.code,'invalid_state_transition');
  assert.equal(calls.filter(call=>call.url.includes('/rpc/resident_collection_lock_release')).length,1);
});

test('Pickup awaiting Operator review never uploads or calls a publication RPC',async()=>{
  process.env.SUPABASE_ANON_KEY='anon';process.env.SUPABASE_SERVICE_ROLE_KEY='service';
  const userId=crypto.randomUUID(),collectionId=crypto.randomUUID(),captureId=crypto.randomUUID(),key=crypto.randomUUID();
  const calls=[];
  global.fetch=async(url,options={})=>{
    calls.push({url:String(url),options});
    if(String(url).includes('/auth/v1/user'))return {ok:true,json:async()=>({id:userId})};
    if(String(url).includes('/rpc/resident_collection_pickup_status'))return {ok:true,json:async()=>({collectionId,routingAction:'OPERATOR_REVIEW',pickupRequested:false})};
    throw new Error(`Unexpected fetch: ${url}`);
  };
  const res=response();await fresh('../api/resident-pickup')({query:{},method:'POST',headers:{authorization:'Bearer resident-token'},body:{collectionId,pickupCaptureId:captureId,idempotencyKey:key,imageBase64:'YWJj',latitude:29.1,longitude:-82.1,locationAccuracyM:8,confirmPickup:true}},res);
  assert.equal(res.statusCode,409);
  assert.equal(res.body.error.code,'operator_review_required');
  assert.equal(calls.length,2);
});

test('Resident progression returns the safe server projection without client-side XP math',async()=>{
  process.env.SUPABASE_ANON_KEY='anon';
  const projection={context:'resident',verifiedXp:125,provisionalXp:15,level:{number:2,title:'Sorter'},missions:[],recentXp:[]};
  const calls=[];
  global.fetch=async(url,options={})=>{
    calls.push({url:String(url),options});
    if(String(url).includes('/auth/v1/user'))return {ok:true,json:async()=>({id:'resident-user'})};
    if(String(url).includes('/rpc/resident_gamification_projection'))return {ok:true,json:async()=>projection};
    throw new Error(`Unexpected fetch: ${url}`);
  };
  const res=response();
  await fresh('../api/resident')({query:{resource:'progression'},method:'GET',headers:{authorization:'Bearer user'}},res);
  assert.equal(res.statusCode,200);
  assert.deepEqual(res.body,projection);
  assert.equal(calls.filter(call=>call.url.includes('/rpc/resident_gamification_projection')).length,1);
});

test('Resident progression requires authentication',async()=>{
  process.env.SUPABASE_ANON_KEY='anon';
  const res=response();
  await fresh('../api/resident')({query:{resource:'progression'},method:'GET',headers:{}},res);
  assert.equal(res.statusCode,401);
  assert.equal(res.body.error.code,'unauthorized');
});

test('Resident progression rejects a client-supplied XP amount before any award command',async()=>{
  process.env.SUPABASE_ANON_KEY='anon';let rpcCalled=false;
  global.fetch=async url=>{
    if(String(url).includes('/auth/v1/user'))return {ok:true,json:async()=>({id:'resident-user'})};
    rpcCalled=true;return {ok:false,json:async()=>({})};
  };
  const res=response();
  await fresh('../api/resident')({query:{resource:'progression'},method:'POST',headers:{authorization:'Bearer user'},
    body:{action:'complete_learning',moduleId:'safe_battery_handling',moduleVersion:1,idempotencyKey:crypto.randomUUID(),xpAmount:999999}},res);
  assert.equal(res.statusCode,422);
  assert.equal(res.body.error.message,'XP amounts are server-derived.');
  assert.equal(rpcCalled,false);
});

test('Learning completion sends only module identity and idempotency to the authenticated RPC',async()=>{
  process.env.SUPABASE_ANON_KEY='anon';const key=crypto.randomUUID();let rpcBody;
  global.fetch=async(url,options={})=>{
    if(String(url).includes('/auth/v1/user'))return {ok:true,json:async()=>({id:'resident-user'})};
    if(String(url).includes('/rpc/resident_complete_learning_module')){
      rpcBody=JSON.parse(options.body);return {ok:true,json:async()=>({verifiedXp:50,provisionalXp:0,level:{number:1}})};
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };
  const res=response();
  await fresh('../api/resident')({query:{resource:'progression'},method:'POST',headers:{authorization:'Bearer user'},
    body:{action:'complete_learning',moduleId:'safe_battery_handling',moduleVersion:1,idempotencyKey:key}},res);
  assert.equal(res.statusCode,200);
  assert.deepEqual(rpcBody,{p_module_id:'safe_battery_handling',p_module_version:1,p_idempotency_key:key});
});

test('Resident progression rejects cross-context attribution before its command RPC',async()=>{
  process.env.SUPABASE_ANON_KEY='anon';let rpcCalled=false;
  global.fetch=async url=>{
    if(String(url).includes('/auth/v1/user'))return {ok:true,json:async()=>({id:'resident-user'})};
    rpcCalled=true;return {ok:false,json:async()=>({})};
  };
  const res=response();
  await fresh('../api/resident')({query:{resource:'progression'},method:'POST',headers:{authorization:'Bearer user'},
    body:{action:'complete_learning',activeContext:'field_partner',moduleId:'safe_battery_handling',moduleVersion:1,idempotencyKey:crypto.randomUUID()}},res);
  assert.equal(res.statusCode,403);
  assert.equal(res.body.error.code,'forbidden');
  assert.equal(rpcCalled,false);
});
