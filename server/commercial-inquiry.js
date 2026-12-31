'use strict';
const {randomUUID,createHmac} = require('node:crypto');
const {isIP} = require('node:net');
const plans = new Map([
  ['founding','photo'],['verify','intelligence'],['featured','inventory'],
  ['claim','intelligence'],['correction','intelligence'],['free-website','intelligence']
]);
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
function parse(b) {
  if(!b || typeof b!=='object' || Array.isArray(b))return;
  const keys=Object.keys(b).sort().join();
  const legacy=keys==='consent,email,message,name,plan_tier,source,started,website';
  if(!legacy && keys!=='business_name,consent,email,message,name,plan_tier,request_type,source,started,website')return;
  if(b.website!=='' || b.source!=='business' || b.consent!==true ||
     !Number.isSafeInteger(b.started) || Date.now()-b.started<2000 || Date.now()-b.started>7200000)return;
  const type=legacy ? [...plans].find(([,tier])=>tier===b.plan_tier)?.[0] : b.request_type;
  if(!plans.has(type)||plans.get(type)!==b.plan_tier)return;
  for(const k of ['name','email','message',...(legacy?[]:['business_name'])]){
    if(typeof b[k]!=='string'||/[\x00-\x09\x0b-\x1f\x7f]/.test(b[k])||
       (k!=='message' && /\n/.test(b[k])))return;
  }
  const name=b.name.trim(),email=b.email.trim().toLowerCase(),message=b.message.trim();
  if(!name||b.name.length>100||b.email.length>254||email.split('@')[0].length>64||
     !/^[a-z0-9_%+'-]+(?:\.[a-z0-9_%+'-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(email)||
     message.length<10||b.message.length>2000)return;
  const lead={name,email,message,plan_tier:b.plan_tier,source:b.source,consent:true};
  if(legacy)return lead; // Preserve old fingerprints for pending submissions.
  if(!b.business_name.trim()||b.business_name.length>160)return;
  return {...lead,business_name:b.business_name.trim(),request_type:type};
}

async function post(url,token,body,headers={}) {
  if (!token || new URL(url).protocol!=='https:') throw Error('configuration');
  return fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(4000),
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+token,...headers},body:JSON.stringify(body)});
}
async function rpc(op,data) {
  const key=process.env.INQUIRY_SERVICE_KEY;
  if(!key||!process.env.INQUIRY_DB_URL)throw Error('no database');
  const r=await post(process.env.INQUIRY_DB_URL+'/rest/v1/rpc/commercial_intake',key,{op,data},{apikey:key});
  if (!r.ok) throw Error('storage');
  return r.json();
}
function mailConfigured(){
  return !!(process.env.RESEND_API_KEY && (process.env.RESEND_FROM||process.env.INQUIRY_FROM));
}
async function notify(job) {
  if(!mailConfigured())throw Error('configuration');
  const {name,email,message,plan_tier,business_name,request_type}=job.lead;
  const recipient=process.env.COMMERCIAL_NOTIFY_EMAIL||'contact.watchtowerer@gmail.com';
  const from=process.env.RESEND_FROM||process.env.INQUIRY_FROM;
  if(!/^[^\s,;@]+@[^\s,;@]+\.[^\s,;@]+$/.test(recipient)||/[\r\n]/.test(from))throw Error('configuration');
  const text=request_type?
    ['Reference: '+job.receipt,'Request: '+request_type,'Business: '+business_name,
     'Contact: '+name,'Email: '+email,'',message].join('\n'):
    [job.receipt,plan_tier,name,email,message].join('\n');
  const r=await post('https://api.resend.com/emails',process.env.RESEND_API_KEY,{
    from,to:[recipient],subject:'Sentinel Commercial '+job.receipt,text
  },{'Idempotency-Key':job.receipt});
  if(r.status===409 && (await r.json()).name==='invalid_idempotent_request')
    throw Object.assign(Error('key conflict'),{code:'key_conflict'});
  if(!r.ok)throw Error('provider unavailable');
  const provider=(await r.json()).id;
  if(typeof provider!=='string'||!uuid.test(provider))throw Error('missing acknowledgement');
  return provider;
}
async function retry(store=rpc,send=notify,target) {
  const job=await store('retry',target?{receipt:target}:{});
  if(job.status==='empty') return 'empty';
  if((target&&job.receipt!==target)||job.status!=='dispatch'||!uuid.test(job.receipt)) throw Error('invalid claim');
  const {receipt,attempt}=job;
  try {
    const provider=await send(job);
    if(!uuid.test(provider)) throw Error('missing acknowledgement');
    const ack=await store('ack',{receipt,attempt,provider});
    if(ack.status!=='delivered') throw Error('storage');
    return 'delivered';
  } catch {
    console.warn(JSON.stringify({event:'inquiry_pending',receipt,attempt}));
    return 'queued';
  }
}
// A stable, opaque reference lets the worker and direct fallback share a Resend
// idempotency key even if the database committed but its response was lost.
function reference(digest){
  return [digest.slice(0,8),digest.slice(8,12),'4'+digest.slice(13,16),
    '8'+digest.slice(17,20),digest.slice(20,32)].join('-');
}

// Bounded, hashed, per-instance fallback. Keep a shared edge limit for email-only
// installations. Database admissions and provider idempotency work across replicas.
function emailFallback(send){
  const admissions=new Map();
  return async ({key,lead,ip,fingerprint,receipt},contact)=>{
    const now=Date.now();
    let clients=0,emails=0;
    for(const [id,entry] of admissions){
      if(now-entry.time>=86400000){admissions.delete(id);continue}
      if(now-entry.time<900000){
        if(entry.ip===ip)clients++;
        if(entry.contact===contact)emails++;
      }
    }
    const prior=admissions.get(key);
    if(prior)return prior.fingerprint===fingerprint?prior.result:{status:'conflict'};
    if(clients>=5||emails>=3||admissions.size>=5000)return {status:'limited'};
    const result=Promise.resolve().then(async()=>{
      let provider;
      try{provider=await send({lead,receipt})}
      catch(error){if(error.code==='key_conflict')return {status:'conflict'};throw error}
      if(typeof provider!=='string'||!uuid.test(provider))throw Error('no acknowledgement');
      return {receipt,status:'delivered'};
    });
    admissions.set(key,{time:now,contact,ip,fingerprint,result});
    try{return await result}catch(error){admissions.delete(key);throw error}
  };
}

function createHandler(store=rpc,secret=process.env.INQUIRY_HASH_SECRET,send=mailConfigured()?notify:null) {
  const fallback=emailFallback(send);
  return async (req,res)=>{
    const id=randomUUID();
    res.setHeader('Cache-Control','no-store');
    const reply=(code,status,receipt)=>{
      console.info(JSON.stringify({event:'commercial',id,code,status,receipt}));
      res.statusCode=code;
      res.setHeader('Content-Type','application/json');
      res.end(JSON.stringify({id,status,receipt}));
    };
    try {
      if(req.method!=='POST') return reply(405,'method_not_allowed');
      const key=req.headers['idempotency-key'];
      if(typeof key!=='string'||!uuid.test(key) || !/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')) return reply(400,'invalid_request');
      let b=req.body;
      if (b===undefined) {
        let size=0; const chunks=[];
        for await(const c of req){size+=c.length;if(size>16384)return reply(400,'invalid_request');chunks.push(c);}
        b=Buffer.concat(chunks).toString();
      }
      if(Buffer.byteLength(typeof b==='string'?b:JSON.stringify(b))>16384)return reply(400,'invalid_request');
      if(typeof b==='string'){try{b=JSON.parse(b)}catch{return reply(400,'invalid_request')}}
      const lead=parse(b);
      if(!lead) return reply(400,'invalid_request');
      const ip=process.env.VERCEL==='1' ? req.headers['x-vercel-forwarded-for'] : req.socket?.remoteAddress;
      if(typeof ip!=='string'||!isIP(ip) || !secret || secret.length<32) throw Error('configuration');
      const hash=x=>createHmac('sha256',secret).update(x).digest('hex');
      const admission={lead,key:hash(key.toLowerCase()),ip:hash(isIP(ip)===6?new URL('http://['+ip+']/').hostname.slice(1,-1):ip),fingerprint:hash(JSON.stringify(lead)),
        receipt:reference(hash('receipt:'+key.toLowerCase()))};
      let job;
      try{
        job=await store('submit',admission);
      }catch{
        if(!send)throw Error('no delivery channel');
        console.warn(JSON.stringify({event:'inquiry_email_fallback',id}));
        job=await fallback(admission,hash('contact:'+lead.email));
      }
      if(job.status==='limited'){res.setHeader('Retry-After','900');return reply(429,'rate_limited')}
      if(job.status==='conflict')return reply(409,'key_conflict');
      if(typeof job.receipt!=='string'||!uuid.test(job.receipt))throw Error('invalid receipt');
      if(job.status==='queued'&&send){
        // Only lease this submission. A failed send/ack leaves the durable outbox intact.
        try{
          const state=await retry(store,send,job.receipt);
          if(state==='delivered')job.status=state;
        }catch{console.warn(JSON.stringify({event:'inquiry_pending',receipt:job.receipt}))}
      }
      const {status}=job;
      if(!['queued','delivered'].includes(status))throw Error('storage');
      return reply(status==='queued'?202:200,status,job.receipt);
    } catch {return reply(503,'temporarily_unavailable')}
  };
}
module.exports=createHandler();
module.exports.createHandler=createHandler;
module.exports.retry=retry;
