import {activeFeatured} from './featured.js';
import {compareListings,categories,matchesCategory,discoveryCounts} from './browse-rank.js';
const localLabels=[['locallyOwned','Locally Owned'],['veteranOwned','Veteran-Owned'],['equine','Equine'],['familyOwned','Family-Owned']];
const localFilters=new Set();
const ownerToken=id=>{try{return sessionStorage.getItem('bi_owner_'+id)||''}catch{return ''}};
// Claim, contact and owner-edit submissions stay hidden until /api/directory-state confirms the gate is on.
let submissionsEnabled=false,selfService=false;
function badges(r){
 let out='';
 if(r.verified)out+='<span class="badge verified-badge">Owner verified</span>';
 if(r.featured)out+='<span class="badge featured-tag">Featured</span>';
 if(r.nonprofit)out+='<span class="badge nonprofit-badge">IRS 501(c)(3)</span>';
 for(const [key,label] of localLabels)if(r.local?.[key])out+='<span class="badge local-badge'+(key==='equine'?' equine-badge':'')+'">'+label+'</span>';
 return out;
}
function relativeStamp(iso,verb){
 if(!iso)return '';
 const value=Date.parse(iso);
 if(!Number.isFinite(value))return '';
 const days=Math.max(0,Math.floor((Date.now()-value)/86400000));
 if(days===0)return verb+' today';
 if(days===1)return verb+' yesterday';
 return verb+' '+days+' days ago';
}
function stamp(r){
 return relativeStamp(r.lastUpdated,'Updated');
}
// Registry checks and owner approval are independent. Only an approved claim grants owner actions.
const sourceLabels={dbpr:'FL DBPR',sunbiz:'FL Sunbiz',irs:'IRS',ownerSubmitted:'Owner submitted',overture:'Overture Maps'};
function listingSources(data){
 const sources=new Map();
 for(const key of ['dbpr','sunbiz','irs','ownerSubmitted']){
  if(key==='ownerSubmitted'&&data?.[key]===undefined)continue;
  if(!Array.isArray(data?.[key]))return null;
  for(const id of data[key])sources.set(id,key);
 }
 return {sources,irsMatches:new Set(data.irsMatches||[])};
}
function trustStrip(r){
 const source=r.source?'Source: '+sourceLabels[r.source]:'See profile for source';
 const status=r.verified?(relativeStamp(r.lastVerified,'Owner verified')||'Owner verified'):
  r.claim_status==='pending'?'Claim pending':r.claim_status==='unclaimed'?'Unclaimed':'';
 return '<span class="trust-strip"><span class="trust-source">'+source+'</span>'+
  (status?'<span aria-hidden="true">·</span><span class="trust-status '+(r.verified?'is-verified':'is-unverified')+'">'+escape(status)+'</span>':'')+'</span>';
}
function locationFacts(doc){
 const labels=[...doc.querySelectorAll('dl.facts dt')];
 const value=pattern=>labels.find(dt=>pattern.test(dt.textContent.trim()))?.nextElementSibling?.textContent.trim()||'';
 const area=value(/^Service area$/i);
 const serviceOnly=!!area||!!doc.querySelector('[data-service-area-only="true"]');
 return {area,serviceOnly,address:serviceOnly?'':value(/^(Published )?address$/i)};
}
// Card contact details come from the public profile page (same source as the detail panel) or owner-confirmed state.
const contactCache=new Map();
function safePhone(value){
 const v=String(value||'').trim().replace(/^tel:/i,'');
 const digits=v.replace(/\D/g,'');return /^\+?[0-9().\-\s]{7,25}$/.test(v)&&digits.length>=7&&digits.length<=15?'tel:'+(v.startsWith('+')?'+':'')+digits:'';
}
function safeWebsite(value){
 try{const u=new URL(String(value||'').trim());return (u.protocol==='https:'||u.protocol==='http:')&&!u.username&&!u.password?u.href:''}catch{return ''}
}
function profileContacts(id){
 if(!contactCache.has(id))contactCache.set(id,fetch(base+'profiles/'+id).then(res=>{if(!res.ok)throw Error();return res.text()}).then(html=>{
  const doc=new DOMParser().parseFromString(html,'text/html');
  return {phone:doc.querySelector('a[href^="tel:"]')?.getAttribute('href')||'',
   website:[...doc.querySelectorAll('.profile-actions a')].find(a=>/Visit business website/i.test(a.textContent))?.getAttribute('href')||'',
   ...locationFacts(doc)};
 }).catch(()=>{contactCache.delete(id);return null}));
 return contactCache.get(id);
}
function directionsUrl(r,address){
 const destination=address||r.pt.join(',');
 return 'https://www.google.com/maps/dir/?api=1&destination='+encodeURIComponent(destination);
}
function cardActions(li,r){
 const row=document.createElement('div');row.className='card-actions';
 // Buttons (not anchors) keep the card's single profile link contract; each opens a safe tel:, http(s) or Maps URL.
 const add=(label,symbol,go,href)=>{
  const b=document.createElement('button');b.type='button';b.className='card-action';b.dataset.action=label.toLowerCase().split(' ').pop();
  b.innerHTML=icon(symbol)+label;b.setAttribute('aria-label',label+' '+r.name);
  if(href)b.dataset.href=href;
  b.onclick=e=>{e.preventDefault();e.stopPropagation();go()};
  row.append(b);return b;
 };
 const call=phone=>{const tel=safePhone(phone);if(tel&&!row.querySelector('[data-action=call]'))add('Call','Phone',()=>{location.href=tel})};
 const visit=site=>{const url=safeWebsite(site);if(url&&!row.querySelector('[data-action=website]')){
  const b=add('Website','Globe',()=>window.open(url,'_blank','noopener,noreferrer'));b.title=url}};
 const directions=()=>add('Get directions','Navigation',()=>window.open(directionsUrl(r,row.dataset.address),'_blank','noopener,noreferrer'));
 call(r.verified?r.phone:'');visit(r.verified?r.website:'');
 let route=r.pt&&!r.serviceOnly?directions():null;
 li.append(row);
 profileContacts(r.id).then(info=>{
  if(!info||!row.isConnected)return;
  if(!r.verified||!safePhone(r.phone))call(info.phone);
  if(!r.verified||!safeWebsite(r.website))visit(info.website);
  if(info.serviceOnly||r.serviceOnly){route?.remove();return}
  if(info.address){
   row.dataset.address=info.address;
   route??=directions();
   route.title='Directions to '+info.address;
  }
  if(route)row.append(route);
 });
}
async function directoryState(){
 const rows=new Map();let cursor='';
 try{
  do{
   const res=await fetch('/api/directory-state?'+new URLSearchParams({after:cursor}),{cache:'no-store',signal:AbortSignal.timeout(4000)});
   if(!res.ok)break;
   const data=await res.json();
   if(data.selfServiceAvailable===true)selfService=true;
   if(data.submissionsEnabled===true)submissionsEnabled=true;
   for(const row of data.rows||[])rows.set(row.business_id,row);
   cursor=data.next||'';
  }while(cursor);
 }catch{}
 return rows;
}
import {publicMap,kind,palette} from './public-map.js';
import {card,panel} from './business-media.js';
const $=s=>document.querySelector(s), body=document.body, input=$('[name=q]');
const base='/business-index/', assets=base+'assets/', list=$('#matched-businesses'), scroll=$('#scroll'),
 detail=$('#detail'), hints=$('.wt-hints'),near=$('.wt-near'), industry=$('.wt-category'),suggest=$('#suggestions');
const norm=s=>s.toLowerCase().normalize('NFKD').replace(/\p{M}/gu,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const outside=s=>/^(?:(tampa|orlando)( fl| florida)?|savannah( ga| georgia)?)$/.test(norm(s));

const fmt=n=>n.toLocaleString('en-US');
const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const load=async name=>{const r=await fetch(assets+name+'.json');if(!r.ok)throw Error(name);return r.json()};
let symbols,rows,ids,coords,map,latitudeIndex,watch=null,category='',origin=null,box=null,group=null,selected=null,filtered=[],shown=0,request=0,
 picking=false,active=-1,timer,cityNames,geoError='',mapFailed=false;
const icon=(name,inner=false)=>{
 const paths=symbols[name].map(([tag,attrs])=>'<'+tag+' '+Object.entries(attrs).map(([k,v])=>k+'="'+v+'"').join(' ')+'/>').join('');
 return inner?paths:'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round">'+paths+'</svg>';
};
const rad=Math.PI/180;
function miles(a,b){
 const h=Math.sin((a[0]-b[0])*rad/2)**2+Math.cos(a[0]*rad)*Math.cos(b[0]*rad)*Math.sin((a[1]-b[1])*rad/2)**2;
 return 7918*Math.asin(Math.sqrt(Math.min(1,h)));
}
function edit(a,b){
 if(Math.abs(a.length-b.length)>2)return 3;
 let line=Array.from({length:b.length+1},(_,i)=>i);
 for(let i=1;i<=a.length;i++){
  const next=[i];for(let j=1;j<=b.length;j++)next[j]=Math.min(next[j-1]+1,line[j]+1,line[j-1]+(a[i-1]===b[j-1]?0:1));
  line=next;
 }
 return line[b.length];
}
// Chain counters and kiosks (Redbox, Western Union, Coinstar, U-Haul Neighborhood Dealers, crypto ATMs, standalone ATMs)
// sink below local businesses in default browse and broad searches, but rank normally when the query names them.
const clutterName=/\b(?:redbox|western union|coinstar|bitcoin depot|coinflip|liberty ?x|cardtronics|allpoint)\b|\bu haul neighborhood dealer\b|\batms?\b/;
const amenityAtm=/\bbank atms?$/;
const isClutter=r=>clutterName.test(r.n)&&!(amenityAtm.test(r.n)&&!/\bof america atms?$/.test(r.n));
const namesIt=(r,q,terms)=>!!q&&terms.every(t=>r.words.some(w=>w.startsWith(t)));
const demoted=(r,q,terms)=>isClutter(r)&&!namesIt(r,q,terms)?1:0;
function score(r,q,terms){
 if(!q)return 1;
 if(cityNames.has(q))return norm(r.city)===q?1:0;
 let points=0;
 for(const term of terms){
  if(r.n===term)points+=12;
  else if(r.n.startsWith(term))points+=8;
  else if(r.hay.includes(term))points+=4;
  else if(term.length>3&&r.words.some(w=>edit(w,term)<=2))points++;
  else return 0;
 }
 return points;
}
let addresses;
async function addressBook(){
 addresses??=load('mapped-addresses').catch(()=>{addresses=null;return []});
 return addresses;
}
const matches=r=>(!category||(industry.value?r.type===category:matchesCategory(r,category)))&&(!localFilters.size||[...localFilters].every(key=>r.local?.[key]));
const within=r=>!box||(r.pt&&r.pt[1]>=box[0]&&r.pt[1]<=box[2]&&r.pt[0]>=box[1]&&r.pt[0]<=box[3]);
const radius=()=>Number($('#radius').value);
// Narrow the public point set by latitude before checking bounds or great-circle distance.
function candidates(){
 if(!box&&!origin)return rows;
 const d=radius()/68;
 const lo=box?box[1]:origin[0]-d,hi=box?box[3]:origin[0]+d;
 function lower(value){
  let a=0,b=latitudeIndex.length;
  while(a<b){const i=(a+b)>>1;if(latitudeIndex[i].pt[0]<value)a=i+1;else b=i}
  return a;
 }
 return latitudeIndex.slice(lower(lo),lower(hi+1e-9));
}
function run(){
 clearTimeout(timer);
 const q=norm(input.value),terms=q.split(' ');
 filtered=[];
 if(!outside(q))for(const r of candidates()){
  if(!matches(r)||!within(r)||(group&&!group.has(r.id)))continue;
  r.distance=origin&&r.pt?miles(origin,r.pt):null;
  if(origin&&(r.distance===null||r.distance>radius()))continue;
  r.score=score(r,q,terms);
  if(r.score)filtered.push(r);
 }
 filtered.sort((a,b)=>compareListings(a,b,{query:q,origin,area:box||group,demote:r=>demoted(r,q,terms)}));
 shown=0;list.replaceChildren();scroll.scrollTop=0;
 const mapped=filtered.reduce((n,r)=>n+Number(!!r.pt),0);
 $('#search-status').textContent=fmt(filtered.length)+' Marion County businesses · '+fmt(mapped)+' mapped'+(!q&&!origin&&!box&&!group?' · Browse by name':'');
 const discovery=$('#category-discovery');if(discovery)discovery.hidden=!!(q||category||origin||box||group||localFilters.size);
 $('#scope')?.remove();
 if(box||group){
  const reset=document.createElement('button');reset.id='scope';reset.textContent=group?'Clear pin selection':'Clear area';
  reset.onclick=()=>{group=box=null;run()};$('.summary').append(reset);
 }
 if(!filtered.length)list.innerHTML='<li class="empty"><strong>No matching businesses</strong><p>Try a different name, filter or search area.</p></li>';
 hints.textContent=geoError;
 renderActiveFilters();syncUrl();
 if(q&&!outside(q)&&!filtered.length&&!origin&&!box&&!geoError){
  const word=rows.find(r=>matches(r)&&r.words.some(w=>edit(w,q)===1));
  if(word)hints.textContent='Did you mean “'+word.name+'”?';
 }
 draw();map?.update(filtered);
}
// Active filter summary with removable pills and one-click Clear all.
const filterHost=document.createElement('div');
filterHost.className='wt-activefilters';filterHost.hidden=true;
filterHost.setAttribute('role','group');filterHost.setAttribute('aria-label','Active filters');
$('.wt-localfilters').after(filterHost);
function activeFilters(){
 const items=[];
 const q=input.value.trim();
 if(q)items.push({label:'Search: “'+q+'”',clear:()=>{input.value=''}});
 if(category)items.push({label:'Industry: '+category,clear:()=>{category='';industry.value='';
  document.querySelectorAll('.wt-chips button').forEach(b=>b.setAttribute('aria-pressed','false'))}});
 for(const [key,label] of localLabels)if(localFilters.has(key))items.push({label,clear:()=>{localFilters.delete(key);
  document.querySelector('[data-local="'+key+'"]')?.setAttribute('aria-pressed','false')}});
 if(origin)items.push({label:'Within '+radius()+' mi',clear:()=>resetLocation()});
 if(box)items.push({label:'Map area',clear:()=>{box=null}});
 if(group)items.push({label:'Selected map pins',clear:()=>{group=null}});
 return items;
}
function renderActiveFilters(){
 const items=activeFilters();
 filterHost.replaceChildren();
 filterHost.hidden=!items.length;
 if(!items.length)return;
 const label=document.createElement('span');label.className='wt-activefilters-label';label.textContent='Active filters';
 filterHost.append(label);
 for(const item of items){
  const b=document.createElement('button');b.type='button';b.className='wt-filterpill';
  b.innerHTML=escape(item.label)+'<span class="pill-x" aria-hidden="true">×</span>';
  b.setAttribute('aria-label','Remove filter: '+item.label);
  b.onclick=()=>{closeDetail();item.clear();run()};
  filterHost.append(b);
 }
 const clear=document.createElement('button');clear.type='button';clear.className='wt-clearall';clear.textContent='Clear all';
 clear.onclick=()=>{closeDetail();input.value='';category='';industry.value='';localFilters.clear();box=group=null;
  document.querySelectorAll('.wt-chips button,[data-local]').forEach(b=>b.setAttribute('aria-pressed','false'));
  if(origin)resetLocation();else run()};
 filterHost.append(clear);
}
// Shareable filtered views: mirror q, industry, local and radius into the URL without adding history entries,
// so the back button still closes an open detail panel (which uses pushState/popstate).
function syncUrl(){
 const url=new URL(location.href),p=url.searchParams;
 const q=input.value.trim();
 if(q)p.set('q',q);else p.delete('q');
 if(category)p.set('industry',category);else p.delete('industry');
 if(localFilters.size)p.set('local',[...localFilters].join(','));else p.delete('local');
 if(origin)p.set('radius',String(radius()));else p.delete('radius');
 const next=url.pathname+(p.toString()?'?'+p.toString():'')+url.hash;
 if(next!==location.pathname+location.search+location.hash)history.replaceState(history.state,'',next);
}
let hoveredPin=null;
function highlightRow(id){
 hoveredPin=id;
 list.querySelectorAll('li.map-hover').forEach(li=>li.classList.remove('map-hover'));
 if(id)list.querySelector('li[data-id="'+CSS.escape(id)+'"]')?.classList.add('map-hover');
}
function draw(){
 for(const r of filtered.slice(shown,shown+24)){
  list.querySelector('[data-temporary][data-id="'+r.id+'"]')?.remove();
  const li=document.createElement('li');li.className='wt-card';li.dataset.id=r.id;
  const link=document.createElement('a');link.href=base+'profiles/'+r.id;
  link.innerHTML='<span class="category-icon" style="--badge:'+palette[r.icon]+'">'+icon(r.icon)+'</span><span><strong>'+escape(r.name)+'</strong>'+badges(r)+
   '<span class="type">'+escape(r.type)+'</span><span class="wt-card-location">'+escape(r.city)+', FL · Marion County</span>'+
   (r.serviceOnly?'<small>Service area only</small>':r.pt?'':'<small>No map pin</small>')+trustStrip(r)+'</span>'+(r.distance!=null?'<b>'+r.distance.toFixed(1)+' mi</b>':icon('ChevronRight'));
  link.onclick=e=>{if(!e.ctrlKey&&!e.metaKey&&!e.shiftKey){e.preventDefault();openDetail(r)}};
  li.onmouseenter=link.onfocus=()=>map?.highlight(r);
  li.onmouseleave=link.onblur=()=>map?.highlight(selected);
  card(link,r.id,r.name);
  li.append(link);
  cardActions(li,r);
  if(selfService&&!r.reviewHold){
   const link=document.createElement('a');
   link.className='listing-action';link.href=base+'owner?listing='+encodeURIComponent(r.id);
   link.textContent='Owner access';li.append(link);
  }else if(submissionsEnabled&&!r.reviewHold){
   const action=document.createElement('button');
   action.type='button';action.className='listing-action';
   if(r.verified){action.textContent='Contact business';action.onclick=()=>openDetail(r,false,'contact')}
   else if(r.claim_status==='pending'){action.textContent='Claim pending';action.disabled=true}
   else{action.textContent='Claim this business';action.onclick=()=>openDetail(r,false,'claim')}
   li.append(action);
  }
  list.append(li);shown++;
 }
 if(hoveredPin)highlightRow(hoveredPin);
 $('#more-matches').hidden=shown>=filtered.length;
}
const savedKey='watchtower_marion_recent_searches';
function saved(){try{return JSON.parse(localStorage.getItem(savedKey)||'[]').filter(s=>!outside(s)).slice(0,6)}catch{return []}}
function clearSuggestions(){
 active=-1;suggest.replaceChildren();input.setAttribute('aria-expanded','false');input.removeAttribute('aria-activedescendant');
}
function suggestions(){
 clearSuggestions();
 const q=norm(input.value);if(outside(q)||cityNames.has(q))return;
 const items=q?rows.filter(r=>matches(r)&&within(r)&&r.n.startsWith(q)&&(!origin||r.pt&&miles(origin,r.pt)<=radius())).map(r=>r.name):[...saved(),'Restaurants','Automotive repair','Hair salons','Plumbers'];
 for(const text of [...new Set(items)].slice(0,5)){
  const b=document.createElement('button');b.textContent=text;b.setAttribute('role','option');b.id='hint-'+suggest.childElementCount;
  b.onclick=()=>{input.value=text;submit()};suggest.append(b);
 }
 input.setAttribute('aria-expanded',String(!!suggest.childElementCount));
}
function submit(){
 const q=input.value.trim();
 if(q&&!outside(q))try{localStorage.setItem(savedKey,JSON.stringify([...new Set([q,...saved()])].slice(0,6)))}catch{}
 clearSuggestions();input.blur();group=null;closeDetail();run();
 if(filtered.length===1&&filtered[0].pt)map?.fly(filtered[0].pt);
 if(!body.classList.contains('list-only'))sheet('partial');
}
function sheet(state){body.dataset.sheet=state;updateSheetToggle()}
const sheetToggle=document.createElement('button');
sheetToggle.type='button';sheetToggle.id='sheet-toggle';
$('#handle').after(sheetToggle);
function updateSheetToggle(){
 const collapsed=body.dataset.sheet==='collapsed';
 sheetToggle.textContent=collapsed?'Show list':'Show map';
 sheetToggle.setAttribute('aria-label',collapsed?'Show the list of results':'Show the map');
}
updateSheetToggle();
sheetToggle.onclick=()=>{closeDetail();sheet(body.dataset.sheet==='collapsed'?'partial':'collapsed');if(body.dataset.sheet!=='collapsed')requestAnimationFrame(()=>map?.resize())};
function showMap(show){
 show=show&&!mapFailed;body.classList.toggle('list-only',!show);
 $('#view').innerHTML=show?icon('List')+'List':icon('Map')+'Map';
 if(show&&!mapFailed){sheet('partial');requestAnimationFrame(()=>map?.resize())}
}
function closeDetail(){
 if(!selected)return;
 selected=null;$('#results').hidden=false;detail.hidden=true;detail.replaceChildren();
 map?.highlight(null);
 if(history.state?.business)history.replaceState(null,'',location.href);
}
function renderAction(r,requested){
 const facts=$('#facts');
 facts.querySelector('.business-panel')?.remove();
 const panel=document.createElement('div');panel.className='business-panel';
 const note=document.createElement('p');note.className='business-note';
 const canContact=submissionsEnabled&&!r.reviewHold&&r.verified;
 const canEdit=!selfService&&submissionsEnabled&&!r.reviewHold&&r.verified;
 const canClaim=!selfService&&submissionsEnabled&&!r.reviewHold&&!r.verified&&r.claim_status!=='pending';
 if(r.reviewHold)note.textContent='Operator corrected; owner and contact details are held for separate review.';
 else if(selfService)note.textContent='Use your independently reviewed business inbox to verify or recover access.';
 else if(!submissionsEnabled)note.textContent=requested==='claim'?'Owner claims are currently closed. No information has been submitted.':r.verified?'Owner verified.':r.featured?'Featured listing.':'Business details.';
 else if(r.verified)note.textContent='Owner verified. Contact the owner, or edit your listing with the owner token shared after approval.';
 else if(r.claim_status==='pending')note.textContent='Claim received. This listing is pending review.';
 else if(r.featured)note.textContent='Featured listing.';
 else note.textContent='Not yet claimed. Provide authorization evidence to request private owner review.';
 panel.append(note);
 const actions=document.createElement('div');actions.className='business-actions';
 function button(label,kind){
  const b=document.createElement('button');b.type='button';b.className='business-button';b.textContent=label;
  b.onclick=()=>renderAction(r,kind);actions.append(b);return b;
 }
 if(!r.reviewHold){const owner=document.createElement('a');owner.href=base+'owner?listing='+encodeURIComponent(r.id);owner.textContent='Verify ownership or sign in';actions.append(owner)}
 if(canContact)button('Contact business','contact');
 if(canEdit)button('Edit business','edit');
 if(canClaim)button('Claim this business','claim');
 if(!actions.childElementCount&&submissionsEnabled)actions.append(Object.assign(document.createElement('p'),{textContent:'No action is available for this listing.'}));
 const correction=document.createElement('a');correction.href='https://www.ocalaassetsecurity.com/business?business='+encodeURIComponent(r.name)+'&business_id='+encodeURIComponent(r.id)+'&type=correction';correction.textContent='Suggest a correction';actions.append(correction);
 const ownerPath=document.createElement('p');ownerPath.className='business-note';ownerPath.textContent=r.verified?'Owner verification is separate from individual field accuracy. Verified owners may review website request information; an audit purchase is not available here.':'Owner path: request ownership review when available, then discuss website needs. Verification does not guarantee every field.';panel.append(ownerPath);
 if(r.verified){const help=document.createElement('a');help.href=base+'free-website';help.textContent='Website request information';panel.append(help);}
 const imageNote=document.createElement('p');imageNote.className='business-note';imageNote.textContent='Owner-authorized photographs require a separate rights review. Photo upload is not available here.';panel.append(imageNote);
 panel.append(actions);
 if(requested==='claim'&&canClaim)claimForm(panel,r);
 else if(requested==='contact'&&canContact)contactForm(panel,r);
 else if(requested==='edit'&&canEdit){if(ownerToken(r.id))editForm(panel,r);else ownerTokenForm(panel,r)}
 facts.append(panel);
}
function message(panel,text,ok=true){
 const p=document.createElement('p');p.className='business-'+(ok?'success':'message error');p.textContent=text;panel.append(p);return p;
}
async function postForm(form,path,body){
 const button=form.querySelector('button[type=submit]');button.disabled=true;
 try{
  const res=await fetch(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  const data=await res.json();
  if(!res.ok)throw Error(data.error||'Unable to submit');
  return data;
 }catch(err){
  message(form.closest('.business-panel'),err.message,false);
  return null;
 }finally{button.disabled=false}
}
function claimForm(panel,r){
 const form=document.createElement('form');form.className='business-form';form.dataset.form='claim';
 form.innerHTML='<label>Your name <input name="name" required maxlength="120" autocomplete="name"></label>'+
  '<label>Email <input name="email" type="email" required maxlength="254" autocomplete="email"></label>'+
  '<label>Phone <input name="phone" type="tel" maxlength="40" autocomplete="tel"></label>'+
  '<label>Authorization evidence <textarea name="proof" rows="3" required minlength="12" maxlength="2000" placeholder="Public authority or website-control evidence; do not include passwords or sensitive documents"></textarea></label>'+
  '<label>Private admission code <input type="password" name="admission" required autocomplete="off" maxlength="200"></label>'+
  '<label><input type="checkbox" name="consent" required> I am authorized to act for this business and consent to private review of this information.</label>'+
  '<button class="cta" type="submit">Submit claim</button>';
 form.addEventListener('submit',async e=>{
  e.preventDefault();
  const data=Object.fromEntries(new FormData(form));data.id=r.id;data.consent=form.elements.consent.checked;
  const result=await postForm(form,'/api/directory-claim',data);
  if(!result)return;
  r.claim_status='pending';
  const header=$('#detail .listing-badges');
  if(header)header.innerHTML=badges(r)+'<span class="badge pending-badge">Pending claim</span>';
  const cardAction=list.querySelector('[data-id="'+r.id+'"] .listing-action');
  if(cardAction){cardAction.textContent='Claim pending';cardAction.disabled=true;cardAction.onclick=null}
  panel.innerHTML='';
  const p=document.createElement('p');p.className='business-success';p.textContent='Claim submitted for admin review. If it is approved, the directory administrator will share an owner token with you.';panel.append(p);
 });
 panel.append(form);
}
function contactForm(panel,r){
 const form=document.createElement('form');form.className='business-form';form.dataset.form='contact';
 form.innerHTML='<label>Name <input name="name" required maxlength="120" autocomplete="name"></label>'+
  '<label>Email <input name="email" type="email" required maxlength="254" autocomplete="email"></label>'+
  '<label>Phone (optional) <input name="phone" type="tel" maxlength="40" autocomplete="tel"></label>'+
  '<label>Message <textarea name="message" required rows="4" maxlength="2000"></textarea></label>'+
  '<button class="cta" type="submit">Send message</button>';
 form.addEventListener('submit',async e=>{
  e.preventDefault();
  const data=Object.fromEntries(new FormData(form));data.id=r.id;
  const result=await postForm(form,'/api/directory-lead',data);
  if(result)message(panel,result.sent?'Message sent to the business.':'Lead saved.');
 });
 panel.append(form);
}
function ownerTokenForm(panel,r){
 const form=document.createElement('form');form.className='business-form';form.dataset.form='owner-token';
 form.innerHTML='<label>Owner token <input name="token" required maxlength="200" autocomplete="off"></label>'+
  '<button class="cta" type="submit">Continue</button>';
 const hint=document.createElement('p');hint.className='business-note';
 hint.textContent='Enter the owner token the directory administrator shared with you after your claim was approved.';
 form.addEventListener('submit',e=>{
  e.preventDefault();
  const value=String(new FormData(form).get('token')||'').trim();
  if(!value)return;
  try{sessionStorage.setItem('bi_owner_'+r.id,value)}catch{}
  renderAction(r,'edit');
 });
 panel.append(hint,form);
}
function editForm(panel,r){
 const form=document.createElement('form');form.className='business-form';form.dataset.form='edit';
 form.innerHTML='<label>Phone <input name="phone" maxlength="120"></label>'+
  '<label>Website <input name="website" type="url" maxlength="240"></label>'+
  '<label>Hours <input name="hours" maxlength="200"></label>'+
  '<label>Short description <textarea name="short_description" rows="3" maxlength="1000"></textarea></label>'+
  '<label>Services <textarea name="services" rows="3" maxlength="2000"></textarea></label>'+
  '<label><input type="checkbox" name="consent" required> I authorize review of these details and confirm they may be published if approved.</label>'+
  '<button class="cta" type="submit">Request review</button>';
 form.elements.phone.value=r.phone||'';
 form.elements.website.value=r.website||'';
 form.elements.hours.value=r.hours||'';
 form.elements.short_description.value=r.shortDescription||'';
 form.elements.services.value=r.services||'';
 form.addEventListener('submit',async e=>{
  e.preventDefault();
  const data=Object.fromEntries(new FormData(form));data.id=r.id;data.token=ownerToken(r.id);data.consent=form.elements.consent.checked;
  const result=await postForm(form,'/api/directory-owner',data);
  if(!result)return;
  message(panel,'Submitted for private review. Public details are unchanged until approved.');
 });
 panel.append(form);
}
function openDetail(r,fromPin=false,requested=null){
 if(!r)return;
 if(!selected)history.pushState({business:r.id},'',location.href);
 selected=r;clearSuggestions();
 if(body.dataset.sheet==='collapsed')sheet('partial');
 list.querySelector('[data-temporary]')?.remove();
 list.querySelector('[aria-current]')?.removeAttribute('aria-current');
 if(!list.querySelector('[data-id="'+r.id+'"]')){
  const n=filtered.indexOf(r);if(n>=0){const first=document.createElement('li');first.dataset.id=r.id;first.className='wt-card';first.innerHTML='<a href="'+base+'profiles/'+r.id+'">'+escape(r.name)+badges(r)+'</a>';first.onclick=e=>{e.preventDefault();openDetail(r)};first.dataset.temporary='true';list.prepend(first)}
 }
 const li=list.querySelector('[data-id="'+r.id+'"]');
 li?.setAttribute('aria-current','true');
 if(fromPin&&li)scroll.scrollTop=li.offsetTop-list.offsetTop;
 map?.highlight(r);
 $('#results').hidden=true;detail.hidden=false;detail.scrollTop=0;
 const path=base+'profiles/'+r.id,canonical='https://directory.ocalaassetsecurity.com'+path;
 detail.innerHTML='<button id="back">'+icon('ArrowLeft')+'Results</button><h2>'+escape(r.name)+'</h2><p>'+escape(r.type)+
  (r.distance!=null?' · '+r.distance.toFixed(1)+' mi':'')+'</p><div class="listing-badges">'+badges(r)+
  (r.claim_status==='pending'?'<span class="badge pending-badge">Pending claim</span>':'')+'</div>'+
  (stamp(r)?'<p class="listing-stamp">'+escape(stamp(r))+'</p>':'')+trustStrip(r)+'<div id="facts">Loading profile…</div><a class="profile-link" href="'+path+'">View full profile '+icon('ArrowUpRight')+'</a>';
 $('#back').onclick=()=>history.back();
 if(!r.pt)$('#facts').before('No mapped location available.');
 fetch(path).then(res=>{if(!res.ok)throw Error();return res.text()}).then(html=>{
  if(selected!==r)return;
  const doc=new DOMParser().parseFromString(html,'text/html'),place=locationFacts(doc);
  const serviceOnly=r.serviceOnly||place.serviceOnly;
  const address=serviceOnly?'':place.address;
  const locationText=serviceOnly?'Service area · '+(place.area||r.city):address||r.city;
  const ownerPhone=r.verified?safePhone(r.phone):'',ownerWebsite=r.verified?safeWebsite(r.website):'';
  const phone=ownerPhone||safePhone(doc.querySelector('a[href^="tel:"]')?.getAttribute('href'));
  const web=ownerWebsite||safeWebsite([...doc.querySelectorAll('.profile-actions a')].find(a=>/Visit business website/i.test(a.textContent))?.getAttribute('href'));
  const facts=$('#facts');
  facts.innerHTML='<p class="address">'+icon('MapPin')+escape(locationText)+'</p><div class="actions"></div>';
  const actions=facts.querySelector('.actions');
  function action(label,symbol,fn){
   const a=document.createElement(typeof fn==='string'?'a':'button');
   a.innerHTML=icon(symbol)+label;
   if(typeof fn==='string'){a.href=fn;a.target='_blank';a.rel='noopener noreferrer'}else a.onclick=fn;
   actions.append(a);
  }
  if(!serviceOnly&&(address||r.pt))action('Directions','Navigation',directionsUrl(r,address));
  if(phone)action('Call','Phone',phone);
  if(web)action('Visit website','Globe',web);
  async function copy(text,button){try{await navigator.clipboard.writeText(text);button.textContent='Copied'}catch{window.prompt('Copy',text)}}
  if(address)action('Copy address','Copy',e=>copy(address,e.currentTarget));
  action('Share profile','Share2',async e=>{const b=e.currentTarget;try{if(navigator.share)await navigator.share({title:r.name,url:canonical});else await copy(canonical,b)}catch(err){if(err.name!=='AbortError')await copy(canonical,b)}});
  if(r.pt)action('Show on map','MapPin',()=>{showMap(true);map?.fly(r.pt)});
  const extra=document.createElement('div');extra.className='metadata';
  const evidenceText=(label,value,owner)=>{if(!value)return;const p=document.createElement('p');p.textContent=label+': '+value+' · '+(owner?'Owner-authorized, rights-reviewed value; individual check date not recorded.':'Published profile value; individual check date not recorded.');extra.append(p)};
  evidenceText('Phone',phone?.slice(4),!!ownerPhone);evidenceText('Website',web,!!ownerWebsite);
  if(locationText)evidenceText(serviceOnly?'Service area':'Location',locationText,false);
  if(r.lastUpdated){const date=document.createElement('p');date.textContent='Listing state last updated: '+new Date(r.lastUpdated).toLocaleDateString()+' (not a field verification date).';extra.append(date)}
  for(const line of [ ...[...doc.querySelectorAll('dl.facts div')].filter(d=>/hours|last updated/i.test(d.querySelector('dt')?.textContent)).map(d=>d.innerText||d.textContent),
   ...[...doc.querySelectorAll('article h2 ~ p')].filter(p=>!p.querySelector('a')&&/release|verification|retrieved/i.test(p.textContent)).map(p=>p.textContent)]){
   if(line){const p=document.createElement('p');p.textContent=line;extra.append(p)}
  }
  facts.append(extra);panel(facts,r.id,r.name,doc);
  renderAction(r,requested);
 }).catch(()=>{if(selected===r){$('#facts').textContent='Open the full profile for details.';renderAction(r,requested)}});
}
function stopWatching(){
 if(watch!==null){navigator.geolocation.clearWatch(watch);watch=null}
 ++request;
}
function position(pt,label,device=false){
 if(!pt.every(Number.isFinite)||Math.abs(pt[0])>90||Math.abs(pt[1])>180){hints.textContent='Enter latitude and longitude in decimal degrees.';return}
 if(!device)stopWatching();
 if(selected&&device&&origin){origin=pt;selected.distance=selected.pt?miles(pt,selected.pt):null;map?.locate(pt,radius());run();return}
 if(selected)closeDetail();origin=pt;group=box=null;picking=false;$('#manual-form').hidden=true;
 geoError=label+' · Distances in miles';near.setAttribute('aria-pressed','true');
 map?.locate(pt,radius());run();
}
function resetLocation(){
 stopWatching();origin=null;geoError='';picking=false;$('#near-settings').hidden=true;
 $('#manual-form').hidden=true;near.setAttribute('aria-pressed','false');map?.locate(null);run();
}
function locate(){
 closeDetail();showMap(true);resetLocation();box=group=null;
 $('#near-settings').hidden=false;
 run();const token=++request;
 hints.textContent='Requesting your location…';
 const fail=e=>{
  if(request!==token)return;
  stopWatching();origin=null;map?.locate(null);near.setAttribute('aria-pressed','false');
  geoError=e?.code===1?'Location denied. Choose an address or map point.':'Location unavailable. Choose an address or map point.';
  $('#manual-form').hidden=false;run();
 };
 if(!navigator.geolocation)return fail();
 watch=navigator.geolocation.watchPosition(p=>{
  const pt=[p.coords.latitude,p.coords.longitude];
  if(request===token&&(!origin||miles(origin,pt)>.01))position(pt,'Current location',true);
 },fail,{timeout:9000,maximumAge:0});
}
function changeCategory(value,dropdown=false){
 closeDetail();category=value;industry.value=dropdown?value:'';group=null;
 document.querySelectorAll('.wt-chips button').forEach(b=>b.setAttribute('aria-pressed',String(!dropdown&&b.dataset.cat===value)));
 run();
}
function bind(){
 $('#directory-search').onsubmit=e=>{e.preventDefault();submit()};
 input.oninput=()=>{closeDetail();group=null;suggestions();clearTimeout(timer);timer=setTimeout(run,160)};
 input.onfocus=suggestions;
 input.onkeydown=e=>{
  if(e.key==='Escape')clearSuggestions();
  const n=suggest.children.length;if(!n)return;
  if(['ArrowDown','ArrowUp'].includes(e.key)){
   e.preventDefault();active=(active+(e.key==='ArrowDown'?1:-1)+n)%n;
   [...suggest.children].forEach((b,i)=>b.classList.toggle('active',i===active));
   input.setAttribute('aria-activedescendant',suggest.children[active].id);
  }else if(e.key==='Enter'&&active>=0){e.preventDefault();suggest.children[active].click()}
 };
 document.addEventListener('pointerdown',e=>{if(!suggest.contains(e.target)&&e.target!==input)clearSuggestions()});
 window.onpopstate=closeDetail;
 window.addEventListener('pagehide',stopWatching);
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&selected)history.back()});
 const voice=$('.wt-voice'),Speech=window.SpeechRecognition||window.webkitSpeechRecognition;
 if(!Speech)voice.hidden=true;else voice.onclick=()=>{
  const rec=new Speech();rec.lang='en-US';voice.setAttribute('aria-pressed','true');
  rec.onresult=e=>{input.value=e.results[0][0].transcript;submit()};
  rec.onerror=()=>hints.textContent='Voice unavailable. Type your search instead.';
  rec.onend=()=>voice.setAttribute('aria-pressed','false');rec.start();
 };
const discover=$('#discovery-categories');
 for(const {label,icon:symbol,count} of discoveryCounts(rows)){
  const button=document.createElement('button');button.type='button';button.className='discovery-category';button.innerHTML=icon(symbol)+'<strong>'+escape(label)+'</strong><small>'+fmt(count)+' listings</small>';
  button.setAttribute('aria-label','Browse '+label+', '+fmt(count)+' listings');button.onclick=()=>{changeCategory(label);$('#search-status').focus()};discover?.append(button);
 }
 $('#owner-discovery-note').textContent=selfService?'Choose your business to verify ownership or sign in.':submissionsEnabled?'Find your exact business, then request a private owner claim from its listing.':'Find your exact business to see its published profile. Owner claims are currently closed.';
 document.querySelectorAll('[data-owner-search]').forEach(a=>a.onclick=e=>{e.preventDefault();$('#nav-dialog').open&&$('#nav-dialog').close();input.focus();});
 for(const [label,,symbol] of categories){
   const b=document.createElement('button');b.dataset.cat=label;b.innerHTML=icon(symbol)+label;b.setAttribute('aria-pressed','false');
   b.onclick=()=>changeCategory(category===label?'':label);$('.wt-chips').append(b);
  }
  document.querySelectorAll('[data-local]').forEach(b=>b.onclick=()=>{
   const key=b.dataset.local;
   if(localFilters.has(key))localFilters.delete(key);else localFilters.add(key);
   b.setAttribute('aria-pressed',String(localFilters.has(key)));
   run();
  });
 for(const name of [...new Set(rows.map(r=>r.type))].sort())industry.add(new Option(name,name));
 industry.onchange=()=>changeCategory(industry.value,true);
 $('#more-matches').onclick=draw;
 $('#view').onclick=()=>showMap(body.classList.contains('list-only'));
 $('#collapse').onclick=e=>{
  const closed=body.classList.toggle('closed'),b=e.currentTarget;
  b.setAttribute('aria-expanded',String(!closed));b.setAttribute('aria-label',closed?'Expand search panel':'Collapse search panel');
  b.innerHTML=icon(closed?'ChevronRight':'ChevronLeft');
 };
 $('#menu').onclick=()=>$('#nav-dialog').showModal();
 $('#nav-dialog button').onclick=()=>$('#nav-dialog').close();
 near.onclick=()=>origin?resetLocation():locate();
 $('#locate').onclick=()=>{body.classList.remove('closed');locate()};
 $('#reset').onclick=resetLocation;
 $('#radius').onchange=()=>{if(origin){closeDetail();map?.locate(origin,radius());run()}};
 const entry=$('#manual-form input');
 entry.placeholder='Street address or coordinates';
 entry.setAttribute('aria-label',entry.placeholder);
 entry.setAttribute('list','street-options');
 const options=document.createElement('datalist');options.id='street-options';entry.after(options);
 entry.oninput=async()=>{
  const book=await addressBook(),text=norm(entry.value);
  options.replaceChildren();
  if(text.length>2)for(const [address] of book.filter(([s])=>norm(s).startsWith(text)).slice(0,7))options.append(new Option(address,address));
 };
 $('#manual').onclick=()=>{stopWatching();$('#manual-form').hidden=!$('#manual-form').hidden;if(!$('#manual-form').hidden)entry.focus()};
 $('#manual-form').onsubmit=async e=>{
  e.preventDefault();const parts=e.target.querySelector('input').value.split(',').map(x=>x.trim());
  if(parts.length===2&&parts.every(x=>x&&Number.isFinite(Number(x))))return position(parts.map(Number),'Entered location');
  const token=request,text=norm(entry.value),book=await addressBook();
  if(token!==request||text!==norm(entry.value))return;
  const hits=book.filter(([s])=>norm(s)===text||norm(s.split(',')[0])===text);
  if(hits.length===1&&coords[hits[0][1]])position(coords[hits[0][1]],'Listed address');
  else hints.textContent='Select one listed address, enter latitude, longitude or pick a point.';
 };
 $('#pick').onclick=()=>{stopWatching();picking=true;showMap(true);sheet('collapsed');$('#manual-form').hidden=true;hints.textContent='Tap the map to set your starting point.'};
 $('#theme').onclick=()=>$('#theme').innerHTML=icon(map.theme()?'Sun':'Moon');
 $('#home').onclick=()=>{closeDetail();box=group=null;resetLocation();map?.reset();$('#area').hidden=true};
 $('#plus').onclick=()=>map?.zoom(1);$('#minus').onclick=()=>map?.zoom(-1);
 $('#area').onclick=()=>{
  body.classList.remove('closed');closeDetail();box=map.bounds();group=null;resetLocation();$('#area').hidden=true;sheet('partial');
 };
 const handle=$('#handle'),states=['collapsed','partial','expanded'];
 let start=0,y=0;
 handle.onpointerdown=e=>{start=y=e.clientY;handle.setPointerCapture(e.pointerId)};
 handle.onpointermove=e=>{if(handle.hasPointerCapture(e.pointerId)){
  y=e.clientY;$('#sheet').style.transform='translateY('+(y-start)+'px)';
 }};
 handle.onpointerup=()=>{
  $('#sheet').style.transform='';
  const i=states.indexOf(body.dataset.sheet);
  if(Math.abs(y-start)>22)sheet(states[Math.max(0,Math.min(2,i+Math.sign(start-y)))]);
 };
 handle.onpointercancel=()=>$('#sheet').style.transform='';
 handle.onclick=e=>{if(!e.detail||Math.abs(y-start)<=22)sheet(states[(states.indexOf(body.dataset.sheet)+1)%3])};
 let touch;
 $('#sheet').addEventListener('touchstart',e=>touch=e.touches[0],{passive:true});
 $('#sheet').addEventListener('touchend',e=>{
  if(!touch)return;
  const dx=e.changedTouches[0].clientX-touch.clientX,dy=e.changedTouches[0].clientY-touch.clientY;
  if(Math.abs(dx)<65||Math.abs(dx)<Math.abs(dy)*2||!filtered.length)return;
  const i=selected?filtered.indexOf(selected):Math.max(0,[...list.children].findIndex(li=>li.getBoundingClientRect().bottom>scroll.getBoundingClientRect().top));
  const r=filtered[(i+(dx<0?1:-1)+filtered.length)%filtered.length];
  openDetail(r,true);if(r.pt)map?.fly(r.pt);
 },{passive:true});
}
async function init(){
const [data,points,icons,featured,state,equineIds,registry,disposition]=await Promise.all([...['search-fl','marion-coordinates','icons'].map(load),activeFeatured(),directoryState(),
  // Build-generated list of equine listings, so the Equine filter works before any owner tags exist.
  load('equine').catch(()=>[]),
  load('listing-sources').then(listingSources).catch(()=>null),load('listing-dispositions')]);
  if(!Array.isArray(disposition.historical)||disposition.historical.length!==29||!Array.isArray(disposition.operator)||disposition.operator.length!==4)throw Error('Directory disposition unavailable');
  const historicalIds=new Set(disposition.historical),operatorIds=new Set(disposition.operator);
  const sourceIds=new Set(data.map(r=>r[1]));
  if(historicalIds.size!==29||operatorIds.size!==4||[...historicalIds].some(id=>!sourceIds.has(id)||id in points||operatorIds.has(id))||[...operatorIds].some(id=>!sourceIds.has(id)))throw Error('Directory disposition invalid');
 const equineSet=new Set(equineIds);
  symbols=icons;coords=points;
  document.querySelectorAll('[data-icon]').forEach(el=>el.insertAdjacentHTML('afterbegin',icon(el.dataset.icon)));
  const states=state;
  rows=data.filter(r=>r[3]==='Marion County'&&!historicalIds.has(r[1])).map(([name,id,city,county,type],order)=>{
   const n=norm(name),reviewHold=operatorIds.has(id),s=reviewHold?{}:states.get(id)||{};
   const source=registry?(registry.sources.get(id)||'overture'):null;
   return {name,id,reviewHold,source,serviceOnly:!!source&&source!=='overture',
    nonprofit:source==='irs'||registry?.irsMatches.has(id),featured:!reviewHold&&(Number(s.is_featured)===1||featured.has(id)),verified:s.claim_status==='approved',
    claim_status:s.claim_status||null,
    local:{locallyOwned:!!s.is_locally_owned,veteranOwned:!!s.is_veteran_owned,equine:!!s.is_equine||equineSet.has(id),familyOwned:!!s.is_family_owned},
    phone:s.phone||'',website:s.website||'',hours:s.hours||'',shortDescription:s.short_description||'',services:s.services||'',
    lastVerified:s.last_verified||null,lastUpdated:s.last_updated||null,
    city,type,order,n,words:n.split(' '),hay:norm([name,city,county,type].join(' ')),pt:coords[id],icon:kind(type)};
  });
 latitudeIndex=rows.filter(r=>r.pt).sort((a,b)=>a.pt[0]-b.pt[0]);
 ids=new Map(rows.map(r=>[r.id,r]));cityNames=new Set(rows.map(r=>norm(r.city)));
 const small=matchMedia('(max-width:365px)');
 const placeholder=()=>input.placeholder=small.matches?'Find a business':'Search Marion County';
 placeholder();small.addEventListener('change',placeholder);
 input.value=new URLSearchParams(location.search).get('q')||'';
 bind();
 // Shareable filtered views, e.g. /business-index/?local=equine or ?industry=Horse%20Boarding.
 const params=new URLSearchParams(location.search);
 const wantedRadius=Number(params.get('radius'));
 if(wantedRadius&&[...$('#radius').options].some(o=>Number(o.value)===wantedRadius))$('#radius').value=String(wantedRadius);
 for(const wantedLocal of (params.get('local')||'').split(','))if(localLabels.some(([key])=>key===wantedLocal)){
  localFilters.add(wantedLocal);
  document.querySelector('[data-local="'+wantedLocal+'"]')?.setAttribute('aria-pressed','true');
 }
 const wantedIndustry=params.get('industry');
 if(wantedIndustry&&[...industry.options].some(o=>o.value===wantedIndustry))changeCategory(wantedIndustry,true);
 else if(wantedIndustry&&categories.some(c=>c[0]===wantedIndustry))changeCategory(wantedIndustry);
 const message=text=>{$('#map-message').hidden=false;$('#map-message').textContent=text};
 try{
  map=publicMap({icons:icon,onError:message,onSelect:id=>{body.classList.remove('closed');openDetail(ids.get(id),true)},
   onMove:()=>$('#area').hidden=false,onPick:pt=>{if(!picking)return false;position(pt,'Selected point');sheet('partial');return true},
   onGroup:keys=>{closeDetail();group=new Set(keys);body.classList.remove('closed');sheet('partial');run()},
   onHover:id=>highlightRow(id)});
 }catch(e){console.error(e);mapFailed=true;showMap(false);geoError='WebGL unavailable. Use list view.';$('#view').hidden=true}
 run();
 const claimId=params.get('claim');
 if(claimId&&ids.has(claimId))openDetail(ids.get(claimId),false,'claim');
 else if(claimId&&historicalIds.has(claimId))location.replace(base+'profiles/'+claimId);
 performance.mark('directory-ready');
}
init().catch(e=>{console.error(e);$('#search-status').textContent='Directory unavailable. Please reload.'});
