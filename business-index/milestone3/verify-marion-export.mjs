// Compare the public tree with the independent, unfiltered release.
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
const [root,release]=process.argv.slice(2);
assert(root && release,'Provide public output and original release');
const read=(file,dir=root)=>readFileSync(join(dir,'business-index',file),'utf8');
const rows=JSON.parse(read('assets/search-fl.json'));
const expected=JSON.parse(read('assets/search-fl.json',release)).filter(r=>r[3]==='Marion County');
const byId=dataset=>new Map(dataset.map(r=>[r[1],r]));
assert.equal(rows.length,8340);
assert.equal(byId(rows).size,8340);
assert.deepEqual(byId(rows),byId(expected));
const ids=byId(rows);
const places=new Set(['Ocala','Silver Springs','Summerfield','Belleview']);
for(const r of rows)assert(places.has(r[2]) && r[3]==='Marion County',r[1]);
for(const id of Object.keys(JSON.parse(read('assets/marion-coordinates.json'))))assert(ids.has(id),id);
const files=new Set(readdirSync(join(root,'business-index'),{recursive:true,withFileTypes:true})
  .filter(e=>e.isFile()).map(e=>join(e.parentPath,e.name).slice(join(root,'business-index').length+1).replaceAll('\\','/')));
const pages=new Set([...files].filter(f=>f.endsWith('.html')).map(f=>f==='index.html'?'':f.slice(0,-5)));
assert.equal([...pages].filter(p=>p.startsWith('profiles/')).length,8340);
assert(!files.has('assets/search-ga.json'));
const base='https://directory.ocalaassetsecurity.com/business-index';
const locations=xml=>[...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m=>m[1]);
assert.deepEqual(locations(read('sitemap.xml')),[base+'/sitemaps/marion.xml']);
assert.deepEqual(locations(read('sitemaps/marion.xml')).sort(),[...pages].map(p=>base+(p?'/'+p:'/')).sort());
const groups=new Map([['locations/fl/12083',new Set(ids.keys())]]);
for(const r of expected)for(const [field,folder] of [[2,'locations/fl/12083/'],[4,'industries/']]){
  const path=folder+r[field].toLowerCase().split(' ').join('-');
  if(!groups.has(path))groups.set(path,new Set());
  groups.get(path).add(r[1]);
}
const counts=new Map([...groups].map(([p,m])=>[p,m.size]));
const linked=new Map();
for(const p of pages){
  const h=read((p||'index')+'.html');
  assert(h.includes('rel="canonical" href="'+base+(p?'/'+p:'/')+'"'),p);
  const links=[...h.matchAll(/(?:href|src)="\/business-index(?:\/([^"?#]*))?(?:[?#][^"]*)?"/g)].map(m=>m[1]||'');
  for(const l of links)assert(files.has(l)||pages.has(l),p+' -> '+l);
  linked.set(p,links);
  if(p.startsWith('profiles/')){
    assert(ids.has(p.slice(9)),p);
    assert(h.includes('class="profile-actions"')&&h.includes('marion-actions.js')&&h.includes('Marion County'),p);
    continue;
  }
  if(!p||p.startsWith('locations')||p.startsWith('industries')){
    assert(!/Explore states|\/locations\/(?:ga|fl\/(?:12057|12095))|>\s*(?:Tampa|Orlando|Savannah)\s*</i.test(h),p);
    for(const [,route,count] of h.matchAll(/href="\/business-index\/([^"]+)">[^<]+<span>([0-9,]+)<\/span>/g)){
      assert.equal(Number(count.replaceAll(',','')),counts.get(route),route);
    }
    const group=p.replace(/\/page\/\d+$/,'');
    if(groups.has(group)){
      assert(h.includes(counts.get(group).toLocaleString('en-US')+' Marion County business'),p);
      const members=links.filter(l=>l.startsWith('profiles/'));
      assert(members.length>0,p);
      for(const l of members)assert(groups.get(group).delete(l.slice(9)),p+' -> '+l);
    }else assert(['','locations','locations/fl','industries'].includes(p),p);
  }
}
for(const [name,remaining] of groups)assert.equal(remaining.size,0,name);
const reached=new Set(['']);
for(const path of reached)for(const link of linked.get(path))if(pages.has(link))reached.add(link);
assert.deepEqual([...pages].filter(p=>!reached.has(p)),[]);
console.log('PASS',pages.size,'reachable pages,',ids.size,'Marion profiles,',groups.size-5,'industries, 4 cities. Tampa, Orlando and Savannah excluded.');
