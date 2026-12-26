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
  const handler=createHandler((...args)=>{if(down)throw Error('private details');return store(...args)},key());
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
  const previous=process.env.RESEND_API_KEY;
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
