// Verify the reviewed disposition stage against the already fully accepted cbb0c20
// release. The original export verifier remains unchanged and authoritative for
// the frozen baseline; this gate checks every byte of the projection separately.
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {projectRows,projectCoords,projectMappedAddresses,projectProfile,projectPage,renderProjectionWorker,publicProjection,dispositions,historic} from './marion-dispositions.mjs';
const [baseline,candidate]=process.argv.slice(2);
assert(baseline&&candidate&&baseline!==candidate);
const hash=b=>createHash('sha256').update(b).digest('hex');
const paths=root=>new Set(readdirSync(root,{recursive:true,withFileTypes:true}).filter(e=>e.isFile()).map(e=>join(e.parentPath,e.name).slice(root.length+1).replaceAll('\\','/')));
const a=paths(baseline),b=paths(candidate),extra='business-index/assets/listing-dispositions.json';
assert.deepEqual([...b].filter(p=>!a.has(p)),[extra]);assert.deepEqual([...a].filter(p=>!b.has(p)),[]);
const read=(root,p)=>readFileSync(join(root,p)),normalize=x=>x.toString('utf8').replace(/\r?\n/g,'\r\n');
const changed=[],historicPages=new Set(),operators=new Set();let pages=0;
for(const file of a){
 const old=read(baseline,file),actual=read(candidate,file);let expected=old;
 if(file==='business-index/assets/search-fl.json')expected=JSON.stringify(projectRows(old));
 else if(file==='business-index/assets/marion-coordinates.json')expected=JSON.stringify(projectCoords(old));
 else if(file==='business-index/assets/mapped-addresses.json')expected=JSON.stringify(projectMappedAddresses(old));
 else if(file==='business-index/assets/modern-search.js')expected=normalize(readFileSync(new URL('search-ui/modern-search.js',import.meta.url)));
 else if(file==='business-index/assets/marion-actions.js')expected=normalize(readFileSync(new URL('../assets/marion-actions.js',import.meta.url)));
 else if(file==='_worker.js')expected=renderProjectionWorker(normalize(readFileSync(new URL('search-ui/listings-worker.mjs',import.meta.url))));
 else if(file.startsWith('business-index/')&&file.endsWith('.html')){
  pages++;const rel=file.slice('business-index/'.length),id=rel.match(/^profiles\/(place-[a-f0-9-]{36})\.html$/)?.[1],d=dispositions.get(id);
  expected=projectPage(d?projectProfile(old,d):old.toString('utf8'),rel);
  const h=actual.toString('utf8');
  if(d){
   const ld=[...h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].flatMap(m=>[JSON.parse(m[1])].flat());
   const data=ld.find(x=>x['@id']?.endsWith(id));assert.equal(data.name,d.display_name,id);assert.equal(data['@type'],d.historical?'WebPage':'LocalBusiness');
   assert.equal(data.url,'https://directory.ocalaassetsecurity.com/business-index/profiles/'+id);
   assert(!data.telephone&&!data.sameAs&&!h.includes('href="tel:')&&!h.includes('?claim='+id)&&!h.includes('Visit business website</a>'));
   if(d.historical){historicPages.add(id);assert(!ld.some(x=>x['@type']==='LocalBusiness'));}
   else operators.add(id);
  }
 }
 assert.equal(hash(actual),hash(expected),'Unexpected projection byte change '+file);
 if(hash(old)!==hash(actual))changed.push(file);
}
assert.deepEqual(JSON.parse(read(candidate,extra)),publicProjection());
assert.equal(pages,11629);assert.equal(historicPages.size,29);assert.equal(operators.size,4);
const rows=JSON.parse(read(candidate,'business-index/assets/search-fl.json')),coords=JSON.parse(read(candidate,'business-index/assets/marion-coordinates.json'));
assert.equal(new Set(rows.map(r=>r[1])).size,10464);assert.equal(rows.filter(r=>!historic.has(r[1])).length,10435);assert.equal(Object.keys(coords).length,7435);assert(Object.keys(coords).every(id=>!historic.has(id)));
assert.deepEqual(read(candidate,'business-index/sitemaps/marion.xml'),read(baseline,'business-index/sitemaps/marion.xml'));
console.log(JSON.stringify({verified:true,baselineFiles:a.size,candidateFiles:b.size,changed:changed.length,unchanged:a.size-changed.length,newFiles:1,pages,publishedIds:10464,activeSearch:10435,activePins:7435,historical:29,operators:4,sitemapUnchanged:true,changedFiles:changed}));
