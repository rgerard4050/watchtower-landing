// Marion Coverage Integration (Dec 28, 2026): service-area licensed FL DBPR contractors and
// active IRS 501(c)(3) Marion County nonprofits, read from the committed files in ./data/.
// Service-area records publish a service area only. No street address or map pin is ever written.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';

const load=name=>JSON.parse(readFileSync(new URL('./data/'+name,import.meta.url),'utf8'));
export const serviceAreaDbpr=load('marion-service-area-dbpr.json');
export const irsNonprofits=load('marion-nonprofits-irs.json');

const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const origin='https://directory.ocalaassetsecurity.com/business-index';
const listingCities=new Set(['Ocala','Belleview','Summerfield','Silver Springs']);
const streetLike=/\bstreetAddress\b|Published\s+address|\b\d{1,6}\s+(?:[NSEW]{1,2}\s+)?[A-Za-z0-9]+\s+(?:St|Street|Ave|Avenue|Rd|Road|Dr|Drive|Ln|Lane|Blvd|Boulevard|Ct|Court|Hwy|Highway|Way|Pl|Place|Ter|Terrace|Cir|Circle|Trl|Trail|Pkwy|Parkway)\b/i;

export const playbookOffer='Verified local contractors can unlock the free, private Lean Contractor Playbook & Toolkit once they verify their profile. Verification is unpaid and merit-based, and no storefront is required.';
export const nonprofitBadge='Verified 501(c)(3) Nonprofit';

export const dbprLicenseLabel=p=>'Sentinel Verified · FL DBPR '+p.licenses.map(l=>'#'+l.number).join(', ');

// Adds the coverage rows to the in-memory directory rows. Returns the coverage index used by the renderer.
export function addCoverageListings(rows){
  const present=new Set(rows.map(r=>r[1]));
  const names=new Set(rows.map(r=>r[0].toLowerCase()));
  const contractors=new Map(),nonprofits=new Map(),licenses=new Set();
  for(const p of serviceAreaDbpr.profiles){
    assert(/^place-[a-f0-9-]+$/.test(p.id)&&!present.has(p.id),'Service-area contractor id collision: '+p.id);
    assert(p.licenses.length&&p.licenses.every(l=>l.number),'Service-area contractor without a license: '+p.id);
    for(const l of p.licenses){assert(!licenses.has(l.number),'Duplicate service-area license '+l.number);licenses.add(l.number)}
    assert(p.serviceArea.endsWith('Marion County, FL')&&!/\d/.test(p.serviceArea),'Service area must be service-area only: '+p.id);
    rows.push([p.name,p.id,p.city,'Marion County',p.category]);
    present.add(p.id);
    contractors.set(p.id,p);
  }
  assert.equal(contractors.size,serviceAreaDbpr.count);
  for(const n of irsNonprofits.netNew){
    assert(/^place-[a-f0-9-]+$/.test(n.id)&&!present.has(n.id),'Nonprofit id collision: '+n.id);
    assert(/^\d{9}$/.test(n.ein),'Unexpected EIN on '+n.id);
    assert(n.serviceArea===n.city+' / Marion County, FL','Nonprofit service area: '+n.id);
    rows.push([n.name,n.id,n.city,'Marion County',n.category]);
    present.add(n.id);
    nonprofits.set(n.id,n);
  }
  assert.equal(nonprofits.size,irsNonprofits.netNewCount);
  const badges=new Map();
  for(const m of irsNonprofits.matchedListings){
    assert(present.has(m.id)&&!contractors.has(m.id)&&!nonprofits.has(m.id),'Nonprofit badge target missing: '+m.id);
    badges.set(m.id,m.eins);
  }
  assert.equal(badges.size,irsNonprofits.matchedExistingListings);
  void names;
  return {contractors,nonprofits,badges,licenses};
}

const facts=(items)=>'<dl class="facts">'+items.map(([k,v])=>'<div><dt>'+escape(k)+'</dt><dd>'+v+'</dd></div>').join('')+'</dl>';

function shell(id,name,city,industry,eyebrow,body){
  const url=origin+'/profiles/'+id;
  const data={'@context':'https://schema.org','@type':'LocalBusiness','@id':url,name,url,
    address:{'@type':'PostalAddress',addressLocality:city,addressRegion:'FL',addressCountry:'US'},areaServed:'Marion County, FL'};
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="index,follow">'+
    '<title>'+escape(name+' in '+city+', FL')+' | Sentinel</title><meta name="description" content="'+escape(name)+' is listed for '+escape(city)+', Marion County, Florida, under '+escape(industry)+'.">'+
    '<link rel="canonical" href="'+url+'">'+
    '<script type="application/ld+json">'+JSON.stringify(data).replaceAll('<','\\u003c')+'<\/script>'+
    '<link rel="stylesheet" href="/business-index/assets/directory.css"></head><body>'+
    '<header><a class="brand" href="/business-index/"><img width="44" height="44" src="/business-index/assets/sentinel-logo.png" alt="" style="vertical-align:middle"> Sentinel Business Index</a><nav><a href="/business-index/">Directory</a> <a href="/business-index/locations/fl/12083">Marion County</a></nav></header>'+
    '<main><article class="profile" data-service-area-only="true"><p class="eyebrow">'+eyebrow+'</p><h1>'+escape(name)+'</h1>'+body+
    '</article></main><footer><a href="/business-index/">Business Index</a></footer><script type="module" src="/business-index/assets/marion-actions.js"><\/script></body></html>';
}

export function playbookCallout(name){
  const claim='https://www.ocalaassetsecurity.com/business?business='+encodeURIComponent(name);
  return '<section class="playbook-offer"><h2>Lean Contractor Playbook &amp; Toolkit</h2><p>'+escape(playbookOffer)+'</p>'+
    '<p><a href="'+claim+'">Claim or verify this listing</a></p></section>';
}

export function contractorProfile(p){
  const types=[...new Set(p.licenses.map(l=>l.label).filter(Boolean))].join('; ');
  const licenses=p.licenses.map(l=>'<li>'+escape(l.number)+(l.label?' · '+escape(l.label):'')+' · Current/Active'+(l.expires?' · Expires '+escape(l.expires):'')+'</li>').join('');
  const body='<p class="dbpr-stamp"><span class="dbpr-badge">'+escape(dbprLicenseLabel(p))+'</span>'+
    '<span class="dbpr-detail">Florida DBPR construction license, Current/Active'+(types?' · '+escape(types):'')+' · Checked Dec 28, 2026 · Unpaid verification</span></p>'+
    '<p class="lede">'+escape(p.name)+' holds a Current/Active Florida DBPR construction license and is listed by service area for '+escape(p.serviceArea)+', under '+escape(p.category)+'.</p>'+
    facts([['Service area',escape(p.serviceArea)],['License',p.licenses.length>1?p.licenses.length+' Active FL DBPR licenses':'FL DBPR #'+escape(p.licenses[0].number)],['Industry','<a href="/business-index/industries/'+p.category.toLowerCase().replace(/[^a-z0-9]+/g,'-')+'">'+escape(p.category)+'</a>']])+
    '<h2>'+(p.licenses.length>1?'Florida DBPR licenses':'Florida DBPR license')+'</h2><ul class="license-list">'+licenses+'</ul>'+
    '<div class="profile-actions"></div>'+
    playbookCallout(p.name)+
    '<h2>Source and verification</h2><p>Source: Florida Department of Business and Professional Regulation (DBPR) construction licensee records, checked Dec 28, 2026. The license'+(p.licenses.length>1?'s are':' is')+' Current/Active. '+
    (p.individual?'This license is held by an individual licensee with no business name on the DBPR record. ':'')+
    'Listed by service area only; no street address is published. The business has not claimed this listing.</p>';
  const html=shell(p.id,p.name,p.city,p.category,escape(p.category)+' · Service-area licensed contractor',body);
  assert(!streetLike.test(html),'Street address on service-area contractor '+p.id);
  return html;
}

export const contractorListBadge=p=>' <span class="dbpr-badge dbpr-badge-list">'+escape(dbprLicenseLabel(p))+'</span>';

const einText=ein=>ein.slice(0,2)+'-'+ein.slice(2);
export function nonprofitProfile(n){
  const body='<p class="dbpr-stamp"><span class="nonprofit-badge">'+nonprofitBadge+'</span>'+
    '<span class="dbpr-detail">IRS Exempt Organizations Business Master File · EIN '+einText(n.ein)+' · '+escape(n.foundation)+' · Checked Dec 28, 2026</span></p>'+
    '<p class="lede">'+escape(n.name)+' is an active IRS 501(c)(3) nonprofit listed by service area for '+escape(n.serviceArea)+'.</p>'+
    facts([['Service area',escape(n.serviceArea)],['Tax status','IRS 501(c)(3) Active'],['Category','<a href="/business-index/nonprofits">Marion County nonprofits</a>']])+
    '<div class="profile-actions"></div>'+
    '<h2>Source and verification</h2><p>Source: <a href="https://www.irs.gov/charities-non-profits/exempt-organizations-business-master-file-extract-eo-bmf" rel="noopener noreferrer">IRS Exempt Organizations Business Master File</a>, EIN '+einText(n.ein)+'. '+
    'The IRS lists this organization as an active 501(c)(3). Listed free of charge by service area only; no street address is published.</p>';
  const html=shell(n.id,n.name,n.city,n.category,escape(n.category)+' · IRS 501(c)(3)',body);
  assert(!streetLike.test(html),'Street address on nonprofit '+n.id);
  return html;
}
export const nonprofitListBadge=' <span class="nonprofit-badge nonprofit-badge-list">'+nonprofitBadge+'</span>';

// Badge for an existing listing whose name exactly matches an IRS 501(c)(3) record.
export function badgeExistingNonprofit(html,eins,id){
  const badge='<p class="dbpr-stamp"><span class="nonprofit-badge">'+nonprofitBadge+'</span>'+
    '<span class="dbpr-detail">IRS Exempt Organizations Business Master File · EIN '+eins.map(einText).join(', ')+' · Checked Dec 28, 2026</span></p>';
  const h1=html.match(/<h1>[\s\S]*?<\/h1>/);
  assert(h1,'Profile heading missing for nonprofit badge '+id);
  return html.replace(h1[0],()=>h1[0]+badge);
}

export const coverageCss='\r\n/* Marion coverage: nonprofit badge and Lean Contractor Playbook callout */\r\n'+
  '.nonprofit-badge{display:inline-block;padding:.15rem .6rem;border-radius:999px;background:#f6f1e7;color:#1f4d3a;border:1px solid #1f4d3a;font-size:.85rem;font-weight:600;line-height:1.5}'+
  '.nonprofit-badge-list{margin-left:.35rem;font-size:.75rem;vertical-align:middle}'+
  '.license-list{padding-left:1.2rem}.license-list li{margin:.2rem 0}'+
  '.playbook-offer{margin:1.25rem 0;padding:1rem 1.1rem;border:1px solid #cfc4b0;border-left:4px solid #b08d3e;background:#fffcf6;border-radius:6px}'+
  '.playbook-offer h2{margin-top:0;font-size:1.15rem}\r\n';

export const isListingCity=city=>listingCities.has(city);
export {streetLike};
