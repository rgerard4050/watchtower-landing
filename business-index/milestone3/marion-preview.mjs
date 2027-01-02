// Derive a new public tree from the verified, read-only December release.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {applyDispositionStage} from './marion-dispositions.mjs';
import {ownerSubmission,addOwnerSubmission,ownerSubmissionProfile} from './marion-owner-submission.mjs';
const [source,out]=process.argv.slice(2);
assert(source && out && !existsSync(out),'Supply a release root and a NEW output directory');
const base='/business-index', origin='https://directory.ocalaassetsecurity.com';
const read=file=>readFileSync(join(source,'business-index',file),'utf8');
// The prior release used a Windows checkout. Pin the checked-in UI text bytes
// across core.autocrlf settings. Preserve vendor files, release inputs and images.
const releaseText=data=>data.toString('utf8').replace(/\r?\n/g,'\r\n');
const ui=file=>{
  const data=readFileSync(new URL(file,import.meta.url));
  return !file.includes('node_modules/')&&/\.(?:m?js|html|css|svg)$/.test(file)?releaseText(data):data;
};
const write=(name,data)=>{
  const path=join(out,name);
  mkdirSync(dirname(path),{recursive:true});
  writeFileSync(path,data);
};
const put=(file,data)=>write('business-index/'+file,
  /^assets\/business-media\.(?:css|js)$/.test(file)?releaseText(data):data);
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
write('_routes.json',JSON.stringify({version:1,include:['/api/directory-admin','/api/directory-featured','/api/directory-state','/api/directory-claim','/api/directory-owner','/api/directory-lead','/api/directory-owner-config','/api/directory-contact-start','/api/directory-contact-confirm'],exclude:[]}));
write('admin/listings.html',ui('search-ui/admin.html'));
put('owner.html',ui('search-ui/owner.html'));
for(const file of ['listing-admin.js','featured.js','owner.js'])put('assets/'+file,ui('search-ui/'+file));
const rows=JSON.parse(read('assets/search-fl.json')).filter(r=>r[3]==='Marion County');
const releaseIds=new Set(rows.map(r=>r[1]));
assert.equal(rows.length,RELEASE_COUNT);
assert.equal(releaseIds.size,rows.length);
import {presentation} from '../ingestion/intelligence/presentation.mjs';
import {equineListings,equineSections,correctCategories,correctProfileCategory} from './equine-directory.mjs';
import {overrides,RELEASE_COUNT,removedIds,applyHygiene,applyListingOverrides,correctListingProfile,duplicateSource,coalesceContacts,stampCss,searchStampCss,auditFooter,addSunbizListings,sunbizProfile} from './marion-hygiene.mjs';
import {categoryGuides,categoryGuide,categoryGuideCss} from './marion-category-guides.mjs';
import {addCoverageListings,contractorProfile,nonprofitProfile,nonprofitListBadge,badgeExistingNonprofit,coverageCss,isListingCity,streetLike} from './marion-coverage.mjs';
const enhance=presentation(rows,put,process.argv[4]);
// Correct clearly miscategorized equine records before cities, industries and profiles are generated.
const categoryFixes=correctCategories(rows);
// Audited Dec 28, 2026 hygiene: remove the 26 exact duplicate copies, then apply the audited category fixes.
for(const [id,fix] of applyHygiene(rows))categoryFixes.set(id,fix);
applyListingOverrides(rows);
// Sunbiz-sourced service-area listings added after the release (Marion Fence LLC, Peter Built Fence, LLC).
const sunbiz=addSunbizListings(rows);
// Marion Coverage Integration: 920 service-area licensed DBPR contractors and net-new IRS 501(c)(3) nonprofits.
const coverage=addCoverageListings(rows);
const {contractors,nonprofits,badges:nonprofitBadges}=coverage;
// The Dec 29 production projection is frozen. Registry refreshes cannot add or rename
// listings, alter service localities, or introduce new contacts without a separate review.
const projectedFields=[
  [...contractors.values()].map(({id,name,category,city,serviceArea})=>[id,name,category,city,serviceArea]),
  [...sunbiz.values()].map(({id,name,industry,city,serviceArea,foundingMember,website,phone,businessNote,communityRecognition})=>
    [id,name,industry,city,serviceArea,foundingMember,website,phone,businessNote,communityRecognition])
];
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
assert.equal(digest(projectedFields),'68b78a83bf3b09fa2467facbe1e873aa4441398eb7553a2a8b7a25194201f4ac',
  'Public service-area fields changed. Review before releasing.');
addOwnerSubmission(rows);
const carriedContacts=[];
const ids=new Set(rows.map(r=>r[1]));
const county='locations/fl/12083';
const fmt=n=>n.toLocaleString('en-US');
const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const slug=s=>s.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const contractorTrades=new Set([...contractors.values()].map(p=>'industries/'+slug(p.category)));
const tradePlaybook='<section class="playbook-offer"><h2>Lean Contractor Playbook &amp; Toolkit</h2><p>'+escape(
  'Verified local contractors can unlock the free, private Lean Contractor Playbook & Toolkit once they verify their profile. Verification is unpaid and merit-based, and no storefront is required.')+
  '</p><p><a href="/business-index/#directory-search">Find or claim a contractor listing</a></p></section>';
const sorted=rows.sort((a,b)=>a[0].localeCompare(b[0],'en'));
function groups(column,root){
  // City pages exist only for the four listing cities; service-area records in other Marion communities stay on the county, industry and hub pages.
  const pool=column===2?sorted.filter(r=>isListingCity(r[2])):sorted;
  const result=Array.from(Map.groupBy(pool,r=>r[column]),([name,members])=>({
    name,members,path:root+'/'+slug(name)
  }));
  assert.equal(new Set(result.map(g=>g.path)).size,result.length);
  return result.sort((a,b)=>b.members.length-a.members.length||a.name.localeCompare(b.name));
}
const cities=groups(2,county),industries=groups(4,'industries');
assert.deepEqual(cities.map(c=>c.name).sort(),['Belleview','Ocala','Silver Springs','Summerfield']);
import {metadata,breadcrumbs,relatedTrades} from './marion-seo.mjs';
const paths=new Set();
// Sentinel helmet-and-shield favicons on every generated directory page.
const faviconTags='<link rel="icon" type="image/svg+xml" href="/business-index/assets/sentinel-mark.svg"><link rel="icon" type="image/png" sizes="192x192" href="/business-index/assets/sentinel-logo.png"><link rel="apple-touch-icon" href="/business-index/assets/sentinel-logo.png">';
const legalFooter='<p>Business data from <a href="/business-index/sources">Overture Maps Foundation and its contributors</a> (CDLA-Permissive-2.0, Apache 2.0, CC0); map data &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> (ODbL)</p><p>Sentinel is not a government agency, and a listing is not a government or Sentinel endorsement. <a href="mailto:contact.watchtowerer@gmail.com?subject=Correct%20or%20remove%20a%20Sentinel%20listing">Correct or remove a listing</a></p>'+
  '<p class="footer-legal"><a href="https://www.ocalaassetsecurity.com/privacy">Privacy Policy</a> · <a href="https://www.ocalaassetsecurity.com/terms">Terms of Use</a></p>';
function brandChrome(html){
  if(!html.includes('sentinel-mark.svg')){
    assert(html.includes('</head>'),'Page without </head>');
    html=html.replace('</head>',()=>faviconTags+'</head>');
  }
  if(!html.includes('class="footer-legal"')){
    assert(html.includes('</footer>'),'Page without </footer>');
    html=html.replace('</footer>',()=>legalFooter+'</footer>');
  }
  return html;
}
function nonprofitFooter(html){
  const linkText='<a href="'+base+'/nonprofits">Marion County nonprofits</a>';
  if(html.includes('class="footer-nonprofits"'))return html;
  if(html.includes('</footer>'))return html.replace('</footer>',()=>'<p class="footer-nonprofits">'+linkText+'</p></footer>');
  return html;
}
const trails=new Map();
const directory=origin+base;
// Pages serves index.html at the slash root and sibling .html files extensionless.
const publicUrl=path=>directory+'/'+path;
const dunnellon=county+'/dunnellon';
const cityIntro=new Map([
  ['Ocala','Compare Ocala listings by trade. For work outside the city, confirm the service area and any travel charge before scheduling.'],
  ['Belleview','For a job in Belleview, ask whether the business travels to your address and whether the estimate includes the trip.'],
  ['Summerfield','When arranging service in Summerfield, confirm the service radius and ask for a written estimate that includes travel.'],
  ['Silver Springs','Browse Silver Springs listings or check countywide options for trades with limited local coverage.'],
  ['Dunnellon','The directory currently has no listings based in Dunnellon. For work on the Marion County side of Dunnellon, ask county providers whether they serve your address.']
]);
const topTrades=industries.slice(0,5);
function localGuide(name){
  return '<section><p>'+escape(cityIntro.get(name))+'</p><h2>Common categories in Marion County</h2><p>'+
    topTrades.map(g=>link(g.path,escape(g.name.replace('Hvac','HVAC').replace(' Or ',' or ')))+' ('+fmt(g.members.length)+')').join(' · ')+
    '</p><p>Counts cover the county. Confirm availability and credentials with the business.</p></section>';
}
function page(path,body){
  assert(!paths.has(path),path);
  paths.add(path);
  let html=brandChrome(nonprofitFooter(auditFooter(body)));
  if(path==='profiles/'+ownerSubmission.id)html=html.replace('mailto:contact.watchtowerer@gmail.com?subject=Correct%20or%20remove%20a%20Sentinel%20listing','https://www.ocalaassetsecurity.com/business?business='+encodeURIComponent(ownerSubmission.name)+'&amp;business_id='+encodeURIComponent(ownerSubmission.id)+'&amp;type=correction');
  put((path||'index')+'.html',metadata(html,publicUrl(path),directory+'/assets/sentinel-logo.png',trails.get(path)||''));
}
const link=(path,label)=>'<a href="'+base+'/'+path+'">'+label+'</a>';
const related=relatedTrades(industries,link);
const links=items=>'<ul class="directory-links">'+items.map(g=>
  '<li>'+link(g.path,escape(g.name)+'<span>'+fmt(g.members.length)+'</span>')+'</li>').join('\n')+'</ul>';
const cityList=links(cities)+'<p>'+link(dunnellon,'Finding service in Dunnellon')+'</p>';
const cityLinks='<h2>Browse cities</h2>'+cityList;
let template=ui('search-ui/index.html').toString().replaceAll('{{total}}',fmt(rows.length));
// Link the equine hub from the directory navigation on the home page and every browse page.
template=template.replaceAll('<a href="/business-index/industries">Industries</a>','<a href="/business-index/industries">Industries</a><a href="/business-index/equine">Equine</a><a href="/business-index/nonprofits">Nonprofits</a>');
page('',template.replace('<!-- county-browse -->',cityLinks+'<h2>Browse industries</h2>'+links(industries.slice(0,12))+
  '<p>'+link('equine','Equine businesses in Marion County')+' · '+link('nonprofits','Marion County nonprofits (IRS 501(c)(3))')+'</p>'));
const header=template.match(/<header>.*?<\/header>/s)[0];
assert(header.includes('/business-index/equine'),'Equine navigation link');
const industryCopy=new Map([
  ['industries/legal',{
    title:'Attorneys and Legal Services in Ocala and Marion County, FL',
    description:'Find Ocala law firms, attorneys and legal services across Marion County, Florida. Browse office locations and available phone numbers before you call.',
    intro:'Looking for legal help in Ocala or elsewhere in Marion County? Open a listing for office details, then ask whether the firm handles your type of case.'
  }],
  ['industries/legal-service',{
    title:'Attorneys and Legal Services in Ocala and Marion County, FL',
    description:'Find Ocala law firms, attorneys and legal services across Marion County, Florida. Browse office locations and available phone numbers before you call.',
    intro:'Looking for legal help in Ocala or elsewhere in Marion County? Open a listing for office details, then ask whether the firm handles your type of case.'
  }],
  ['industries/attorney-or-law-firm',{
    title:'Attorneys and Law Firms in Ocala and Marion County, FL',
    description:'Browse attorney and law firm listings in Marion County, Florida. Check office details and ask whether the practice handles your type of case.',
    intro:'Looking for legal help in Ocala or elsewhere in Marion County? Open a listing for office details, then ask whether the firm handles your type of case.'
  }],
  ['industries/contractor',{
    title:'Contractors in Ocala and Marion County, FL',
    description:'Find contractors in Ocala and across Marion County, Florida. Browse local businesses by city and check contact details to request a project estimate.',
    intro:'Planning a repair or renovation in Marion County? Browse contractors in Ocala and nearby communities, then contact them to confirm service areas and request estimates.'
  }]
]);
// Hiring guides also supply cleaner titles and meta descriptions for the top category pages.
for(const [path,guide] of categoryGuides)if(guide.title&&!industryCopy.has(path))industryCopy.set(path,{title:guide.title,description:guide.description});
function browse(path,title,total,body){
  const canonical=publicUrl(path);
  const copy=industryCopy.get(path.replace(/\/page\/\d+$/,''));
  const suffix=title.match(/ · Page \d+$/)?.[0]||'';
  const heading=escape(copy?copy.title+suffix:title);
  const description=copy?escape(copy.description):
    path==='locations/fl'?'Explore Marion County cities and the full county directory in Florida.':
    path==='locations'?'Find Marion County businesses by city and compare countywide service options.':
    path==='industries'?'Browse the Marion County industry index and open a category to find local businesses.':
    escape(title.replace(suffix,''))+' — browse '+fmt(total)+(total===1?' listing':' listings')+' in the Marion County business directory.';
  const count=fmt(total)+' Marion County '+(total===1?'business':'businesses');
  page(path,'<!doctype html><html lang="en"><head><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="index,follow">'+
    '<title>'+heading+' | Sentinel Business Index</title><meta name="description" content="'+description+(suffix?' '+suffix.slice(3)+'.':'')+'">'+
    '<script type="application/ld+json">'+JSON.stringify({'@context':'https://schema.org','@type':'CollectionPage',name:copy?.title??title,url:canonical,...(copy?.description?{description:copy.description}:{})})+'</script>'+
    '<link rel="stylesheet" href="'+base+'/assets/modern-search.css"></head><body>'+header+
    '<main><section class="hero"><p class="eyebrow">Marion County, Florida</p><h1>'+heading+'</h1><p class="lede">'+count+'</p>'+(copy?.intro?'<p class="lede">'+escape(copy.intro)+'</p>':'')+'</section>'+
    body+'</main><footer>'+link('sources','Sources and verification')+'</footer></body></html>');
}
browse('locations','Browse cities',rows.length,cityList+'<p>'+link(county,'All Marion County businesses')+'</p>');
browse('locations/fl','Marion County, Florida',rows.length,cityLinks+'<p>'+link(county,'All Marion County businesses')+'</p>');
browse('industries','Browse industries',rows.length,links([...industries].sort((a,b)=>a.name.localeCompare(b.name))));
const cityParent=[county,'Marion County'];
trails.set(dunnellon,breadcrumbs(directory,[cityParent,[dunnellon,'Dunnellon']]));
industryCopy.set(dunnellon,{title:'Finding services in Dunnellon, FL',description:cityIntro.get('Dunnellon')});
browse(dunnellon,'Dunnellon',rows.length,localGuide('Dunnellon')+'<p>'+link(county,'Browse all Marion County businesses')+'</p>');
for(const g of [{path:county,name:'Marion County',members:sorted},...cities,...industries]){
  const size=100, pages=Math.ceil(g.members.length/size);
  const route=i=>g.path+(i?'/page/'+(i+1):'');
  for(let i=0;i<pages;i++){
    const list=g.members.slice(i*size,(i+1)*size).map(([name,id,city,,industry])=>
      '<li>'+link('profiles/'+id,escape(name)+(nonprofits.has(id)?nonprofitListBadge:'')+(nonprofitBadges.has(id)?nonprofitListBadge:'')+'<span>'+escape(city+' · '+industry)+'</span>')+'</li>').join('\n');
    const pager=pages===1?'':'<nav aria-label="Pages">'+(i?link(route(i-1),'Previous'):'')+
      ' Page '+(i+1)+' of '+pages+' '+(i+1<pages?link(route(i+1),'Next'):'')+'</nav>';
    const industry=industries.includes(g);
    const steps=g.path===county?[]:[industry?['industries','Industries']:cityParent];
    steps.push([g.path,g.name]);
    if(i)steps.push([route(i),'Page '+(i+1)]);
    trails.set(route(i),breadcrumbs(directory,steps));
    if(!i&&cities.includes(g))industryCopy.set(g.path,{title:g.name+' businesses in Marion County, FL',description:cityIntro.get(g.name)});
    browse(route(i),g.name+(i?' · Page '+(i+1):''),g.members.length,
      (i?'':categoryGuide(g.path)+(cities.includes(g)?localGuide(g.name):'')+(industry&&contractorTrades.has(g.path)?tradePlaybook:''))+
      '<ul class="directory-links listings" data-start="'+(i*size)+'" data-field="'+
       (g.path===county?'':cities.includes(g)?'2':'4')+'" data-value="'+escape(g.name)+'">'+list+'</ul>'+pager+(industry?related(g.path):'')+
       '<script type="module" src="/business-index/assets/featured.js"></script>');
  }
}
for(const file of ['404.html','_headers','_redirects'])write(file,readFileSync(join(source,file)));
write('404.html',readFileSync(join(out,'404.html'),'utf8').replace('<meta charset="utf-8">',()=>'<meta charset="utf-8">'+faviconTags));
// Root robots.txt for the directory host: crawl the public directory, keep the admin UI out, advertise the sitemap.
write('robots.txt','User-agent: *\nAllow: /business-index/\nDisallow: /admin/\n\nSitemap: '+origin+base+'/sitemap.xml\n');
for(const file of ['assets/directory.css','assets/directory.js','assets/icons/map-pin.svg','assets/icons/mic.svg',
  'licenses/apache-2.0.txt','licenses/cc0-1.0.txt','licenses/cdla-permissive-2.0.txt','licenses/foursquare-notice.txt','openapi.json']){
  put(file,read(file));
}
// Ocala Heritage & Civic Slate palette for profile, sources and developer pages (directory.css comes from the release).
put('assets/marion-actions.js',ui('../assets/marion-actions.js'));
// Vendored MIT QR encoder (qrcode-generator, Kazuhiko Arase) for the profile QR Code button; runs fully client-side.
put('assets/sentinel-qr.js',ui('../assets/sentinel-qr.js'));
const repoDirCss=ui('../assets/directory.css').toString();
const profilePolishCss=repoDirCss.slice(repoDirCss.indexOf('/* Sentinel profile polish & interactive highlights */'));
put('assets/directory.css',read('assets/directory.css')+'\r\n/* Ocala Heritage & Civic Slate */\r\n'+
  ':root{--ink:#1e2a24;--muted:#55625b;--paper:#f6f1e7;--card:#fffcf6;--line:#cfc4b0;--accent:#1f4d3a;--accent-dark:#1f4d3a}'+
  'body{font-family:"Source Sans 3","Segoe UI",system-ui,sans-serif}h1,h2,.brand{font-family:"Source Serif 4",Georgia,"Times New Roman",serif}'+
  '.hero{background:#1f4d3a}.hero .eyebrow,.hero .lede{color:#e3ede4}.hero .cta{background:#f3e3c3;color:#6b4409}'+
  '.notice{border-left-color:#8a5a12;background:#f6ead3}input,select{border-color:#857a68}:focus-visible{outline:3px solid #1f4d3a;outline-offset:3px}\r\n'+stampCss+coverageCss+'\r\n'+profilePolishCss+'\r\n/* Privacy Policy and Terms of Use footer links */\r\n.footer-legal{margin:.6rem 0 0}.footer-legal a{color:#1f4d3a;font-weight:700;text-decoration:underline;text-decoration-color:#c9a14a;text-underline-offset:.2em;padding:.05rem .2rem;border-radius:.25rem}.footer-legal a:hover,.footer-legal a:focus-visible{color:#8a5a12;background:#f7efe0;text-decoration-color:#8a5a12}\r\n');
put('assets/sentinel-logo.png',ui('sentinel-logo.png'));
put('assets/sentinel-mark.svg',ui('../assets/sentinel-mark.svg'));
// Browsers request /favicon.ico from the site root.
write('favicon.ico',ui('favicon.ico'));
for(const name of ['modern-search.js','modern-search.css','browse-rank.js'])put('assets/'+name,ui('search-ui/'+name));
put('assets/modern-search.css',ui('search-ui/modern-search.css').toString()+searchStampCss+categoryGuideCss+'\r\na:hover,a:focus-visible{color:#8a5a12;text-decoration:underline;text-underline-offset:.2em}.directory-links li a:hover,.directory-links li a:focus-visible{border-color:#b08d3e;background:#f7efe0;color:#143528;text-decoration:none}'+'\r\n/* Privacy Policy and Terms of Use footer links */\r\n.footer-legal{margin:.6rem 0 0}.footer-legal a{color:#1f4d3a;font-weight:700;text-decoration:underline;text-decoration-color:#c9a14a;text-underline-offset:.2em;padding:.05rem .2rem;border-radius:.25rem}.footer-legal a:hover,.footer-legal a:focus-visible{color:#8a5a12;background:#f7efe0;text-decoration-color:#8a5a12}\r\n');
// Source by exception to the Overture release. Only listing IDs leave the build.
put('assets/listing-sources.json',JSON.stringify({
  dbpr:[...contractors.keys()].sort(),sunbiz:[...sunbiz.keys()].sort(),
  irs:[...nonprofits.keys()].sort(),irsMatches:[...nonprofitBadges.keys()].sort(),ownerSubmitted:[ownerSubmission.id]
}));
assert.equal(digest(rows.filter(r=>r[1]!==ownerSubmission.id)),'6958693656e49128f55797992bb1fe2d152012007b3d4164c85f03c11eb2a4af',
  'Search rows differ from the retained 832e840 release');
put('assets/search-fl.json',JSON.stringify(rows));
// Coordinates of removed duplicate copies leave with them; every kept listing keeps its own point.
const coords=Object.fromEntries(Object.entries(JSON.parse(read('assets/marion-coordinates.json'))).filter(([id])=>!removedIds.has(id)));
for(const id of Object.keys(coords))assert(releaseIds.has(id),id);
put('assets/marion-coordinates.json',JSON.stringify(validate(rows,coords)));
// Only public nonprofit attribution goes into static map styling. Ownership is dynamic.
// Service-area listings have no coordinates, so they never appear here and never get a pin.
{
  const mapped=validate(rows,coords);
  const nonprofitIds=[...new Set([...nonprofitBadges.keys(),...nonprofits.keys()])].filter(id=>mapped[id]).sort();
  put('assets/map-pins.json',JSON.stringify({nonprofit:nonprofitIds}));
}
put('llms.txt',read('llms.txt').replace('Watchtower','Sentinel').replace('Free U.S.','Marion County, Florida').replaceAll('https://www.ocalaassetsecurity.com/business-index',origin+base));
function branded(html){
  // The static directory has no legacy record, coverage or intake handlers.
  return html.replaceAll(' | Watchtower',' | Sentinel')
    .replace(/ ·\s*<a href="\/api\/v1\/businesses\/[0-9a-f-]+">Machine-readable record<\/a>/gi,'')
    .replaceAll('<li><a href="/api/v1/coverage">Coverage and freshness</a></li>','')
    .replace(/<details><summary>(?:Claim this listing|Suggest a correction)<\/summary><form method="post" action="\/business-index\/intake">[\s\S]*?<\/form><\/details>/g,'')
    .replaceAll('>WATCHTOWER BUSINESS INDEX</a>','><img width="44" height="44" src="/business-index/assets/sentinel-logo.png" alt="" style="vertical-align:middle"> Sentinel Business Index</a>');
}
for(const name of ['sources','developers']){
  let pageBody=branded(read(name+'.html')).replace('How Watchtower attributes','How Sentinel attributes');
  if(name==='sources')pageBody=pageBody.replace('Business listings and contact details come from','Most directory listings come from')
    .replace('See the source, license family and collection date in each machine-readable profile.',
      'Some service-area listings cite Florida DBPR, Florida Sunbiz or the IRS, or come from owner-authorized submissions. Source labels describe the listing’s origin. Check current credentials with the relevant agency. Only an approved owner claim earns the Owner verified label.');
  page(name,pageBody);
}
const streets=new Map();
const profiles=[];
const relatedRank=id=>nonprofitBadges.has(id)?0:nonprofits.has(id)?1:2;
const relatedPool=new Map(industries.map(g=>[g.name,g.members.filter(r=>r[1]!==ownerSubmission.id).sort((a,b)=>relatedRank(a[1])-relatedRank(b[1])||a[0].localeCompare(b[0],'en')||a[1].localeCompare(b[1]))]));
function relatedBusinessesHtml(id,industry,isServiceArea){
  const pool=relatedPool.get(industry)||[];
  const picks=[];
  for(const row of pool){
    if(row[1]===id)continue;
    if(isServiceArea&&streetLike.test(row[0]))continue;
    picks.push(row);
    if(picks.length===4)break;
  }
  if(!picks.length)return '';
  const items=picks.map(([n,pid,c])=>'<li>'+link('profiles/'+pid,escape(n)+'<span>'+escape(c)+'</span>')+'</li>').join('');
  return '<section class="related-businesses" aria-label="More in '+escape(industry)+' in Marion County"><h2>More in '+escape(industry)+' in Marion County</h2><ul class="directory-links">'+items+'</ul><p>'+link('industries/'+slug(industry),'View all '+fmt(pool.length)+' '+escape(industry)+' listings in Marion County')+'</p></section>';
}
const freeWebsiteOfferHtml=claim=>'<section class="free-website-offer"><h2>No website listed yet?</h2>'+
  '<p>Verified Marion County businesses can request a free one-page site with their services and contact details.</p>'+
  '<p><a class="cta" href="'+claim+'&amp;type=free-website">Request a free website</a> '+
  '<a href="/business-index/free-website">See what is included</a></p></section>';
// Apply approved website corrections only to matching visible or structured values.
const websiteChanges=new Map([
  ...(overrides.websiteClears||[]).map(r=>[r.id,{...r,replacement_url:null}]),
  ...(overrides.websiteReplacements||[]).map(r=>[r.id,r])
]);
assert.equal(websiteChanges.size,(overrides.websiteClears||[]).length+(overrides.websiteReplacements||[]).length,'Duplicate website correction');
function profileDetails(html,name,city,path,industry,id){
  const url=publicUrl(path);
  const claim=base+'/?claim='+encodeURIComponent(id);
  const inquiry='https://www.ocalaassetsecurity.com/business?business='+encodeURIComponent(name)+'&amp;business_id='+encodeURIComponent(id);
  const correction=inquiry+'&amp;type=correction';
  const isServiceArea=html.includes('data-service-area-only="true"')||html.includes('<dt>Service area</dt>');
  if(isServiceArea&&!html.includes('data-service-area-only="true"')){
    html=html.replace('<article class="profile">','<article class="profile" data-service-area-only="true">');
  }
  const crumbNav='<nav class="breadcrumb" aria-label="Breadcrumb"><a href="'+base+'/">Directory</a> <span aria-hidden="true">&#8250;</span> <a href="'+base+'/industries">Industries</a> <span aria-hidden="true">&#8250;</span> <a href="'+base+'/industries/'+slug(industry)+'">'+escape(industry)+'</a> <span aria-hidden="true">&#8250;</span> <span aria-current="page">'+escape(name)+'</span></nav>';
  html=html.replace(/<article class="profile"[^>]*>/,m=>m+crumbNav);
  html=html.replace(/<dt>Industry<\/dt><dd>([^<]+)<\/dd>/,(_,label)=>'<dt>Industry</dt><dd><a href="'+base+'/industries/'+slug(industry)+'">'+label+'</a></dd>');
  // QR Code button (wired by marion-actions.js, drawn client-side by the vendored Level-H encoder).
  const qrSubtitle=html.includes('Founding Member #001')?'SENTINEL · FOUNDING MEMBER #001'
    :html.includes('nonprofit-badge')?'IRS 501(C)(3) NONPROFIT · MARION COUNTY'
    :'MARION COUNTY · SENTINEL BUSINESS INDEX';
  const qrButton='<button type="button" class="cta-secondary qr-code-button" data-qr-name="'+escape(name)+'" data-qr-url="'+escape(url)+'" data-qr-subtitle="'+escape(qrSubtitle)+'" data-qr-slug="'+(slug(name)||'profile')+'" aria-haspopup="dialog">QR Code</button>';
  html=html.replace(/<div class="profile-actions">[\s\S]*?<\/div>/,m=>m.slice(0,-6).replace(/\s+$/,'')+' '+qrButton+'</div>');
  const actionsScript='<script type="module" src="/business-index/assets/marion-actions.js"></script>';
  assert(html.includes(actionsScript),path);
  html=html.replace(actionsScript,'<script src="/business-index/assets/sentinel-qr.js" defer></script>'+actionsScript);
  const actions='<div class="profile-actions">';
  assert(html.includes(actions),path);
  html=html.replace(actions,()=>actions+'<a class="cta" href="'+claim+'">Claim or verify this listing</a> <a class="cta-secondary" href="'+correction+'">Suggest a correction</a>');
  const websiteChange=websiteChanges.get(id);
  if(websiteChange){
    const {listed_url,replacement_url,structured_only}=websiteChange;
    const tags=[...html.matchAll(/<a\b[^>]*>Visit business website<\/a>/g)].map(m=>m[0]);
    if(structured_only){
      assert(!replacement_url&&!tags.length,'Unexpected visible website on structured-only correction '+id);
    }else{
      const oldHref='href="'+escape(listed_url)+'"';
      assert(tags.length===1&&tags[0].includes(oldHref),'Stale website correction '+id);
      if(replacement_url){
        const target=new URL(replacement_url);
        assert(['http:','https:'].includes(target.protocol)&&!target.username&&!target.password&&!/[\s"<>]/.test(replacement_url),'Invalid replacement website '+id);
        html=html.replace(tags[0],()=>tags[0].replace(oldHref,()=> 'href="'+escape(replacement_url)+'"'));
      }else html=html.replace(tags[0],()=> '');
    }
  }
  if(!html.includes('Visit business website</a>')){
    html=html.replace(/<div class="profile-actions">[\s\S]*?<\/div>/,m=>m+freeWebsiteOfferHtml(inquiry));
  }
  const relatedStrip=relatedBusinessesHtml(id,industry,isServiceArea);
  if(relatedStrip&&html.includes('<h2>Source and verification</h2>')){
    html=html.replace('<h2>Source and verification</h2>',()=>relatedStrip+'<h2>Source and verification</h2>');
  }
  // Keep the release's public postal address and contact data.
  let updated=false;
  html=html.replace(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g,(tag,json)=>{
    // Some release profiles carry a legacy location trail alongside the business.
    const parsed=JSON.parse(json);
    const data=Array.isArray(parsed)?parsed.filter(item=>item['@type']!=='BreadcrumbList'):parsed;
    if(data['@type']==='BreadcrumbList'||(Array.isArray(data)&&!data.length))return '';
    const business=[data].flat().find(item=>['Place','LocalBusiness'].includes(item['@type']));
    if(!business)return tag;
    updated=true;
    Object.assign(business,{'@type':'LocalBusiness','@id':url,name,url,areaServed:'Marion County, FL'});
    business.address??={'@type':'PostalAddress',addressLocality:city,addressRegion:'FL',addressCountry:'US'};
    if(websiteChange){
      const prior=[business.sameAs??[]].flat();
      assert(prior.includes(websiteChange.listed_url),'Stale structured website correction '+id);
      const same=prior.filter(value=>value!==websiteChange.listed_url);
      if(websiteChange.replacement_url&&!same.includes(websiteChange.replacement_url))same.push(websiteChange.replacement_url);
      if(same.length)business.sameAs=same;
      else delete business.sameAs;
    }
    const phone=business.telephone||html.match(/href="tel:([^"]+)"/)?.[1];
    if(phone)business.telephone=phone;
    else delete business.telephone;
    return '<script type="application/ld+json">'+JSON.stringify(data).replaceAll('<','\\u003c')+'</script>';
  });
  assert(updated,'Missing profile structured data for '+path);
  if(websiteChange)websiteChanges.delete(id);
  return html;
}
for(const [name,id,city,,industry] of rows){
  assert(/^place-[a-f0-9-]+$/.test(id));
  const path='profiles/'+id;
  const html=id===ownerSubmission.id?ownerSubmissionProfile():sunbiz.has(id)?sunbizProfile(sunbiz.get(id)):contractors.has(id)?contractorProfile(contractors.get(id)):nonprofits.has(id)?nonprofitProfile(nonprofits.get(id)):enhance(id,branded(read(path+'.html'))).replace(/href="\/business-index\/industries\/[^"]+"/g,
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
  const fix=categoryFixes.get(id);
  const corrected=fix?correctProfileCategory(html,...fix):html;
  let merged=correctListingProfile(corrected,id);
  if(duplicateSource.has(id)){
    // Carry phone, website or social links the kept record lacks over from its removed duplicate copy.
    const result=coalesceContacts(merged,branded(read('profiles/'+duplicateSource.get(id)+'.html')),id);
    merged=result.html;
    if(result.carried.length)carriedContacts.push({id,name,carried:result.carried});
  }
  let stamped=merged;
  if(nonprofitBadges.has(id))stamped=badgeExistingNonprofit(stamped,nonprofitBadges.get(id),id);
  trails.set(path,breadcrumbs(directory,[['industries','Industries'],['industries/'+slug(industry),industry],[path,name]]));
  const details=profileDetails(stamped,name,city,path,industry,id)
    .replace(/<title>[^<]*<\/title>/,()=>'<title>'+escape(name+' in '+city+', FL')+' | Sentinel</title>');
  profiles.push({id,path,html:details,industry});
}
assert.equal(websiteChanges.size,0,'Unmatched website correction');
// Profiles that share an identical <title> (chain kiosks, branches) get the street address added,
// plus a short ID when the street is missing or shared, so every profile title is unique.
{
  const titleOf=html=>html.match(/<title>([^<]*)<\/title>/)?.[1];
  const streetOf=html=>{
    const address=html.match(/<dt>Published address<\/dt><dd>([^<]*)<\/dd>/)?.[1];
    return address?address.split(',')[0].trim():'';
  };
  const shortId=id=>id.replace(/^place-/,'').slice(0,8);
  const byTitle=Map.groupBy(profiles,p=>titleOf(p.html));
  const used=new Set([...byTitle].filter(([,m])=>m.length===1).map(([t])=>t));
  const withLabel=(title,label)=>title.includes(' in ')?title.replace(' in ',()=>' ('+label+') in '):
    title.includes(' | ')?title.replace(' | ',()=>' ('+label+') | '):title+' ('+label+')';
  for(const [title,members] of byTitle){
    if(members.length<2)continue;
    assert(title,members[0].id);
    const streets=new Map();
    for(const m of members){const s=streetOf(m.html).toLowerCase();streets.set(s,(streets.get(s)||0)+1)}
    for(const m of members){
      const street=streetOf(m.html);
      const label=!street||streets.get(street.toLowerCase())>1?[street,shortId(m.id)].filter(Boolean).join(' · '):street;
      let next=withLabel(title,label);
      for(let n=12;used.has(next)&&n<=36;n+=4)next=withLabel(title,[street,m.id.replace(/^place-/,'').slice(0,n)].filter(Boolean).join(' · '));
      assert(!used.has(next),'Could not disambiguate '+m.id);
      used.add(next);
      m.html=m.html.replace('<title>'+title+'</title>',()=>'<title>'+next+'</title>');
    }
  }
  assert.equal(new Set(profiles.map(p=>titleOf(p.html))).size,profiles.length,'Duplicate profile titles remain');
}
for(const {path,html,industry} of profiles){
  const label=html.match(/<title>([^<]+) \| Sentinel<\/title>/)[1];
  page(path,html.replace(/<meta name="description" content="[^"]*">/,()=>
    '<meta name="description" content="'+label+' — '+escape(industry)+'. View public listing details and sources in the Marion County directory.">'));
}
put('assets/mapped-addresses.json',JSON.stringify([...streets].filter(([,id])=>id)));
// Equine hub and Equine filter: existing Marion records only, grouped into the hub sections.
{
  const byId=new Map(rows.map(r=>[r[1],r]));
  // An equine record removed as an exact duplicate copy leaves the hub with it.
  const equine=equineListings.filter(([id])=>!removedIds.has(id)).map(([id,name,section])=>{
    const row=byId.get(id);
    assert(row&&row[0]===name,'Equine listing missing or renamed: '+id);
    assert(equineSections.includes(section),section);
    return {id,name,section,city:row[2],industry:row[4]};
  });
  assert.equal(new Set(equine.map(e=>e.id)).size,equine.length);
  put('assets/equine.json',JSON.stringify(equine.map(e=>e.id).sort()));
  const sectionSlug=s=>slug(s.replaceAll('&','and'));
  const industryPath=name=>'industries/'+slug(name);
  const sections=equineSections.map(section=>{
    const members=equine.filter(e=>e.section===section).sort((a,b)=>a.name.localeCompare(b.name,'en'));
    assert(members.length,section);
    const types=[...new Set(members.map(e=>e.industry))].sort((a,b)=>a.localeCompare(b,'en'));
    return '<section id="'+sectionSlug(section)+'"><h2>'+escape(section)+'<span> '+fmt(members.length)+'</span></h2>'+
      '<ul class="directory-links listings">'+members.map(e=>'<li>'+link('profiles/'+e.id,escape(e.name)+'<span>'+escape(e.city+' · '+e.industry)+'</span>')+'</li>').join('\n')+'</ul>'+
      '<p>Browse by industry: '+types.map(t=>link(industryPath(t),escape(t))).join(' · ')+'</p></section>';
  }).join('\n');
  const title='Equine Businesses in Ocala & Marion County';
  const description=fmt(equine.length)+' Marion County equine listings: horse boarding, trainers and lessons, equine veterinarians, feed and tack, equestrian facilities and farms, and horse transport and services.';
  const canonical=publicUrl('equine');
  trails.set('equine',breadcrumbs(directory,[['equine',title]]));
  page('equine','<!doctype html><html lang="en"><head><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="index,follow">'+
    '<title>'+escape(title)+' | Sentinel Business Index</title><meta name="description" content="'+escape(description)+'">'+
    '<script type="application/ld+json">'+JSON.stringify({'@context':'https://schema.org','@type':'CollectionPage',name:title,url:canonical,description})+'</script>'+
    '<link rel="stylesheet" href="'+base+'/assets/modern-search.css"></head><body>'+header+
    '<main><section class="hero"><p class="eyebrow">Marion County, Florida</p><h1>'+title+'</h1><p class="lede">'+escape(description)+'</p></section>'+
    categoryGuide('equine')+related('equine')+
    '<p><a href="'+base+'/?local=equine">Open the Equine filter in directory search</a> · '+link(county,'All Marion County businesses')+'</p>'+
    '<nav aria-label="Equine sections"><ul class="directory-links">'+equineSections.map(section=>'<li><a href="#'+sectionSlug(section)+'">'+escape(section)+'<span>'+
      fmt(equine.filter(e=>e.section===section).length)+'</span></a></li>').join('')+'</ul></nav>'+
    sections+'<p>Publisher-listed business information from Overture Maps. Inclusion here reflects the listed name and category; independent operating-status verification has not been completed.</p>'+
    '</main><footer>'+link('sources','Sources and verification')+'</footer></body></html>');
}
// Nonprofit hub: existing listings confirmed as IRS 501(c)(3) plus net-new active Marion County nonprofits.
{
  const byId=new Map(rows.map(r=>[r[1],r]));
  const entry=id=>{const r=byId.get(id);assert(r,'Nonprofit hub id missing: '+id);return {id,name:r[0],city:r[2],industry:r[4]}};
  const existing=[...nonprofitBadges.keys()].map(entry).sort((a,b)=>a.name.localeCompare(b.name,'en')||a.id.localeCompare(b.id));
  const added=[...nonprofits.values()].map(n=>entry(n.id));
  const community=added.filter(e=>!nonprofits.get(e.id).religious).sort((a,b)=>a.name.localeCompare(b.name,'en')||a.id.localeCompare(b.id));
  const religious=added.filter(e=>nonprofits.get(e.id).religious).sort((a,b)=>a.name.localeCompare(b.name,'en')||a.id.localeCompare(b.id));
  const item=e=>'<li>'+link('profiles/'+e.id,escape(e.name)+nonprofitListBadge+'<span>'+escape(e.city+' · '+e.industry)+'</span>')+'</li>';
  const section=(id,heading,members)=>'<section id="'+id+'"><h2>'+heading+'<span> '+fmt(members.length)+'</span></h2>'+
    '<ul class="directory-links listings">'+members.map(item).join('\n')+'</ul></section>';
  const total=existing.length+added.length;
  const title='Marion County Nonprofits: IRS 501(c)(3) Organizations';
  const description=fmt(total)+' active IRS 501(c)(3) nonprofits in Marion County, Florida, listed free of charge: '+fmt(existing.length)+
    ' already in the directory and '+fmt(added.length)+' added from IRS records by service area.';
  trails.set('nonprofits',breadcrumbs(directory,[['nonprofits',title]]));
  page('nonprofits','<!doctype html><html lang="en"><head><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="index,follow">'+
    '<title>'+escape(title)+' | Sentinel Business Index</title><meta name="description" content="'+escape(description)+'">'+
    '<script type="application/ld+json">'+JSON.stringify({'@context':'https://schema.org','@type':'CollectionPage',name:title,url:publicUrl('nonprofits'),description})+'</script>'+
    '<link rel="stylesheet" href="'+base+'/assets/modern-search.css"></head><body>'+header+
    '<main><section class="hero"><p class="eyebrow">Marion County, Florida</p><h1>'+title+'</h1><p class="lede">'+escape(description)+'</p></section>'+
    '<p>Nonprofit listings are free. Added organizations are listed by service area only, with no street address. '+link(county,'All Marion County businesses')+'</p>'+
    '<nav aria-label="Nonprofit sections"><ul class="directory-links">'+
      '<li><a href="#already-listed">Already listed<span>'+fmt(existing.length)+'</span></a></li>'+
      '<li><a href="#community-nonprofits">Community nonprofits<span>'+fmt(community.length)+'</span></a></li>'+
      '<li><a href="#religious-organizations">Religious organizations<span>'+fmt(religious.length)+'</span></a></li></ul></nav>'+
    section('already-listed','Already listed, confirmed IRS 501(c)(3)',existing)+'\n'+
    section('community-nonprofits','Community nonprofits added from IRS records',community)+'\n'+
    section('religious-organizations','Religious organizations added from IRS records',religious)+
    '<p>Source: IRS Exempt Organizations Business Master File, Florida, checked Dec 28, 2026. Only organizations the IRS lists as active 501(c)(3) organizations in Marion County are included.</p>'+
    '</main><footer>'+link('sources','Sources and verification')+'</footer></body></html>');
  put('assets/nonprofits.json',JSON.stringify({existing:existing.map(e=>e.id),added:added.map(e=>e.id).sort()}));
}
// Free Basic Website landing page for Marion County businesses without a website.
{
  const title='Free Basic Website for Verified Marion County Businesses';
  const description='Request a free one-page website for a verified Marion County business. Share your services, service area and preferred contact details with customers.';
  const canonical=publicUrl('free-website');
  trails.set('free-website',breadcrumbs(directory,[['free-website','Free Basic Website']]));
  page('free-website','<!doctype html><html lang="en"><head><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="index,follow">'+
    '<title>'+escape(title)+' | Sentinel Business Index</title><meta name="description" content="'+escape(description)+'">'+
    '<script type="application/ld+json">'+JSON.stringify({'@context':'https://schema.org','@type':'WebPage',name:title,url:canonical,description}).replaceAll('<','\\u003c')+'</script>'+
    '<link rel="stylesheet" href="'+base+'/assets/directory.css"></head><body>'+
    '<header><a class="brand" href="'+base+'/"><img width="44" height="44" src="'+base+'/assets/sentinel-logo.png" alt="" style="vertical-align:middle"> Sentinel Business Index</a><nav><a href="'+base+'/">Directory</a> <a href="'+base+'/locations/fl/12083">Marion County</a> <a href="'+base+'/industries">Industries</a></nav></header>'+
    '<main><article class="profile">'+
    '<nav class="breadcrumb" aria-label="Breadcrumb"><a href="'+base+'/">Directory</a> <span aria-hidden="true">&#8250;</span> <span aria-current="page">Free Basic Website</span></nav>'+
    '<section class="hero"><p class="eyebrow">For verified Marion County businesses</p><h1>A free one-page website for your business</h1>'+
    '<p class="lede">Give customers one link to see what you do, where you work and how to reach you.</p>'+
    '<p><a class="cta" href="https://www.ocalaassetsecurity.com/business?type=free-website">Request a free website</a></p></section>'+
    '<h2>What your page includes</h2><div class="benefit-grid">'+
    '<div class="benefit-card"><h3>Services</h3><p>List the work you do and the kinds of requests you accept.</p></div>'+
    '<div class="benefit-card"><h3>Coverage</h3><p>Show customers which towns you serve without publishing a home address.</p></div>'+
    '<div class="benefit-card"><h3>Contact details</h3><p>Let customers call from a phone using the business number you approve.</p></div>'+
    '<div class="benefit-card"><h3>Business credentials</h3><p>Show the relevant license or registration details after review.</p></div></div>'+
    '<section class="website-preview-card"><h2>What to send</h2><p>Include your business name, the services you want to highlight, your service area and your preferred contact method. We will follow up to confirm the details.</p></section>'+
    '<div class="profile-actions"><a class="cta" href="https://www.ocalaassetsecurity.com/business?type=free-website">Request your free basic site</a> <a class="cta-secondary" href="'+base+'/">Back to Business Index</a></div>'+
    '</article></main><footer><a href="'+base+'/">Business Index</a> · '+link('sources','Sources and verification')+'</footer></body></html>');
}
const xml='<?xml version="1.0" encoding="UTF-8"?>\n';
const ns=' xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"';
const priority=new Set(['','equine','nonprofits','free-website',...categoryGuides.keys(),dunnellon,...cities.map(g=>g.path),
  ...[...sunbiz.keys(),...contractors.keys()].map(id=>'profiles/'+id),...paths]);
assert.equal(priority.size,paths.size,'Unknown priority URL');
put('sitemaps/marion.xml',xml+'<urlset'+ns+'>'+Array.from(priority,p=>'<url><loc>'+publicUrl(p)+'</loc></url>').join('\n')+'</urlset>');
put('sitemap.xml',xml+'<sitemapindex'+ns+'><sitemap><loc>'+origin+base+'/sitemaps/marion.xml</loc></sitemap></sitemapindex>');
applyDispositionStage(out);
console.log({serviceAreaContractors:contractors.size,nonprofitNetNew:nonprofits.size,nonprofitBadgedListings:nonprofitBadges.size,profiles:ids.size,removedDuplicates:removedIds.size,sunbizAdditions:sunbiz.size,cities:cities.length,industries:industries.length,pages:paths.size,equine:equineListings.filter(([id])=>!removedIds.has(id)).length,categoryFixes:categoryFixes.size,carriedContacts});
