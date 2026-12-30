// Marion County hygiene overrides from the read-only Dec 28, 2026 DBPR and data-hygiene audit.
// The decisions live in marion-hygiene-overrides.json; this module only applies and renders them.
// It never edits the release input. Every entry is checked against the release row before it is applied.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';

export const overrides=JSON.parse(readFileSync(new URL('./marion-hygiene-overrides.json',import.meta.url),'utf8'));
export const RELEASE_COUNT=8340;
export const removedIds=new Set(overrides.duplicates.map(d=>d.remove.id));
export const sunbizAdditions=overrides.sunbizAdditions??[];
export const expectedCount=RELEASE_COUNT-removedIds.size;
export const publishedCount=expectedCount+sunbizAdditions.length;
export const auditLogLine='Last audited '+overrides.audit.label+' · Only some records have been checked against FL DBPR or FL Sunbiz; see each listing\'s verification status · Unpaid verification';

const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');

// Drop the 26 exact duplicate copies and apply the audited category fixes, in place.
// Returns id -> [source category, corrected category] for the category fixes.
export function applyHygiene(rows){
  assert.equal(rows.length,RELEASE_COUNT,'Release row count');
  assert.equal(removedIds.size,overrides.duplicates.length,'Duplicate removals must be unique');
  const present=new Set(rows.map(r=>r[1]));
  for(const d of overrides.duplicates){
    assert(present.has(d.remove.id)&&present.has(d.keep.id),'Duplicate pair missing from release: '+d.remove.id);
    assert(!removedIds.has(d.keep.id),'A kept duplicate is also marked for removal: '+d.keep.id);
  }
  for(let i=rows.length-1;i>=0;i--)if(removedIds.has(rows[i][1]))rows.splice(i,1);
  assert.equal(rows.length,expectedCount);
  const byId=new Map(rows.map(r=>[r[1],r])),changed=new Map();
  for(const fix of overrides.categoryFixes){
    const row=byId.get(fix.id);
    if(!row||row[0]!==fix.name||row[4]!==fix.from)throw Error('Unexpected category fix target '+fix.id);
    row[4]=fix.to;changed.set(fix.id,[fix.from,fix.to]);
  }
  return changed;
}

// Corrections to existing physical storefront listings. Addresses and map coordinates stay as published.
export const listingOverrides=new Map((overrides.listingOverrides??[]).map(o=>[o.id,o]));
export function applyListingOverrides(rows){
  assert.equal(listingOverrides.size,(overrides.listingOverrides??[]).length,'Duplicate listing override');
  const byId=new Map(rows.map(r=>[r[1],r]));
  for(const o of listingOverrides.values()){
    const row=byId.get(o.id);
    assert(row&&row[0]===o.original.name&&row[4]===o.original.industry,'Unexpected listing override target '+o.id);
    assert(typeof o.name==='string'&&o.name.trim()&&typeof o.industry==='string'&&o.industry.trim(),'Invalid listing override '+o.id);
    if(o.phone)assert(/^\+1[0-9]{10}$/.test(o.phone),'Unexpected phone on '+o.id);
    if(o.website)assert(/^https:\/\/[^"<> ]+$/.test(o.website),'Unexpected website on '+o.id);
    row[0]=o.name;
    row[4]=o.industry;
  }
}

// Rewrite the existing storefront profile while preserving its published address and source information.
export function correctListingProfile(html,id){
  const o=listingOverrides.get(id);
  if(!o)return html;
  assert(!html.includes('data-service-area-only="true"')&&!html.includes('<dt>Service area</dt>'),'Storefront override on a service-area listing: '+id);
  const address='<dt>Published address</dt><dd>'+escape(o.address)+'</dd>';
  assert(html.includes(address),'Unexpected storefront address on '+id);
  const oldName=escape(o.original.name),name=escape(o.name),oldIndustry=escape(o.original.industry),industry=escape(o.industry);
  const change=(from,to)=>{assert(html.includes(from),'Listing override markup missing on '+id+': '+from);html=html.replace(from,()=>to)};
  change('<h1>'+oldName+'</h1>','<h1>'+name+'</h1>');
  change('<title>'+oldName,'<title>'+name);
  change('<p class="lede">'+oldName+' is publisher-listed','<p class="lede">'+name+' is publisher-listed');
  change('<meta name="description" content="'+oldName+' is publisher-listed','<meta name="description" content="'+name+' is publisher-listed');
  change('under '+oldIndustry+'.','under '+industry+'.');
  change('under '+oldIndustry+'.','under '+industry+'.');
  change('<p class="eyebrow">'+oldIndustry+' · ','<p class="eyebrow">'+industry+' · ');
  change('<dt>Industry</dt><dd>'+oldIndustry+'</dd>','<dt>Industry</dt><dd>'+industry+'</dd>');
  const actions=html.match(/<div class="profile-actions">([\s\S]*?)<\/div>/);
  assert(actions,'Profile actions missing for '+id);
  let inner=actions[1];
  if(o.website){
    const link='<a class="cta" href="'+escape(o.website)+'" rel="noopener noreferrer">Visit business website</a>';
    const previous=websiteOf(html);
    inner=previous?inner.replace(previous[0],()=>link):link+' '+inner;
  }
  if(o.phone){
    const d=o.phone.slice(2);
    const link='<a class="cta" href="tel:'+o.phone+'">Call ('+d.slice(0,3)+') '+d.slice(3,6)+'-'+d.slice(6)+'</a>';
    const previous=phoneOf(html);
    inner=previous?inner.replace(previous[0],()=>link):inner.trimEnd()+' '+link;
  }
  html=html.replace(actions[0],()=>'<div class="profile-actions">'+inner.trim()+'</div>');
  html=html.replace(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g,(tag,json)=>{
    const data=JSON.parse(json);
    const business=[data].flat().find(item=>['Place','LocalBusiness'].includes(item['@type']));
    if(!business)return tag;
    business.name=o.name;
    if(o.phone)business.telephone=o.phone;
    if(o.website)business.sameAs=[o.website];
    return '<script type="application/ld+json">'+JSON.stringify(data).replaceAll('<','\\u003c')+'<\/script>';
  });
  return html;
}

// id -> DBPR stamp, only for listings that remain after duplicate removal.
export function dbprStamps(rows){
  const byId=new Map(rows.map(r=>[r[1],r])),stamps=new Map();
  for(const s of overrides.dbprVerified){
    const row=byId.get(s.id);
    assert(row&&row[0]===s.name,'DBPR stamp target missing or renamed: '+s.id);
    assert.equal(s.status,'Current/Active',s.id);
    assert(s.licenses.length&&s.licenses.every(l=>l.license_number),'DBPR stamp without a license number: '+s.id);
    assert(!stamps.has(s.id),'Duplicate DBPR stamp '+s.id);
    stamps.set(s.id,s);
  }
  return stamps;
}

export const stampLabel=s=>'Sentinel Verified · FL DBPR '+s.licenses.map(l=>'#'+l.license_number).join(', ');

// Profile badge placed under the business name, with the license type and audit date as plain facts.
export function stampProfile(html,s){
  const types=[...new Set(s.licenses.map(l=>l.license_type_label).filter(Boolean))].join('; ');
  const badge='<p class="dbpr-stamp"><span class="dbpr-badge">'+escape(stampLabel(s))+'</span>'+
    '<span class="dbpr-detail">Florida DBPR construction license, Current/Active'+
    (types?' · '+escape(types):'')+' · Checked '+escape(overrides.audit.label)+' · Unpaid verification</span></p>';
  const h1=html.match(/<h1>[\s\S]*?<\/h1>/);
  assert(h1,'Profile heading missing for DBPR stamp '+s.id);
  return html.replace(h1[0],()=>h1[0]+badge);
}

// Small badge on static browse-list cards.
export const listBadge=s=>' <span class="dbpr-badge dbpr-badge-list">'+escape(stampLabel(s))+'</span>';

export const stampCss='\r\n/* Sentinel Verified · FL DBPR stamp (Ocala Heritage green, brass accent) */\r\n'+
  '.dbpr-stamp{display:flex;flex-wrap:wrap;align-items:center;gap:.4rem .75rem;margin:.25rem 0 1rem}'+
  '.dbpr-badge{display:inline-block;padding:.15rem .6rem;border-radius:999px;background:#1f4d3a;color:#f6f1e7;border:1px solid #b08d3e;font-size:.85rem;font-weight:600;line-height:1.5}'+
  '.dbpr-badge-list{margin-left:.35rem;font-size:.75rem;vertical-align:middle}'+
  '.dbpr-detail{color:#55625b;font-size:.9rem}'+
  '.sunbiz-badge{display:inline-block;padding:.15rem .6rem;border-radius:999px;background:#1f4d3a;color:#f6f1e7;border:1px solid #b08d3e;font-size:.85rem;font-weight:600;line-height:1.5}'+
  '.sunbiz-badge-list{margin-left:.35rem;font-size:.75rem;vertical-align:middle}'+
  '.community-recognition{margin:.25rem 0 1rem;padding-left:1.2rem}'+
  '.community-recognition li{margin:.2rem 0}'+
  '.audit-log{color:#55625b;font-size:.9rem}\r\n';

export const searchStampCss='\n/* Sentinel Verified · FL DBPR stamp on search cards */\n'+
  '.badge.dbpr-badge{background:#1f4d3a;color:#f6f1e7;border:1px solid #b08d3e}\n';

// Public audit line in the page footer.
export function auditFooter(html){
  const line='<p class="audit-log">'+escape(auditLogLine)+'</p>';
  if(html.includes(line))return html;
  if(html.includes('</footer>'))return html.replace('</footer>',()=>line+'</footer>');
  return html.replace('</body>',()=>'<footer>'+line+'</footer></body>');
}


// Sunbiz-verified listings added after the release (service area only; no street address is published).
export function addSunbizListings(rows){
  const present=new Set(rows.map(r=>r[1])),added=new Map();
  for(const a of sunbizAdditions){
    assert(/^place-[a-f0-9-]+$/.test(a.id),'Unexpected Sunbiz addition id '+a.id);
    assert(!present.has(a.id),'Sunbiz addition id already published: '+a.id);
    assert(!rows.some(r=>r[0].toLowerCase()===a.name.toLowerCase()),'Sunbiz addition name already published: '+a.name);
    assert(['Ocala','Silver Springs','Summerfield','Belleview'].includes(a.city),a.city);
    assert.equal(a.status,'ACTIVE',a.id);
    assert(/^[A-Z][0-9]+$/.test(a.documentNumber),a.id);
    assert(a.serviceArea&&!/\d/.test(a.serviceArea),'Service area must not contain a street number: '+a.id);
    assert(a.stamp.includes(a.documentNumber),a.id);
    rows.push([a.name,a.id,a.city,'Marion County',a.industry]);
    present.add(a.id);
    added.set(a.id,a);
  }
  return added;
}

// Optional factual business note and community recognition links, rendered only when the overrides define them.
function sunbizRecognition(a){
  let out='';
  if(a.businessNote){
    assert(!/\d+\s+[A-Za-z]+\s+(St|Street|Ave|Avenue|Rd|Road|Ct|Court|Dr|Drive|Ln|Lane|Pl|Place|Blvd)\b/i.test(a.businessNote),'Business note must not contain a street address: '+a.id);
    out+='<p class="business-note">'+escape(a.businessNote)+'</p>';
  }
  if(a.communityRecognition?.length){
    out+='<h2>Community recognition</h2><ul class="community-recognition">'+a.communityRecognition.map(r=>{
      assert(/^https:\/\/[^"<> ]+$/.test(r.url),'Unexpected recognition URL on '+a.id);
      return '<li><a href="'+escape(r.url)+'" rel="noopener noreferrer">'+escape(r.label)+'</a></li>';
    }).join('')+'</ul>';
  }
  return out;
}

const sunbizFact=a=>'Florida Division of Corporations record, Active'+(a.reinstated?' · Reinstated '+escape(a.reinstated):'')+
  ' · Checked '+escape(overrides.audit.label)+' · Unpaid verification';

// Profile badge placed under the business name.
export function stampSunbizProfile(html,a){
  const badge='<p class="dbpr-stamp"><span class="sunbiz-badge">'+escape(a.stamp)+'</span>'+
    '<span class="dbpr-detail">'+sunbizFact(a)+'</span></p>';
  const h1=html.match(/<h1>[\s\S]*?<\/h1>/);
  assert(h1,'Profile heading missing for Sunbiz stamp '+a.id);
  return html.replace(h1[0],()=>h1[0]+badge);
}

// Small badge on static browse-list cards.
export const sunbizListBadge=a=>' <span class="sunbiz-badge sunbiz-badge-list">'+escape(a.stamp)+'</span>';

// Service-area profile page in the same layout as the release profiles, without a street address.
export function sunbizProfile(a){
  const url='https://directory.ocalaassetsecurity.com/business-index/profiles/'+a.id;
  const name=escape(a.name),industry=escape(a.industry),area=escape(a.serviceArea);
  const description=name+' is listed for '+area+', under '+industry+'.';
  const data={'@context':'https://schema.org','@type':'LocalBusiness','@id':url,name:a.name,url,
    address:{'@type':'PostalAddress',addressLocality:a.city,addressRegion:'FL',addressCountry:'US'},areaServed:'Marion County, FL'};
  // Optional public contact details from the tracked overrides (website and business phone only; never a street address).
  const contacts=[];
  if(a.website){
    assert(/^https:\/\/[^"<> ]+$/.test(a.website),'Unexpected website on '+a.id);
    contacts.push('<a class="cta" href="'+escape(a.website)+'" rel="noopener noreferrer">Visit business website</a>');
    data.sameAs=[a.website];
  }
  if(a.phone){
    assert(/^\+1[0-9]{10}$/.test(a.phone),'Unexpected phone on '+a.id);
    const d=a.phone.slice(2);
    contacts.push('<a class="cta" href="tel:'+a.phone+'">Call ('+d.slice(0,3)+') '+d.slice(3,6)+'-'+d.slice(6)+'</a>');
    data.telephone=a.phone;
  }
  const status='Entity status Active'+(a.reinstated?'; reinstated '+escape(a.reinstated):'')+'.';
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="index,follow">'+
    '<title>'+name+' in '+escape(a.city)+', FL | Sentinel</title><meta name="description" content="'+description+'">'+
    '<link rel="canonical" href="'+url+'">'+
    '<script type="application/ld+json">'+JSON.stringify(data).replaceAll('<','\\u003c')+'</script>'+
    '<link rel="stylesheet" href="/business-index/assets/directory.css"></head><body>'+
    '<header><a class="brand" href="/business-index"><img width="44" height="44" src="/business-index/assets/sentinel-logo.png" alt="" style="vertical-align:middle"> Sentinel Business Index</a><nav><a href="/business-index">Directory</a> <a href="/business-index/locations/fl/12083">Marion County</a></nav></header>'+
    '<main><article class="profile" data-service-area-only="true"><p class="eyebrow">'+industry+' · FL Sunbiz Active</p><h1>'+name+'</h1>'+
    '<p class="lede">'+description+'</p>'+
    '<dl class="facts"><div><dt>Service area</dt><dd>'+area+'</dd></div><div><dt>Entity status</dt><dd>FL Sunbiz Active</dd></div><div><dt>Industry</dt><dd><a href="/business-index/industries/'+a.industry.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')+'">'+industry+'</a></dd></div></dl>'+
    '<div class="profile-actions">'+contacts.join(' ')+'</div>'+
    sunbizRecognition(a)+'<h2>Source and verification</h2><p>Source: <a href="'+escape(a.source)+'" rel="noopener noreferrer">Florida Division of Corporations (Sunbiz)</a>, document '+escape(a.documentNumber)+'. '+status+' Listed by service area only; no street address is published.</p>'+
    '</article></main><footer><a href="/business-index">Business Index</a></footer><script type="module" src="/business-index/assets/marion-actions.js"></script></body></html>';
}

// keep id -> removed duplicate id, for carrying contact details over from the removed copy.
export const duplicateSource=new Map(overrides.duplicates.map(d=>[d.keep.id,d.remove.id]));

const phoneOf=html=>html.match(/<a class="cta" href="tel:([^"]+)">[^<]*<\/a>/);
const websiteOf=html=>html.match(/<a class="cta"(?: data-business-website)? href="(https?:[^"]+)"[^>]*>Visit business website<\/a>/);
const socialOf=html=>[...html.matchAll(/<a href="(https?:[^"]+)"[^>]*>Social profile<\/a>/g)].map(x=>x[1]);

// Fill contact fields the kept record lacks (phone, website, social profiles) from its removed duplicate copy.
// Existing values on the kept record are never replaced. Returns the updated HTML and the fields carried over.
export function coalesceContacts(html,removedHtml,id){
  const carried=[];
  const actions=html.match(/<div class="profile-actions">([\s\S]*?)<\/div>/);
  assert(actions,'Profile actions missing for '+id);
  let inner=actions[1];
  const phone=phoneOf(removedHtml);
  if(!phoneOf(html)&&phone){
    assert(/^\+?[0-9]+$/.test(phone[1]),'Unexpected phone on '+id);
    const link='<a class="cta" href="tel:'+phone[1]+'">Call '+phone[1]+'</a>';
    const web=websiteOf(html);
    inner=web?inner.replace(web[0],()=>web[0]+' '+link):link+' '+inner;
    carried.push('phone');
  }
  const website=websiteOf(removedHtml);
  if(!websiteOf(html)&&website){
    inner='<a class="cta" href="'+website[1]+'" rel="noopener noreferrer">Visit business website</a> '+inner;
    carried.push('website');
  }
  if(!socialOf(html).length){
    const social=[...new Set(socialOf(removedHtml))];
    if(social.length){
      inner=inner.trimEnd()+' '+social.map(u=>'<a href="'+u+'" rel="noopener noreferrer">Social profile</a>').join(' ');
      carried.push('social');
    }
  }
  if(!carried.length)return {html,carried};
  html=html.replace(actions[0],()=>'<div class="profile-actions">'+inner.replace(/\s+/g,' ').trim()+'</div>');
  if(carried.includes('website')){
    html=html.replace(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/,(tag,json)=>{
      const data=JSON.parse(json);
      const business=[data].flat().find(item=>['Place','LocalBusiness'].includes(item['@type']));
      if(!business)return tag;
      const same=business.sameAs||[];
      if(!same.includes(website[1]))business.sameAs=[...same,website[1]];
      return '<script type="application/ld+json">'+JSON.stringify(data)+'</script>';
    });
  }
  return {html,carried};
}
