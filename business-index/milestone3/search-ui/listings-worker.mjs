const dispositionBlocked=new Set(/* REVIEWED_DISPOSITION_IDS */ []);
const admin='/api/directory-admin',featured='/api/directory-featured',statePath='/api/directory-state',
 claimPath='/api/directory-claim',ownerPath='/api/directory-owner',leadPath='/api/directory-lead';
const json=(value,status=200)=>Response.json(value,{status,headers:{
 'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Vary':'Authorization'
}});
const bad=(message='Invalid listing request')=>json({error:message},400);
const emailPattern=/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/;
const clean=(value,max)=>typeof value==='string'?value.trim().slice(0,max):'';
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York'}).format(new Date());
const now=()=>new Date().toISOString();
const validId=value=>typeof value==='string' && /^place-[0-9a-f-]{1,80}$/.test(value) ? value : null;
const validDate=s=>typeof s==='string' && /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) &&
 new Date(s).toISOString().slice(0,10)===s && s>=today();
async function authorized(req,secret){
 if(typeof secret!=='string'||secret.length<32)return false;
 const hash=async s=>new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)));
 const [a,b]=await Promise.all([hash('Bearer '+secret),hash(req.headers.get('Authorization')||'')]);
 let diff=0;
 for(let i=0;i<a.length;i++)diff|=a[i]^b[i];
 return diff===0;
}
async function readPublic(req,url,limit){
 if(req.method!=='POST')return json({error:'Method not allowed'},405);
 const origin=req.headers.get('Origin');
 if(origin!==url.origin)return json({error:'Origin denied'},403);
 if(req.headers.get('Content-Type')?.split(';')[0]!=='application/json')return bad();
 const reader=req.body?.getReader();if(!reader)return bad();
 const parts=[];let bytes=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.length;if(bytes>limit){await reader.cancel();return bad('Request too large')}parts.push(value)}}finally{reader.releaseLock()}
 const raw=new TextDecoder().decode(Uint8Array.from(parts.flatMap(p=>Array.from(p))));
 let data;
 try{data=JSON.parse(raw)}catch{return bad()}
 if(!data||typeof data!=='object'||Array.isArray(data))return bad();
 return data;
}
async function readAdmin(req){
 if(req.headers.get('Content-Type')?.split(';')[0]!=='application/json')return bad();
 const raw=await req.text();
 if(raw.length>16384)return bad('Request too large');
 let data;
 try{data=JSON.parse(raw)}catch{return bad()}
 if(!data||typeof data!=='object'||Array.isArray(data))return bad();
 return data;
}
async function sendEmail(env,to,subject,text){
 if(typeof env.CONTACT_ENDPOINT!=='string'||!env.CONTACT_ENDPOINT)return false;
 const res=await fetch(env.CONTACT_ENDPOINT,{method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({to,subject,text}),signal:AbortSignal.timeout(8000)});
 return res.ok;
}
function validWebsite(value){
 try{const url=new URL(value);return (url.protocol==='https:'||url.protocol==='http:')&&!!url.hostname&&!url.username&&!url.password}catch{return false}
}
async function inDirectory(env,url,id){
 const shard=await env.ASSETS.fetch(new Request(new URL('/business-index/assets/search-fl.json',url)));
 if(!shard.ok)return null;
 const rows=await shard.json();
 return Array.isArray(rows)&&rows.some(r=>Array.isArray(r)&&r[1]===id&&r[3]==='Marion County');
}
const hash=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),x=>x.toString(16).padStart(2,'0')).join('');
const newToken=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('');
const submissionsEnabled=env=>(env.DIRECTORY_SUBMISSIONS_ENABLED==='true'||env.DIRECTORY_SUBMISSIONS_ENABLED==='1')&&typeof env.DIRECTORY_ADMISSION_CODE==='string'&&env.DIRECTORY_ADMISSION_CODE.length>=32&&typeof env.LISTINGS_ADMIN_TOKEN==='string'&&env.LISTINGS_ADMIN_TOKEN.length>=32&&env.DIRECTORY_ADMISSION_CODE!==env.LISTINGS_ADMIN_TOKEN;
const ready=async(db,env)=>{if(!db||!submissionsEnabled(env))return false;try{await db.prepare('SELECT listing_edit_requests.owner_consent,listing_edit_requests.rights_verified FROM listing_owner_credentials CROSS JOIN listing_request_limits CROSS JOIN listing_claim_history CROSS JOIN listing_edit_requests LIMIT 1').first();return true}catch{return false}};
async function limit(db,env,req,action,max){
 const ip=req.headers.get('CF-Connecting-IP');if(!ip||ip.length>64)return false;
 const actor=await hash(env.LISTINGS_ADMIN_TOKEN+'|'+ip);
 return !!await db.prepare(`INSERT INTO listing_request_limits(action,actor_hash,day,count) VALUES(?,?,?,1)
 ON CONFLICT(action,actor_hash,day) DO UPDATE SET count=count+1 WHERE count<? RETURNING count`).bind(action,actor,today(),max).first();
}
const reviewEvidence=data=>clean(data.review_evidence,2000);
const checkedReceipt=data=>data.contact_verified===true&&data.authority_verified===true&&reviewEvidence(data).length>=12;
const fieldKeys=['phone','website','hours','short_description','services'];
const flagKeys=['is_locally_owned','is_veteran_owned','is_equine','is_family_owned'];
const snapshot=(row,keys)=>Object.fromEntries(keys.map(k=>[k,row[k]??null]));
const updateFields=(db,id,revision,fields)=>db.prepare(`UPDATE listing_state SET ${fields.map(([k])=>k+'=?').join(',')},last_updated=? WHERE business_id=? AND revision=? AND claim_status='approved'`).bind(...fields.map(([,v])=>v),now(),id,revision);

function editableFields(data,flags=false){
 const fields=[];
 const add=(key,max)=>{
  if(data[key]===undefined)return;
  if(typeof data[key]!=='string')return bad();
  fields.push([key,clean(data[key],max)||null]);
 };
 for(const [key,max] of [['phone',120],['website',240],['hours',200],['short_description',1000],['services',2000]]){const result=add(key,max);if(result instanceof Response)return result;}
 const website=fields.find(([key])=>key==='website');
 if(website&&website[1]!==null&&!validWebsite(website[1]))return bad('Website must be an http or https URL.');
 if(flags){
  for(const key of ['is_locally_owned','is_veteran_owned','is_equine','is_family_owned']){
   if(data[key]===undefined)continue;
   const value=data[key];
   if(value===true||value===1||value==='1'||value==='true')fields.push([key,1]);
   else if(value===false||value===0||value==='0'||value==='false')fields.push([key,0]);
   else return bad('Invalid local ownership flag');
  }
 }
 return fields;
}
async function claim(db,data){
 const id=validId(data.id);if(!id)return bad();
 const name=clean(data.name,120),email=clean(data.email,254).toLowerCase(),phone=clean(data.phone,40),proof=clean(data.proof,2000);
 if(!name||!emailPattern.test(email)||proof.length<12||data.consent!==true)return bad('Name, contact, authorization evidence and explicit consent are required.');
 const previous=await db.prepare('SELECT claim_status,revision FROM listing_state WHERE business_id=?').bind(id).first();
 if(previous?.claim_status==='approved')return json({error:'This listing is already verified.'},409);
 if(previous?.claim_status==='pending')return json({error:'A claim for this listing is already pending review.'},409);
 const timestamp=now(),revision=previous?.revision??0;
 const save=previous?db.prepare(`UPDATE listing_state SET claim_status='pending',claimed_by_name=?,claimed_by_email=?,claimed_by_phone=?,claimed_at=?,proof=?,owner_token=NULL,last_updated=? WHERE business_id=? AND revision=? AND claim_status NOT IN ('pending','approved')`).bind(name,email,phone||null,timestamp,proof,timestamp,id,revision):
 db.prepare(`INSERT INTO listing_state(business_id,claim_status,claimed_by_name,claimed_by_email,claimed_by_phone,claimed_at,proof,last_updated,revision)
 VALUES (?,'pending',?,?,?,?,?,?,1) ON CONFLICT DO NOTHING`).bind(id,name,email,phone||null,timestamp,proof,timestamp);
 const receipt=crypto.randomUUID();
 const evidence=JSON.stringify({name,email,phone:phone||null,proof,consent:true,policy:'owner-claim-v2'});
 const results=await db.batch([save,db.prepare(`INSERT INTO listing_claim_history(id,business_id,event,evidence,created_at) SELECT ?,?,'submitted',?,? WHERE changes()=1`).bind(receipt,id,evidence,timestamp)]);
 if(!results[0].meta.changes)return json({error:'Listing changed. Refresh before trying again.'},409);
 return json({ok:true,id,claim_status:'pending',receipt});
}
async function ownerEdit(db,data){
 const id=validId(data.id);if(!id)return bad();
 const token=clean(data.token,200);
 const row=await db.prepare('SELECT * FROM listing_state WHERE business_id=?').bind(id).first();
 if(!row)return json({error:'Listing not found'},404);
 if(row.claim_status!=='approved'||!token)return json({error:'Owner authorization required.'},403);
 const credential=await db.prepare('SELECT token_hash FROM listing_owner_credentials WHERE business_id=? AND expires_at>? AND revoked_at IS NULL').bind(id,Date.now()).first();
 if(!credential||await hash(token)!==credential.token_hash)return json({error:'Owner authorization required.'},403);
 const fields=editableFields(data);if(fields instanceof Response)return fields;
 if(!fields.length||data.consent!==true)return bad('Changes and authorization consent are required.');
 const changed=fields.filter(([key,value])=>value!==(row[key]??null));
 if(!changed.length)return bad('No actual changes supplied.');
 const proposed=Object.fromEntries(changed),before=snapshot(row,changed.map(([k])=>k)),request=crypto.randomUUID();
 const result=await db.prepare(`INSERT INTO listing_edit_requests(id,business_id,base_revision,proposed_json,before_json,created_at,owner_consent)
 SELECT ?,?,?,?,?,?,1 WHERE EXISTS(SELECT 1 FROM listing_state WHERE business_id=? AND revision=? AND claim_status='approved')
 AND EXISTS(SELECT 1 FROM listing_owner_credentials WHERE business_id=? AND token_hash=? AND revoked_at IS NULL AND expires_at>?)
 ON CONFLICT DO NOTHING`).bind(request,id,row.revision,JSON.stringify(proposed),JSON.stringify(before),now(),id,row.revision,id,credential.token_hash,Date.now()).run();
 return result.meta.changes?json({ok:true,status:'pending_review',receipt:request}):json({error:'An edit is pending or authorization changed.'},409);
}
async function submitLead(db,env,data){
 const id=validId(data.id);
 if(!id)return bad();
 const name=clean(data.name,120),email=clean(data.email,254).toLowerCase(),phone=clean(data.phone,40),message=clean(data.message,2000);
 if(!name||!emailPattern.test(email)||!message)return bad('Name, email and message are required.');
 const row=await db.prepare('SELECT claim_status,claimed_by_email,is_featured,featured_until FROM listing_state WHERE business_id=?').bind(id).first();
 if(!row)return json({error:'Listing not found'},404);
 const featuredNow=Number(row.is_featured)===1&&(!row.featured_until||row.featured_until>=today());
 if(row.claim_status!=='approved'&&!featuredNow)return json({error:'This listing is not accepting messages.'},409);
 const result=await db.prepare('INSERT INTO leads (business_id,name,email,phone,message,created_at) VALUES (?,?,?,?,?,?)')
  .bind(id,name,email,phone||null,message,now()).run();
 let sent=false,reason=null;
 const to=row.claim_status==='approved'?row.claimed_by_email:env.CONTACT_FALLBACK_EMAIL;
 if(to&&env.CONTACT_ENDPOINT){
  try{
   sent=await sendEmail(env,to,'Business index contact request',
    `Business: ${id}\nFrom: ${name} <${email}>\nPhone: ${phone||'—'}\n\n${message}`);
  }catch{sent=false;reason='send_failed'}
 }else reason='no_owner_email';
 return json({ok:true,sent,reason});
}
async function adminList(db,url){
 const view=url.searchParams.get('view')||'features',after=url.searchParams.get('after')||'';
 if(view==='audit'){
  const id=validId(url.searchParams.get('id'));if(!id)return bad();
  const {results}=await db.prepare('SELECT id,event,evidence,created_at FROM listing_claim_history WHERE business_id=? ORDER BY created_at DESC LIMIT 100').bind(id).all();
  return json({rows:results});
 }
 if(view==='claims'){
  const {results}=await db.prepare(`SELECT business_id,claimed_by_name,claimed_by_email,claimed_by_phone,claimed_at,proof,revision
   FROM listing_state WHERE claim_status='pending' AND business_id>? ORDER BY business_id LIMIT 51`).bind(after).all();
  const limit=50;
  return json({rows:results.slice(0,limit),next:results.length>limit?results[limit-1].business_id:null,today:today()});
 }
 if(view==='edits'){
 const {results}=await db.prepare("SELECT * FROM listing_edit_requests WHERE status IN ('pending','approved') AND id>? ORDER BY id LIMIT 51").bind(after).all();
 return json({rows:results.slice(0,50),next:results.length>50?results[49].id:null,today:today()});
 }
 if(view==='leads'){
  const {results}=await db.prepare('SELECT id,business_id,name,email,phone,message,created_at,status FROM leads ORDER BY id DESC LIMIT 501').all();
  return json({rows:results,today:today()});
 }
 const {results}=await db.prepare(`SELECT business_id,claim_status,claimed_by_name,claimed_by_email,claimed_by_phone,claimed_at,proof,
   is_featured,featured_until,last_verified,last_updated,is_locally_owned,is_veteran_owned,is_equine,is_family_owned,
   phone,hours,website,short_description,services,revision FROM listing_state WHERE business_id>? ORDER BY business_id LIMIT 501`).bind(after).all();
 const limit=500;
 return json({rows:results.slice(0,limit),next:results.length>limit?results[limit-1].business_id:null,today:today()});
}
async function adminAction(db,data){
 const {id,revision,action}=data||{};
 if(!validId(id)||!Number.isSafeInteger(revision)||revision<0)return bad();
 if(['approve','reject','rotate','revoke'].includes(action)){
  const row=await db.prepare('SELECT * FROM listing_state WHERE business_id=? AND revision=?').bind(id,revision).first();
  if(!row||((action==='approve'||action==='reject')?row.claim_status!=='pending':row.claim_status!=='approved'))return json({error:'Listing changed. Refresh before reviewing again.'},409);
  const note=reviewEvidence(data);
  if(note.length<12||((action==='approve'||action==='rotate')&&!checkedReceipt(data)))return bad('Document independent authority and verified contact before approval; a reason is required.');
  const token=action==='approve'||action==='rotate'?newToken():null,stamp=now(),digest=token?await hash(token):null;
  const state=action==='approve'?'approved':action==='reject'?'rejected':row.claim_status;
  const upd=db.prepare(`UPDATE listing_state SET claim_status=?,owner_token=NULL,last_verified=CASE WHEN ?='approve' THEN ? ELSE last_verified END,last_updated=? WHERE business_id=? AND revision=? AND claim_status=?`).bind(state,action,stamp,stamp,id,revision,row.claim_status);
  const decision=crypto.randomUUID();
  const history=db.prepare(`INSERT INTO listing_claim_history(id,business_id,event,evidence,created_at) SELECT ?,?,?,?,? WHERE changes()=1`).bind(decision,id,{approve:'approved',reject:'rejected',rotate:'rotated',revoke:'revoked'}[action],JSON.stringify({note,contactVerified:data.contact_verified===true,authorityVerified:data.authority_verified===true,revision}),stamp);
  const access=token?db.prepare(`INSERT INTO listing_owner_credentials(business_id,token_hash,expires_at,revoked_at)
  SELECT ?,?,?,NULL WHERE EXISTS(SELECT 1 FROM listing_claim_history WHERE id=?)
  ON CONFLICT(business_id) DO UPDATE SET token_hash=excluded.token_hash,expires_at=excluded.expires_at,revoked_at=NULL`).bind(id,digest,Date.now()+90*86400000,decision):
  db.prepare('UPDATE listing_owner_credentials SET revoked_at=? WHERE business_id=? AND EXISTS(SELECT 1 FROM listing_claim_history WHERE id=?)').bind(stamp,id,decision);
  const results=await db.batch([upd,history,access]);
  if(!results[0].meta.changes)return json({error:'Listing changed. Refresh before reviewing again.'},409);
  return json({saved:true,...(token&&data.private_delivery!==true?{owner_token:token,expires_in_days:90}:{})});
 }
 if(['approve_edit','reject_edit','rollback_edit'].includes(action)){
  const note=reviewEvidence(data);if(note.length<12)return bad('Document source rights/review or rollback reason.');
  const edit=await db.prepare('SELECT * FROM listing_edit_requests WHERE id=? AND business_id=?').bind(clean(data.edit_id,64),id).first();
  if(!edit)return json({error:'Edit request not found'},404);
  const wanted=action==='rollback_edit'?'approved':'pending';
  if(edit.status!==wanted)return json({error:'Edit state changed'},409);
  if(action==='reject_edit'){
   const r=await db.prepare("UPDATE listing_edit_requests SET status='rejected',decided_at=?,evidence=? WHERE id=? AND status='pending'").bind(now(),note,edit.id).run();
   return r.meta.changes?json({saved:true}):json({error:'Edit state changed'},409);
  }
  if(action==='approve_edit'&&(data.rights_verified!==true||edit.owner_consent!==1))return bad('Verify owner publication consent and source rights before publishing.');
  const fields=Object.entries(JSON.parse(action==='rollback_edit'?edit.before_json:edit.proposed_json));
  if(!fields.length||fields.some(([k,v])=>fieldKeys.includes(k)?v!==null&&typeof v!=='string':!flagKeys.includes(k)||![0,1].includes(v)))return bad();
  const rev=action==='rollback_edit'?edit.applied_revision:edit.base_revision;
  if(revision!==rev)return json({error:'Listing changed; review the latest values first.'},409);
  const apply=db.prepare(`UPDATE listing_state SET ${fields.map(([k])=>k+'=?').join(',')},last_updated=? WHERE business_id=? AND revision=? AND claim_status='approved' AND EXISTS(SELECT 1 FROM listing_edit_requests WHERE id=? AND status=?)`).bind(...fields.map(([,v])=>v),now(),id,revision,edit.id,wanted);
  const results=await db.batch([apply,db.prepare(`UPDATE listing_edit_requests SET status=?,decided_at=?,evidence=?,applied_revision=?,rights_verified=CASE WHEN ?='approve_edit' THEN 1 ELSE rights_verified END WHERE id=? AND status=? AND changes()=1`).bind(action==='rollback_edit'?'rolled_back':'approved',now(),note,revision+1,action,edit.id,wanted)]);
  return results[0].meta.changes&&results[1].meta.changes?json({saved:true}):json({error:'Listing changed; review before trying again.'},409);
 }
 if(action==='edit'){
  // Existing operator workflow: explicitly reviewed direct edits only.
  if(data.rights_verified!==true||data.owner_consent!==true||reviewEvidence(data).length<12)return bad('Document owner publication consent, source rights and evidence before publishing.');
  const fields=editableFields(data,true);if(fields instanceof Response)return fields;if(!fields.length)return bad('No changes supplied.');
  const row=await db.prepare('SELECT * FROM listing_state WHERE business_id=? AND revision=? AND claim_status=\'approved\'').bind(id,revision).first();
  if(!row)return json({error:'Listing changed or not approved.'},409);
  const changes=fields.filter(([k,v])=>v!==(row[k]??null));
  if(!changes.length)return bad('No actual changes supplied.');
  const receipt=crypto.randomUUID(),stamp=now();
  const results=await db.batch([updateFields(db,id,revision,changes),db.prepare(`INSERT INTO listing_edit_requests(id,business_id,base_revision,proposed_json,before_json,status,created_at,decided_at,evidence,applied_revision,owner_consent,rights_verified)
  SELECT ?,?,?,?,?,'approved',?,?,?,?,1,1 WHERE changes()=1`).bind(receipt,id,revision,JSON.stringify(Object.fromEntries(changes)),JSON.stringify(snapshot(row,changes.map(([k])=>k))),stamp,stamp,reviewEvidence(data),revision+1)]);
  return results[0].meta.changes&&results[1].meta.changes?json({saved:true,receipt}):json({error:'Listing changed or not approved.'},409);
 }
 return bad('Unknown action');
}

const contactStart='/api/directory-contact-start',contactConfirm='/api/directory-contact-confirm';
const contactFlag=env=>env.DIRECTORY_SELF_SERVICE_ENABLED==='true'&&
 typeof env.DIRECTORY_CONTACT_HMAC==='string'&&env.DIRECTORY_CONTACT_HMAC.length>=32&&
 env.DIRECTORY_CONTACT_HMAC!==env.LISTINGS_ADMIN_TOKEN&&env.DIRECTORY_CONTACT_HMAC!==env.DIRECTORY_ADMISSION_CODE&&
 typeof env.DIRECTORY_TURNSTILE_SECRET==='string'&&env.DIRECTORY_TURNSTILE_SECRET.length>=16&&
 typeof env.LISTINGS_ADMIN_TOKEN==='string'&&env.LISTINGS_ADMIN_TOKEN.length>=32&&
 env.DIRECTORY_CONTACT_TRANSPORT&&typeof env.DIRECTORY_CONTACT_TRANSPORT.fetch==='function';
async function contactReady(db,env){
 if(!db||!contactFlag(env))return false;
 try{
  await db.prepare('SELECT listing_contact_authorizations.receipt,listing_contact_challenges.sent_at,listing_claim_history.event,listing_owner_credentials.token_hash,listing_request_limits.count,listing_edit_requests.owner_consent FROM listing_contact_authorizations CROSS JOIN listing_contact_challenges CROSS JOIN listing_claim_history CROSS JOIN listing_owner_credentials CROSS JOIN listing_request_limits CROSS JOIN listing_edit_requests LIMIT 1').first();
  return true;
 }catch{return false}
}
const contactEmail=value=>{
 if(typeof value!=='string'||value.length>254)return null;
 const v=value.trim().toLowerCase();
 return emailPattern.test(v)&&!/[\u0000-\u001f\u007f]/.test(v)?v:null;
};
async function contactDigest(env,...fields){
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(env.DIRECTORY_CONTACT_HMAC),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(JSON.stringify(fields)))),x=>x.toString(16).padStart(2,'0')).join('');
}
async function contactBot(req,url,env,token){
 if(typeof token!=='string'||!token||token.length>2048)return false;
 const ip=req.headers.get('CF-Connecting-IP');if(!ip||ip.length>64)return false;
 try{
  const res=await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({secret:env.DIRECTORY_TURNSTILE_SECRET,response:token,remoteip:ip}),signal:AbortSignal.timeout(5000)});
  if(!res.ok)return false;
  const r=await res.json();const age=Date.now()-Date.parse(r.challenge_ts);
  return r.success===true&&r.hostname===url.hostname&&r.action==='directory-contact'&&Number.isFinite(age)&&age>=-30000&&age<=300000;
 }catch{return false}
}
async function contactProbe(db,env,req,kind){
 const ip=req.headers.get('CF-Connecting-IP');if(!ip||ip.length>64)return false;
 const actor=await contactDigest(env,'probe-v1',ip);
 return !!await db.prepare(`INSERT INTO listing_request_limits(action,actor_hash,day,count) VALUES(?,?,?,1)
 ON CONFLICT(action,actor_hash,day) DO UPDATE SET count=count+1 WHERE count<30 RETURNING count`).bind('contact-probe-'+kind,actor,today()).first();
}
async function contactLimit(db,env,req,kind,id,contact){
 const ip=req.headers.get('CF-Connecting-IP');if(!ip||ip.length>64)return false;
 const caps=kind==='start'?[20,5,3,3]:[100,20,10,10];
 const day=today();const actors=await Promise.all(['global','ip:'+ip,'id:'+id,'contact:'+contact].map(a=>contactDigest(env,'limit-v1',a)));
 const action='contact-'+kind;
 // One SQLite statement admits all dimensions or none, even under concurrent requests.
 const q=`WITH requested(actor_hash,cap) AS (VALUES (?,?),(?,?),(?,?),(?,?))
 INSERT INTO listing_request_limits(action,actor_hash,day,count)
 SELECT ?,r.actor_hash,?,1 FROM requested r WHERE NOT EXISTS(
 SELECT 1 FROM requested c JOIN listing_request_limits l ON l.actor_hash=c.actor_hash AND l.action=? AND l.day=? WHERE l.count>=c.cap)
 ON CONFLICT(action,actor_hash,day) DO UPDATE SET count=count+1 RETURNING count`;
 const result=await db.prepare(q).bind(...actors.flatMap((a,i)=>[a,caps[i]]),action,day,action,day).all();
 return result.results.length===4;
}
async function hasMandate(db,id,contact,receipt){
 if(!receipt.startsWith('owner-v1:'))return false;
 const record=await db.prepare("SELECT evidence FROM listing_claim_history WHERE id=? AND business_id=? AND event='submitted'").bind(receipt,id).first();
 if(!record)return false;
 const evidence=JSON.parse(record.evidence);
 return evidence.kind==='owner-preauthorization'&&evidence.receipt===receipt&&evidence.contact===contact&&evidence.expires>Date.now();
}
const contactAccepted=()=>json({accepted:true,message:'If this listing contact is eligible, verification instructions will be sent. Otherwise request private review.'},202);
async function startContact(db,env,req,url,data,id,email,contact,ctx){
 if(!ctx||typeof ctx.waitUntil!=='function')return json({error:'Contact verification unavailable.'},503);
 if(!await contactBot(req,url,env,data.turnstile))return json({error:'Verification required.'},403);
 if(!await contactProbe(db,env,req,'start'))return json({error:'Request limit reached.'},429);
 const at=Date.now(),challenge=crypto.randomUUID(),secret=newToken(),expires=at+600000;
 const receipt=await db.prepare(`SELECT receipt FROM listing_contact_authorizations WHERE business_id=? AND contact_hash=? AND expires_at>? AND revoked_at IS NULL`).bind(id,contact,at).first();
 if(!receipt)return contactAccepted();
 const owner=await hasMandate(db,id,contact,receipt.receipt);
 const state=await db.prepare('SELECT claim_status,claimed_by_email FROM listing_state WHERE business_id=?').bind(id).first();
 if(state?.claim_status==='approved'&&(!owner||contactEmail(state.claimed_by_email)!==email))return contactAccepted();
 if(!await contactLimit(db,env,req,'start',id,contact))return json({error:'Request limit reached.'},429);
 const digest=await contactDigest(env,'challenge-v1',challenge,id,contact,receipt.receipt,secret);
 // A single active per-listing reservation survives uncertain send results until expiry.
 // Recovery is limited to the same independently authorized inbox.
 const inserted=await db.prepare(`INSERT INTO listing_contact_challenges(id,business_id,contact_hash,authority_receipt,secret_hash,expires_at)
 SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM listing_contact_authorizations WHERE business_id=? AND contact_hash=? AND receipt=? AND expires_at>? AND revoked_at IS NULL)
 AND NOT EXISTS(SELECT 1 FROM listing_state WHERE business_id=? AND
 (claim_status='pending' OR (claim_status='approved' AND (?=0 OR lower(coalesce(claimed_by_email,''))<>?))))
 AND NOT EXISTS(SELECT 1 FROM listing_owner_credentials WHERE business_id=? AND revoked_at IS NOT NULL)
 AND NOT EXISTS(SELECT 1 FROM listing_contact_challenges WHERE business_id=? AND expires_at>? AND consumed_at IS NULL)
 ON CONFLICT DO NOTHING`).bind(challenge,id,contact,receipt.receipt,digest,expires,id,contact,receipt.receipt,at,id,+owner,email,id,id,at).run();
 if(!inserted.meta.changes)return contactAccepted();
 // An authenticated Cloudflare service binding is required, not an arbitrary URL or applicant destination.

 ctx.waitUntil((async()=>{try{
  const result=await env.DIRECTORY_CONTACT_TRANSPORT.fetch(new Request('https://directory-contact-transport.internal/send',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({to:email,business_id:id,challenge,secret,expires_at:expires}),signal:AbortSignal.timeout(8000)}));
  const accepted=result.ok?await result.json():null;
  if(accepted?.accepted===true&&accepted.challenge===challenge){
   await db.prepare('UPDATE listing_contact_challenges SET sent_at=? WHERE id=? AND sent_at IS NULL AND expires_at>?').bind(Date.now(),challenge,Date.now()).run();
  }
 }catch{/* hold the ambiguous send reservation until expiry */}})());
 return contactAccepted();
}
async function confirmContact(db,env,req,url,data,id,email,contact){
 if(!await contactBot(req,url,env,data.turnstile))return json({error:'Verification required.'},403);
 if(!await contactProbe(db,env,req,'confirm'))return json({error:'Request limit reached.'},429);
 const challenge=typeof data.challenge==='string'&&/^[a-f0-9-]{36}$/.test(data.challenge)?data.challenge:null;
 const secret=typeof data.secret==='string'&&/^[a-f0-9]{64}$/.test(data.secret)?data.secret:null;
 const name=clean(data.name,120),phone=clean(data.phone,40),proof=clean(data.proof,2000);
 if(!challenge||!secret||!name||proof.length<12||data.consent!==true)return bad('Valid contact challenge and authorization evidence with consent are required.');
 const at=Date.now(),stamp=now();
 const current=await db.prepare('SELECT c.authority_receipt,a.expires_at AS grant_expiry FROM listing_contact_challenges c JOIN listing_contact_authorizations a ON a.receipt=c.authority_receipt AND a.business_id=c.business_id AND a.contact_hash=c.contact_hash WHERE c.id=? AND c.business_id=? AND c.contact_hash=?').bind(challenge,id,contact).first();
 const denied=()=>json({error:'Contact verification unavailable, expired, or already used.'},403);
 if(!current)return denied();
 if(!await contactLimit(db,env,req,'confirm',id,contact))return json({error:'Request limit reached.'},429);
 const digest=await contactDigest(env,'challenge-v1',challenge,id,contact,current.authority_receipt,secret);
 const eligible=`id=? AND business_id=? AND contact_hash=? AND authority_receipt=? AND sent_at IS NOT NULL AND consumed_at IS NULL AND expires_at>? AND attempts<5
 AND EXISTS(SELECT 1 FROM listing_contact_authorizations a WHERE a.business_id=listing_contact_challenges.business_id AND a.contact_hash=listing_contact_challenges.contact_hash AND a.receipt=listing_contact_challenges.authority_receipt AND a.expires_at>? AND a.revoked_at IS NULL)
 AND NOT EXISTS(SELECT 1 FROM listing_state WHERE business_id=? AND
 (claim_status='pending' OR (claim_status='approved' AND (?=0 OR lower(coalesce(claimed_by_email,''))<>?))))
 AND NOT EXISTS(SELECT 1 FROM listing_owner_credentials WHERE business_id=? AND revoked_at IS NOT NULL)`;
 const owner=await hasMandate(db,id,contact,current.authority_receipt);
 const args=[challenge,id,contact,current.authority_receipt,at,at,id,+owner,email,id];
 // One D1 transaction: record a failed attempt or consume once, and create pending claim/history only for that exact consumption.
 const decision=crypto.randomUUID();
 const consume=db.prepare(`UPDATE listing_contact_challenges SET attempts=attempts+1,consumed_at=CASE WHEN secret_hash=? THEN ? ELSE NULL END,consumed_receipt=CASE WHEN secret_hash=? THEN ? ELSE NULL END WHERE ${eligible}`).bind(digest,at,digest,decision,...args);
 if(owner)return issueSession(db,{consume,challenge,decision,id,name,email,phone,proof,stamp,receipt:current.authority_receipt,grantExpiry:current.grant_expiry,denied});
 const insert=db.prepare(`INSERT INTO listing_state(business_id,claim_status,claimed_by_name,claimed_by_email,claimed_by_phone,claimed_at,proof,last_updated,revision)
 SELECT ?,'pending',?,?,?,?,?,?,1 WHERE EXISTS(SELECT 1 FROM listing_contact_challenges WHERE id=? AND consumed_receipt=?)
 ON CONFLICT(business_id) DO UPDATE SET claim_status='pending',claimed_by_name=excluded.claimed_by_name,claimed_by_email=excluded.claimed_by_email,claimed_by_phone=excluded.claimed_by_phone,claimed_at=excluded.claimed_at,proof=excluded.proof,owner_token=NULL,last_updated=excluded.last_updated
 WHERE listing_state.claim_status NOT IN ('pending','approved')`).bind(id,name,email,phone||null,stamp,proof,stamp,challenge,decision);
 const evidence=JSON.stringify({name,email,phone:phone||null,proof,consent:true,policy:'owner-claim-contact-v1',contact_verified:true,contact_authorization_receipt:current.authority_receipt,authority_verified:false});
 const history=db.prepare(`INSERT INTO listing_claim_history(id,business_id,event,evidence,created_at) SELECT ?,?,'submitted',?,? WHERE changes()=1`).bind(decision,id,evidence,stamp);
 const result=await db.batch([consume,insert,history]);
 if(result[1].meta.changes!==1||result[2].meta.changes!==1)return denied();
 return json({ok:true,id,claim_status:'pending',receipt:decision,contact_verified:true,authority_verified:false});
}
async function contactRoute(req,env,url,db,ctx){
 if(!await contactReady(db,env))return json({error:'Contact verification is not enabled.'},403);
 const data=await readPublic(req,url,4096);if(data instanceof Response)return data;
 const id=validId(data.id),email=contactEmail(data.email);
 if(!id||!email)return bad();
 if(dispositionBlocked.has(id))return json({error:'Listing history or operator requires separate review.'},403);
 const known=await inDirectory(env,url,id);
 if(known===null)return json({error:'Directory unavailable'},503);
 if(!known)return json({error:'Listing is not in the Marion County directory.'},404);
 const contact=await contactDigest(env,'contact-v1',email);
 return url.pathname===contactStart?startContact(db,env,req,url,data,id,email,contact,ctx):confirmContact(db,env,req,url,data,id,email,contact);
}

async function handle(req,env,url,ctx){
 const db=env.LISTINGS;
 if(url.pathname===contactStart||url.pathname===contactConfirm)return contactRoute(req,env,url,db,ctx);
 if(url.pathname===featured){
  if(req.method!=='GET')return json({},405);
  if(!db)return json([]);
  const {results}=await db.prepare('SELECT business_id FROM listing_state WHERE is_featured=1 AND (featured_until IS NULL OR featured_until>=?)').bind(today()).all();
  return json(results.map(r=>r.business_id).filter(id=>!dispositionBlocked.has(id)));
 }
 if(url.pathname===statePath){
  if(req.method!=='GET')return json({},405);
  if(!db)return json({rows:[],today:today(),submissionsEnabled:false,selfServiceAvailable:false},503);
  const exact=url.searchParams.get('id');if(exact!==null&&!validId(exact))return bad();
  const after=exact??url.searchParams.get('after')??'';
  const limit=exact?1:Math.min(500,Math.max(1,Number(url.searchParams.get('limit'))||500));
  const relation=exact?'=':'>';
  let results;
  const common='business_id,claim_status,is_featured,featured_until,last_verified,last_updated,is_locally_owned,is_veteran_owned,is_equine,is_family_owned';
  // Only exact values with explicit owner consent and an approved rights receipt may leave the private ledger.
  const publicFields=fieldKeys.map(k=>`CASE WHEN claim_status='approved' AND EXISTS(SELECT 1 FROM listing_edit_requests e,json_each(e.proposed_json) p WHERE e.business_id=listing_state.business_id AND e.status='approved' AND e.owner_consent=1 AND e.rights_verified=1 AND p.key='${k}' AND p.value IS listing_state.${k}) THEN ${k} ELSE NULL END AS ${k}`).join(',');
  try{({results}=await db.prepare(`SELECT ${common},${publicFields} FROM listing_state WHERE business_id${relation}? ORDER BY business_id LIMIT ?`).bind(after,limit).all())}
  catch{({results}=await db.prepare(`SELECT ${common},${fieldKeys.map(k=>'NULL AS '+k).join(',')} FROM listing_state WHERE business_id${relation}? ORDER BY business_id LIMIT ?`).bind(after,limit).all())}
  const day=today();
  const rows=results.filter(row=>!dispositionBlocked.has(row.business_id)).map(row=>({...row,
   claim_status:row.claim_status==='approved'?'approved':'unclaimed',
   is_featured:Number(row.is_featured)===1&&(!row.featured_until||row.featured_until>=day)?1:0}));
  return json({rows,next:!exact&&results.length===limit?results[results.length-1].business_id:null,today:day,submissionsEnabled:await ready(db,env),selfServiceAvailable:await contactReady(db,env)});
 }
 if(url.pathname==='/api/directory-owner-config'){
  return json({sitekey:await contactReady(db,env)?env.DIRECTORY_TURNSTILE_SITEKEY||null:null});
 }
 if(url.pathname===ownerPath&&await contactReady(db,env)){
  const data=await readPublic(req,url,4096);if(data instanceof Response)return data;
  if(!validId(data.id)||dispositionBlocked.has(data.id)||!await inDirectory(env,url,data.id))return bad();
  if(!await limit(db,env,req,'edit',20))return json({error:'Request limit reached.'},429);
  data.token=req.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-sentinel-owner=([a-f0-9]{64})(?:;|$)/)?.[1]||'';
  if(data.action==='logout')return logout(db,data);
  if(data.action==='resume'){
   const active=await db.prepare(`SELECT expires_at FROM listing_owner_credentials c JOIN listing_state s USING(business_id)
    WHERE business_id=? AND token_hash=? AND revoked_at IS NULL AND expires_at>? AND s.claim_status='approved'`)
    .bind(data.id,await hash(data.token),Date.now()).first();
   return json({expires:active?.expires_at||null});
  }
  return ownerEdit(db,data);
 }
 if(url.pathname===claimPath||url.pathname===ownerPath||url.pathname===leadPath){
  if(!await ready(db,env))
   return json({error:'Directory submissions are not enabled.'},403);
  if(!db)return json({error:'Listing database unavailable'},503);
  const data=await readPublic(req,url,url.pathname===leadPath?8192:4096);
  if(data instanceof Response)return data;
  const id=validId(data.id);
  if(!id)return bad();
  if(dispositionBlocked.has(id))return json({error:'Listing history or operator requires separate review.'},403);
  const known=await inDirectory(env,url,id);
  if(known===null)return json({error:'Directory unavailable'},503);
  if(!known)return json({error:'Listing is not in the Marion County directory.'},404);
  if(url.pathname===claimPath){
 if(await hash(clean(data.admission,200))!==await hash(env.DIRECTORY_ADMISSION_CODE))return json({error:'Private owner admission code required.'},403);
 if(!await limit(db,env,req,'claim',5))return json({error:'Request limit reached.'},429);
 return claim(db,data);
 }
 if(!await limit(db,env,req,url.pathname===ownerPath?'edit':'lead',20))return json({error:'Request limit reached.'},429);
  if(url.pathname===ownerPath)return ownerEdit(db,data);
  return submitLead(db,env,data);
 }
 if(url.pathname===admin){
  if(!db)return json({error:'Listing database unavailable'},503);
  if(!(await authorized(req,env.LISTINGS_ADMIN_TOKEN)))return json({error:'Invalid administrator key'},401);
  if(req.method==='GET')return adminList(db,url);
  if(req.method!=='POST')return json({},405);
  if(req.headers.get('Origin')!==url.origin)return json({error:'Origin denied'},403);
  const data=await readAdmin(req);
  if(data instanceof Response)return data;
  if(dispositionBlocked.has(data.id))return json({error:'Listing history or operator requires separate review.'},403);
  if(data.action==='feature'){
   const {is_featured,featured_until}=data;
   if(typeof is_featured!=='boolean'||!(featured_until===null||is_featured&&validDate(featured_until)))return bad();
   const shard=await env.ASSETS.fetch(new Request(new URL('/business-index/assets/search-fl.json',url)));
   if(!shard.ok)return json({error:'Shard unavailable'},503);
   if(!(await shard.json()).some(r=>r[1]===data.id&&r[3]==='Marion County'))return bad('Listing is not in the Marion County directory.');
   const revision=Number(data.revision)||0;
   const stmt=revision===0?
    db.prepare('INSERT INTO listing_state (is_featured,featured_until,business_id) VALUES(?,?,?) ON CONFLICT DO NOTHING').bind(+is_featured,featured_until,data.id):
    db.prepare('UPDATE listing_state SET is_featured=?,featured_until=? WHERE business_id=? AND revision=?').bind(+is_featured,featured_until,data.id,revision);
   const result=await stmt.run();
   return result.meta.changes>0?json({saved:true}):json({error:'Listing changed. Refresh before reviewing again.'},409);
  }
  if(['vet_owner','vet_contact'].includes(data.action))return vetOwner(db,env,url,data);
  if(data.action==='withdraw_authority')return withdrawAuthority(db,data);
  if(env.DIRECTORY_SELF_SERVICE_ENABLED==='true')data.private_delivery=true;
  return adminAction(db,data);
 }
 return json({error:'Not found'},404);
}
export default {
 async fetch(req,env,ctx){
  const url=new URL(req.url);
  if(!/^\/api\//.test(url.pathname))return env.ASSETS.fetch(req);
  try{return await handle(req,env,url,ctx)}
  catch{return json({error:'Listing service unavailable'},503)}
 }
};

// Only a private operator can pre-authorize a business representative.
// A contact-only receipt (including domain control) cannot enter this path.
async function vetOwner(db,env,url,data){
 const id=validId(data.id),email=contactEmail(data.email);
 const mandate=data.action==='vet_owner';
 if(!await contactReady(db,env)||!id||!email||data.contact_verified!==true||reviewEvidence(data).length<12||
    !await inDirectory(env,url,id))return bad();
 if(mandate&&(!checkedReceipt(data)||!['registry_and_callback','signed_mandate'].includes(data.method)))return bad();
 const contact=await contactDigest(env,'contact-v1',email);
 const receipt=(mandate?'owner-v1:':'contact-v1:')+crypto.randomUUID(),expires=Date.now()+30*86400000;
 const evidence=JSON.stringify({kind:mandate?'owner-preauthorization':'contact-only',receipt,contact,method:mandate?data.method:'independent-contact',note:reviewEvidence(data),expires});
 const grant=db.prepare(`INSERT INTO listing_contact_authorizations(business_id,contact_hash,receipt,expires_at,revoked_at)
 SELECT ?,?,?,?,NULL WHERE NOT EXISTS(SELECT 1 FROM listing_state WHERE business_id=? AND
 (claim_status='pending' OR (claim_status='approved' AND (?=0 OR lower(coalesce(claimed_by_email,''))<>?))))
 ON CONFLICT(business_id) DO UPDATE SET contact_hash=excluded.contact_hash,receipt=excluded.receipt,expires_at=excluded.expires_at,revoked_at=NULL`).bind(id,contact,receipt,expires,id,+mandate,email);
 const audit=db.prepare(`INSERT INTO listing_claim_history(id,business_id,event,evidence,created_at)
 SELECT ?,?,'submitted',?,? WHERE changes()=1`).bind(receipt,id,evidence,now());
 // Replace existing sessions on re-vetting. Never resurrect an old token.
 const invalidate=db.prepare('UPDATE listing_owner_credentials SET expires_at=0,revoked_at=NULL WHERE business_id=? AND EXISTS(SELECT 1 FROM listing_claim_history WHERE id=?)').bind(id,receipt);
 const [result]=await db.batch([grant,audit,invalidate]);
 return result.meta.changes?json({receipt,expires}):json({error:'Review existing claim first.'},409);
}

async function withdrawAuthority(db,data){
 const id=validId(data.id),note=reviewEvidence(data);
 if(!id||note.length<12)return bad();
 const stamp=now(),at=Date.now(),decision=crypto.randomUUID();
 const withdraw=db.prepare('UPDATE listing_contact_authorizations SET revoked_at=? WHERE business_id=? AND revoked_at IS NULL').bind(at,id);
 // Preserve the former public projection and its revision in private history.
 // Every subsequent write is gated by this transaction's unique receipt.
 const audit=db.prepare(`INSERT INTO listing_claim_history(id,business_id,event,evidence,created_at)
 SELECT ?,?,'revoked',json_object('kind','withdrawal','note',?,'previous',
 json((SELECT json_object('claim_status',claim_status,'revision',revision,'last_verified',last_verified,
 'phone',phone,'website',website,'hours',hours,'short_description',short_description,'services',services,
 'is_locally_owned',is_locally_owned,'is_veteran_owned',is_veteran_owned,'is_equine',is_equine,'is_family_owned',is_family_owned)
 FROM listing_state WHERE business_id=?))),? WHERE changes()=1`).bind(decision,id,note,id,stamp);
 const guard='EXISTS(SELECT 1 FROM listing_claim_history WHERE id=? AND business_id=?)';
 const revoke=db.prepare('UPDATE listing_owner_credentials SET revoked_at=? WHERE business_id=? AND '+guard).bind(stamp,id,decision,id);
 const stale=db.prepare("UPDATE listing_contact_challenges SET expires_at=min(expires_at,?) WHERE business_id=? AND consumed_at IS NULL AND "+guard).bind(at,id,decision,id);
 const reject=db.prepare("UPDATE listing_edit_requests SET status='rejected',decided_at=?,evidence=? WHERE business_id=? AND status='pending' AND "+guard).bind(stamp,'Authority withdrawn: '+decision,id,decision,id);
 // An explicit authority withdrawal is distinct from credential-only revoke.
 // The original profile and reviewed historical receipts remain intact, but
 // neither an old edit nor a former owner's field/flag may reappear on a
 // later claim without fresh consent and review. The revision trigger advances.
 const invalidate=db.prepare(`UPDATE listing_state SET claim_status='unclaimed',owner_token=NULL,last_verified=NULL,last_updated=?,
 phone=NULL,website=NULL,hours=NULL,short_description=NULL,services=NULL,
 is_locally_owned=0,is_veteran_owned=0,is_equine=0,is_family_owned=0
 WHERE business_id=? AND ${guard}`).bind(stamp,id,decision,id);
 const [result]=await db.batch([withdraw,audit,revoke,stale,reject,invalidate]);
 return result.meta.changes?json({receipt:decision}):json({error:'No active authorization.'},409);
}

async function issueSession(db,{consume,challenge,decision,id,name,email,phone,proof,stamp,receipt,grantExpiry,denied}){
 const token=newToken(),expires=Math.min(grantExpiry,Date.now()+1800000);
 // Record the previous status before applying the claim. Every write depends
 // on this transaction's unique consumption receipt, including recovery.
 const evidence=JSON.stringify({receipt,challenge,name,email,phone,proof,consent:true,expires});
 const audit=db.prepare(`INSERT INTO listing_claim_history(id,business_id,event,evidence,created_at)
 SELECT ?,?,CASE WHEN EXISTS(SELECT 1 FROM listing_state WHERE business_id=? AND claim_status='approved')
 THEN 'rotated' ELSE 'approved' END,?,? FROM listing_contact_challenges WHERE id=? AND consumed_receipt=?`)
 .bind(decision,id,id,evidence,stamp,challenge,decision);
 const approve=db.prepare(`INSERT INTO listing_state(business_id,claim_status,claimed_by_name,claimed_by_email,claimed_by_phone,claimed_at,proof,last_updated,last_verified)
 SELECT ?,'approved',?,?,?,?,?,?,? FROM listing_claim_history WHERE id=? AND event='approved'
 ON CONFLICT(business_id) DO UPDATE SET claim_status='approved',claimed_by_name=excluded.claimed_by_name,
 claimed_by_email=excluded.claimed_by_email,claimed_by_phone=excluded.claimed_by_phone,claimed_at=excluded.claimed_at,
 proof=excluded.proof,last_updated=excluded.last_updated,last_verified=excluded.last_verified,owner_token=NULL`)
 .bind(id,name,email,phone||null,stamp,proof,stamp,stamp,decision);
 const access=db.prepare(`INSERT INTO listing_owner_credentials(business_id,token_hash,expires_at,revoked_at)
 SELECT ?,?,?,NULL FROM listing_claim_history WHERE id=?
 ON CONFLICT(business_id) DO UPDATE SET token_hash=excluded.token_hash,expires_at=excluded.expires_at`)
 .bind(id,await hash(token),expires,decision);
 const results=await db.batch([consume,audit,approve,access]);
 if(results[3].meta.changes!==1)return denied();
 return sessionResponse({receipt:decision,claim_status:'approved',expires},token);
}

function sessionResponse(data,token=''){
 const response=json(data);
 response.headers.set('Set-Cookie',`__Host-sentinel-owner=${token}; Max-Age=${token?1800:0}; Path=/; HttpOnly; Secure; SameSite=Strict`);
 return response;
}

async function logout(db,data){
 const end=db.prepare('UPDATE listing_owner_credentials SET expires_at=0 WHERE business_id=? AND token_hash=? AND expires_at>? AND revoked_at IS NULL')
 .bind(data.id,await hash(clean(data.token,200)),Date.now());
 const audit=db.prepare("INSERT INTO listing_claim_history(id,business_id,event,evidence,created_at) SELECT ?,?,'revoked',?,? WHERE changes()=1")
 .bind(crypto.randomUUID(),data.id,JSON.stringify({kind:'logout'}),now());
 await db.batch([end,audit]);
 return sessionResponse({signedOut:true});
}
