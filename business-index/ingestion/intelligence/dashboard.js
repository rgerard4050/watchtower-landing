const $=s=>document.querySelector(s);
let auth=location.hash.slice(1);
history.replaceState(null,'','/');
async function load(path){
 const r=await fetch(path,{headers:{Authorization:'Bearer '+auth}});
 if(!r.ok)throw Error('Valid operator key required');
 return r.json();
}
function table(sel,rows,fields){
 const t=document.createElement('table');
 for(const [n,row] of [fields,...rows.map(r=>fields.map(f=>r[f]))].entries()){
  const tr=t.insertRow();
  row.forEach((val,j)=>{
   const cell=document.createElement(n?'td':'th');tr.append(cell);
   if(n&&['id','a','b'].includes(fields[j])){
    const b=document.createElement('button');b.textContent=val;b.onclick=()=>inspect(val);cell.append(b);
   }else cell.textContent=val;
  });
 }
 $(sel).replaceChildren(rows.length?t:document.createTextNode('No entries'));
}
async function inspect(id){
 $('#record').value=id;
 $('#facts').textContent=JSON.stringify(await load('/record/'+encodeURIComponent(id)),null,2);
 $('#facts').scrollIntoView();
}
async function show(){
 $('#stats').hidden=true;
 try{
 const m=await load('/stats');
 $('#state').textContent='Updated '+m.at;
 $('#cards').replaceChildren();
 for(const [k,v] of Object.entries({'Businesses':m.total,'Industries':m.categories,'Corroborated identities':m.verified,'Candidate pairs':m.duplicate_pairs,'Classification conflicts':m.classification_conflicts,'Missing websites':m.missing_websites,'Missing coordinates':m.missing_coordinates,'Licensed imagery':m.coverage.imagery,'Stale over 90 days':m.stale,'Sites checked':m.attempted+' / '+m.website_queue,'Pages parsed':m.website_ok,'Open exceptions':m.exceptions,'Discovery queue':m.discovery,'Incremental API spend':'$'+m.cost_usd.toFixed(2)})){
 const card=document.createElement('article'),value=document.createElement('strong');card.textContent=k;value.textContent=v.toLocaleString('en-US');card.append(value);$('#cards').append(card);
 }
 table('#issues',m.issues,['priority','name','field','reason','detail','id']);
 table('#pairs',m.review_pairs,['a','b','reason','score']);
 table('#history',m.recent_corrections,['observed','id','field','kind','value']);
 $('#stats').hidden=false;
 }catch(e){$('#state').textContent=e.message}
}
$('form').onsubmit=e=>{e.preventDefault();auth=$('#key').value||auth;$('#key').value='';show()};
$('#lookup').onsubmit=e=>{e.preventDefault();inspect($('#record').value)};
if(auth)show();
