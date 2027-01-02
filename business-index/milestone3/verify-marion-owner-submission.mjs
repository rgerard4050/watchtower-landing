import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {ownerSubmission,ownerSubmissionRow} from './marion-owner-submission.mjs';
import {historic} from './marion-dispositions.mjs';
const [oldRoot,newRoot]=process.argv.slice(2);assert(oldRoot&&newRoot&&oldRoot!==newRoot);
const hash=b=>createHash('sha256').update(b).digest('hex');
const files=root=>new Set(readdirSync(root,{recursive:true,withFileTypes:true}).filter(e=>e.isFile()).map(e=>join(e.parentPath,e.name).slice(root.length+1).replaceAll('\\','/')));
const read=(root,p)=>readFileSync(join(root,p)),json=(root,p)=>JSON.parse(read(root,p));
const bi='business-index/',assets=bi+'assets/',newPath=bi+'profiles/'+ownerSubmission.id+'.html',canonical='https://directory.ocalaassetsecurity.com/business-index/profiles/'+ownerSubmission.id;
const old=files(oldRoot),next=files(newRoot);assert.deepEqual([...next].filter(f=>!old.has(f)),[newPath]);assert.deepEqual([...old].filter(f=>!next.has(f)),[]);
const rows=json(newRoot,assets+'search-fl.json'),prior=json(oldRoot,assets+'search-fl.json');
assert.equal(prior.length,10464);assert.equal(rows.length,10465);assert.equal(new Set(rows.map(r=>r[1])).size,10465);
assert.deepEqual(rows.find(r=>r[1]===ownerSubmission.id),ownerSubmissionRow);assert.deepEqual(rows.filter(r=>r[1]!==ownerSubmission.id),prior,'Prior search rows changed');
assert.equal(rows.filter(r=>!historic.has(r[1])).length,10436);assert.equal(rows.filter(r=>r[2]==='Ocala').length,9612);assert.equal(rows.filter(r=>r[4]==='Software Development').length,20);
for(const f of ['marion-coordinates.json','mapped-addresses.json','map-pins.json','listing-dispositions.json'])assert.deepEqual(read(newRoot,assets+f),read(oldRoot,assets+f),f+' changed');
const points=json(newRoot,assets+'marion-coordinates.json');assert.equal(Object.keys(points).length,7435);assert(!Object.hasOwn(points,ownerSubmission.id));
const sources=json(oldRoot,assets+'listing-sources.json');assert.deepEqual(json(newRoot,assets+'listing-sources.json'),{...sources,ownerSubmitted:[ownerSubmission.id]});
assert.equal(read(newRoot,assets+'modern-search.js').toString(),readFileSync(new URL('./search-ui/modern-search.js',import.meta.url),'utf8').replace(/\r?\n/g,'\r\n'));
assert.deepEqual(read(newRoot,'_worker.js'),read(oldRoot,'_worker.js'));
const urls=root=>[...read(root,bi+'sitemaps/marion.xml').toString().matchAll(/<loc>([^<]+)<\/loc>/g)].map(m=>m[1]);
const oldURLs=urls(oldRoot),newURLs=urls(newRoot);assert.equal(oldURLs.length,11629);assert.equal(newURLs.length,11630);assert.deepEqual(newURLs.filter(x=>x!==canonical).sort(),oldURLs.sort());assert.equal(new Set(newURLs).size,11630);
const profile=read(newRoot,newPath).toString();assert(profile.includes('href="'+ownerSubmission.website+'"')&&profile.includes('owner-authorized submission')&&profile.includes('data-service-area-only="true"')&&profile.includes('rel="canonical" href="'+canonical+'"'));
assert(!/href="(?:tel:|mailto:)|streetAddress|Owner verified<\/|Founding Member #/.test(profile),'Unexpected private/verified data');
assert(profile.includes('/business-index/?claim='+ownerSubmission.id));
const structured=[...profile.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].flatMap(m=>JSON.parse(m[1]));const entity=structured.find(x=>x['@type']==='LocalBusiness');assert(entity);assert.equal(entity.name,ownerSubmission.name);assert.deepEqual(entity.address,{'@type':'PostalAddress',addressLocality:'Ocala',addressRegion:'FL',addressCountry:'US'});assert.deepEqual(entity.sameAs,[ownerSubmission.website]);assert(!entity.telephone&&!entity.email&&!entity.geo);assert.equal(entity.url,canonical);
const priorOwners=new Set(prior.map(r=>r[1]));let unchangedProfiles=0;const changed=[];
for(const f of old){const x=read(oldRoot,f),y=read(newRoot,f);if(hash(x)===hash(y)){if(f.startsWith(bi+'profiles/')&&f.endsWith('.html'))unchangedProfiles++;continue}
 assert(!f.startsWith(bi+'profiles/'),'Existing profile byte change: '+f);
 changed.push(f);
}
assert.equal(unchangedProfiles,10464);
const affectedGroup=f=>f===bi+'locations/fl/12083.html'||f===bi+'locations/fl/12083/ocala.html'||f===bi+'industries/software-development.html'||/^business-index\/locations\/fl\/12083\/(?:ocala\/)?page\/\d+\.html$/.test(f);
const allowed=new Set([bi+'index.html',bi+'locations.html',bi+'locations/fl.html',bi+'industries.html',bi+'sources.html',assets+'listing-sources.json',assets+'search-fl.json',assets+'modern-search.js',bi+'sitemaps/marion.xml']);
for(const f of changed){if(allowed.has(f)||affectedGroup(f))continue;const x=read(oldRoot,f).toString(),y=read(newRoot,f).toString();assert(f.endsWith('.html')&&x.replaceAll('10,464','10,465')===y,'Unexpected non-count output: '+f);}
const ids=s=>[...s.matchAll(/href="\/business-index\/profiles\/(place-[a-f0-9-]{36})"/g)].map(m=>m[1]);
let groups=0;
for(const f of next){if(!affectedGroup(f))continue;const h=read(newRoot,f).toString(),m=h.match(/<ul class="directory-links listings" data-start="(\d+)" data-field="([^"]*)" data-value="([^"]*)">([\s\S]*?)<\/ul>/);assert(m,f);const start=Number(m[1]),field=m[2],value=m[3],group=field?rows.filter(r=>r[Number(field)]===value):rows,expected=group.slice(start,start+100).map(r=>r[1]);assert.deepEqual(ids(m[4]),expected.filter(id=>!historic.has(id)),f+' active group');const archived=h.match(/<section class="historical-records">[\s\S]*?<\/section>/)?.[0]||'';assert.deepEqual(ids(archived),expected.filter(id=>historic.has(id)),f+' historical group');assert(h.includes(group.length.toLocaleString('en-US')+' Marion County published records (including historical records)'),f+' count');groups++;}
const homepage=read(newRoot,bi+'index.html').toString();assert(homepage.includes('10,436 Marion County directory listings (29 historical records retained)'));assert(read(newRoot,bi+'sources.html').toString().includes('owner-authorized submissions'));assert(!homepage.includes('Search 10,435 Marion County directory listings'));
console.log(JSON.stringify({verified:true,priorProfilesByteIdentical:unchangedProfiles,oldFiles:old.size,newFiles:next.size,changed:changed.length,changedFiles:changed,publicIds:rows.length,active:10436,pins:7435,sitemap:newURLs.length,affectedGroupPages:groups,owner:ownerSubmission.id}));
