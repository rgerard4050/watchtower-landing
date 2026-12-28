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
 if(origin&&origin!==url.origin)return json({error:'Origin denied'},403);
 if(req.headers.get('Content-Type')?.split(';')[0]!=='application/json')return bad();
 const raw=await req.text();
 if(raw.length>limit)return bad('Request too large');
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
 try{const url=new URL(value);return (url.protocol==='https:'||url.protocol==='http:')&&!!url.hostname}catch{return false}
}
async function inDirectory(env,url,id){
 const shard=await env.ASSETS.fetch(new Request(new URL('/business-index/assets/search-fl.json',url)));
 if(!shard.ok)return null;
 const rows=await shard.json();
 return Array.isArray(rows)&&rows.some(r=>Array.isArray(r)&&r[1]===id&&r[3]==='Marion County');
}
const submissionsEnabled=env=>env.DIRECTORY_SUBMISSIONS_ENABLED==='true'||env.DIRECTORY_SUBMISSIONS_ENABLED==='1';
function editableFields(data,flags=false){
 const fields=[];
 const add=(key,max)=>{
  if(data[key]===undefined)return;
  if(typeof data[key]!=='string')return bad();
  fields.push([key,clean(data[key],max)||null]);
 };
 add('phone',120);add('website',240);add('hours',200);add('short_description',1000);add('services',2000);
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
 const id=validId(data.id);
 if(!id)return bad();
 const name=clean(data.name,120),email=clean(data.email,254).toLowerCase(),phone=clean(data.phone,40),proof=clean(data.proof,2000);
 if(!name||!emailPattern.test(email))return bad('Name and a valid email are required.');
 const existing=await db.prepare('SELECT claim_status FROM listing_state WHERE business_id=?').bind(id).first();
 const token=crypto.randomUUID();
 const timestamp=now();
 if(existing?.claim_status==='approved')return json({error:'This listing is already verified.'},409);
 if(existing?.claim_status==='pending')return json({error:'A claim for this listing is already pending review.'},409);
 if(existing){
  const result=await db.prepare(`UPDATE listing_state SET claim_status='pending',claimed_by_name=?,claimed_by_email=?,claimed_by_phone=?,claimed_at=?,proof=?,owner_token=?,last_updated=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   WHERE business_id=? AND claim_status NOT IN ('pending','approved')`).bind(name,email,phone||null,timestamp,proof||null,token,id).run();
  if(!result.meta.changes)return json({error:'Listing changed. Refresh before trying again.'},409);
  // The owner token stays server-side until an administrator approves the claim.
  return json({ok:true,id,claim_status:'pending'});
 }
 const result=await db.prepare(`INSERT INTO listing_state
  (business_id,claim_status,claimed_by_name,claimed_by_email,claimed_by_phone,claimed_at,proof,owner_token,last_updated,revision)
  VALUES (?, 'pending', ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'), 1)`)
  .bind(id,name,email,phone||null,timestamp,proof||null,token).run();
 if(!result.meta.changes)return json({error:'Unable to submit claim. Try again.'},409);
 return json({ok:true,id,claim_status:'pending'});
}
async function ownerEdit(db,data){
 const id=validId(data.id);
 if(!id)return bad();
 const token=clean(data.token,200);
 const row=await db.prepare('SELECT claim_status,owner_token FROM listing_state WHERE business_id=?').bind(id).first();
 if(!row)return json({error:'Listing not found'},404);
 if(row.claim_status!=='approved')return json({error:'Only approved listings can be edited.'},403);
 if(!token||!row.owner_token||token!==row.owner_token)return json({error:'Owner authorization required.'},403);
 const fields=editableFields(data);
 if(fields instanceof Response)return fields;
 if(!fields.length)return bad('No changes supplied.');
 const set=fields.map(([key])=>key+'=?').join(',');
 const result=await db.prepare(`UPDATE listing_state SET ${set},last_updated=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE business_id=?`)
  .bind(...fields.map(([,value])=>value),id).run();
 if(!result.meta.changes)return json({error:'Listing changed. Refresh before trying again.'},409);
 const saved=await db.prepare('SELECT last_updated FROM listing_state WHERE business_id=?').bind(id).first();
 return json({ok:true,last_updated:saved?.last_updated||null});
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
 if(view==='leads'){
  const {results}=await db.prepare('SELECT id,business_id,name,email,phone,message,created_at,status FROM leads ORDER BY id DESC LIMIT 501').all();
  return json({rows:results,today:today()});
 }
 const {results}=await db.prepare(`SELECT business_id,claim_status,claimed_by_name,claimed_by_email,claimed_by_phone,claimed_at,proof,
   is_featured,featured_until,last_verified,last_updated,is_locally_owned,is_veteran_owned,is_equine,is_family_owned,
   phone,hours,website,short_description,services,revision,
   CASE WHEN claim_status='approved' THEN owner_token END AS owner_token FROM listing_state WHERE business_id>? ORDER BY business_id LIMIT 501`).bind(after).all();
 const limit=500;
 return json({rows:results.slice(0,limit),next:results.length>limit?results[limit-1].business_id:null,today:today()});
}
async function adminAction(db,data){
 const {id,revision,action}=data||{};
 if(!validId(id)||!Number.isSafeInteger(revision)||revision<0)return bad();
 if(action==='approve'||action==='reject'){
  const update=action==='approve'
   ?"claim_status='approved',last_verified=strftime('%Y-%m-%dT%H:%M:%fZ','now'),last_updated=strftime('%Y-%m-%dT%H:%M:%fZ','now')"
   :"claim_status='rejected',last_updated=strftime('%Y-%m-%dT%H:%M:%fZ','now')";
  const result=await db.prepare(`UPDATE listing_state SET ${update} WHERE business_id=? AND revision=? AND claim_status='pending'`)
   .bind(id,revision).run();
  if(!result.meta.changes)return json({error:'Listing changed. Refresh before reviewing again.'},409);
  if(action==='reject')return json({saved:true});
  // Approval activates the owner token so the administrator can deliver it to the verified owner.
  let row=await db.prepare('SELECT owner_token FROM listing_state WHERE business_id=?').bind(id).first();
  if(!row?.owner_token){
   await db.prepare('UPDATE listing_state SET owner_token=? WHERE business_id=? AND owner_token IS NULL').bind(crypto.randomUUID(),id).run();
   row=await db.prepare('SELECT owner_token FROM listing_state WHERE business_id=?').bind(id).first();
  }
  return json({saved:true,owner_token:row?.owner_token||null});
 }
 if(action==='edit'){
  const fields=editableFields(data,true);
  if(fields instanceof Response)return fields;
  if(!fields.length)return bad('No changes supplied.');
  const set=fields.map(([key])=>key+'=?').join(',');
  const result=await db.prepare(`UPDATE listing_state SET ${set},last_updated=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   WHERE business_id=? AND revision=? AND claim_status='approved'`).bind(...fields.map(([,value])=>value),id,revision).run();
  return result.meta.changes>0?json({saved:true}):json({error:'Listing changed or not approved. Refresh before trying again.'},409);
 }
 return bad('Unknown action');
}
async function handle(req,env,url){
 const db=env.LISTINGS;
 if(url.pathname===featured){
  if(req.method!=='GET')return json({},405);
  if(!db)return json([]);
  const {results}=await db.prepare('SELECT business_id FROM listing_state WHERE is_featured=1 AND (featured_until IS NULL OR featured_until>=?)').bind(today()).all();
  return json(results.map(r=>r.business_id));
 }
 if(url.pathname===statePath){
  if(req.method!=='GET')return json({},405);
  if(!db)return json({rows:[],today:today(),submissionsEnabled:false},503);
  const after=url.searchParams.get('after')||'';
  const limit=Math.min(500,Math.max(1,Number(url.searchParams.get('limit'))||500));
  const {results}=await db.prepare(`SELECT business_id,claim_status,is_featured,featured_until,last_verified,last_updated,
   is_locally_owned,is_veteran_owned,is_equine,is_family_owned,
   phone,hours,website,short_description,services
   FROM listing_state WHERE business_id>? ORDER BY business_id LIMIT ?`).bind(after,limit).all();
  const day=today();
  const rows=results.map(row=>({...row,
   claim_status:row.claim_status==='approved'?'approved':'unclaimed',
   is_featured:Number(row.is_featured)===1&&(!row.featured_until||row.featured_until>=day)?1:0}));
  return json({rows,next:results.length===limit?results[results.length-1].business_id:null,today:day,submissionsEnabled:submissionsEnabled(env)});
 }
 if(url.pathname===claimPath||url.pathname===ownerPath||url.pathname===leadPath){
  if(!submissionsEnabled(env))
   return json({error:'Directory submissions are not enabled.'},403);
  if(!db)return json({error:'Listing database unavailable'},503);
  const data=await readPublic(req,url,url.pathname===leadPath?8192:4096);
  if(data instanceof Response)return data;
  const id=validId(data.id);
  if(!id)return bad();
  const known=await inDirectory(env,url,id);
  if(known===null)return json({error:'Directory unavailable'},503);
  if(!known)return json({error:'Listing is not in the Marion County directory.'},404);
  if(url.pathname===claimPath)return claim(db,data);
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