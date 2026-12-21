import {existsSync,readFileSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const href=u=>{assert(/^https?:\/\/[^"<> ]+$/i.test(u));return esc(u)};
const base='/business-index/assets/';
export function presentation(rows,put,file){
 const approved=file?JSON.parse(readFileSync(file,'utf8')):{};
 const records=new Map(rows.map(row=>[row[1],row]));
 const titles=new Map();
 const overrides=new Map();
 const index={};
 for(const [id,item] of Object.entries(approved)){
  const row=records.get(id);assert(row,'Invalid scope');
  titles.set(id,row[0]);
  if(item.overrides){
   overrides.set(id,row.slice());
   if(item.overrides.name)row[0]=item.overrides.name;
   if(item.overrides.industry)row[4]=item.overrides.industry;
  }
  for(const photo of item.photos||[]){
   assert(/^[a-f0-9]{64}$/.test(photo.sha));
   const manifest=[new URL('./rights.json',import.meta.url),join(dirname(file),'rights.json')];
   const rights=manifest.filter(p=>existsSync(p)).flatMap(p=>JSON.parse(readFileSync(p,'utf8').replace(/^\uFEFF/,'')));
   const record=rights.find(x=>x.id===id&&x.sha===photo.sha&&x.approved&&x.credit===photo.credit&&x.source===photo.source&&x.license===photo.license);
   assert(record&&(!record.expires||Date.parse(record.expires)>Date.now())&&!/[\\/]/.test(record.file));
   const data=readFileSync(join(dirname(file),'media',record.file));
   assert.equal(createHash('sha256').update(data).digest('hex'),photo.sha);
   put('assets/business-media/'+photo.sha+'.jpg',data);
  }
  if(item.photos?.length)index[id]=item.photos.map(({sha,credit,source,license,kind})=>({sha,credit,source,license,kind}));
 }
 put('assets/business-media.json',JSON.stringify(index));
 for(const name of ['business-media.css','business-media.js'])put('assets/'+name,readFileSync(new URL(name,import.meta.url)));
 return (id,html)=>{
  const item=approved[id];if(!item)return html;
  const name=records.get(id)[0];
  let section='';
  if(overrides.has(id)){
   const old=overrides.get(id),o=item.overrides;
   html=html.replace(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g,(_,json)=>{
    const parsed=JSON.parse(json),p=Array.isArray(parsed)?parsed[0]:parsed;
    p.name=name;
    if('phone' in o)p.telephone=o.phone;
    if('website' in o)p.sameAs=o.website?[o.website]:[];
    if(Array.isArray(parsed))for(const entry of parsed.slice(1))for(const li of entry.itemListElement||[])if(li.item?.endsWith(id))li.name=name;
    return '<script type="application/ld+json">'+JSON.stringify(parsed).replaceAll('<','\\u003c')+'</script>';
   });
   if(o.name)html=html.replaceAll(esc(old[0]),()=>esc(name));
   if(o.industry)html=html.replaceAll(esc(old[4]),()=>esc(o.industry));
   for(const [field,re,label] of [['phone',/<a [^>]*href="tel:[^"]+"[^>]*>[^<]*<\/a>/g,'Call'],['website',/<a [^>]*href="https?:[^"]+"[^>]*>Visit business website<\/a>/g,'Visit business website']]){
    if(!(field in o))continue;
    html=html.replace(re,'');
    if(o[field]){
     const u=field==='phone'?'tel:'+esc(o[field]):href(o[field]);
     html=html.replace('<div class="profile-actions">',()=>'<div class="profile-actions"><a class="cta" href="'+u+'">'+label+(field==='phone'?' '+esc(o[field]):'')+'</a>');
    }
   }
  }
  for(const action of item.links||[])section+='<a class="cta" rel="noopener" href="'+href(action.url)+'">'+esc(action.label)+'</a>';
  if(item.hours?.length)section+='<h2>Published hours</h2><ul>'+item.hours.map(h=>'<li>'+esc(h)+'</li>').join('')+'</ul>';
  if(item.checked)section+='<p>Name, address and phone matched the <a href="'+href(item.reference)+'">listed website</a> on '+esc(item.checked)+'.</p>';
  if(section)html=html.replace('</article>',()=>'<section class="evidence">'+section+'</section></article>');
  if(index[id]){
   html=html.replace('</head>','<link rel="stylesheet" href="'+base+'business-media.css"><script type="module" src="'+base+'business-media.js"></script></head>');
   html=html.replace('<article class="profile">','<article class="profile"><div data-gallery="'+id+'"></div>');
  }
  return html;
 };
}
