(() => {
'use strict';
const $=id=>document.getElementById(id),el=(tag,value,cls)=>{const node=document.createElement(tag);node.textContent=String(value??'');if(cls)node.className=cls;return node;};
let offset=0,busy=false,authorized=false;
function status(message){$('review-status').textContent=message;}
async function call(body){
  const {data}=await window.watchtowerAuth.auth.getSession();
  const token=data?.session?.access_token;
  if(!token)throw Error('Operator sign-in required.');
  const res=await fetch('/api/marketplace?resource=valuation',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(body)});
  const result=await res.json().catch(()=>({}));
  if(!res.ok)throw Error(typeof result.error==='string'?result.error:'Operator review unavailable.');
  return result.review;
}
function actionField(parent,actions){
  const evidence=el('input','');evidence.className='field';evidence.placeholder='Independent evidence reference (no PII)';evidence.setAttribute('aria-label','Independent evidence reference');evidence.maxLength=500;
  const label=el('label','','consent'),checkbox=el('input','');checkbox.type='checkbox';label.append(checkbox,el('span','I independently reviewed this evidence.'));
  const buttons=el('div','','review-actions');
  for(const [name,body,disabled] of actions){
    const button=el('button',name,'button secondary');button.type='button';button.disabled=Boolean(disabled);
    button.addEventListener('click',()=>{if(!evidence.value.trim()||!checkbox.checked){status('Provide independent evidence and confirm review.');return;}run({...body,evidence_reference:evidence.value,independent_confirmation:true});});buttons.append(button);
  }parent.append(evidence,label,buttons);
}
function render(data){
  for(const key of ['tickets','facilities','bounds'])$(key).replaceChildren();
  for(const ticket of data.tickets){
    const entry=el('article','','review-entry');entry.append(el('strong',ticket.ticket_id),el('p',ticket.ticket_date+' · '+ticket.status+(ticket.near_duplicate?' · near duplicate':'')+(ticket.self_uploaded?' · your own upload (ineligible for approval)':''),'status'));
    entry.append(el('p','Facility: '+(ticket.yard_id||'unverified')+' · printed total: $'+(ticket.ticket_total??'unreadable')));
    for(const line of ticket.lines||[])entry.append(el('p',[line.material_id,line.grade_id,line.quantity,line.unit,'$'+line.line_total,(line.issues||[]).join(', ')].filter(Boolean).join(' · '),'small'));
    if(ticket.reasons?.length)entry.append(el('p',ticket.reasons.join(' · '),'issue'));
    const actions=[];
    if(ticket.near_duplicate)actions.push(['Clear false near duplicate',{action:'ticket_clear_near_duplicate',ticket_id:ticket.ticket_id},ticket.self_uploaded]);
    if(ticket.status==='verified_math_and_yard'&&!ticket.near_duplicate)actions.push(['Confirm independent settlement',{action:'ticket_confirm_settlement',ticket_id:ticket.ticket_id},ticket.self_uploaded]);
    if(actions.length)actionField(entry,actions);else entry.append(el('p','Held for review; cannot be promoted by an arithmetic acknowledgement.','small'));
    $('tickets').append(entry);
  }
  if(!data.tickets.length)$('tickets').append(el('p','No opted-in tickets in this review page.'));
  for(const facility of data.facilities){
    const entry=el('article','','review-entry');entry.append(el('strong',facility.display_name),el('p',facility.yard_id+' · '+facility.region_county+' · '+(facility.active?'Active':'Inactive')));
    if(facility.active)actionField(entry,[['Deactivate',{action:'ticket_review_facility',operation:'deactivate',yard_id:facility.yard_id},false]]);
    $('facilities').append(entry);
  }
  if(!data.facilities.length)$('facilities').append(el('p','No facility links have been approved.'));
  for(const bound of data.bounds){
    const entry=el('article','','review-entry');entry.append(el('strong',bound.material_id+' / '+bound.unit),el('p',bound.min_price+'–'+bound.max_price+' USD · '+(bound.active?'Active':'Inactive')));
    if(bound.active)actionField(entry,[['Deactivate',{action:'ticket_review_bounds',operation:'deactivate',material_id:bound.material_id,unit:bound.unit},false]]);
    $('bounds').append(entry);
  }
  if(!data.bounds.length)$('bounds').append(el('p','No price bounds have been approved.'));
  $('previous').disabled=offset===0;$('next').disabled=data.tickets.length<50;
}
async function refresh(){
  const data=await call({action:'ticket_list_review',offset});render(data);authorized=true;$('review-content').hidden=false;status('Review queue loaded.');
}
async function run(body){
  if(busy||!authorized)return;
  busy=true;status('Recording evidence review…');
  try{await call(body);await refresh();status('Review recorded. No payout issued.');}
  catch(e){status(e.message);}
  finally{busy=false;}
}
$('refresh').addEventListener('click',()=>{if(!busy)refresh().catch(e=>status(e.message));});
$('previous').addEventListener('click',()=>{if(!busy){offset=Math.max(0,offset-50);refresh().catch(e=>status(e.message));}});
$('next').addEventListener('click',()=>{if(!busy){offset+=50;refresh().catch(e=>status(e.message));}});
$('facility-form').addEventListener('submit',e=>{e.preventDefault();try{run({action:'ticket_review_facility',operation:'approve',record:JSON.parse($('facility-record').value),approval:JSON.parse($('facility-approval').value),source_reference:$('facility-source').value,evidence_reference:$('facility-evidence').value,independent_confirmation:$('facility-confirm').checked});}catch(_){status('Paste valid canonical record and approval JSON.');}});
$('bounds-form').addEventListener('submit',e=>{e.preventDefault();run({action:'ticket_review_bounds',operation:'approve',material_id:$('material-id').value,unit:$('bound-unit').value,min_price:$('bound-min').value,max_price:$('bound-max').value,evidence_reference:$('bound-evidence').value,independent_confirmation:$('bound-confirm').checked});});
(async()=>{try{if(await window.watchtowerOperatorReady)await refresh();}catch(e){status(e.message);$('review-content').hidden=true;}})();
})();
