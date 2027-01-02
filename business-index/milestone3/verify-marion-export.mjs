import {categoryGuides} from './marion-category-guides.mjs';
﻿// Compare the public tree with the independent, unfiltered release.
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {equineListings,equineSections,correctCategories} from './equine-directory.mjs';
import {overrides,removedIds,expectedCount,publishedCount,applyHygiene,applyListingOverrides,auditLogLine,sunbizAdditions,addSunbizListings} from './marion-hygiene.mjs';
import {addCoverageListings,serviceAreaDbpr,irsNonprofits,playbookOffer,nonprofitBadge,isListingCity,streetLike} from './marion-coverage.mjs';
const [root,release]=process.argv.slice(2);
assert(root && release,'Provide public output and original release');
// A verification run reads the immutable export repeatedly. Cache only this run's files.
const cache=new Map();
const read=(file,dir=root)=>{
  const path=join(dir,'business-index',file);
  if(!cache.has(path))cache.set(path,readFileSync(path,'utf8'));
  return cache.get(path);
};
const attribution='Business data from <a href="/business-index/sources">Overture Maps Foundation and its contributors</a> (CDLA-Permissive-2.0, Apache 2.0, CC0); map data &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> (ODbL)';
assert(read('assets/public-map.js').includes(attribution),'Map attribution missing');
const rows=JSON.parse(read('assets/search-fl.json'));
const expected=JSON.parse(read('assets/search-fl.json',release)).filter(r=>r[3]==='Marion County');
// The build applies deterministic equine category corrections; mirror them on the independent release copy.
const categoryFixes=correctCategories(expected);
// Mirror the audited Dec 28, 2026 hygiene pass: 26 exact duplicate copies removed, 13 audited category fixes.
for(const [id,fix] of applyHygiene(expected))categoryFixes.set(id,fix);
applyListingOverrides(expected);
// Mirror the Sunbiz-sourced service-area listings added after the release.
const sunbiz=addSunbizListings(expected);
// Mirror the Marion Coverage Integration additions.
const coverage=addCoverageListings(expected);
const {contractors,nonprofits,badges:nonprofitBadges}=coverage;
const coverageCount=publishedCount+contractors.size+nonprofits.size;
const byId=dataset=>new Map(dataset.map(r=>[r[1],r]));
assert.equal(rows.length,coverageCount,'Expected the published release listings plus the coverage additions');
assert.equal(byId(rows).size,coverageCount);
assert.deepEqual(byId(rows),byId(expected));
const ids=byId(rows);
const places=new Set(['Ocala','Silver Springs','Summerfield','Belleview']);
// Service-area coverage records may name another Marion community; they never create a city page.
for(const r of rows)assert((places.has(r[2])||((contractors.has(r[1])||nonprofits.has(r[1]))&&!/\d/.test(r[2]))) && r[3]==='Marion County',r[1]);
for(const id of Object.keys(JSON.parse(read('assets/marion-coordinates.json'))))assert(ids.has(id),id);
const files=new Set(readdirSync(join(root,'business-index'),{recursive:true,withFileTypes:true})
  .filter(e=>e.isFile()).map(e=>join(e.parentPath,e.name).slice(join(root,'business-index').length+1).replaceAll('\\','/')));
const pages=new Set([...files].filter(f=>f.endsWith('.html')).map(f=>f==='index.html'?'':f.slice(0,-5)));
assert.equal([...pages].filter(p=>p.startsWith('profiles/')).length,coverageCount);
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
assert.equal(categoryGuides.size,11,'Ten industry guides plus equine');
let offset=0;
for(const tier of [[''],['equine'],['nonprofits'],['free-website'],[...categoryGuides.keys()].filter(p=>p!=='equine'),
  ['dunnellon','ocala','silver-springs','belleview','summerfield'].map(city=>'locations/fl/12083/'+city),
  [...sunbiz.keys(),...contractors.keys()].map(id=>'profiles/'+id)]){
  assert.deepEqual(sitemapUrls.slice(offset,offset+tier.length).sort(),tier.map(p=>base+'/'+p).sort());
  offset+=tier.length;
}
assert.deepEqual(sitemapUrls.sort(),[...pages].map(p=>base+(p?'/'+p:'/')).sort());
const sitemapProfiles=new Set(sitemapUrls.filter(u=>u.startsWith(base+'/profiles/')).map(u=>u.slice((base+'/profiles/').length)));
assert.equal(sitemapProfiles.size,coverageCount,'Sitemap must list every Marion profile');
for(const id of ids.keys())assert(sitemapProfiles.has(id),'Profile missing from sitemap: '+id);
assert(sitemapUrls.includes(base+'/equine'),'Equine hub missing from sitemap');
const groups=new Map([['locations/fl/12083',new Set(ids.keys())]]);
for(const r of expected)for(const [field,folder] of [[2,'locations/fl/12083/'],[4,'industries/']]){
  if(field===2&&!isListingCity(r[2]))continue;
  const path=folder+r[field].toLowerCase().split(' ').join('-');
  if(!groups.has(path))groups.set(path,new Set());
  groups.get(path).add(r[1]);
}
const counts=new Map([...groups].map(([p,m])=>[p,m.size]));
const verificationUrl='https://www.ocalaassetsecurity.com/business';
const linked=new Map();
const sitemapSet=new Set(sitemapUrls);
const titles=new Set(),descriptions=new Set();
function checkSeo(p,h){
  const url=base+'/'+p;
  assert(sitemapSet.has(url),p+' missing expected served URL '+url);
  for(const [,href] of h.matchAll(/\bhref=["']([^"']+)["']/gi)){
    if(!href.startsWith('/business-index')&&!href.startsWith(base))continue;
    const target=new URL(href,base).pathname;
    assert(target.startsWith('/business-index/'),p+' redirects to slash root: '+href);
    const route=target.slice('/business-index/'.length);
    assert(pages.has(route)||(!route.endsWith('.html')&&files.has(route)),p+' noncanonical link: '+href);
  }
  const head=h.match(/<head>([\s\S]*?)<\/head>/)?.[1];
  assert(head,p);
  const one=pattern=>{
    const matches=[...head.matchAll(pattern)];
    assert.equal(matches.length,1,p+' '+pattern);
    return matches[0][1];
  };
  assert.equal(one(/<link rel="canonical" href="([^"]+)"/g),url,p);
  const title=one(/<title>([^<]+)<\/title>/g);
  const description=one(/<meta name="description" content="([^"]+)"/g);
  for(const [seen,value] of [[titles,title],[descriptions,description]]){
    assert(value.trim()&&!seen.has(value),p+' duplicate or empty: '+value);
    seen.add(value);
  }
  const fields={title,description,url,type:'website',image:base+'/assets/sentinel-logo.png'};
  for(const [key,value] of Object.entries(fields)){
    assert.equal(one(new RegExp('<meta property="og:'+key+'" content="([^"]+)"','g')),value,p+' og:'+key);
  }
  assert.equal(one(/<meta name="twitter:card" content="([^"]+)"/g),'summary',p);
  const scripts=[...h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length,(h.match(/<script\b[^>]*application\/ld\+json/gi)||[]).length,p);
  const data=scripts.flatMap(m=>JSON.parse(m[1]));
  for(const entity of data){
    if(['CollectionPage','WebPage','LocalBusiness'].includes(entity['@type']))assert.equal(entity.url,url,p+' JSON-LD URL');
  }
  if(!p)assert(data.some(d=>d.url===url),'Root structured URL missing');
  const type=t=>data.filter(d=>d['@type']===t);
  if(/^(profiles\/|industries\/|locations\/fl\/12083\/|equine$|nonprofits$|free-website$)/.test(p)){
    const crumbs=type('BreadcrumbList');
    assert.equal(crumbs.length,1,p);
    const steps=crumbs[0].itemListElement;
    assert.equal(steps[0].item,base+'/',p);
    assert.equal(steps.at(-1).item,url,p);
    steps.forEach((step,i)=>{
      assert.equal(step.position,i+1,p);
      assert(step['@type']==='ListItem'&&step.name.trim()&&step.item.startsWith(base+'/')&&
        pages.has(step.item.slice(base.length+1)),p+' breadcrumb '+step.item);
    });
  }
  const faqs=type('FAQPage');
  assert.equal(faqs.length,Number(categoryGuides.has(p)),p);
  if(faqs.length){
    const visible=h.match(/<h3 class="guide-question">([^<]+)<\/h3><ul>(.*?)<\/ul>/s);
    assert(visible,p);
    const text=s=>s.replace(/<[^>]+>/g,'').replaceAll('&amp;','&');
    const answer=[...visible[2].matchAll(/<li>(.*?)<\/li>/gs)].map(m=>text(m[1])).join(' ');
    assert(answer,p);
    assert.deepEqual(faqs[0].mainEntity,[{'@type':'Question',name:text(visible[1]),
      acceptedAnswer:{'@type':'Answer',text:answer}}],p);
  }
  if(p.startsWith('industries/')||p==='equine')assert(h.includes('Related Trades in Marion County'),p);
  if(sunbiz.has(p.slice(9)))assert(!/streetAddress|Published\s+address/i.test(h+JSON.stringify(data)),p);
  if(contractors.has(p.slice(9))||nonprofits.has(p.slice(9))){
    const all=h+JSON.stringify(data);
    assert(!/streetAddress|Published\s+address/i.test(all),p+' street address on a service-area profile');
    assert(!streetLike.test(h.replace(/<script[\s\S]*?<\/script>/g,'')),p+' street-like text on a service-area profile');
    assert(h.includes('<dt>Service area</dt>'),p+' service area missing');
  }
  return data;
}
for(const p of pages){
  const h=read((p||'index')+'.html');
  const structured=checkSeo(p,h);
  const links=[...h.matchAll(/(?:href|src)="\/business-index(?:\/([^"?#]*))?(?:[?#][^"]*)?"/g)].map(m=>m[1]||'');
  for(const l of links)assert(files.has(l)||pages.has(l),p+' -> '+l);
  linked.set(p,links);
  if(p.startsWith('profiles/')){
    const [name]=ids.get(p.slice(9));
    const id=p.slice(9),inquiry=verificationUrl+'?business='+encodeURIComponent(name)+'&amp;business_id='+encodeURIComponent(id);
    const claimLinks=[...h.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>Claim or verify this listing<\/a>/g)].map(m=>m[1]);
    assert(claimLinks.length>0&&claimLinks.every(href=>href==='/business-index/?claim='+encodeURIComponent(id)),p+' all owner entry points must use stable local claim ID');
    const data=structured.filter(item=>item['@type']==='LocalBusiness');
    assert.equal(data.length,1,p);
    const [business]=data;
    assert.equal(business.name,name,p);
    assert.equal(business.url,base+'/'+p,p);
    assert(business.address && business.areaServed,p);
    if(h.includes('href="tel:'))assert(business.telephone,p);
    assert(h.includes('class="profile-actions"')&&h.includes('marion-actions.js')&&h.includes('Marion County'),p);
    assert(h.includes('<nav class="breadcrumb" aria-label="Breadcrumb">'),p+' missing visible breadcrumb');
    assert(h.includes('href="'+inquiry+'&amp;type=correction">Suggest a correction</a>'),p+' missing stable-ID correction');
    if(h.includes('<dt>Service area</dt>')){
      assert(h.includes('data-service-area-only="true"'),p+' missing data-service-area-only');
      assert(!h.includes('<dt>County</dt>'),p+' doubled County on service-area profile');
    }
    if(h.includes('<dt>Industry</dt>'))assert(h.includes('<dt>Industry</dt><dd><a href="/business-index/industries/'),p+' industry not clickable');
    if(!h.includes('Visit business website</a>'))assert(h.includes('class="free-website-offer"')&&h.includes('/business-index/free-website')&&
      h.includes('href="'+inquiry+'&amp;type=free-website"'),p+' missing stable-ID free website offer');
    continue;
  }
  if(!p){
    const ownerEntry='<a href="#directory-search" data-owner-search>Find or claim</a>';
    const header=h.match(/<header>[\s\S]*?<\/header>/)?.[0]||'';
    const mobile=h.match(/<dialog id="nav-dialog">[\s\S]*?<\/dialog>/)?.[0]||'';
    assert(header.includes(ownerEntry)&&mobile.includes(ownerEntry),'Desktop and mobile navigation must focus the real directory search');
    assert(h.includes('<form id="directory-search" action="/business-index/">'),'Owner entry requires existing search form');
    assert(!h.includes('>Get Verified</a>'),'Stale verification promise in navigation');
    const js=read('assets/modern-search.js');
    assert(js.includes("querySelectorAll('[data-owner-search]')")&&js.includes('input.focus()'),'Owner navigation must focus search');
    assert(js.includes("params.get('claim')")&&js.includes('ids.has(claimId)')&&js.includes("openDetail(ids.get(claimId),false,'claim')")&&js.includes("if(!submissionsEnabled)note.textContent=requested==='claim'?'Owner claims are currently closed. No information has been submitted.'")&&!js.includes("message($('#facts .business-panel')"),'Stable ID claim entry must render closed-admission notice safely inside the loaded panel');
  }
  const seoCopy={
    'industries/legal-service':{
      title:'Attorneys and Legal Services in Ocala and Marion County, FL',
      description:'Find Ocala law firms, attorneys and legal services across Marion County, Florida. Browse office locations and available phone numbers before you call.',
      intro:'Looking for legal help in Ocala or elsewhere in Marion County? Open a listing for office details, then ask whether the firm handles your type of case.'
    },
    'industries/attorney-or-law-firm':{
      title:'Attorneys and Law Firms in Ocala and Marion County, FL',
      description:'Browse attorney and law firm listings in Marion County, Florida. Check office details and ask whether the practice handles your type of case.',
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
    }else if(p==='locations/fl/12083/dunnellon'){
      assert(!links.some(l=>l.startsWith('profiles/'))&&h.includes('no listings based in Dunnellon'),p);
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
// Listing sources are attribution only. Registry data and owner approval stay separate.
{
  assert.deepEqual(JSON.parse(read('assets/listing-sources.json')),{
    dbpr:[...contractors.keys()].sort(),sunbiz:[...sunbiz.keys()].sort(),
    irs:[...nonprofits.keys()].sort(),irsMatches:[...nonprofitBadges.keys()].sort()
  },'Search source tags must match the public records');
  assert(!files.has('assets/dbpr-verified.json'),'Registry asset must be absent');
  const numbers=new Set([
    ...overrides.dbprVerified.flatMap(p=>p.licenses.map(l=>l.license_number)),
    ...serviceAreaDbpr.profiles.flatMap(p=>p.licenses.map(l=>l.number)),
    ...sunbizAdditions.map(a=>a.documentNumber)
  ]);
  assert([...numbers].every(n=>/^[a-z0-9]{7,}$/i.test(n)));
  const restricted=new RegExp([...numbers].join('|'),'i');
  const scan=(f,body)=>{
    assert(!restricted.test(body),'Registry identifier in '+f);
    assert(!/dbpr-verified|Sentinel Verified|FL Sunbiz Active|Current\/Active|entity status|license_number|documentNumber|license_type_label|reinstated|data-qr-subtitle="[^"]*Verified|ingest_profile_links|private_observations/i.test(body),'Restricted assertion or field in '+f);
  };
  for(const f of files){
    if(!/\.(?:png|jpg|ico|webp)$/i.test(f))scan(f,read(f));
    if(f.endsWith('.html'))assert(read(f).includes(auditLogLine.replaceAll('&','&amp;')),'Source disclosure missing on '+f);
  }
  for(const f of ['_worker.js','_routes.json','_headers','_redirects','robots.txt','404.html','admin/listings.html'])
    scan(f,readFileSync(join(root,f),'utf8'));
  const js=read('assets/modern-search.js');
  assert(js.includes("verified:s.claim_status==='approved'")&&!js.includes('r.dbpr'));
  assert(!read('assets/public-map.js').includes('kinds.verified'));
  console.log('Registry exclusions:',numbers.size,'unique identifiers checked, source IDs only, no registry badges');
}
// Kept duplicate records must carry any phone, website or social link that only the removed copy had.
{
  const releaseProfile=id=>read('profiles/'+id+'.html',release);
  const phone=h=>h.match(/href="tel:([^"]+)"/)?.[1]||null;
  const website=h=>/Visit business website<\/a>/.test(h);
  const clearedWebsiteIds=new Set((overrides.websiteClears||[]).map(r=>r.id));
  const social=h=>h.includes('>Social profile</a>');
  for(const d of overrides.duplicates){
    const kept=read('profiles/'+d.keep.id+'.html'),removed=releaseProfile(d.remove.id);
    if(phone(removed))assert(phone(kept),'Kept duplicate lost a phone number: '+d.keep.id);
    if(website(removed)&&!clearedWebsiteIds.has(d.keep.id))assert(website(kept),'Kept duplicate lost a website: '+d.keep.id);
    if(social(removed))assert(social(kept),'Kept duplicate lost a social profile: '+d.keep.id);
    if(phone(kept)){
      const data=[...kept.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].flatMap(x=>JSON.parse(x[1])).find(x=>x['@type']==='LocalBusiness');
      assert.equal(data.telephone,phone(kept),'Structured-data phone mismatch on '+d.keep.id);
    }
  }
}
// Reviewed website corrections: exact visible and structured-data acceptance.
{
  const corrections=[...(overrides.websiteClears||[]).map(r=>({...r,replacement_url:null})),...(overrides.websiteReplacements||[])];
  const escaped=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  assert.equal(new Set(corrections.map(r=>r.id)).size,corrections.length,'Duplicate website correction ID');
  for(const r of corrections){
    assert(ids.has(r.id),'Website correction lost profile '+r.id);
    const h=read('profiles/'+r.id+'.html');
    const tags=[...h.matchAll(/<a\b[^>]*>Visit business website<\/a>/g)].map(m=>m[0]);
    if(r.replacement_url)assert(tags.length===1&&tags[0].includes('href="'+escaped(r.replacement_url)+'"'),'Replacement link missing '+r.id);
    else assert.equal(tags.length,0,'Cleared website action still visible '+r.id);
    const ld=[...h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].flatMap(m=>JSON.parse(m[1])).find(v=>v['@type']==='LocalBusiness');
    assert(ld,'Missing LocalBusiness '+r.id);
    const same=[ld.sameAs??[]].flat();
    assert(!same.includes(r.listed_url),'Stale structured website '+r.id);
    if(r.replacement_url)assert(same.includes(r.replacement_url),'Replacement structured website missing '+r.id);
  }
  console.log('Reviewed website corrections:',corrections.length,'exact profile checks');
}
// Sunbiz-sourced additions: source attributed, service area shown, and no street address anywhere on the profile.
{
  assert.equal(sunbiz.size,sunbizAdditions.length);
  for(const a of sunbizAdditions){
    const row=ids.get(a.id);
    assert(row&&row[0]===a.name&&row[2]===a.city&&row[4]===a.industry,'Sunbiz addition missing from search data: '+a.id);
    const h=read('profiles/'+a.id+'.html');
    assert(h.includes('Listing source: Florida Division of Corporations (Sunbiz).')&&!h.includes(a.source),'Sunbiz attribution on '+a.id);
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
function pagedIndustryHas(p,id){
  const basePath='industries/'+p.category.toLowerCase().replace(/[^a-z0-9]+/g,'-');
  for(const f of files){
    if(!f.startsWith(basePath+'/page/')||!f.endsWith('.html'))continue;
    if(read(f).includes('profiles/'+id+'"'))return true;
  }
  return false;
}

// Marion Coverage Integration checks.
{
  assert.equal(contractors.size,920,'Expected 920 service-area DBPR contractors');
  assert.equal(nonprofits.size,1228,'Expected 1,228 net-new IRS 501(c)(3) nonprofits');
  assert.equal(nonprofitBadges.size,140,'Expected 140 existing listings badged as IRS 501(c)(3)');
  const coords=JSON.parse(read('assets/marion-coordinates.json'));
  const mapped=JSON.parse(read('assets/mapped-addresses.json'));
  const mappedIds=new Set(mapped.map(([,id])=>id));
  const offer=playbookOffer.replaceAll('&','&amp;');
  for(const [id,p] of contractors){
    const h=read('profiles/'+id+'.html');
    assert(h.includes('Listing source: Florida Department of Business and Professional Regulation (DBPR).'),'Missing DBPR attribution on '+id);
    assert(h.includes('<dt>Service area</dt><dd>'+p.serviceArea.replaceAll('&','&amp;')+'</dd>'),'Service area missing on '+id);
    assert(h.includes(offer),'Lean Contractor Playbook offer missing on '+id);
    const playbook=h.match(/<section class="playbook-offer">[\s\S]*?<\/section>/)?.[0]||'';
    assert(playbook.includes('href="/business-index/?claim='+encodeURIComponent(id)+'">Claim or verify this listing</a>'),id+' playbook must honor local claim gate');
    assert(/no street address is published/i.test(h),'Service-area statement missing on '+id);
    assert(!coords[id]&&!mappedIds.has(id),'Service-area contractor must not be pinned or mapped: '+id);
    const list=read('industries/'+p.category.toLowerCase().replace(/[^a-z0-9]+/g,'-')+'.html');
    assert(list.includes('profiles/'+id+'"')||pagedIndustryHas(p,id),'Service-area contractor missing from its industry pages: '+id);
  }
  for(const [id,n] of nonprofits){
    const h=read('profiles/'+id+'.html');
    assert(h.includes('<span class="nonprofit-badge">'+nonprofitBadge+'</span>'),'Nonprofit badge missing on '+id);
    assert(h.includes('EIN '+n.ein.slice(0,2)+'-'+n.ein.slice(2)),'EIN missing on '+id);
    assert(!coords[id]&&!mappedIds.has(id),'Nonprofit must not be pinned or mapped: '+id);
  }
  for(const [id] of nonprofitBadges){
    assert(read('profiles/'+id+'.html').includes('<span class="nonprofit-badge">'+nonprofitBadge+'</span>'),'Nonprofit badge missing on existing listing '+id);
  }
  const badges=[...files].filter(f=>f.startsWith('profiles/')&&f.endsWith('.html')&&read(f).includes('<span class="nonprofit-badge">')).length;
  assert.equal(badges,nonprofits.size+nonprofitBadges.size,'Unexpected nonprofit badge count');
  assert(![...contractors.values(),...sunbiz.values()].some(p=>['licenses','status','stamp','reinstated','documentNumber','individual','key','source'].some(k=>k in p)));
  // Lean Contractor Playbook offer on every trade page that lists service-area contractors.
  const trades=new Set([...contractors.values()].map(p=>'industries/'+p.category.toLowerCase().replace(/[^a-z0-9]+/g,'-')));
  for(const t of trades){const h=read(t+'.html');assert(h.includes(offer),'Lean Contractor Playbook offer missing on '+t);assert(h.includes('href="/business-index/#directory-search">Find or claim a contractor listing</a>'),t+' must route owner search locally');}
  // Nonprofits hub.
  assert(pages.has('nonprofits'),'Nonprofits hub missing');
  const hub=read('nonprofits.html');
  assert(hub.includes('<link rel="canonical" href="'+base+'/nonprofits">'),'Nonprofits hub canonical');
  assert(hub.includes('"@type":"CollectionPage"'),'Nonprofits hub CollectionPage');
  assert(sitemapUrls.includes(base+'/nonprofits'),'Nonprofits hub missing from sitemap');
  const hubIds=new Set([...hub.matchAll(/href="\/business-index\/profiles\/([^"]+)"/g)].map(m=>m[1]));
  assert.deepEqual([...hubIds].sort(),[...nonprofits.keys(),...nonprofitBadges.keys()].sort(),'Nonprofits hub must link every confirmed nonprofit exactly');
  assert(read('index.html').includes('href="/business-index/nonprofits"'),'Home page must link the nonprofits hub');
  for(const f of files)if(f.endsWith('.html'))assert(read(f).includes('class="footer-nonprofits"'),'Footer nonprofit link missing on '+f);
  // Held records stay unpublished.
  const publishedEins=new Set([...nonprofits.values()].map(n=>n.ein));
  for(const h of [...irsNonprofits.heldForReview.possible_name_review,...irsNonprofits.heldForReview.exact_match_shared_listing]){
    assert(!publishedEins.has(h.ein),'Held nonprofit published: '+h.ein);
  }
  // R & L Carriers remains the existing release listing.
  const rl=rows.filter(r=>/^R\s*(?:&amp;|&|\+)\s*L\s+Carriers$/i.test(r[0]));
  assert.equal(rl.length,1,'R & L Carriers must appear exactly once');
  assert(pages.has('profiles/'+rl[0][1]),'R & L Carriers profile missing');
  console.log('Coverage: service-area DBPR contractors',contractors.size,'· net-new IRS nonprofits',nonprofits.size,'· existing listings badged 501(c)(3)',nonprofitBadges.size,'· R & L Carriers',rl[0][1]);
}
// Free Basic Website page, hover styles, and Share profile / service-area actions.
{
  assert(pages.has('free-website'),'free-website page missing');
  const fw=read('free-website.html');
  assert(fw.includes('<link rel="canonical" href="'+base+'/free-website">'),'free-website canonical');
  assert(fw.includes('https://www.ocalaassetsecurity.com/business?type=free-website'),'free-website CTA');
  assert(!fw.includes('Claim your listing &amp; request'),'Commercial request must not be described as owner verification');
  assert(!/service=free-website|555-0199|Marion County Trade &amp; Service LLC/.test(fw),'Wrong form or fictitious contact');
  assert(fw.includes('class="website-preview-card"'),'free-website request instructions');
  assert(sitemapUrls.includes(base+'/free-website'),'free-website missing from sitemap');
  const css=read('assets/directory.css');
  assert(css.includes('a:hover')&&css.includes('.cta:hover'),'hover highlight styles missing from directory.css');
  const js=read('assets/marion-actions.js');
  assert(js.includes('Share profile')&&js.includes('isServiceAreaOnly'),'marion-actions.js missing Share profile or service-area guard');
}
// Sentinel helmet-and-shield favicon, and Privacy Policy / Terms of Use footer links on every directory page.
{
  assert(existsSync(join(root,'favicon.ico')),'Root favicon.ico missing');
  const ico=readFileSync(join(root,'favicon.ico'));
  assert(ico.length>6&&ico[0]===0&&ico[1]===0&&ico[2]===1&&ico[3]===0,'Root favicon.ico is not a real ICO file');
  assert(existsSync(join(root,'business-index','assets','sentinel-mark.svg')),'assets/sentinel-mark.svg missing');
  assert(existsSync(join(root,'business-index','assets','sentinel-logo.png')),'assets/sentinel-logo.png missing');
  const favicon='<link rel="icon" type="image/svg+xml" href="/business-index/assets/sentinel-mark.svg">';
  let checked=0;
  for(const f of files)if(f.endsWith('.html')){
    const h=read(f);
    assert(h.includes(favicon),'Sentinel favicon tag missing on '+f);
    const footer=h.match(/<footer>[\s\S]*?<\/footer>/)?.[0]||'';
    if(f==='index.html')assert(h.indexOf('<footer>')>h.indexOf('id="scroll"') &&
      h.indexOf('</footer>')<h.indexOf('id="detail"'),'Footer must scroll with search results');
    for(const required of [attribution,'Sentinel is not a government agency, and a listing is not a government or Sentinel endorsement','<a href="mailto:contact.watchtowerer@gmail.com?subject=Correct%20or%20remove%20a%20Sentinel%20listing">Correct or remove a listing</a>',
      auditLogLine])
      assert(footer.includes(required),'Missing footer disclosure on '+f);
    assert(!h.includes('Verified against FL DBPR'),'Overstated verification on '+f);
    assert(footer.includes('<a href="https://www.ocalaassetsecurity.com/privacy">Privacy Policy</a>'),'Privacy Policy footer link missing on '+f);
    assert(footer.includes('<a href="https://www.ocalaassetsecurity.com/terms">Terms of Use</a>'),'Terms of Use footer link missing on '+f);
    assert(h.includes('class="audit-log"')&&h.includes('class="footer-nonprofits"'),'Existing footer markup lost on '+f);
    checked++;
  }
  const pins=JSON.parse(read('assets/map-pins.json')),pinCoords=JSON.parse(read('assets/marion-coordinates.json'));
  assert.deepEqual(Object.keys(pins),['nonprofit']);
  assert.deepEqual(pins.nonprofit,[...nonprofitBadges.keys()].filter(id=>pinCoords[id]).sort());
  for(const id of pins.nonprofit)assert(pinCoords[id],'Map pin style listed for an unmapped listing: '+id);
  for(const id of [...contractors.keys(),...nonprofits.keys(),...sunbiz.keys()])assert(!pins.nonprofit.includes(id),'Service-area listing in map pin styles: '+id);
  console.log('Sentinel favicon + Privacy/Terms footer on',checked,'directory pages · nonprofit pins',pins.nonprofit.length);
}
// Profile QR Code button on every Marion profile, the client-side QR encoder asset, and Founding Member #001 contact details.
{
  assert(existsSync(join(root,'business-index','assets','sentinel-qr.js')),'assets/sentinel-qr.js missing');
  const encoder=read('assets/sentinel-qr.js');
  assert(encoder.includes('Kazuhiko Arase')&&encoder.includes('MIT'),'QR encoder asset is not the vendored MIT encoder');
  const actionsJs=read('assets/marion-actions.js');
  assert(actionsJs.includes('qr-code-button')&&actionsJs.includes('Download PNG')&&actionsJs.includes("'H'"),'marion-actions.js missing QR modal wiring or Level-H encoding');
  assert(read('assets/directory.css').includes('.qr-modal'),'QR modal styles missing from directory.css');
  let withQr=0;
  for(const id of ids.keys()){
    const h=read('profiles/'+id+'.html');
    const button=h.match(/<button type="button" class="cta-secondary qr-code-button" data-qr-name="[^"]+" data-qr-url="([^"]+)" data-qr-subtitle="[^"]+" data-qr-slug="[^"]*"/);
    assert(button,'QR Code button missing on profile '+id);
    assert.equal(button[1],'https://directory.ocalaassetsecurity.com/business-index/profiles/'+id,'QR Code button URL mismatch on '+id);
    assert(h.includes('<script src="/business-index/assets/sentinel-qr.js" defer></script>'),'QR encoder script tag missing on profile '+id);
    withQr++;
  }
  const alexId='place-5e170001-3385-4a01-8f00-000000000001';
  const alex=read('profiles/'+alexId+'.html');
  assert(alex.includes('<a class="cta" href="https://352fence.com" rel="noopener noreferrer">Visit business website</a>'),'Marion Fence LLC website link missing');
  assert(alex.includes('<a class="cta" href="tel:+13526797478">Call (352) 679-7478</a>'),'Marion Fence LLC phone link missing');
  assert(!alex.includes('streetAddress'),'Street address published on Marion Fence LLC');
  assert(!alex.includes('Published address'),'Published address on Marion Fence LLC');
  assert(!alex.includes('free-website-offer')&&!alex.includes('No website listed yet?'),'No-Website free-website callout still shown on Marion Fence LLC');
  assert(alex.includes('data-service-area-only="true"')&&alex.includes('<dt>Service area</dt>'),'Marion Fence LLC lost service-area privacy');
  assert(alex.includes('Founding Member #001')&&!alex.includes('L17000133858'),'Marion Fence LLC founding badge missing');
  assert(alex.includes('data-qr-subtitle="SENTINEL · FOUNDING MEMBER #001"'),'Marion Fence LLC QR subtitle');
  assert(!JSON.parse(read('assets/marion-coordinates.json'))[alexId],'Marion Fence LLC must not be pinned');
  console.log('QR Code button on',withQr,'profiles · sentinel-qr.js encoder present · Marion Fence LLC website + phone, no street address, no free-website callout');
}
// Exxon at 963 E Silver Springs Blvd: corrected storefront listing with its address and map pin preserved.
{
  const exxonId='place-c5257318-8d8a-4920-a971-ca27caa794cc';
  const exxon=read('profiles/'+exxonId+'.html');
  assert(exxon.includes('<h1>Exxon</h1>'),'Exxon heading missing');
  assert(exxon.includes('<dt>Industry</dt><dd><a href="/business-index/industries/gas-station">Gas Station</a></dd>'),'Exxon Gas Station industry missing');
  assert(exxon.includes('<a class="cta" href="tel:+13523685712">Call (352) 368-5712</a>'),'Exxon phone missing');
  assert(exxon.toLowerCase().includes('<dt>published address</dt><dd>963 e silver springs blvd, ocala, fl, 34470-6707</dd>'),'Exxon storefront address missing');
  assert(exxon.includes('<button type="button" class="cta-secondary qr-code-button" data-qr-name="Exxon" data-qr-url="'+base+'/profiles/'+exxonId+'"'),'Exxon QR Code button missing');
  assert(exxon.includes('>QR Code</button>'),'Exxon QR Code button label missing');
  assert(!/chevron/i.test(exxon),'Stale Chevron details remain on Exxon profile');
  assert(exxon.includes('href="https://www.exxonmobil.com"'),'Exxon website missing');
  const data=[...exxon.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].flatMap(x=>JSON.parse(x[1])).find(x=>x['@type']==='LocalBusiness');
  assert.equal(data.name,'Exxon');
  assert.equal(data.telephone,'+13523685712');
  assert.equal(data.address.streetAddress.toLowerCase(),'963 e silver springs blvd');
  assert.equal(data.address.postalCode,'34470-6707');
  const originalCoords=JSON.parse(read('assets/marion-coordinates.json',release))[exxonId];
  assert(originalCoords,'Exxon release coordinates missing');
  assert.deepEqual(JSON.parse(read('assets/marion-coordinates.json'))[exxonId],originalCoords,'Exxon map pin changed');
  assert([...files].some(f=>(f==='industries/gas-station.html'||f.startsWith('industries/gas-station/page/'))&&read(f).includes('profiles/'+exxonId+'"')),'Exxon missing from Gas Station industry');
  console.log('Exxon 963 E Silver Springs Blvd: name, Gas Station, phone, storefront address, map pin and QR Code verified');
}
console.log('PASS',pages.size,'reachable pages,',ids.size,'Marion profiles,',groups.size-5,'industries, 4 listing cities plus Dunnellon,',sitemapProfiles.size,'sitemap profiles,',JSON.parse(read('assets/equine.json')).length,'equine listings,',categoryFixes.size,'category corrections. Tampa, Orlando and Savannah excluded.');
