const el=id=>document.getElementById(id);
const listing=el('listing'),search=el('search');
const status=text=>{el('status').textContent=text};
let rows=[],email,sitekey,widget,deadline;
function select(){
 const row=rows.find(r=>r[1]===listing.value);
 el('selected').textContent=row?row[0]+' · '+row[2]:listing.options.length?'Choose the correct listing':'No matching listing';
 el('manual').href='https://www.ocalaassetsecurity.com/business?type=claim&business_id='+encodeURIComponent(listing.value);
 el('start').hidden=!row||!sitekey;
}
function filter(){
 const term=search.value.trim().toLowerCase();
 const matches=rows.filter(r=>(r[0]+' '+r[2]+' '+r[1]).toLowerCase().includes(term)).slice(0,60);
 listing.replaceChildren(...matches.map(r=>new Option(r[0]+' · '+r[2]+' · '+r[4],r[1])));
 if(!term||matches.length>1)listing.selectedIndex=-1;
 select();
}
function bot(container){
 if(widget!==undefined)turnstile.remove(widget);
 widget=turnstile.render('#'+container,{sitekey,action:'directory-contact',size:'flexible'});
}
async function post(path,body){
 const response=await fetch('/api/directory-'+path,{method:'POST',redirect:'error',cache:'no-store',
  headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,id:listing.value})});
 const result=await response.json();
 if(!response.ok)throw Error(result.error||'Please try again.');
 return result;
}
function submit(id,run){
 const form=el(id);
 form.onsubmit=async e=>{
  e.preventDefault();
  const button=form.querySelector('button');
  button.disabled=true;
  try{await run(Object.fromEntries(new FormData(form)))}
  catch(error){
   status(error.message);
   if(id!=='edit'&&widget!==undefined)turnstile.reset(widget);
  }finally{button.disabled=false}
 };
}
submit('start',async data=>{
 email=data.email;
 await post('contact-start',{email,turnstile:turnstile.getResponse(widget)});
 listing.disabled=search.disabled=true;
 el('start').hidden=true;
 el('confirm').hidden=false;
 status('If eligible, you will receive a single-use code. It expires in ten minutes.');
 bot('again');
});
submit('confirm',async data=>{
 const [challenge,secret,...extra]=data.code.trim().split('.');
 if(extra.length||!secret)throw Error('Paste the entire code from your message.');
 const result=await post('contact-confirm',{challenge,secret,email,name:data.name,proof:data.proof,consent:true,turnstile:turnstile.getResponse(widget)});
 turnstile.remove(widget);
 el('confirm').reset();
 el('confirm').hidden=true;
 if(!result.expires)return status('Contact confirmed. Authority review pending. Private receipt '+result.receipt);
 openSession(result.expires);
});
function openSession(expires){
 listing.disabled=search.disabled=true;
 el('start').hidden=true;
 el('session').hidden=false;
 status('Signed in for up to 30 minutes. Previous access has been replaced.');
 deadline=setTimeout(end,Math.max(0,expires-Date.now()));
}
submit('edit',async data=>{
 const changes=Object.fromEntries(Object.entries(data).filter(([,v])=>v.trim()));
 const result=await post('owner',{...changes,consent:true});
 status('Update pending review. Private receipt '+result.receipt);
 el('edit').reset();
});
function end(){
 clearTimeout(deadline);

 el('session').hidden=true;
 el('edit').reset();
 status('Signed out. Start over to sign in again.');
}
el('logout').onclick=async()=>{
 try{await post('owner',{action:'logout'});end()}
 catch{status('Sign out failed. Retry to revoke this session.')}
};
addEventListener('pagehide',end);
search.oninput=filter;
listing.onchange=select;
try{
 const catalog=await (await fetch('/business-index/assets/search-fl.json')).json();
 rows=catalog.filter(r=>r[3]==='Marion County');
 search.value=new URLSearchParams(location.search).get('listing')||'';
 filter();
 const config=await (await fetch('/api/directory-owner-config')).json();
 if(!config.sitekey)throw Error();
 const script=document.createElement('script');
 await new Promise((resolve,reject)=>{
  script.onload=resolve;script.onerror=reject;
  script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  document.head.append(script);
 });
 sitekey=config.sitekey;
 bot('bot');
 select();
 status('Choose your listing to continue.');
 if(listing.value){
  const id=listing.value;
  const active=await post('owner',{action:'resume'});
  if(active.expires&&id===listing.value&&!listing.disabled)openSession(active.expires);
 }
}catch{
 sitekey=null;
 el('start').hidden=true;
 status('Online verification is unavailable. Request manual review below.');
}
