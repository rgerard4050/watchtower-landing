const test=require('node:test'); const assert=require('node:assert/strict'); const crypto=require('node:crypto');

function response(){return {headers:{},statusCode:200,setHeader(k,v){this.headers[k]=v;},status(n){this.statusCode=n;return this;},json(v){this.body=v;return this;},send(v){this.body=v;return this;},end(){return this;}};}
function fresh(path){for(const dependency of new Set([path,'../api/resident','../server/resident']))delete require.cache[require.resolve(dependency)];return require(path);}
function residentRequest(overrides={}){return {query:{resource:'collection'},...overrides};}
function analysisToken(payload){return require('../server/resident').signAnalysis(payload);}

test.beforeEach(()=>{
  process.env.SUPABASE_URL='https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY='anon';
  process.env.SUPABASE_SERVICE_ROLE_KEY='service';
  delete process.env.SUPABASE_PUBLISHABLE_KEY;
  delete process.env.SUPABASE_SECRET_KEY;
  delete process.env.SUPABASE_EXPECTED_PROJECT_REF;
  delete process.env.VERCEL_ENV;
});

test('Supabase configuration fails closed and browser config exposes only public values',async()=>{
  const {getSupabaseConfig}=require('../server/supabase-config');
  assert.throws(()=>getSupabaseConfig({}),/SUPABASE_URL.*SUPABASE_ANON_KEY/);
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
  const preview={
    VERCEL_ENV:'preview',
    SUPABASE_URL:'https://stagingref.supabase.co',
    SUPABASE_ANON_KEY:'anon',
  };
  assert.throws(()=>getBrowserSupabaseConfig(preview),/SUPABASE_EXPECTED_PROJECT_REF/);
  assert.throws(()=>getBrowserSupabaseConfig({...preview,SUPABASE_EXPECTED_PROJECT_REF:'productionref'}),/does not match/);
  assert.equal(
    getBrowserSupabaseConfig({...preview,SUPABASE_EXPECTED_PROJECT_REF:'stagingref'}).SUPABASE_URL,
    preview.SUPABASE_URL
  );
});

test('Browser configuration returns a visible JSON error instead of crashing the function',async()=>{
  delete process.env.SUPABASE_URL;
  const res=response();
  await fresh('../api/resident')({method:'GET',query:{resource:'config'},headers:{}},res);
  assert.equal(res.statusCode,500);
  assert.equal(res.body.error.code,'server_configuration');
  assert.match(res.body.error.message,/configuration is unavailable/i);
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

test('Modern Supabase secret keys are sent only as API keys, never as bearer JWTs',async()=>{
  process.env.SUPABASE_SERVICE_ROLE_KEY='sb_secret_test';
  let headers;
  global.fetch=async(_url,options)=>{headers=options.headers;return {ok:true,json:async()=>({ok:true})};};
  const result=await fresh('../server/resident').serviceRpc('test_operation');
  assert.deepEqual(result,{ok:true});
  assert.equal(headers.apikey,'sb_secret_test');
  assert.equal('Authorization' in headers,false);
});

test('analysis returns a signed advisory result without a collection RPC or WTWR calculation',async()=>{
  process.env.ANTHROPIC_API_KEY='test';process.env.ANALYSIS_SIGNING_SECRET='secret';
  const residentUserId=crypto.randomUUID(),captureId=crypto.randomUUID();const calls=[];
  global.fetch=async(url,options={})=>{
    calls.push({url:String(url),options});
    if(String(url).includes('/auth/v1/user'))return {ok:true,json:async()=>({id:residentUserId})};
    if(String(url).includes('/rpc/resident_capture_analysis_begin'))return {ok:true,json:async()=>({status:'ANALYZING',processAnalysis:true})};
    if(String(url).includes('api.anthropic.com'))return {ok:true,json:async()=>({content:[{type:'text',text:JSON.stringify({summary:'Wire',estimated_value_low:2,estimated_value_high:10,items_seen:['Copper'],coaching_tip:'Separate it.',safety_warning:''})}]})};
    if(String(url).includes('/rpc/resident_capture_analysis_complete')){
      const body=JSON.parse(options.body);return {ok:true,json:async()=>({status:'ANALYZED',analysis:body.p_analysis})};
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };
  const res=response();await fresh('../api/scan')({method:'POST',headers:{authorization:'Bearer user'},body:{captureId,imageBase64:'abc',mediaType:'image/jpeg'}},res);
  assert.equal(res.statusCode,200);assert.ok(res.body.analysis_id);assert.match(res.body.analysis_token,/\./);assert.equal('estimated_wtwr' in res.body,false);
  assert.equal(calls.filter(call=>call.url.includes('api.anthropic.com')).length,1);
  assert.equal(calls.some(call=>call.url.includes('/rpc/')),false);
});

test('analysis is returned from the provider without claiming a durable retry cache',async()=>{
  process.env.ANTHROPIC_API_KEY='test';process.env.ANALYSIS_SIGNING_SECRET='secret';
  const residentUserId=crypto.randomUUID(),captureId=crypto.randomUUID();let modelCalls=0;
  global.fetch=async(url)=>{
    if(String(url).includes('/auth/v1/user'))return {ok:true,json:async()=>({id:residentUserId})};
    if(String(url).includes('api.anthropic.com')){modelCalls++;return {ok:true,json:async()=>({content:[{type:'text',text:JSON.stringify({summary:'Cached wire',estimated_value_low:1,estimated_value_high:2,items_seen:['Copper']})}]})};}
    throw new Error(`Unexpected fetch: ${url}`);
  };
  const res=response();await fresh('../api/scan')({method:'POST',headers:{authorization:'Bearer user'},body:{captureId,imageBase64:'abc',mediaType:'image/jpeg'}},res);
  assert.equal(res.statusCode,200);assert.equal(res.body.summary,'Cached wire');assert.equal(modelCalls,1);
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
  const res=response();await fresh('../api/resident')(residentRequest({method:'POST',headers:{authorization:'Bearer user'},body:{action:'add_item',collectionId:crypto.randomUUID(),clientItemId:crypto.randomUUID(),analysisToken:'bad',imageBase64:'abc'}}),res);
  assert.equal(res.statusCode,422);assert.equal(rpcCalled,false);
});

test('signed analysis cannot be attached to a different capture',async()=>{
  process.env.ANALYSIS_SIGNING_SECRET='secret';
  const analysisId=crypto.randomUUID(),captureId=crypto.randomUUID(),clientItemId=crypto.randomUUID();
  const payload={captureId,analysisId,model:'test-model',issuedAt:Date.now(),expiresAt:Date.now()+60000,summary:'Wire',itemsSeen:['Copper'],estimatedValueLow:1,estimatedValueHigh:2};
  const token=analysisToken(payload);
  let operationCalled=false;global.fetch=async url=>{if(String(url).includes('/auth/v1/user'))return {ok:true,json:async()=>({id:crypto.randomUUID()})};operationCalled=true;throw new Error('Unexpected operation.');};
  const res=response();await fresh('../api/resident')(residentRequest({method:'POST',headers:{authorization:'Bearer user'},body:{action:'add_item',acceptOffer:true,collectionId:crypto.randomUUID(),clientItemId,analysisToken:token,imageBase64:'YWJj'}}),res);
  assert.equal(res.statusCode,422);assert.equal(res.body.error.message,'Analysis does not match this capture.');assert.equal(operationCalled,false);
});

test('Resident API rejects missing authentication with normalized error',async()=>{
  process.env.SUPABASE_ANON_KEY='anon';const res=response();await fresh('../api/resident')(residentRequest({method:'GET',headers:{}}),res);
  assert.equal(res.statusCode,401);assert.equal(res.body.error.code,'unauthorized');
});

test('Add Item uses the service-only RPC and attaches evidence from the signed analysis',async()=>{
  process.env.SUPABASE_ANON_KEY='anon';process.env.SUPABASE_SERVICE_ROLE_KEY='service';process.env.ANALYSIS_SIGNING_SECRET='secret';
  const userId=crypto.randomUUID(),collectionId=crypto.randomUUID(),itemId=crypto.randomUUID(),analysisId=crypto.randomUUID();
  const payload={captureId:itemId,analysisId,model:'test-model',issuedAt:Date.now(),expiresAt:Date.now()+60000,summary:'Copper wire',itemsSeen:['Copper'],estimatedValueLow:2,estimatedValueHigh:10};
  const token=analysisToken(payload);
  const calls=[];
  const projection={collectionId,status:'READY_TO_STAGE',version:1,itemCount:1,items:[{id:itemId,clientItemId:itemId,evidenceId:analysisId,evidenceObjectPath:`${userId}/${collectionId}/${itemId}/${analysisId}.jpg`} ]};
  global.fetch=async(url,options={})=>{
    calls.push({url:String(url),options});
    if(String(url).includes('/auth/v1/user'))return {ok:true,json:async()=>({id:userId})};
    if(String(url).includes('/rpc/resident_collection_add_item'))return {ok:true,json:async()=>projection};
    if(String(url).includes('/object/collection-evidence/'))return {ok:true,json:async()=>({})};
    if(String(url).includes('/rpc/resident_collection_attach_evidence'))return {ok:true,json:async()=>projection};
    if(String(url).includes('/object/sign/'))return {ok:false,json:async()=>({})};
    throw new Error(`Unexpected fetch: ${url}`);
  };
  const res=response();
  await fresh('../api/resident')(residentRequest({method:'POST',headers:{authorization:'Bearer user'},body:{action:'add_item',acceptOffer:true,collectionId,expectedVersion:0,clientItemId:itemId,analysisToken:token,imageBase64:'YWJj'}}),res);
  assert.equal(res.statusCode,200);
  const addCall=calls.find(call=>call.url.includes('/rpc/resident_collection_add_item'));
  assert.equal(addCall.options.headers.apikey,'service');
  const rpcBody=JSON.parse(addCall.options.body);
  assert.equal(rpcBody.p_resident_user_id,userId);
  assert.equal(rpcBody.p_estimated_high,10);
  assert.equal('estimatedHigh' in rpcBody,false);
  assert.ok(calls.some(call=>call.url.includes('/rpc/resident_collection_attach_evidence')));
});

test('Stage locks the collection without publishing it or uploading pickup evidence',async()=>{
  process.env.SUPABASE_ANON_KEY='anon';
  const collectionId=crypto.randomUUID(),key=crypto.randomUUID();const calls=[];
  const projection={collectionId,status:'staged',version:3,scanId:crypto.randomUUID(),itemCount:1,items:[]};
  global.fetch=async(url,options={})=>{
    calls.push({url:String(url),options});
    if(String(url).includes('/auth/v1/user'))return {ok:true,json:async()=>({id:'resident'})};
    if(String(url).includes('/rpc/resident_collection_stage'))return {ok:true,json:async()=>projection};
    throw new Error(`Unexpected fetch: ${url}`);
  };
  const res=response();await fresh('../api/resident')({method:'POST',query:{resource:'collection'},headers:{authorization:'Bearer resident-token'},body:{action:'stage',collectionId,expectedVersion:2,idempotencyKey:key,confirmStage:true}},res);
  assert.equal(res.statusCode,200);assert.equal(res.body.status,'staged');
  const stage=JSON.parse(calls.find(call=>call.url.includes('/rpc/resident_collection_stage')).options.body);
  assert.deepEqual(stage,{p_collection_id:collectionId,p_expected_version:2,p_idempotency_key:key});
  assert.equal(calls.some(call=>call.url.includes('/object/collection-evidence/')),false);
});

test('Stage rejects missing confirmation before transition',async()=>{
  let operationCalled=false;global.fetch=async url=>{if(String(url).includes('/auth/v1/user'))return {ok:true,json:async()=>({id:crypto.randomUUID()})};operationCalled=true;throw new Error('Unexpected operation.');};
  const res=response();await fresh('../api/resident')(residentRequest({method:'POST',headers:{authorization:'Bearer resident-token'},body:{action:'stage',collectionId:crypto.randomUUID(),expectedVersion:1,idempotencyKey:crypto.randomUUID(),confirmStage:false}}),res);
  assert.equal(res.statusCode,422);assert.equal(operationCalled,false);
});

test('A locked collection below the current minimum can be preserved while starting a new one',async()=>{
  process.env.SUPABASE_ANON_KEY='anon';
  const projection={collectionId:crypto.randomUUID(),status:'open',version:0,itemCount:0,items:[]};
  let rpcCalled=false;
  global.fetch=async url=>{
    if(String(url).includes('/auth/v1/user'))return {ok:true,json:async()=>({id:'resident'})};
    if(String(url).includes('/rpc/resident_collection_start_new')){rpcCalled=true;return {ok:true,json:async()=>projection};}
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
    if(String(url).includes('/rpc/resident_collection_stage'))return {ok:false,json:async()=>({code:'55000',message:'Collection is not ready to stage.'})};
    throw new Error(`Unexpected fetch: ${url}`);
  };
  const res=response();await fresh('../api/resident')(residentRequest({method:'POST',headers:{authorization:'Bearer resident-token'},body:{action:'stage',collectionId,expectedVersion:1,idempotencyKey:key,confirmStage:true}}),res);
  assert.equal(res.statusCode,409);assert.equal(res.body.error.code,'invalid_state_transition');
  assert.equal(calls.filter(call=>call.url.includes('/rpc/resident_collection_stage')).length,1);
});

test('Pickup uploads a fresh Resident photo and calls the pickup RPC with fresh location',async()=>{
  process.env.SUPABASE_ANON_KEY='anon';process.env.SUPABASE_SERVICE_ROLE_KEY='service';
  const userId=crypto.randomUUID(),collectionId=crypto.randomUUID(),captureId=crypto.randomUUID(),key=crypto.randomUUID();
  const calls=[];
  global.fetch=async(url,options={})=>{
    calls.push({url:String(url),options});
    if(String(url).includes('/auth/v1/user'))return {ok:true,json:async()=>({id:userId})};
    if(String(url).includes('/object/collection-evidence/'))return {ok:true,json:async()=>({})};
    if(String(url).includes('/rpc/resident_collection_request_pickup'))return {ok:true,json:async()=>({collectionId,pickupStatus:'open',pickupRequested:true})};
    throw new Error(`Unexpected fetch: ${url}`);
  };
  const res=response();await fresh('../api/resident-pickup')({query:{},method:'POST',headers:{authorization:'Bearer resident-token'},body:{collectionId,pickupCaptureId:captureId,idempotencyKey:key,imageBase64:'YWJj',latitude:29.1,longitude:-82.1,locationAccuracyM:8,confirmPickup:true}},res);
  assert.equal(res.statusCode,200);
  const photoPath=`${userId}/${collectionId}/pickup/${captureId}.jpg`;
  assert.ok(decodeURIComponent(calls.find(call=>call.url.includes('/object/collection-evidence/')).url).endsWith(photoPath));
  const rpc=JSON.parse(calls.find(call=>call.url.includes('/rpc/resident_collection_request_pickup')).options.body);
  assert.deepEqual(rpc,{p_collection_id:collectionId,p_pickup_lat:29.1,p_pickup_lng:-82.1,p_location_accuracy_m:8,p_idempotency_key:key,p_pickup_capture_id:captureId,p_pickup_photo_path:photoPath});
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
