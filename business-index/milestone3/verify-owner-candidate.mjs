// Compare a fresh candidate to the retained 9971444 Pages root. Read only.
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {renderProjectionWorker} from './marion-dispositions.mjs';

const [before,after]=process.argv.slice(2);
assert(before&&after&&realpathSync(before)!==realpathSync(after),'Supply distinct 9971444 and candidate export roots');
const read=(root,file)=>readFileSync(join(root,file));
const changed=new Map([
 ['_worker.js','listings-worker.mjs'],
 ['business-index/assets/listing-admin.js','listing-admin.js'],
 ['business-index/assets/modern-search.js','modern-search.js'],
 ['business-index/assets/owner.js','owner.js'],
 ['business-index/owner.html','owner.html']
]);
const files=(root,path='')=>readdirSync(join(root,path),{withFileTypes:true}).flatMap(entry=>{
 const key=path+entry.name;
 assert(entry.isFile()||entry.isDirectory(),key);
 return entry.isDirectory()?files(root,key+'/'):[key];
});
const original=files(before);
const added=['business-index/assets/owner.js','business-index/owner.html'];
assert.deepEqual(files(after).sort(),[...original,...added].sort());
for(const [key,name] of changed){
 const source=readFileSync(new URL('search-ui/'+name,import.meta.url),'utf8').replace(/\r?\n/g,'\r\n');
 assert.equal(read(after,key).toString(),key==='_worker.js'?renderProjectionWorker(source):source,key);
}
const routes=JSON.parse(read(before,'_routes.json'));
routes.include.push('/api/directory-owner-config','/api/directory-contact-start','/api/directory-contact-confirm');
assert.deepEqual(JSON.parse(read(after,'_routes.json')),routes);
for(const key of original){
 if(!changed.has(key)&&key!=='_routes.json')assert(read(before,key).equals(read(after,key)),key+' changed');
}
const rows=JSON.parse(read(before,'business-index/assets/search-fl.json'));
const ids=new Set(rows.map(row=>row[1]));
assert.equal(ids.size,10465);
assert.equal(rows.length,ids.size);
const profiles=new Set(original.filter(path=>path.startsWith('business-index/profiles/')));
for(const id of ids){
 const file='business-index/profiles/'+id+'.html';
 assert(profiles.has(file),file);
 const canonical='https://directory.ocalaassetsecurity.com/business-index/profiles/'+id;
 const tags=read(after,file).toString().match(/<link\b[^>]*>/gi)||[];
 assert(tags.some(tag=>tag.includes('rel="canonical"')&&tag.includes('href="'+canonical+'"')),file);
}
console.log({preservedIds:ids.size,unchangedProfileFiles:profiles.size});
