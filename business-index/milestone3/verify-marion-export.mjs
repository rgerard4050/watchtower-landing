// Compare the public tree with the independent, unfiltered release.
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {equineListings,equineSections,correctCategories} from './equine-directory.mjs';
import {overrides,removedIds,expectedCount,publishedCount,applyHygiene,dbprStamps,stampLabel,auditLogLine,sunbizAdditions,addSunbizListings} from './marion-hygiene.mjs';
const [root,release]=process.argv.slice(2);
assert(root && release,'Provide public output and original release');
const read=(file,dir=root)=>readFileSync(join(dir,'business-index',file),'utf8');
const rows=JSON.parse(read('assets/search-fl.json'));
const expected=JSON.parse(read('assets/search-fl.json',release)).filter(r=>r[3]==='Marion County');
// The build applies deterministic equine category corrections; mirror them on the independent release copy.
const categoryFixes=correctCategories(expected);
// Mirror the audited Dec 28, 2026 hygiene pass: 26 exact duplicate copies removed, 13 audited category fixes.
for(const [id,fix] of applyHygiene(expected))categoryFixes.set(id,fix);
const dbpr=dbprStamps(expected);
// Mirror the Sunbiz-verified service-area listings added after the release.
const sunbiz=addSunbizListings(expected);
const byId=dataset=>new Map(dataset.map(r=>[r[1],r]));
assert.equal(rows.length,publishedCount,'Expected 8,340 release listings minus the 26 audited exact duplicate copies plus the Sunbiz-verified additions');
assert.equal(byId(rows).size,publishedCount);
assert.deepEqual(byId(rows),byId(expected));
const ids=byId(rows);
const places=new Set(['Ocala','Silver Springs','Summerfield','Belleview']);
for(const r of rows)assert(places.has(r[2]) && r[3]==='Marion County',r[1]);
for(const id of Object.keys(JSON.parse(read('assets/marion-coordinates.json'))))assert(ids.has(id),id);
const files=new Set(readdirSync(join(root,'business-index'),{recursive:true,withFileTypes:true})
  .filter(e=>e.isFile()).map(e=>join(e.parentPath,e.name).slice(join(root,'business-index').length+1).replaceAll('\\','/')));
const pages=new Set([...files].filter(f=>f.endsWith('.html')).map(f=>f==='index.html'?'':f.slice(0,-5)));
assert.equal([...pages].filter(p=>p.startsWith('profiles/')).length,publishedCount);
for(const id of removedIds)assert(!files.has('profiles/'+id+'.html')&&!ids.has(id),'Removed duplicate copy still published: '+id);
for(const d of overrides.duplicates)assert(ids.has(d.keep.id),'Kept duplicate record missing: '+d.keep.id);
assert(!files.has('assets/search-ga.json'));
const base='https://directory.ocalaassetsecurity.com/business-index';
const robotsPath=join(root,'robots.txt');
assert(existsSync(robotsPath),'robots.txt missing from the output root');
const robots=readFileSync(robotsPath,'utf8');
assert(robots.includes('Sitemap: '+base+'/sitemap.xml'),'robots.txt must reference the directory sitemap');
assert(/^Disallow:\s*\/admin\/\s*$/m.test(robots),'robots.txt must disallow /admin/');
assert(!/^Disallow:\s*\/(?:business-index\/?)?\s*$/m.test(robots),'robots.txt must not block the directory');
const locations=xml=>[...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m=>m[1]);
assert.deepEqual(locations(read('sitemap.xml')),[base+'/sitemaps/marion.xml']);
const sitemapUrls=locations(read('sitemaps/marion.xml'));
assert.deepEqual(sitemapUrls.sort(),[...pages].map(p=>base+(p?'/'+p:'/')).sort());
const sitemapProfiles=new Set(sitemapUrls.filter(u=>u.startsWith(base+'/profiles/')).map(u=>u.slice((base+'/profiles/').length)));
assert.equal(sitemapProfiles.size,publishedCount,'Sitemap must list every Marion profile');
for(const id of ids.keys())assert(sitemapProfiles.has(id),'Profile missing from sitemap: '+id);
assert(sitemapUrls.includes(base+'/equine'),'Equine hub missing from sitemap');
const groups=new Map([['locations/fl/12083',new Set(ids.keys())]]);
for(const r of expected)for(const [field,folder] of [[2,'locations/fl/12083/'],[4,'industries/']]){
  const path=folder+r[field].toLowerCase().split(' ').join('-');
  if(!groups.has(path))groups.set(path,new Set());
  groups.get(path).add(r[1]);
}
const counts=new Map([...groups].map(([p,m])=>[p,m.size]));
const verificationUrl='https://www.ocalaassetsecurity.com/business';
const linked=new Map();
for(const p of pages){
  const h=read((p||'index')+'.html');
  assert(h.includes('rel="canonical" href="'+base+(p?'/'+p:'/')+'"'),p);
  const links=[...h.matchAll(/(?:href|src)="\/business-index(?:\/([^"?#]*))?(?:[?#][^"]*)?"/g)].map(m=>m[1]||'');
  for(const l of links)assert(files.has(l)||pages.has(l),p+' -> '+l);
  linked.set(p,links);
  if(p.startsWith('profiles/')){
    const [name]=ids.get(p.slice(9));
    assert(h.includes('href="'+verificationUrl+'?business='+encodeURIComponent(name)+'">Claim or verify this listing</a>'),p);
    const data=[...h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
      .flatMap(match=>JSON.parse(match[1])).filter(item=>item['@type']==='LocalBusiness');
    assert.equal(data.length,1,p);
    const [business]=data;
    assert.equal(business.name,name,p);
    assert.equal(business.url,base+'/'+p,p);
    assert(business.address && business.areaServed,p);
    if(h.includes('href="tel:'))assert(business.telephone,p);
    assert(h.includes('class="profile-actions"')&&h.includes('marion-actions.js')&&h.includes('Marion County'),p);
    continue;
  }
  if(!p){
    const verified=h.split('href="'+verificationUrl+'">Get Verified</a>').length-1;
    assert(verified>=2,'Home page must show Get Verified in desktop and mobile navigation');
  }
  const seoCopy={
    'industries/legal-service':{
      title:'Attorneys and Legal Services in Ocala and Marion County, FL',
      description:'Find Ocala law firms, attorneys and legal services across Marion County, Florida. Browse office locations and available phone numbers before you call.',
      intro:'Looking for legal help in Ocala or elsewhere in Marion County? Open a listing for office details, then ask whether the firm handles your type of case.'
    },
    'industries/attorney-or-law-firm':{
      title:'Attorneys and Legal Services in Ocala and Marion County, FL',
      description:'Find Ocala law firms, attorneys and legal services across Marion County, Florida. Browse office locations and available phone numbers before you call.',
      intro:'Looking for legal help in Ocala or elsewhere in Marion County? Open a listing for office details, then ask whether the firm handles your type of case.'
    },
    'industries/contractor':{
      title:'Contractors in Ocala and Marion County, FL',
      description:'Find contractors in Ocala and across Marion County, Florida. Browse local businesses by city and check contact details to request a project estimate.',
      intro:'Planning a repair or renovation in Marion County? Browse contractors in Ocala and nearby communities, then contact them to confirm service areas and request estimates.'
    }
  };
  const seo=seoCopy[p];
  if(seo){
    assert(h.includes('<title>'+seo.title+' | Sentinel Business Index</title>'),p+' title');
    assert(h.includes('<meta name="description" content="'+seo.description+'">'),p+' description');
    assert(h.includes('<p class="lede">'+seo.intro+'</p>'),p+' intro');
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
for(const required of ['industries/legal-service','industries/attorney-or-law-firm','industries/contractor'])assert(pages.has(required),'Required SEO page missing: '+required);
for(const [name,remaining] of groups)assert.equal(remaining.size,0,name);
const reached=new Set(['']);
// Equine hub, Equine filter data and corrected profile categories.
{
  const equineIds=JSON.parse(read('assets/equine.json'));
  assert.deepEqual([...equineIds].sort(),equineListings.map(e=>e[0]).filter(id=>!removedIds.has(id)).sort(),'assets/equine.json must list the audited equine records');
  for(const id of equineIds)assert(ids.has(id),'Equine id not in Marion index: '+id);
  assert(pages.has('equine'),'Equine hub page missing');
  const hub=read('equine.html');
  assert(hub.includes('<link rel="canonical" href="'+base+'/equine">'),'Equine hub canonical');
  assert(hub.includes('<meta name="description" content="')&&/<title>[^<]*Equine[^<]*<\/title>/.test(hub),'Equine hub meta');
  const hubProfiles=new Set([...hub.matchAll(/href="\/business-index\/profiles\/([^"]+)"/g)].map(m=>m[1]));
  assert.deepEqual([...hubProfiles].sort(),[...equineIds].sort(),'Equine hub must link every equine profile exactly');
  const slug=s=>s.toLowerCase().replaceAll('&','and').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
  for(const section of equineSections)assert(hub.includes('id="'+slug(section)+'"'),'Equine hub section '+section);
  assert(hub.includes('href="/business-index/?local=equine"'),'Equine hub must link the Equine filter view');
  assert(read('index.html').includes('href="/business-index/equine"'),'Home page must link the Equine hub');
  assert(read('assets/modern-search.js').includes("load('equine')"),'Search must load the equine list');
  for(const [id,[from,to]] of categoryFixes){
    const h=read('profiles/'+id+'.html');
    assert(h.includes('<dd>'+to+'</dd>')||h.includes('>'+to+'</a></dd>'),'Corrected category missing on '+id);
    assert(!h.includes('<dd>'+from+'</dd>')&&!h.includes('under '+from+'.'),'Source category remains on '+id);
  }
}
for(const path of reached)for(const link of linked.get(path))if(pages.has(link))reached.add(link);
assert.deepEqual([...pages].filter(p=>!reached.has(p)),[]);
// DBPR stamps, search-card badge wiring and the public audit log line.
{
  const stamps=JSON.parse(read('assets/dbpr-verified.json'));
  assert.deepEqual(Object.keys(stamps).sort(),[...dbpr.keys()].sort(),'dbpr-verified.json must list exactly the audited Current/Active licensed matches');
  for(const [id,stamp] of dbpr){
    assert.deepEqual(stamps[id],stamp.licenses.map(l=>l.license_number),id);
    const h=read('profiles/'+id+'.html');
    assert(h.includes('<span class="dbpr-badge">'+stampLabel(stamp).replaceAll('&','&amp;')+'</span>'),'DBPR badge missing on profile '+id);
  }
  const profileBadges=[...files].filter(f=>f.startsWith('profiles/')&&f.endsWith('.html')&&read(f).includes('class="dbpr-badge"')).length;
  assert.equal(profileBadges,dbpr.size,'Unexpected DBPR badge on a profile that is not an audited Current/Active licensed match');
  for(const f of files)if(f.endsWith('.html'))assert(read(f).includes(auditLogLine.replaceAll('&','&amp;')),'Audit log line missing on '+f);
  assert(read('assets/modern-search.js').includes("load('dbpr-verified')"),'Search must load the DBPR stamps');
  assert(read('assets/modern-search.js').includes('badge dbpr-badge'),'Search cards must render the DBPR badge');
  assert(read('assets/directory.css').includes('.dbpr-badge'),'Directory CSS must style the DBPR badge');
  console.log('DBPR stamps',dbpr.size,'· audit log line on every directory page');
}
// Kept duplicate records must carry any phone, website or social link that only the removed copy had.
{
  const releaseProfile=id=>read('profiles/'+id+'.html',release);
  const phone=h=>h.match(/href="tel:([^"]+)"/)?.[1]||null;
  const website=h=>/Visit business website<\/a>/.test(h);
  const social=h=>h.includes('>Social profile</a>');
  for(const d of overrides.duplicates){
    const kept=read('profiles/'+d.keep.id+'.html'),removed=releaseProfile(d.remove.id);
    if(phone(removed))assert(phone(kept),'Kept duplicate lost a phone number: '+d.keep.id);
    if(website(removed))assert(website(kept),'Kept duplicate lost a website: '+d.keep.id);
    if(social(removed))assert(social(kept),'Kept duplicate lost a social profile: '+d.keep.id);
    if(phone(kept)){
      const data=[...kept.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].flatMap(x=>JSON.parse(x[1])).find(x=>x['@type']==='LocalBusiness');
      assert.equal(data.telephone,phone(kept),'Structured-data phone mismatch on '+d.keep.id);
    }
  }
}
// Sunbiz-verified additions: stamp present, service area shown, and no street address anywhere on the profile.
{
  assert.equal(sunbiz.size,sunbizAdditions.length);
  for(const a of sunbizAdditions){
    const row=ids.get(a.id);
    assert(row&&row[0]===a.name&&row[2]===a.city&&row[4]===a.industry,'Sunbiz addition missing from search data: '+a.id);
    const h=read('profiles/'+a.id+'.html');
    assert(h.includes('<span class="sunbiz-badge">'+a.stamp.replaceAll('&','&amp;')+'</span>'),'Sunbiz stamp missing on '+a.id);
    assert(h.includes('<dt>Service area</dt><dd>'+a.serviceArea+'</dd>'),'Service area missing on '+a.id);
    assert(!h.includes('Published address')&&!h.includes('streetAddress'),'Street address published on '+a.id);
    if(a.businessNote)assert(h.includes('<p class="business-note">'+a.businessNote.replaceAll('&','&amp;')+'</p>'),'Business note missing on '+a.id);
    for(const r of a.communityRecognition??[])assert(h.includes('<a href="'+r.url.replaceAll('&','&amp;')+'" rel="noopener noreferrer">'+r.label.replaceAll('&','&amp;')+'</a>'),'Community recognition link missing on '+a.id);
    if(a.communityRecognition?.length)assert(h.includes('<h2>Community recognition</h2>'),'Community recognition heading missing on '+a.id);
    assert(!JSON.parse(read('assets/marion-coordinates.json'))[a.id],'Service-area listing must not be pinned: '+a.id);
    const list=read('industries/'+a.industry.toLowerCase().replace(/[^a-z0-9]+/g,'-')+'.html');
    assert(list.includes('profiles/'+a.id+'"'),'Sunbiz addition missing from its industry page: '+a.id);
  }
  console.log('Sunbiz additions',sunbiz.size,'· service-area only, no street address');
}
console.log('PASS',pages.size,'reachable pages,',ids.size,'Marion profiles,',groups.size-5,'industries, 4 cities,',sitemapProfiles.size,'sitemap profiles,',equineListings.length,'equine listings,',categoryFixes.size,'category corrections. Tampa, Orlando and Savannah excluded.');
