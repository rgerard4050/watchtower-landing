import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {ownerSubmission,ownerSubmissionRow} from '../marion-owner-submission.mjs';
const rings=JSON.parse(readFileSync(new URL('marion-rings.json',import.meta.url)));
export function inside(pair){
 if(!Array.isArray(pair)||pair.length!==2||!pair.every(Number.isFinite))return false;
 const [y,x]=pair;
 let ok=false;
 for(const ring of rings)for(let i=1;i<ring.length;i++){
  const [a,b]=ring[i-1],[c,d]=ring[i];
  if((b>y)!==(d>y)&&x<(c-a)*(y-b)/(d-b)+a)ok=!ok;
 }
 return ok;
}
export function validate(rows,coords){
 const ids=new Set(rows.map(r=>r[1]));
 const entries=Object.entries(coords);
 // 8,340 release records, or 8,314 after the 26 audited exact-duplicate copies are removed.
 const owner=rows.filter(r=>r[1]===ownerSubmission.id);
 if(owner.length){assert.equal(owner.length,1);assert.deepEqual(owner[0],ownerSubmissionRow);assert.equal(ids.size,10465);assert(!Object.hasOwn(coords,ownerSubmission.id),'Owner city-level profile cannot receive a pin');}
 else assert([8340,8314,8316,10464].includes(ids.size),'Unexpected Marion listing count '+ids.size);
 if(ids.size===8340)assert.equal(entries.length,7475);
 else assert(entries.length<=7475,'More coordinates than the release');
 const points={};
 for(const [id,p] of entries){
  assert(ids.has(id)&&inside(p),'Unmatched or invalid coordinate '+id);
  points[id]=p;
 }
 console.log({validated:entries.length,distinctPoints:new Set(entries.map(([,p])=>String(p))).size,missing:ids.size-entries.length});
 return points;
}
const key=s=>s.normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]+/g,' ').trim();
if(import.meta.url===pathToFileURL(process.argv[1]).href){
 const [root,report,batch]=process.argv.slice(2);
 const read=p=>readFileSync(join(root,'business-index',p),'utf8');
 const rows=JSON.parse(read('assets/search-fl.json'));
 const coords=validate(rows,JSON.parse(read('assets/marion-coordinates.json')));
 const pending=rows.filter(r=>!coords[r[1]]).map(([name,id,city])=>{
  const address=read('profiles/'+id+'.html').match(/<dt>Published address<\/dt><dd>([^<]+)<\/dd>/)[1].replaceAll('&amp;','&');
  return {id,name,city,address,key:key(address)};
 });
 const queue=Map.groupBy(pending,r=>r.key);
 // Offline batch geocoder. No paid or network fallback. Never publish automatically.
 const candidates=batch?JSON.parse(readFileSync(batch,'utf8')):[];
 assert(Array.isArray(candidates)&&candidates.length<=50000);
 const lookup=Map.groupBy(candidates,c=>key(c.address));
 const review=[];
 for(const [address,records] of queue){
  const matches=lookup.get(address)||[];
  const c=matches[0];
  const accepted=matches.length===1 && c.precision==='rooftop' && Number.isFinite(c.confidence)
   && c.confidence>=0.98 && c.confidence<=1 && c.source && c.license && c.sourceId
   && Number.isFinite(Date.parse(c.observedAt)) && inside(c.latLon) && c.costUSD===0;
  review.push({address:records[0].address,records,proposal:accepted?c:null,
    status:accepted?'review':matches.length?'ambiguous or rejected':'unmatched'});
 }
 writeFileSync(report,JSON.stringify({costUSD:0,missing:pending.length,uniqueAddresses:queue.size,review},null,2));
 console.log('Unique missing addresses',queue.size);
}
