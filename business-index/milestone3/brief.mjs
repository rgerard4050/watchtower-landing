import fs from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const [source,dest]=process.argv.slice(2);
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const records=fs.readdirSync(source).filter(x=>x.endsWith('.json')).map(file=>{
 const {sha256,...r}=JSON.parse(fs.readFileSync(join(source,file)));
 assert.equal(createHash('sha256').update(JSON.stringify(r)).digest('hex'),sha256);
 assert.match(r.registrySource,/^https:\/\/search\.sunbiz\.org\//);
 const u=new URL(r.website);
 assert.equal(u.protocol,'https:');
 const {home,sitemap,sample,title}=r.evidence;
 const label=title?.replaceAll('&amp;','&').replaceAll('&#39;',"'")||'Title unavailable';
 return {id:'FL-'+r.registration,site:r.website,host:u.hostname.replace(/^www\./,''),source:r.registrySource,reviewed:r.priorReview,checked:r.checked,
  status:home?.status??null,title:label,truncated:home?.truncated??null,sitemap:sitemap?.status??null,xml:sitemap?.xmlSignature===true,
  sample:sample?.url??null,sampleStatus:sample?.status??null,digest:sha256};
}).sort((a,b)=>a.host.localeCompare(b.host));
assert.ok(records.length>0&&new Set(records.map(r=>r.id)).size===records.length);
const when=new Intl.DateTimeFormat('en-US',{dateStyle:'long',timeZone:'America/New_York'}).format(new Date(records[0].checked));
const count=f=>records.filter(f).length;
const table=records.map(r=>'<tr><td><a href="'+esc(r.site)+'">'+esc(r.host)+'</a><br><a class="reg" href="'+esc(r.source)+'">'+esc(r.id)+'</a></td><td>'+esc(r.title)+(r.truncated?' *':'')+'</td><td>'+esc(r.status??'—')+'</td><td>'+(r.xml&&r.sitemap===200?'XML seen':'Review')+'</td><td>'+esc(r.sample?new URL(r.sample).pathname+' · '+r.sampleStatus:'No sample')+'</td></tr>').join('');
const next=records.filter(r=>r.title.length<15&&r.status===200);
const html='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ocala area • Website availability review</title><style>@page{size:letter landscape;margin:12mm}*{box-sizing:border-box}body{font:15px/1.42 system-ui;color:#173443;margin:0 auto;max-width:1140px;padding:24px}header{border-top:6px solid #127566;padding-top:12px;display:flex;justify-content:space-between;color:#156358;font-weight:700}h1{font-size:32px;letter-spacing:-1px;margin:17px 0 5px}p{margin:6px 0 15px}table{border-collapse:collapse;width:100%;table-layout:fixed}th,td{font-size:13px;text-align:left;padding:9px;border-bottom:1px solid #b2cace;overflow-wrap:anywhere}th{background:#11374a;color:white}th:first-child{width:24%}th:nth-child(2){width:35%}th:nth-child(3){width:8%}th:nth-child(4){width:12%}a{color:#02665f;font-weight:650}.reg{font-size:11px;color:#4c5d6b;font-weight:500}section{padding:12px 16px;background:#e8f6f3;margin:18px 0 12px}footer{font-size:12px;color:#3c5863} @media print{body{padding:0}tr{break-inside:avoid}}@media screen and (max-width:700px){body{padding:14px}header{display:block}thead{display:none}td{display:block;border:0;padding:3px 0}tr{display:block;border-top:1px solid;padding:12px 0}td:nth-child(3):before{content:"Home HTTP "}td:nth-child(4):before{content:"Sitemap · "}}</style><header>WATCHTOWER &nbsp; / &nbsp; BUSINESS INDEX <span>'+when+' · Eastern</span></header><h1>Ocala area website availability</h1><p>'+count(r=>r.status===200)+' of '+records.length+' homepages returned HTTP 200. We found XML sitemap markers on '+count(r=>r.xml)+' sites and checked '+count(r=>r.sample)+' additional pages without submitting any forms.</p><table><thead><tr><th>Website / Florida filing</th><th>Observed homepage title</th><th>HTTP</th><th>Sitemap</th><th>Additional page / HTTP</th></tr></thead><tbody>'+table+'</tbody></table><section><strong>Manual review</strong> '+(next.length?next.map(r=>esc(r.host)).join(', ')+' returned a short title. Check whether a first-time visitor can identify the service and location from the search result. Confirm the business description with its owner before recommending edits.':'Confirm service and location details with each operator before reliance.')+'</section><footer>* Homepage sample limited to 64 KiB. No sample means no additional eligible link was selected. Filing links come from earlier registry research. A successful response does not establish current licensing, trading status, ownership or a working contact form. The accompanying JSON gives timestamps and evidence hashes.</footer></html>';
fs.writeFileSync(join(dest,'Ocala-review.html'),html);
fs.writeFileSync(join(dest,'Ocala-observations.json'),JSON.stringify(records,null,2));
