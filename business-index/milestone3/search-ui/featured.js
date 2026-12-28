export async function activeFeatured(){
 try{
  const res=await fetch('/api/directory-featured',{credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(2500)});
  if(res.ok){
   const ids=await res.json();
   if(Array.isArray(ids))return new Set(ids);
  }
 }catch{/* Static previews and network failures retain ordinary listing order. */}
 return new Set();
}

async function browse(list){
 const active=await activeFeatured();
 if(!active.size)return;
 const res=await fetch('/business-index/assets/search-fl.json');
 if(!res.ok)return;
 const {field,value,start}=list.dataset;
 const rows=(await res.json()).filter(r=>!field||r[field]===value);
 rows.sort((a,b)=>Number(active.has(b[1]))-Number(active.has(a[1])));
 const fragment=document.createDocumentFragment();
 for(const [name,id,city,,type] of rows.slice(+start,+start+100)){
  const li=document.createElement('li'),a=document.createElement('a');
  a.href='/business-index/profiles/'+id;
  a.textContent=name;
  if(active.has(id)){
   const badge=document.createElement('b');badge.className='featured-tag';
   badge.textContent='Featured';a.append(badge);
  }
  const info=document.createElement('span');info.textContent=city+' · '+type;
  a.append(info);li.append(a);fragment.append(li);
 }
 if(fragment.childElementCount)list.replaceChildren(fragment);
}
const listings=document.querySelector('.listings[data-start]');
if(listings)browse(listings).catch(()=>{});
