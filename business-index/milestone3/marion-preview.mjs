// Derive a new public tree from the verified, read-only December release.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {join,dirname} from 'node:path';
const [source,out]=process.argv.slice(2);
assert(source && out && !existsSync(out),'Supply a release root and a NEW output directory');
const base='/business-index', origin='https://directory.ocalaassetsecurity.com';
const read=file=>readFileSync(join(source,'business-index',file),'utf8');
const ui=file=>readFileSync(new URL(file,import.meta.url));
const write=(name,data)=>{
  const path=join(out,name);
  mkdirSync(dirname(path),{recursive:true});
  writeFileSync(path,data);
};
const put=(file,data)=>write('business-index/'+file,data);
import {validate} from './search-ui/coverage.mjs';
import {createRequire} from 'node:module';
const lib='search-ui/node_modules/';
for(const file of ['maplibre-gl.css','maplibre-gl.js'])put('assets/'+file,ui(lib+'maplibre-gl/dist/'+file));
put('licenses/maplibre.txt',ui(lib+'maplibre-gl/LICENSE.txt'));
put('licenses/lucide.txt',ui(lib+'lucide/LICENSE'));
const icons=createRequire(import.meta.url)('./search-ui/node_modules/lucide/dist/umd/lucide.js');
const symbols=Object.fromEntries('Moon Sun Locate Navigation Plus Minus ScanSearch Mic Search List X ChevronLeft ChevronRight Map Utensils Car HeartPulse Hammer Scissors ShoppingBag Briefcase Store Coffee Building2 Church Trees GraduationCap MapPin ArrowLeft ArrowUpRight Phone Globe Copy Share2 Check SearchX Landmark'.split(' ').map(name=>{
  assert(icons[name],name);
  return [name,icons[name]];
}));
put('assets/icons.json',JSON.stringify(symbols));
for(const name of ['discovery.css','public-map.js'])put('assets/'+name,ui('search-ui/'+name));
write('_worker.js',ui('search-ui/listings-worker.mjs'));
write('_routes.json',JSON.stringify({version:1,include:['/api/directory-admin','/api/directory-featured','/api/directory-state','/api/directory-claim','/api/directory-owner','/api/directory-lead'],exclude:[]}));
write('admin/listings.html',ui('search-ui/admin.html'));
for(const file of ['listing-admin.js','featured.js'])put('assets/'+file,ui('search-ui/'+file));
const rows=JSON.parse(read('assets/search-fl.json')).filter(r=>r[3]==='Marion County');
const ids=new Set(rows.map(r=>r[1]));
assert.equal(rows.length,8340);
assert.equal(ids.size,rows.length);
import {presentation} from '../ingestion/intelligence/presentation.mjs';
const enhance=presentation(rows,put,process.argv[4]);
const county='locations/fl/12083';
const fmt=n=>n.toLocaleString('en-US');
const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const slug=s=>s.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const sorted=rows.sort((a,b)=>a[0].localeCompare(b[0],'en'));
function groups(column,root){
  const result=Array.from(Map.groupBy(sorted,r=>r[column]),([name,members])=>({
    name,members,path:root+'/'+slug(name)
  }));
  assert.equal(new Set(result.map(g=>g.path)).size,result.length);
  return result.sort((a,b)=>b.members.length-a.members.length||a.name.localeCompare(b.name));
}
const cities=groups(2,county),industries=groups(4,'industries');
assert.deepEqual(cities.map(c=>c.name).sort(),['Belleview','Ocala','Silver Springs','Summerfield']);
const paths=new Set();
function page(path,body){
  assert(!paths.has(path),path);
  paths.add(path);
  put((path||'index')+'.html',body);
}
const link=(path,label)=>'<a href="'+base+'/'+path+'">'+label+'</a>';
const links=items=>'<ul class="directory-links">'+items.map(g=>
  '<li>'+link(g.path,escape(g.name)+'<span>'+fmt(g.members.length)+'</span>')+'</li>').join('\n')+'</ul>';
const cityLinks='<h2>Browse cities</h2>'+links(cities);
const template=ui('search-ui/index.html').toString().replaceAll('{{total}}',fmt(rows.length));
page('',template.replace('<!-- county-browse -->',cityLinks+'<h2>Browse industries</h2>'+links(industries.slice(0,12))));
const header=template.match(/<header>.*?<\/header>/s)[0];
function browse(path,title,total,body){
  const canonical=origin+base+'/'+path;
  const heading=escape(title);
  const count=fmt(total)+' Marion County '+(total===1?'business':'businesses');
  page(path,'<!doctype html><html lang="en"><head><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="index,follow">'+
    '<title>'+heading+' | Sentinel Business Index</title><meta name="description" content="'+heading+' | '+count+'">'+
    '<link rel="canonical" href="'+canonical+'"><meta property="og:url" content="'+canonical+'">'+
    '<meta property="og:title" content="'+heading+' | Sentinel Business Index">'+
    '<script type="application/ld+json">'+JSON.stringify({'@context':'https://schema.org','@type':'CollectionPage',name:title,url:canonical})+'</script>'+
    '<link rel="stylesheet" href="'+base+'/assets/modern-search.css"></head><body>'+header+
    '<main><section class="hero"><p class="eyebrow">Marion County, Florida</p><h1>'+heading+'</h1><p class="lede">'+count+'</p></section>'+
    body+'</main><footer>'+link('sources','Sources and verification')+'</footer></body></html>');
}
browse('locations','Browse cities',rows.length,links(cities)+'<p>'+link(county,'All Marion County businesses')+'</p>');
browse('locations/fl','Marion County, Florida',rows.length,cityLinks+'<p>'+link(county,'All Marion County businesses')+'</p>');
browse('industries','Browse industries',rows.length,links([...industries].sort((a,b)=>a.name.localeCompare(b.name))));
for(const g of [{path:county,name:'Marion County',members:sorted},...cities,...industries]){
  const size=100, pages=Math.ceil(g.members.length/size);
  const route=i=>g.path+(i?'/page/'+(i+1):'');
  for(let i=0;i<pages;i++){
    const list=g.members.slice(i*size,(i+1)*size).map(([name,id,city,,industry])=>
      '<li>'+link('profiles/'+id,escape(name)+'<span>'+escape(city+' · '+industry)+'</span>')+'</li>').join('\n');
    const pager=pages===1?'':'<nav aria-label="Pages">'+(i?link(route(i-1),'Previous'):'')+
      ' Page '+(i+1)+' of '+pages+' '+(i+1<pages?link(route(i+1),'Next'):'')+'</nav>';
    browse(route(i),g.name+(i?' · Page '+(i+1):''),g.members.length,
      '<ul class="directory-links listings" data-start="'+(i*size)+'" data-field="'+
       (g.path===county?'':cities.includes(g)?'2':'4')+'" data-value="'+escape(g.name)+'">'+list+'</ul>'+pager+
       '<script type="module" src="/business-index/assets/featured.js"></script>');
  }
}
for(const file of ['404.html','_headers','_redirects'])write(file,readFileSync(join(source,file)));
for(const file of ['assets/directory.css','assets/directory.js','assets/marion-actions.js','assets/icons/map-pin.svg','assets/icons/mic.svg',
  'licenses/apache-2.0.txt','licenses/cc0-1.0.txt','licenses/cdla-permissive-2.0.txt','licenses/foursquare-notice.txt','openapi.json']){
  put(file,read(file));
}
put('assets/sentinel-logo.png',ui('sentinel-logo.png'));
for(const name of ['modern-search.js','modern-search.css'])put('assets/'+name,ui('search-ui/'+name));
put('assets/search-fl.json',JSON.stringify(rows));
const coords=JSON.parse(read('assets/marion-coordinates.json'));
put('assets/marion-coordinates.json',JSON.stringify(validate(rows,coords)));
put('llms.txt',read('llms.txt').replace('Watchtower','Sentinel').replace('Free U.S.','Marion County, Florida').replaceAll('https://www.ocalaassetsecurity.com/business-index',origin+base));
function branded(html){
  // The static directory has no legacy record, coverage or intake handlers.
  return html.replaceAll(' | Watchtower',' | Sentinel')
    .replace(/ ·\s*<a href="\/api\/v1\/businesses\/[0-9a-f-]+">Machine-readable record<\/a>/gi,'')
    .replaceAll('<li><a href="/api/v1/coverage">Coverage and freshness</a></li>','')
    .replace(/<details><summary>(?:Claim this listing|Suggest a correction)<\/summary><form method="post" action="\/business-index\/intake">[\s\S]*?<\/form><\/details>/g,'')
    .replaceAll('>WATCHTOWER BUSINESS INDEX</a>','><img width="44" height="44" src="/business-index/assets/sentinel-logo.png" alt="" style="vertical-align:middle"> Sentinel Business Index</a>');
}
for(const name of ['sources','developers'])page(name,branded(read(name+'.html')));
const streets=new Map();
for(const [,id,city,,industry] of rows){
  assert(/^place-[a-f0-9-]+$/.test(id));
  const path='profiles/'+id;
  const html=enhance(id,branded(read(path+'.html'))).replace(/href="\/business-index\/industries\/[^"]+"/g,
    'href="'+base+'/industries/'+slug(industry)+'"');
  assert(html.includes('Marion County')&&html.includes('marion-actions.js'),id);
  if(coords[id]){
    const address=html.match(/<dt>Published address<\/dt><dd>([^<]+)<\/dd>/)?.[1].replaceAll('&amp;','&');
    if(address){
      const prior=streets.get(address);
      if(!streets.has(address))streets.set(address,id);
      else if(prior&&String(coords[prior])!==String(coords[id]))streets.set(address,null);
    }
  }
  page(path,html);
}
put('assets/mapped-addresses.json',JSON.stringify([...streets].filter(([,id])=>id)));
const xml='<?xml version="1.0" encoding="UTF-8"?>\n';
const ns=' xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"';
put('sitemaps/marion.xml',xml+'<urlset'+ns+'>'+Array.from(paths,p=>'<url><loc>'+origin+base+(p?'/'+p:'/')+'</loc></url>').join('\n')+'</urlset>');
put('sitemap.xml',xml+'<sitemapindex'+ns+'><sitemap><loc>'+origin+base+'/sitemaps/marion.xml</loc></sitemap></sitemapindex>');
console.log({profiles:ids.size,cities:cities.length,industries:industries.length,pages:paths.size});

