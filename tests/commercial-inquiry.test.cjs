const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite');
const {createHandler,retry}=require('../server/commercial-inquiry');
const key=()=>require('node:crypto').randomUUID();
async function setup(dir){
  const db=new PGlite(dir);
  await db.exec('create role anon;create role authenticated;create role service_role;');
  await db.exec(fs.readFileSync('server/commercial-intake.sql','utf8'));
  const store=async(op,data)=>(await db.query('select public.commercial_intake($1,$2::jsonb) as result',[op,JSON.stringify(data)])).rows[0].result;
  return {db,store};
}
module.exports=setup;
if(require.main===module)test('commercial intake over HTTP with isolated PostgreSQL',async t=>{
  const {db,store}=await setup();
  let alerts=0,down=false,offline=false;
  const send=async()=>{if(offline)throw Error();alerts++;return key()};
  const handler=createHandler((...args)=>{if(down)throw Error('private details');return store(...args)},key(),null);
  const server=http.createServer(handler);
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(async()=>{server.close();await db.close()});
  const payload={source:'business',plan_tier:'photo',name:'QA',email:'qa@example.invalid',consent:true,message:'Assessment request',website:'',started:Date.now()-5000};
  async function post(changes={},id=key()){
    const r=await fetch('http://127.0.0.1:'+server.address().port,{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':id},body:JSON.stringify({...payload,...changes})});
    const body=await r.json();
    assert.doesNotMatch(JSON.stringify(body),/private details|stack|@/);
    return {code:r.status,retry:r.headers.get('retry-after'),...body};
  }
  await t.test('validation, consent, attribution, honeypot and timing',async()=>{
    for(const invalid of [{email:'bad'},{name:''},{consent:false},{extra:1},{message:'a'},{plan_tier:'fake'},{source:'app'},{website:'spam'},{started:Date.now()+10000}])
      assert.equal((await post(invalid)).code,400);
  });
  await t.test('one durable receipt on concurrent retries and fresh keys',async()=>{
    const id=key(), [a,b]=await Promise.all([post({},id),post({},id)]);
    assert.ok(a.receipt);assert.equal(a.receipt,b.receipt);
    assert.equal(a.code,202);
    assert.equal(await retry(store,send),'delivered');
    assert.equal(await retry(store,send),'empty');
    const alias=key(), replay=await post({},alias);
    assert.equal((await post({name:'Changed'},alias)).code,409);
    assert.equal(replay.receipt,a.receipt);assert.equal(replay.status,'delivered');assert.equal(replay.code,200);
    assert.equal((await post({name:'different'},id)).code,409);
    assert.equal(alerts,1);
  });
  await t.test('Provider outage queues without 5xx',async()=>{
    offline=true;assert.equal((await post({name:'Other'})).code,202);assert.equal(await retry(store,send),'queued');offline=false;
    assert.equal(await retry(store,send),'empty');
    await db.exec("update sentinel_private.inquiries set lease_until=now()-interval '1 minute' where delivered_at is null");
    assert.equal(await retry(store,send),'delivered');assert.equal(alerts,2);
  });
  await t.test('contact and IP limits',async()=>{
    assert.equal((await post({name:'Third'})).code,202);
    assert.equal((await post({name:'Fourth'})).code,429);
    for(const email of ['a@example.invalid','b@example.invalid'])assert.equal((await post({email})).code,202);
    const r=await post({email:'c@example.invalid'});assert.equal(r.code,429);assert.equal(r.retry,'900');
  });
  await t.test('permissions, invalid acknowledgments and finite retries',async()=>{
    await db.exec('set role anon');
    await assert.rejects(store('retry',{}),/permission denied/);
    await db.exec('reset role;set role service_role');
    await db.exec("update sentinel_private.inquiries set lease_until=now()+interval '1 hour' where delivered_at is null");
    for(let i=0;i<6;i++){
      await db.exec("update sentinel_private.inquiries set lease_until=now() where lead->>'name'='Third'");
      assert.equal(await retry(store,async()=>null),'queued');
    }
    await db.exec("update sentinel_private.inquiries set lease_until=now() where attempts=6");
    await store('retry',{});
    assert.equal((await db.query('select * from sentinel_private.inquiries where failed_at is not null')).rows.length,1);
    await db.exec('reset role');
  });
  await t.test('storage failure is sanitized and never returns a receipt',async()=>{
    down=true;const r=await post();assert.equal(r.code,503);assert.equal(r.receipt,undefined);
  });
});

if(require.main===module)test('commercial rewrite, fallback destinations and public boundary',async()=>{
  const rule=require('../vercel.json').rewrites.find(r=>r.source==='/api/commercial-inquiry');
  assert.equal(rule.destination,'/api/marketplace?resource=commercial-inquiry');
  const html=fs.readFileSync('business.html','utf8');
  assert.ok(html.includes('action="'+rule.source+'"'));
  assert.equal((html.match(/data-plan="/g)||[]).length,3);
  const links=Array.from(html.matchAll(/mailto:([^"?]+)/g),m=>m[1]);
  assert.ok(links.length && links.every(x=>x==='contact.watchtowerer@gmail.com'));
  const res={setHeader(){},end(body){this.body=JSON.parse(body)}};
  await require('../api/marketplace')({query:{resource:'commercial-inquiry'},method:'POST',headers:{}},res);
  assert.equal(res.statusCode,400);
  assert.equal(res.body.status,'invalid_request');
});

if(require.main===module)test('provider retry after lost DB ack preserves destination, payload and key',async t=>{
  const receipt=key(),provider=key(),requests=[];
  const job={receipt,status:'dispatch',attempt:1,lead:{name:'QA',email:'qa@example.invalid',plan_tier:'photo',message:'Test inquiry'}};
  t.mock.method(global,'fetch',async(url,options)=>{
    requests.push([url,options.body,options.headers['Idempotency-Key']]);
    return Response.json({id:provider});
  });
  const previous=process.env.RESEND_API_KEY,from=process.env.RESEND_FROM;
  process.env.RESEND_FROM='test@example.invalid';
  t.after(()=>{if(from===undefined)delete process.env.RESEND_FROM;else process.env.RESEND_FROM=from});
  process.env.RESEND_API_KEY='isolated';
  t.after(()=>{if(previous===undefined)delete process.env.RESEND_API_KEY;else process.env.RESEND_API_KEY=previous});
  const store=async(op,data)=>{
    if(op==='retry')return job;
    if(job.attempt===1)throw Error();
    assert.deepEqual(data,{receipt,attempt:2,provider});
    return {status:'delivered'};
  };
  assert.equal(await retry(store),'queued');
  job.attempt++;
  assert.equal(await retry(store),'delivered');
  assert.equal(requests.length,2);
  assert.deepEqual(requests[0],requests[1]);
  assert.equal(requests[0][2],receipt);
  assert.deepEqual(JSON.parse(requests[0][1]).to,['contact.watchtowerer@gmail.com']);
});

if(require.main===module)test('owner intake, inline delivery and independent failure paths',async t=>{
  const {db,store}=await setup();
  t.after(()=>db.close());
  // A second application exercises the upgrade path without dropping leads.
  const secret=key();
  const base={name:'Owner',email:'owner@example.invalid',business_name:'Marion & Sons',
    message:'Please check the listing.',consent:true,source:'business',started:Date.now()-5000,
    plan_tier:'intelligence',request_type:'claim',website:''};
  async function submit(handler,patch={},id=key()){
    const req={headers:{'content-type':'application/json','idempotency-key':id},
      method:'POST',socket:{remoteAddress:'127.0.0.1'},body:{...base,...patch}};
    const res={setHeader(){},end(value){this.json=JSON.parse(value)}};
    await handler(req,res);
    assert.doesNotMatch(JSON.stringify(res.json),/Marion|owner@|private/);
    return {code:res.statusCode,...res.json};
  }
  const dbOnly=createHandler(store,secret,null);
  await t.test('invalid modern fields and mismatched tiers fail before storage',async()=>{
    for(const patch of [{business_name:''},{business_name:null},{business_name:'a'.repeat(161)},
      {business_name:'a\nb'},{request_type:'bad'},{request_type:'featured'},{website:'bot'},
      {name:undefined},{email:undefined},{request_type:undefined},{business_name:undefined},{consent:false}]){
      assert.equal((await submit(dbOnly,patch)).code,400);
    }
    assert.equal((await db.query('select count(*)::int n from sentinel_private.inquiries')).rows[0].n,0);
  });
  const first=await submit(dbOnly);
  assert.equal(first.code,202);
  await db.exec(fs.readFileSync('server/commercial-intake.sql','utf8'));
  await t.test('targeted notification never consumes an unrelated pending claim',async()=>{
    let delivered=0;
    const handler=createHandler(store,secret,async job=>{
      assert.equal(job.lead.request_type,'correction');delivered++;return key();
    });
    const id=key(),patch={request_type:'correction'};
    const result=await submit(handler,patch,id);
    assert.equal(result.code,200);
    assert.equal((await submit(handler,patch,id)).receipt,result.receipt);
    assert.equal((await submit(handler,{},id)).code,409);
    assert.equal(delivered,1);
    assert.equal((await submit(createHandler(store,secret,async()=>{throw Error('private')}),
      {request_type:'free-website'})).code,202);
    const rows=(await db.query('select business_name,request_type,delivered_at is not null as sent from sentinel_private.inquiries order by created_at')).rows;
    assert.deepEqual(rows.map(r=>[r.business_name,r.request_type,r.sent]),[
      ['Marion & Sons','claim',false],['Marion & Sons','correction',true],['Marion & Sons','free-website',false]]);
    assert.equal((await submit(handler,{message:'Another inquiry here'})).code,429);
    assert.equal(delivered,1);
  });
  const unavailable=async()=>{throw Error('private')};
  await t.test('no configuration or missing acknowledgement returns no receipt',async()=>{
    for(const send of [null,unavailable,async()=>undefined,async()=>'invalid']){
      const result=await submit(createHandler(unavailable,secret,send));
      assert.equal(result.code,503);assert.equal(result.receipt,undefined);
    }
  });
  await t.test('Resend-only path validates payload, coalesces replays and limits contact',async t=>{
    const env={RESEND_API_KEY:key(),RESEND_FROM:'sender@example.invalid',COMMERCIAL_NOTIFY_EMAIL:'inbox@example.invalid'};
    for(const [name,value] of Object.entries(env)){
      const old=process.env[name];process.env[name]=value;
      t.after(()=>{if(old===undefined)delete process.env[name];else process.env[name]=old});
    }
    const calls=[];
    t.mock.method(global,'fetch',async(url,opts)=>{
      assert.equal(url,'https://api.resend.com/emails');
      calls.push(opts);return Response.json({id:key()});
    });
    const handler=createHandler(unavailable,secret),id=key();
    const [a,b]=await Promise.all([submit(handler,{},id),submit(handler,{},id)]);
    assert.equal(a.code,200);assert.equal(a.receipt,b.receipt);assert.equal(calls.length,1);
    assert.equal(calls[0].headers['Idempotency-Key'],a.receipt);
    const body=JSON.parse(calls[0].body);
    assert.deepEqual(body.to,[env.COMMERCIAL_NOTIFY_EMAIL]);assert.equal(body.from,env.RESEND_FROM);
    assert.match(body.text,/Marion & Sons/);assert.match(body.text,/Request: claim/);
    assert.equal((await submit(handler,{request_type:'verify'},id)).code,409);
    for(const type of ['verify','correction'])assert.equal((await submit(handler,{request_type:type})).code,200);
    assert.equal((await submit(handler,{request_type:'free-website'})).code,429);
    assert.equal(calls.length,3);
  });
});

if(require.main===module)test('commercial form deep links select only known options and never opt in',async t=>{
  const browser=await require('@playwright/test').chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:375,height:812}});
  const html=fs.readFileSync('business.html','utf8');
  await page.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({contentType:'text/html',body:html}):r.abort());
  const origin='https://example.invalid/business';
  await page.goto(origin);assert.equal(await page.isHidden('#inquiry'),true);
  for(const [query,choice] of [['business=A%26B','claim'],['type=correction','correction'],
      ['type=free-website','free-website'],['type=verify','intelligence'],['type=founding','photo'],
      ['type=featured','inventory'],['type=constructor','claim']]){
    await page.goto(origin+'?'+query);
    assert.equal(await page.isVisible('#inquiry'),true);
    assert.equal(await page.inputValue('[name=plan_tier]'),choice);
    assert.equal(await page.inputValue('[name=business_name]'),query.startsWith('business')?'A&B':'');
    assert.equal(await page.isChecked('[name=consent]'),false);
  }
  const literal='<img src=x onerror=alert(1)>';
  await page.goto(origin+'?type=correction&business='+encodeURIComponent(literal));
  assert.equal(await page.inputValue('[name=business_name]'),literal);
  assert.equal(await page.locator('#inquiry img').count(),0);
  assert.equal(await page.inputValue('[name=plan_tier]'),'correction');
});

if(require.main===module)test('Vercel boundary has 12 handlers and unconfigured requests fail closed',async t=>{
  const ignored=new Set(fs.readFileSync('.vercelignore','utf8').split(/\r?\n/));
  const handlers=fs.readdirSync('api',{recursive:true}).map(p=>'api/'+p.replaceAll('\\','/'))
    .filter(p=>p.endsWith('.js')&&!ignored.has(p));
  assert.equal(handlers.length,12);
  assert(handlers.includes('api/marketplace.js'));
  assert(!handlers.includes('api/commercial-inquiry.js'));
  const handler=createHandler(undefined,key(),null);
  const original=process.env.INQUIRY_DB_URL;
  delete process.env.INQUIRY_DB_URL;
  t.after(()=>{if(original!==undefined)process.env.INQUIRY_DB_URL=original});
  const res={setHeader(){},end(data){this.body=JSON.parse(data)}};
  await handler({method:'POST',socket:{remoteAddress:'127.0.0.1'},
    headers:{'content-type':'application/json','idempotency-key':key()},
    body:{name:'Business Owner',email:'owner@example.invalid',business_name:'Workshop',request_type:'verify',
      consent:true,message:'Please verify this listing.',website:'',source:'business',plan_tier:'intelligence',started:Date.now()-5000}},res);
  assert.equal(res.statusCode,503);assert.equal(res.body.receipt,undefined);
});
