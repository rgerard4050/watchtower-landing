const base='/business-index/assets/';
const catalogue=await fetch(base+'business-media.json').then(r=>r.ok?r.json():{}).catch(()=>({}));
function tag(type,text,cls){
 const el=document.createElement(type);el.textContent=text||'';if(cls)el.className=cls;return el;
}
function safeUrl(value){try{const u=new URL(value);return ['https:','http:'].includes(u.protocol)?u.href:null}catch{return null}}
function safePhoto(p){return p&&/^[a-f0-9]{64}$/i.test(p.sha)&&safeUrl(p.source)&&safeUrl(p.license)}
function gallery(host,id,name,compact=false){
 const items=(catalogue[id]||[]).filter(safePhoto);if(!items.length)return;
 const frame=tag('figure','','sentinel-photo');
 const image=tag('img');image.loading=compact?'lazy':'eager';image.decoding='async';
 const caption=tag('figcaption'),label=tag('strong',name),credit=tag('span');
 frame.append(image,caption);caption.append(label,credit);
 function render(i){
  const p=items[i];
  image.src=base+'business-media/'+p.sha+'.jpg';
  image.alt=name+' · '+p.kind;
  if(compact){credit.textContent=[p.credit,p.license_label||p.license].filter(Boolean).join(' ? ');/* · */return}
  const source=tag('a',p.credit),rights=tag('a','License');
  source.href=safeUrl(p.source);rights.href=safeUrl(p.license);source.rel=rights.rel='noopener noreferrer';
  credit.replaceChildren(source,' · ',rights,' · Cropped display');
 }
 render(0);
 image.onerror=()=>frame.remove();
 if(!compact&&items.length>1){
  let index=0;
  const controls=tag('div','','photo-controls'),counter=tag('span','1 / '+items.length);
  function step(n){index=(index+n+items.length)%items.length;render(index);counter.textContent=(index+1)+' / '+items.length}
  for(const n of [-1,1]){
   const b=tag('button',n<0?'‹':'›');b.type='button';b.setAttribute('aria-label',n<0?'Previous photograph':'Next photograph');
   b.onclick=()=>step(n);controls.append(b);if(n<0)controls.append(counter);
  }
  let start;
  image.ontouchstart=e=>start=e.touches[0].clientX;
  image.ontouchend=e=>{e.stopPropagation();const dx=e.changedTouches[0].clientX-start;if(Math.abs(dx)>45)step(dx<0?1:-1)};
  frame.append(controls);
 }
 host.append(frame);
}
export function card(link,id,name){
 if(!catalogue[id])return;
 const text=tag('div','','photo-summary');text.append(...link.childNodes);
 link.classList.add('has-photo');gallery(link,id,name,true);link.append(text);
}
export function panel(host,id,name,doc){
 const photos=tag('div');gallery(photos,id,name);
 if(photos.childElementCount)host.prepend(photos);
 const evidence=doc.querySelector('.evidence');
 if(evidence)host.append(document.importNode(evidence,true));
}
for(const el of document.querySelectorAll('[data-gallery]'))gallery(el,el.dataset.gallery,document.querySelector('h1')?.textContent||'');
