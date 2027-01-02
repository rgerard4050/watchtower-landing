const $=id=>document.getElementById(id);
let token='',catalog,view='claims',entries=[],shown=0,today,busy=false,editRow=null;
const issuedTokens=new Map();
async function api(query='',body){
 const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
 const response=await fetch('/api/directory-admin'+query,{method:body?'POST':'GET',cache:'no-store',redirect:'error',
  headers,body:body?JSON.stringify(body):undefined});
 const data=await response.json();
 if(!response.ok)throw Error(data.error||'Unable to load listings');
 return data;
}
function add(parent,tag,text){
 const e=document.createElement(tag);e.textContent=text;parent.append(e);return e;
}
function badges(state){
 const wrap=document.createElement('span');
 const tag=(cls,label)=>{const span=add(wrap,'span',label);span.className=cls;wrap.append(' ')};
 if(state.claim_status==='approved')tag('verified','Verified');
 if(state.is_featured)tag('featured','Featured');
 for(const [key,label] of [['is_locally_owned','Locally Owned'],['is_veteran_owned','Veteran-Owned'],['is_equine','Equine'],['is_family_owned','Family-Owned']]){
  if(state[key])tag('local',label);
 }
 return wrap.childElementCount?wrap:null;
}
function ownerTokenLine(card,value){
 const line=add(card,'p','Owner token (share only with the verified owner): ');
 line.className='owner-token';
 add(line,'code',value);
}
function render(extend=false){
 if(!extend){shown=0;$('rows').replaceChildren()}
 const term=$('filter').value.trim().toLowerCase();
 const matches=entries.filter(r=>r.name.toLowerCase().includes(term)||r.id.includes(term));
 $('status').textContent=matches.length+' '+(view==='claims'?'pending claims':view==='edits'?'owner edits':view==='leads'?'leads':'listings');
 if(!extend)for(const [issuedId,issued] of issuedTokens){
  const note=add($('rows'),'p','');
  note.className='owner-token';
  note.textContent='Approved '+issued.name+' ('+issuedId+'). Owner token to deliver to the verified owner: ';
  add(note,'code',issued.owner_token);
  const dismiss=add(note,'button','Dismiss after secure delivery');dismiss.onclick=()=>{issuedTokens.delete(issuedId);note.remove()};
 }
 for(const item of matches.slice(shown,shown+25)){
  const {id,name,info,state,lead}=item;
  const card=add($('rows'),'article','');
  add(card,'h2',name);
  add(card,'small',info+' · '+id);
  if(view==='features'||view==='claims'){
   const audit=add(card,'details','');
   add(audit,'summary','Private authority and access history');
   const log=add(audit,'pre','');
   audit.ontoggle=async()=>{
    if(!audit.open){log.textContent='';return}
    try{const result=await api('?view=audit&id='+encodeURIComponent(id));log.textContent=JSON.stringify(result.rows,null,2)}
    catch(error){log.textContent=error.message}
   };
  }
  if(view==='features'&&state.claim_status!=='pending'){
   const panel=add(card,'details','');
   add(panel,'summary','Manage private sign-in authorization');
   add(panel,'p','Verify the exact business inbox and representative independently. Domain control alone is insufficient. A new review ends existing sessions.');
   const address=add(add(panel,'label','Independently sourced email'),'input','');address.type='email';
   const method=add(panel,'select','');
   method.append(new Option('Choose evidence',''),new Option('Registry and independent callback','registry_and_callback'),new Option('Signed mandate','signed_mandate'));
   const reason=add(add(panel,'label','Private evidence reference or withdrawal reason'),'textarea','');
   const contact=add(add(panel,'label','I verified this contact independently'),'input','');contact.type='checkbox';
   const checked=add(add(panel,'label','I verified business authority independently'),'input','');checked.type='checkbox';
   for(const [action,title] of [['vet_contact','Verify inbox only for manual review'],['vet_owner','Authorize for 30 days'],['withdraw_authority','Withdraw authorization and sessions']]){
    add(panel,'button',title).onclick=()=>update(()=>api('',{id,action,email:address.value,method:method.value,review_evidence:reason.value,authority_verified:checked.checked,contact_verified:contact.checked}));
   }
  }
  if(view==='claims'){
   add(card,'p',['Claimant: '+(state.claimed_by_name||'Not provided'),'Email: '+(state.claimed_by_email||'Not provided'),
    'Phone: '+(state.claimed_by_phone||'Not provided'),'Submitted: '+(state.claimed_at||'Not provided')].join('\n'));
   add(card,'b','Submitted proof');add(card,'p',state.proof||'None submitted');
   const verifiedContact=add(card,'label','Verified contact independently '),contact=add(verifiedContact,'input','');contact.type='checkbox';
   const verifiedAuthority=add(card,'label','Verified authority independently '),authority=add(verifiedAuthority,'input','');authority.type='checkbox';
   const review=add(card,'label','Private review evidence / decision reason '),evidence=add(review,'textarea','');evidence.rows=3;evidence.maxLength=2000;
   function action(label,kind){
    const button=add(card,'button',label);
    button.className=kind==='reject'?'reject':'save';
    button.onclick=()=>update(async()=>{
     const result=await api('',{id,revision:state.revision||0,action:kind,review_evidence:evidence.value,contact_verified:contact.checked,authority_verified:authority.checked});
     if(kind==='approve'&&result.owner_token)issuedTokens.set(id,{name,owner_token:result.owner_token});
    });
   }
   action('Approve','approve');action('Reject','reject');
  }else if(view==='edits'){
   const e=item.ownerEdit;add(card,'p',e.status+' · '+e.created_at);
   add(card,'pre','Before: '+e.before_json+'\nProposed: '+e.proposed_json);
   const label=add(card,'label','Review evidence / rollback reason '),note=add(label,'textarea','');note.rows=3;note.maxLength=2000;
   const rightsLabel=add(card,'label','Verified rights and public field evidence '),rights=add(rightsLabel,'input','');rights.type='checkbox';
   for(const [action,title] of e.status==='pending'?[['approve_edit','Approve edit'],['reject_edit','Reject edit']]:[['rollback_edit','Rollback edit']]){
    const button=add(card,'button',title);button.onclick=()=>update(async()=>api('',{id,edit_id:e.id,revision:e.status==='approved'?e.applied_revision:e.base_revision,action,review_evidence:note.value,rights_verified:rights.checked}));
   }
  }else if(view==='leads'){
   add(card,'p',['Business: '+(lead.business_id||id),'Name: '+(lead.name||'Not provided'),'Email: '+(lead.email||'Not provided'),
    'Phone: '+(lead.phone||'Not provided'),'Received: '+(lead.created_at||'Not provided')].join('\n'));
   add(card,'b','Message');add(card,'p',lead.message||'None');
  }else{
   add(card,'p',(state.claim_status||'unclaimed')+' · '+(state.is_featured?'Featured':state.featured_until?'Featured until '+state.featured_until:'Standard listing'));
    const marks=badges(state);if(marks)add(card,'p','').append(marks);
   if(state.claim_status==='approved'){
    const label=add(card,'label','Private credential decision evidence '),evidence=add(label,'textarea','');evidence.rows=2;evidence.maxLength=2000;
    const checkLabel=add(card,'label','Reverified contact and authority '),checked=add(checkLabel,'input','');checked.type='checkbox';
    for(const [action,title] of [['rotate','Issue replacement credential'],['revoke','Revoke credential']]){
     const button=add(card,'button',title);button.onclick=()=>update(async()=>{const result=await api('',{id,revision:state.revision,action,review_evidence:evidence.value,contact_verified:checked.checked,authority_verified:checked.checked});if(result.owner_token)issuedTokens.set(id,{name,owner_token:result.owner_token})});
    }
    const edit=add(card,'button','Edit listing');
    edit.className='save';
    edit.onclick=()=>openEdit(item);
   }
   const label=add(card,'label','Through (optional) ');
   const date=add(label,'input','');
   date.type='date';date.min=today;
   if(state.is_featured)date.value=state.featured_until||'';
   function feature(extra){
    const button=add(card,'button',state.is_featured?'Save date':'Feature');
    button.className='save';
    button.onclick=()=>update(async()=>await api('',{id,revision:state.revision||0,action:'feature',is_featured:true,featured_until:date.value||null,...extra}));
   }
   feature();
   if(state.is_featured){
    const remove=add(card,'button','Remove feature');remove.className='reject';
    remove.onclick=()=>update(async()=>await api('',{id,revision:state.revision||0,action:'feature',is_featured:false,featured_until:null}));
   }
  }
  shown++;
 }
 $('more').hidden=shown>=matches.length;
}
function openEdit(item){
 const {id,state}=item;
 editRow={id,revision:state.revision||0};
 const form=$('edit-form');
 form.elements.namedItem('id').value=id;
 form.elements.namedItem('revision').value=editRow.revision;
 form.elements.phone.value=state.phone||'';
 form.elements.website.value=state.website||'';
 form.elements.hours.value=state.hours||'';
 form.elements.short_description.value=state.short_description||'';
 form.elements.services.value=state.services||'';
 form.elements.owner_consent.checked=false;form.elements.rights_verified.checked=false;form.elements.review_evidence.value='';
 form.elements.is_locally_owned.checked=!!state.is_locally_owned;
 form.elements.is_veteran_owned.checked=!!state.is_veteran_owned;
 form.elements.is_equine.checked=!!state.is_equine;
 form.elements.is_family_owned.checked=!!state.is_family_owned;
 $('edit-title').textContent='Edit '+item.name;
 $('edit-dialog').showModal();
}
async function update(save){
 if(busy)return;
 busy=true;$('main').inert=true;
 try{
  if(save)await save();
  $('status').textContent='Loading…';
  const states=new Map();
  let cursor='';
  if(view==='edits'){
   entries=[];do{const data=await api('?'+new URLSearchParams({view,after:cursor}));today=data.today;entries.push(...data.rows.map(ownerEdit=>({id:ownerEdit.business_id,name:ownerEdit.business_id,info:'Owner edit',state:{},ownerEdit})));cursor=data.next}while(cursor);
  }else if(view==='leads'){
   const data=await api('?view=leads');
   today=data.today;
   for(const row of data.rows)states.set(row.business_id,row);
   entries=data.rows.map(lead=>({id:lead.business_id,name:'Lead '+lead.id,info:'Business '+lead.business_id,state:{},lead}));
  }else{
   do{
    const data=await api('?'+new URLSearchParams({view,after:cursor}));
    today=data.today;
    for(const row of data.rows)states.set(row.business_id,row);
    cursor=data.next;
   }while(cursor);
   if(!catalog){
    const res=await fetch('/business-index/assets/search-fl.json');
    if(!res.ok)throw Error('Directory unavailable');
    catalog=new Map((await res.json()).map(([name,id,city,,type])=>[id,{name,info:city+' · '+type}]));
   }
   entries=Array.from(view==='claims'?states.keys():catalog.keys(),id=>{
    const state=states.get(id)||{};
    return {id,state,...(catalog.get(id)||{name:'Unavailable listing',info:'Check source ID'}),active:!!state.is_featured&&(!state.featured_until||state.featured_until>=today)};
   });
   entries.sort((a,b)=>Number(b.active)-Number(a.active)||a.name.localeCompare(b.name));
  }
  $('desk').hidden=false;$('login').hidden=true;
  for(const key of ['claims','features','leads','edits'])$(key).setAttribute('aria-pressed',String(view===key));
  render();
 }catch(e){
  entries=[];$('rows').replaceChildren();$('more').hidden=true;
  $('status').textContent=e.message;
 }finally{busy=false;$('main').inert=false}
}
$('login').onsubmit=e=>{e.preventDefault();token=e.target.elements[0].value;e.target.reset();update()};
for(const key of ['claims','features','leads','edits'])$(key).onclick=()=>{view=key;$('filter').value='';update()};
$('filter').oninput=()=>render();
$('refresh').onclick=()=>update();
$('more').onclick=()=>render(true);
$('exit').onclick=()=>location.reload();
$('edit-form').onsubmit=async e=>{
 e.preventDefault();
 if(!editRow)return;
 const form=e.target,button=form.querySelector('button[type=submit]');
 button.disabled=true;
 try{
  await api('',{id:editRow.id,revision:editRow.revision,action:'edit',review_evidence:form.elements.review_evidence.value,owner_consent:form.elements.owner_consent.checked,rights_verified:form.elements.rights_verified.checked,phone:form.elements.phone.value,
   website:form.elements.website.value,hours:form.elements.hours.value,
   short_description:form.elements.short_description.value,services:form.elements.services.value,
   is_locally_owned:form.elements.is_locally_owned.checked,is_veteran_owned:form.elements.is_veteran_owned.checked,
   is_equine:form.elements.is_equine.checked,is_family_owned:form.elements.is_family_owned.checked});
  $('edit-dialog').close();await update();
 }catch(err){alert(err.message)}
 finally{button.disabled=false}
};
$('edit-cancel').onclick=()=>$('edit-dialog').close();
window.addEventListener('pagehide',()=>{token='';issuedTokens.clear();entries=[];$('rows').replaceChildren()});