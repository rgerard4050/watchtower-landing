import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {ownerSubmission,ownerSubmissionRow} from './marion-owner-submission.mjs';
const spec=JSON.parse(readFileSync(new URL('./marion-reviewed-dispositions.json',import.meta.url),'utf8'));
const sha=b=>createHash('sha256').update(b).digest('hex');
const esc=v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const idPattern=/^place-[a-f0-9-]{36}$/;
export const dispositions=new Map(spec.records.map(r=>[r.id,r]));
export const historic=new Set(spec.records.filter(r=>r.historical).map(r=>r.id));
export const blocked=new Set(dispositions.keys());
const base='/business-index', origin='https://directory.ocalaassetsecurity.com';
assert.equal(dispositions.size,33);assert.equal(historic.size,29);
for(const r of dispositions.values()){
 assert(idPattern.test(r.id)&&r.contact_suppressed&&r.review_date==='2027-01-01'&&(r.source_urls.length>0||r.private_registry_corroboration?.length));
 assert(r.related.every(id=>idPattern.test(id)));
 for(const v of r.source_urls){const u=new URL(v);assert(u.protocol==='https:'&&!u.username&&!u.password);}
}
export function projectRows(bytes){
 const rows=JSON.parse(bytes), ids=new Set(rows.map(r=>r[1]));
 const owner=rows.filter(r=>r[1]===ownerSubmission.id);assert(owner.length<=1);if(owner.length)assert.deepEqual(owner[0],ownerSubmissionRow,'Owner-approved public fields changed');
 assert.equal(sha(owner.length?JSON.stringify(rows.filter(r=>r[1]!==ownerSubmission.id)):bytes),spec.search_sha256,'Original search baseline changed');
 assert.equal(ids.size,10464+owner.length);assert.equal(rows.length,ids.size);
 for(const r of rows){const d=dispositions.get(r[1]);if(!d)continue;
  assert.equal(sha(JSON.stringify(r)),d.row_sha256);assert.equal(r[0],d.original_name);assert(d.related.every(id=>ids.has(id)));
  if(!d.historical)r[0]=d.display_name;
 }
 return rows;
}
export function projectCoords(bytes){
 assert.equal(sha(bytes),spec.coordinates_sha256,'Map baseline changed');const data=JSON.parse(bytes);assert.equal(Object.keys(data).length,7462);
 for(const id of historic)data[id]===undefined||delete data[id];assert.equal(Object.keys(data).length,7435);return data;
}
const idUrl=id=>origin+base+'/profiles/'+id;
const historicalNote=d=>'<p class="notice">'+esc(d.status)+'. Review dated '+esc(d.review_date)+'. This is a location-specific historical record; no current operation or company-wide closure is claimed.</p>';
const operatorNote=d=>'<p class="notice">Published operator correction: '+esc(d.original_name)+' was the former source label. Current operating status is not independently verified. Contact and owner information remain withheld pending separate review. Review dated '+esc(d.review_date)+'.</p>';
const evidence=d=>'<h2>Review sources</h2><ul>'+d.source_urls.map((v,i)=>'<li><a href="'+esc(v)+'" rel="noopener noreferrer">Dated review source '+(i+1)+'</a></li>').join('')+'</ul>'+(d.private_registry_corroboration?.length?'<p>Registry corroboration reviewed privately: '+esc(d.private_registry_corroboration.join(', '))+'. No registry identifiers are published.</p>':'');
export function projectProfile(bytes,d){
 const h=bytes.toString('utf8');assert.equal(sha(bytes),d.before_sha256,'Profile baseline changed: '+d.id);
 assert(h.includes('href="'+idUrl(d.id)+'"'));
 const article=h.match(/<article class="profile"[\s\S]*?<\/article>/)?.[0];assert(article,d.id);
 const crumb=article.match(/<nav class="breadcrumb"[\s\S]*?<\/nav>/)?.[0];
 const facts=article.match(/<dl class="facts">[\s\S]*?<\/dl>/)?.[0];
 const source=article.match(/<h2>Source and verification<\/h2>[\s\S]*?(?=<\/article>)/)?.[0];
 const qr=article.match(/<button type="button" class="cta-secondary qr-code-button"[\s\S]*?<\/button>/)?.[0];
 const correction=article.match(/<a class="cta-secondary" href="[^"]+&amp;type=correction">Suggest a correction<\/a>/)?.[0];
 assert(crumb&&facts&&source&&qr&&correction,'Missing profile structure '+d.id);
 const renamed=x=>d.historical?x:x.replaceAll(esc(d.original_name),esc(d.display_name)).replaceAll(encodeURIComponent(d.original_name),encodeURIComponent(d.display_name));
 const related=d.related.length?'<h2>'+(d.kind==='historical_location_reference'?'Preferred directory listing':'Related historical record')+'</h2><ul>'+d.related.map(id=>'<li><a href="'+base+'/profiles/'+id+'">'+(historic.has(id)?'View related historical record':d.kind==='historical_location_reference'?'View preferred published listing':'View related published listing')+'</a></li>').join('')+'</ul>':'';
 const profile='<article class="profile" data-reviewed-disposition="'+(d.historical?'historical':'operator')+'">'+renamed(crumb)+'<p class="eyebrow">'+(d.historical?'Historical directory record':'Publisher-listed operator correction')+'</p><h1>'+esc(d.display_name)+'</h1>'+(d.historical?historicalNote(d):operatorNote(d))+ (d.historical?facts.replace('Published address','Historical published address'):facts)+'<div class="profile-actions">'+renamed(correction)+' '+renamed(qr)+'</div>'+related+source+evidence(d)+'</article>';
 let out=h.replace(article,()=>profile);
 const oldTitle=h.match(/<title>([^<]*)<\/title>/)[1];
 const title=d.historical?oldTitle.replace(' | Sentinel',' (historical listing) | Sentinel'):renamed(oldTitle);
 const desc=title.replace(' | Sentinel','')+'. '+(d.historical?'Historical location record; not a current operating listing.':'Published operator correction; current operating status not independently verified.');
 out=out.replace(/<title>[^<]*<\/title>/,()=>'<title>'+title+'</title>').replace(/<meta name="description" content="[^"]*">/,()=>'<meta name="description" content="'+desc+'">').replace(/<meta property="og:title" content="[^"]*">/,()=>'<meta property="og:title" content="'+title+'">').replace(/<meta property="og:description" content="[^"]*">/,()=>'<meta property="og:description" content="'+desc+'">');
 let businesses=0;out=out.replace(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g,(tag,json)=>{const parsed=JSON.parse(json);const project=p=>{if(p['@type']==='LocalBusiness'){businesses++;
 if(d.historical)return {'@context':'https://schema.org','@type':'WebPage','@id':idUrl(d.id),name:d.display_name,url:idUrl(d.id),description:'Historical directory location record'};
 p.name=d.display_name;for(const k of ['telephone','sameAs','openingHours','openingHoursSpecification','url'])delete p[k];p.url=idUrl(d.id);
 }else if(p['@type']==='BreadcrumbList'&&!d.historical){for(const e of p.itemListElement||[])if(e.item===idUrl(d.id))e.name=d.display_name;}return p;};const data=Array.isArray(parsed)?parsed.map(project):project(parsed);return '<script type="application/ld+json">'+JSON.stringify(data).replaceAll('<','\\u003c')+'</script>';});
 assert.equal(businesses,1,d.id+' expected one business definition');
 assert(!out.includes('href="tel:')&&!out.includes('Visit business website</a>')&&!out.includes('?claim='+d.id)&&!out.includes('Request a free website</a>'),d.id+' stale active action');
 assert(out.includes('rel="canonical" href="'+idUrl(d.id)+'"'),d.id+' canonical');
 return out;
}
// Only generate public status/visibility, never the private evidence proposal or original raw records.
export function publicProjection(){return {historical:[...historic].sort(),operator:[...blocked].filter(id=>!historic.has(id)).sort()};}
export function projectBrowse(html){
 return html.replace(/<ul class="directory-links listings"[^>]*>[\s\S]*?<\/ul>/g,ul=>{
  const archived=[];
  const current=ul.replace(/<li><a href="\/business-index\/profiles\/(place-[a-f0-9-]{36})">[\s\S]*?<\/a><\/li>/g,(item,id)=>{const d=dispositions.get(id);if(!d)return item;
   if(d.historical){archived.push('<li><a href="'+base+'/profiles/'+id+'">'+esc(d.display_name)+' (historical record)</a></li>');return '';}
   return item.replace('>'+esc(d.original_name),()=> '>'+esc(d.display_name));});
  return current+(archived.length?'<section class="historical-records"><h2>Historical records on this page</h2><p>Excluded from current directory search and map pins.</p><ul class="directory-links">'+archived.join('')+'</ul></section>':'');
 }).replace(/<section class="related-businesses"[\s\S]*?<\/section>/g,section=>section.replace(/<li><a href="\/business-index\/profiles\/(place-[a-f0-9-]{36})">[\s\S]*?<\/a><\/li>/g,(item,id)=>historic.has(id)?'':dispositions.has(id)?item.replace('>'+esc(dispositions.get(id).original_name),()=> '>'+esc(dispositions.get(id).display_name)):item));
}
export function projectMappedAddresses(bytes){const v=JSON.parse(bytes);return v.filter(([,id])=>!historic.has(id));}
export {spec};

// An integrated export stage: generator first derives the unchanged frozen public
// baseline, then this projection validates exact source hashes before any output
// mutation. Original release and private evidence are not changed or copied.
export function renderProjectionWorker(text){
 const marker='/* REVIEWED_DISPOSITION_IDS */ []';
 assert.equal(text.split(marker).length,2,'Worker projection marker missing or duplicated');
 return text.replace(marker,()=>JSON.stringify([...blocked].sort()));
}
export function projectPage(html,path){
 const result=projectBrowse(html);
 if(path==='index.html')return result.replaceAll('Search 10,464 Marion County business listings','Search 10,435 Marion County directory listings (29 historical records retained)').replaceAll('Search 10,465 Marion County business listings','Search 10,436 Marion County directory listings (29 historical records retained)');
 // The existing page count and pager are for all preserved published records,
 // including archived records. Only active entries stay in the current list.
 if(/^(?:locations|industries)(?:\/|\.html)/.test(path)||/class="directory-links listings"[^>]*data-start=/.test(result))return result.replace(/(<p class="lede">[\d,]+ Marion County )(business(?:es)?)(<\/p>)/,(_,a,b,c)=>a+'published records (including historical records)'+c);
 return result;
}
export function applyDispositionStage(root){
 const dir=join(root,'business-index'),get=n=>readFileSync(join(dir,n)),put=(n,data)=>writeFileSync(join(dir,n),data);
 const rows=projectRows(get('assets/search-fl.json')),coords=projectCoords(get('assets/marion-coordinates.json'));
 const pages=new Map([...dispositions.values()].map(d=>['profiles/'+d.id+'.html',projectProfile(get('profiles/'+d.id+'.html'),d)]));
 // Verify all anticipated inputs before writing any transformed bytes.
 const addresses=projectMappedAddresses(get('assets/mapped-addresses.json'));
 const worker=renderProjectionWorker(readFileSync(join(root,'_worker.js'),'utf8'));
 for(const [f,h] of pages)put(f,h);
 put('assets/search-fl.json',JSON.stringify(rows));put('assets/marion-coordinates.json',JSON.stringify(coords));
 put('assets/mapped-addresses.json',JSON.stringify(addresses));put('assets/listing-dispositions.json',JSON.stringify(publicProjection()));
 writeFileSync(join(root,'_worker.js'),worker);
 for(const e of readdirSync(dir,{recursive:true,withFileTypes:true})){
  if(!e.isFile()||!e.name.endsWith('.html'))continue;
  const path=join(e.parentPath,e.name),rel=path.slice(dir.length+1).replaceAll('\\','/');
  const h=readFileSync(path,'utf8'),next=projectPage(h,rel);
  if(next!==h)writeFileSync(path,next);
 }
 console.log({retainedProfiles:rows.length,historical:historic.size,activeSearch:rows.length-historic.size,activePins:Object.keys(coords).length,operatorCorrections:blocked.size-historic.size});
}
