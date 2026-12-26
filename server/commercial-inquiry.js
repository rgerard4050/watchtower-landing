'use strict';
const {randomUUID,createHmac} = require('node:crypto');
const {isIP} = require('node:net');
const tiers = ['photo','intelligence','inventory'];
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
function parse(b) {
  if (!b || typeof b!=='object' || Array.isArray(b) || Object.keys(b).length!==8 || Object.keys(b).sort().join() !== 'consent,email,message,name,plan_tier,source,started,website' ||
      b.website !== '' || b.source !== 'business' || !tiers.includes(b.plan_tier) || b.consent !== true ||
      !Number.isSafeInteger(b.started) || Date.now()-b.started < 2000 || Date.now()-b.started > 7200000) return;
  for (const k of ['name','message','email']) {
    if (typeof b[k] !== 'string' || /[\x00-\x09\x0b-\x1f\x7f]/.test(b[k])) return;
  }
  const name=b.name.trim(), email=b.email.trim().toLowerCase(), message=b.message.trim();
  if (!name || name.length>100 || /[\r\n]/.test(name+email) || email.length>254 || email.split('@')[0].length>64 ||
      !/^[a-z0-9_%+'-]+(?:\.[a-z0-9_%+'-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(email) ||
      message.length<10 || message.length>2000) return;
  return {name,email,message,plan_tier:b.plan_tier,source:b.source,consent:true};
}

async function post(url,token,body,headers={}) {
  if (!token || new URL(url).protocol!=='https:') throw Error('configuration');
  return fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(4000),
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+token,...headers},body:JSON.stringify(body)});
}
async function rpc(op,data) {
  const key=process.env.INQUIRY_SERVICE_KEY;
  const r=await post(process.env.INQUIRY_DB_URL+'/rest/v1/rpc/commercial_intake',key,{op,data},{apikey:key});
  if (!r.ok) throw Error('storage');
  return r.json();
}
async function notify(job) {
  const {name,email,message,plan_tier}=job.lead;
  const r=await post('https://api.resend.com/emails',process.env.RESEND_API_KEY,{
    from:process.env.INQUIRY_FROM,to:['contact.watchtowerer@gmail.com'],
    subject:'Sentinel Commercial '+job.receipt,
    text:[job.receipt,plan_tier,name,email,message].join('\n')
  },{'Idempotency-Key':job.receipt});
  if (!r.ok) throw Error('provider unavailable');
  return (await r.json()).id;
}
async function retry(store=rpc,send=notify) {
  const job=await store('retry',{});
  if(job.status==='empty') return 'empty';
  if(job.status!=='dispatch'||!uuid.test(job.receipt)) throw Error('invalid claim');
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
function createHandler(store=rpc,secret=process.env.INQUIRY_HASH_SECRET) {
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
      if(!uuid.test(key) || !/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')) return reply(400,'invalid_request');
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
      const ip=process.env.VERCEL==='1' ? req.headers['x-vercel-forwarded-for'] : req.socket.remoteAddress;
      if(!isIP(ip) || !secret || secret.length<32) throw Error('configuration');
      const hash=x=>createHmac('sha256',secret).update(x).digest('hex');
      const job=await store('submit',{lead,key:hash(key.toLowerCase()),ip:hash(ip),fingerprint:hash(JSON.stringify(lead))});
      if(job.status==='limited'){res.setHeader('Retry-After','900');return reply(429,'rate_limited')}
      if(job.status==='conflict')return reply(409,'key_conflict');
      if(!uuid.test(job.receipt))throw Error('invalid receipt');
      const {status}=job;
      if(!['queued','delivered'].includes(status))throw Error('storage');
      return reply(status==='queued'?202:200,status,job.receipt);
    } catch {return reply(503,'temporarily_unavailable')}
  };
}
module.exports=createHandler();
module.exports.createHandler=createHandler;
module.exports.retry=retry;
