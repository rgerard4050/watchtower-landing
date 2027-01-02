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
  return json({saved:true,...(token?{owner_token:token,expires_in_days:90}:{})});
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
async function handle(req,env,url){
 const db=env.LISTINGS;
 if(url.pathname===featured){
  if(req.method!=='GET')return json({},405);
  if(!db)return json([]);
  const {results}=await db.prepare('SELECT business_id FROM listing_state WHERE is_featured=1 AND (featured_until IS NULL OR featured_until>=?)').bind(today()).all();
  return json(results.map(r=>r.business_id).filter(id=>!dispositionBlocked.has(id)));
 }
 if(url.pathname===statePath){
  if(req.method!=='GET')return json({},405);
  if(!db)return json({rows:[],today:today(),submissionsEnabled:false},503);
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
  return json({rows,next:!exact&&results.length===limit?results[results.length-1].business_id:null,today:day,submissionsEnabled:await ready(db,env)});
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
  return adminAction(db,data);
 }
 return json({error:'Not found'},404);
}
export default {
 async fetch(req,env){
  const url=new URL(req.url);
  if(!/^\/api\//.test(url.pathname))return env.ASSETS.fetch(req);
  try{return await handle(req,env,url)}
  catch{return json({error:'Listing service unavailable'},503)}
 }
};