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

// A disclosed Featured badge annotates the existing server-rendered result.
async function browse(list){
 const active=await activeFeatured();
 if(!active.size)return;
 for(const link of list.querySelectorAll('a[href*="/profiles/place-"]')){
  const id=new URL(link.href,location.origin).pathname.split('/').filter(Boolean).at(-1)?.replace(/\.html$/,'');
  if(!active.has(id)||link.querySelector('.featured-tag'))continue;
  const badge=document.createElement('b');badge.className='featured-tag';badge.textContent='Featured';
  link.append(badge);
 }
}
const listings=document.querySelector('.listings[data-start]');
if(listings)browse(listings).catch(()=>{});
