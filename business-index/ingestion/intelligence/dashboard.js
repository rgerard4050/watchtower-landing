const $=s=>document.querySelector(s);
let auth=location.hash.slice(1);
history.replaceState(null,'','/');
let classificationRequest=0;
let stats, selected, busy=false, selection=0;

async function load(path,body){
 const headers={Authorization:'Bearer '+auth};
 const options={headers};
 if(body){
  headers['Content-Type']='application/json';
  options.method='POST';
  options.body=JSON.stringify(body);
 }
 const r=await fetch(path,options);
 if(!r.ok)throw Error(r.status===401?'Valid operator key required':await r.text());
 return r.json();
}
function el(tag,text){
 const node=document.createElement(tag);
 if(text!=null)node.textContent=text;
 return node;
}
function button(label,fn){
 const b=el('button',label);
 b.type='button';b.onclick=fn;
 return b;
}
function table(sel,headers,rows,values,choose,empty='No entries'){
 const t=el('table');
 const head=t.createTHead().insertRow();
 for(const h of headers)head.append(el('th',h));
 const tbody=t.createTBody();
 for(const row of rows){
  const tr=tbody.insertRow();
  if(choose){
   tr.dataset.row='';
   tr.onclick=()=>{
    if(busy)return;
    document.querySelectorAll('tr.selected').forEach(n=>n.classList.remove('selected'));
    tr.classList.add('selected');
    choose(row);
   };
  }
  values(row,tr).forEach(v=>tr.insertCell().append(v??'—'));
 }
 $(sel).replaceChildren(rows.length?t:el('p',empty));
}
const labels={merge:'Merge',separate:'Keep Separate',flag:'Flag for later',undo:'Undo'};
const fields={name:'Name',address:'Address',suite:'Suite / unit',phone:'Phone',website:'Website',coordinates:'Coordinates',industry:'Industry'};
const display=v=>v==null||v===''?'—':typeof v==='object'?JSON.stringify(v):String(v);
const stamp=s=>s?.includes('T')?new Date(s).toLocaleString():s;
const score=p=>Math.round(p.score*100)+'%';
function reasonGroup(row){
 const r=row.reason.toLowerCase();
 if(/relocat|branch/.test(r))return 'branch';
 if(/formerly|history|name change|display name/.test(r))return 'name';
 if(/conflict|different categories|distinct points/.test(r))return 'conflict';
 return 'other';
}
function exceptions(){
 const filter=$('#reason').value;
 const rows=stats.issues.filter(i=>!filter||reasonGroup(i)===filter);
 const shown=$('#all').checked?rows:rows.slice(0,25);
 $('#issue-count').textContent=shown.length+' of '+rows.length.toLocaleString()+' exceptions';
 table('#issues',['Priority','Business','Field','Reason','Detail','Original ID'],shown,
  r=>[String(r.priority),button(r.name),r.field,r.reason,r.detail,r.id],
  r=>{selected=null;$('#review').hidden=true;inspect(r.id,'#issues')},'No exceptions for this reason.');
 $('#issues').scrollTop=0;
}
const checked=new Set();
function bulkControls(){
 const safe=checked.size>0&&[...checked].every(p=>p.eligible);
 $('#bulk').disabled=busy||!safe;
 const band=stats.ready.length&&Number(stats.ready[0].score.toFixed(12))<.9
  ?'Highest remaining band ('+score(stats.ready[0])+') - ':'';
 $('#selection').textContent=band+stats.ready.length+' ready / '+checked.size+' selected'+
  (checked.size&&!safe?' - Review individually or deselect ineligible pairs.':'');
}
function pairList(){
 $('#pending-count').textContent='('+stats.review_pairs.length.toLocaleString()+')';
 checked.clear();
 table('#ready',['Select','Score','Record A','Record B','Matching fields','Bulk eligibility'],stats.ready,
  p=>{
   const box=el('input');
   box.type='checkbox';
   box.setAttribute('aria-label','Select '+p.a+' and '+p.b);
   box.onclick=e=>e.stopPropagation();
   box.onchange=()=>{
    if(box.checked)checked.add(p);else checked.delete(p);
    bulkControls();
   };
   const [a,b]=p.records;
   return [box,score(p),button(a.name||p.a),b.name||p.b,
    p.matches+' ('+p.reason.split(',').join(', ')+')'+(p.flagged?' - Flagged':''),
    p.eligible||'Individual review only'];
  },openPair,'No pending matches.');

 table('#pairs',['Record A','Record B','Match score','Matched fields','Review'],stats.review_pairs,
  r=>[button(r.a),button(r.b),score(r),r.reason.split(',').join(', '),r.flagged?'Flagged':'Pending'],
  openPair,'No pending matches.');
}
async function openPair(pair){
 if(busy)return;
 const seq=++selection;
 selected=null;
 $('#notice').textContent='';
 $('#review').hidden=true;
 $('#recent').after($('#evidence'));
 $('#facts').textContent='No record selected.';
 $('#record').value='';
 try{
  const data=await load('/pair?'+new URLSearchParams({a:pair.a,b:pair.b}));
  if(seq!==selection)return;
  selected=data;
  $('#note').value='';
  $('#match-score').textContent='Match score '+score(data)+' · Matched on '+data.reason.split(',').join(', ')+
   '. Differences are highlighted.'+(pair.flagged?' Flagged for later.':'');
  table('#compare',['Field','A · Canonical if merged','B · Duplicate if merged'],
   ['id',...Object.keys(fields)],(field,tr)=>{
    if(field==='id')return ['Original ID',...['a','b'].map(k=>{
     const box=el('div',data[k]);box.append(el('br'),button('Evidence '+k.toUpperCase(),()=>inspect(data[k],'#review')));
     return box;
    })];
    const vals=data.records.map(r=>display(r[field]));
    if(vals[0]!==vals[1])tr.className='changed';
    return [fields[field],...vals];
   });
  $('#review').hidden=false;
  $('#review').scrollIntoView({block:'start'});
  controls();
 }catch(e){if(seq===selection)$('#notice').textContent=e.message}
}
function historyTable(){
 const history=[...stats.history,...stats.recent_corrections]
  .sort((x,y)=>Date.parse(y.observed)-Date.parse(x.observed)).slice(0,25);
 table('#history',['When','Action','A / record','B','Note or change'],history,
  r=>[stamp(r.observed),labels[r.action]||r.kind,r.action==='merge'?'Kept: '+r.a:r.a||r.id,r.action==='merge'?'Duplicate: '+r.b:r.b,r.note??(r.field+' · '+r.value)],
  null,'No corrections yet.');
 controls();
}
function controls(){
 $('#auto-run').disabled=busy;
 bulkControls();
 $('#undo').disabled=busy||!stats.undo;
 const previous=stats.history.find(r=>r.seq===stats.undo);
 $('#undo').textContent=previous?'Undo '+labels[previous.action]:'Undo';
 for(const b of document.querySelectorAll('[data-action]')){
  b.disabled=busy||!selected||(b.dataset.action==='flag'&&stats.review_pairs.some(r=>r.a===selected.a&&r.b===selected.b&&r.flagged));
 }
 $('#note').disabled=busy;
 $('form button').disabled=busy;
}
async function decide(action){
 const bulk=action==='bulk_separate';
 if(busy||(bulk?$('#bulk').disabled:(!selected&&action!=='undo')))return;
 const request={action,version:stats.version};
 if(action==='undo')request.target=stats.undo;
 else if(bulk)request.items=[...checked];
 else Object.assign(request,{a:selected.a,b:selected.b,snapshot:selected,note:$('#note').value.trim()});
 const merging=action==='merge';
 if(merging){
  request.confirmed=true;
  $('#merge-error').textContent='Saving merge...';
  $('#confirm').disabled=$('#cancel').disabled=true;
 }
 busy=true;controls();++selection;
 try{
  const result=await load('/review',request);
  if(merging&&$('#preview').open)$('#preview').close();
  Object.assign(stats,result);
  selected=null;
  $('#review').hidden=true;
  $('#recent').after($('#evidence'));
  $('#facts').textContent='No record selected.';$('#record').value='';
  pairList();historyTable();
  $('#notice').textContent=bulk?request.items.length+' pairs kept separate. Undo restores one pair at a time.':action==='undo'?'Last match action undone.':labels[action]+' saved.';
 }catch(e){
  if(merging&&$('#preview').open){
   $('#merge-error').textContent='Merge failed: '+e.message;
  }else $('#notice').textContent=e.message;
 }finally{
  busy=false;controls();
  if(merging)$('#confirm').disabled=$('#cancel').disabled=false;
  if(!$('#preview').open)$('#notice').scrollIntoView({block:'center'});
 }
}
function sourceLink(value){
 if(typeof value!=='string'||!/^https?:\/\//i.test(value))return null;
 try{
  const url=new URL(value);
  const link=el('a',url.hostname+url.pathname);
  link.href=url.href;link.target='_blank';link.rel='noopener noreferrer';
  return link;
 }catch{return null}
}
function renderEvidence(data){
 const {id,current,facts,job}=data,box=$('#facts');
 box.replaceChildren(el('strong',current.name||'Business record'),el('p','Original ID · '+id));
 if(!facts.length&&!Object.keys(current).length){
  box.append(el('p','No evidence is stored for this record.'));return;
 }
 const times=facts.map(f=>f.observed).filter(Boolean).sort();
 const date=times.at(-1);
 box.append(el('p','Source · '+(data.source||'Unknown')+' · Last observed '+(stamp(date)||'unknown')+
  (data.imported?' · Imported '+stamp(data.imported):'')+(job?.checked?' · Website checked '+stamp(job.checked):'')));
 const links=new Set([current.website,...(Array.isArray(current.social)?current.social:[])]);
 const groups=new Map();
 for(const f of facts){
  if(!groups.has(f.field))groups.set(f.field,[]);
  groups.get(f.field).push(f);
  links.add(f.ref?.replace(/#[a-f0-9]{64}$/i,''));
  if(['website','social','media'].includes(f.field))for(const url of [f.value].flat())links.add(url);
 }
 for(const url of links){
  const link=sourceLink(url);
  if(link)box.append(link,el('br'));
 }
 for(const r of data.reviews){
  box.append(el('p',r.action==='merge'?(r.a===id?'Canonical for '+r.b:'Duplicate of '+r.a):
   labels[r.action]+' · '+(r.a===id?r.b:r.a)));
 }
 const related=stats.review_pairs.find(r=>r.a===id||r.b===id);
 if(related&&(!selected||selected.a!==related.a||selected.b!==related.b))
  box.append(button('Review related match',()=>openPair(related)));
 const values=el('div');values.id='values';box.append(values);
 table('#values',['Field','Current','Previous','Source history'],[...groups],([field,entries])=>{
  const value=display(current[field]);
  const prior=entries.filter(f=>['baseline','accepted','correction','undo'].includes(f.kind)&&f.value!=null)
   .sort((a,b)=>Number(['correction','undo'].includes(a.kind))-Number(['correction','undo'].includes(b.kind)))
   .reverse().find(f=>display(f.value)!==value);
  const trail=el('div');
  for(const f of entries.slice().reverse()){
   const line=el('div',f.source+' · '+(stamp(f.observed)||'undated')+' · '+f.kind);
   if(f.value!=null&&display(f.value)!==value)line.append(' · '+display(f.value));
   if(f.verified)line.append(' · Verified '+stamp(f.verified));
   trail.append(line);
  }
  return [fields[field]||field,value,display(prior?.value),trail];
 },null,'No field history is stored.');
}
async function inspect(id,after){
 if(busy||!id)return;
 const seq=++selection;
 if(after)$(after).after($('#evidence'));
 $('#record').value=id;
 $('#facts').textContent='Loading evidence…';
 try{
  const data=await load('/record/'+encodeURIComponent(id));
  if(seq!==selection)return;
  renderEvidence(data);
 }catch(e){if(seq===selection)$('#facts').textContent=e.message}
 if(seq===selection){
  $('#facts').scrollTop=0;
  $('#evidence').scrollIntoView({block:'start'});
 }
}

async function show(){
 if(busy)return;
 ++selection;selected=null;$('#review').hidden=true;$('#notice').textContent='';
 $('#stats').hidden=true;
 try{
 const m=await load('/stats');
 $('#state').textContent='Updated '+m.at;
 $('#cards').replaceChildren();
 for(const [k,v] of Object.entries({'Businesses':m.total,'Industries':m.categories,'Corroborated identities':m.verified,'Candidate pairs':m.duplicate_pairs,'Classification conflicts':m.classification_conflicts,'Missing websites':m.missing_websites,'Missing coordinates':m.missing_coordinates,'Licensed imagery':m.coverage.imagery,'Stale over 90 days':m.stale,'Website jobs':m.website_jobs,'Never checked':m.website_never_checked,'Checked hosts':m.website_checked,'Pages parsed':m.website_refreshed,'Retry paused':m.website_retry_paused,'Refresh calls':m.website_calls,'Open exceptions':m.exceptions,'Discovery queue':m.discovery,'Incremental API spend':'$'+m.cost_usd.toFixed(2)})){
 const card=document.createElement('article'),value=document.createElement('strong');card.textContent=k;value.textContent=v.toLocaleString('en-US');card.append(value);$('#cards').append(card);
 }

 stats=m;exceptions();pairList();historyTable();
 $('#stats').hidden=false;classifications();
 }catch(e){$('#state').textContent=e.message}
}
$('#reason').onchange=$('#all').onchange=exceptions;
function previewMerge(){
 if(!selected||busy)return;
 const keep='Keep A as canonical: '+display(selected.records[0].name)+' ('+selected.a+')';
 const duplicate='Mark B as duplicate: '+display(selected.records[1].name)+' ('+selected.b+')';
 $('#canonical').textContent=keep;
 $('#duplicate').textContent=duplicate;
 $('#merge-error').textContent='';
 table('#kept',['Field','Keep A (canonical)','Exclude B (duplicate)'],
  ['id',...Object.keys(fields)],(field,tr)=>{
   const values=field==='id'?[selected.a,selected.b]:selected.records.map(r=>display(r[field]));
   if(values[0]!==values[1])tr.className='changed';
   return [fields[field]||'Original ID',...values];
  });
 $('#kept').scrollTop=0;
 try{
  $('#preview').showModal();
  $('#preview').scrollTop=0;
 }catch{
  if(window.confirm(keep+'\n'+duplicate+'\nBoth originals remain available. Confirm merge?'))decide('merge');
 }
}
$('#cancel').onclick=()=>$('#preview').close();
$('#preview').oncancel=e=>{if(busy)e.preventDefault()};
$('#confirm').onclick=()=>{if($('#preview').open)decide('merge')};
$('#bulk').onclick=()=>decide('bulk_separate');
for(const b of document.querySelectorAll('[data-action]')){
 b.onclick=b.dataset.action==='merge'?previewMerge:()=>decide(b.dataset.action);
}
$('#undo').onclick=()=>decide('undo');
$('form').onsubmit=e=>{e.preventDefault();auth=$('#key').value||auth;$('#key').value='';show()};
$('#lookup').onsubmit=e=>{e.preventDefault();inspect($('#record').value)};
if(auth)show();

let proposal;
$('#auto-run').onclick=async()=>{
 if(busy)return;
 busy=true;controls();
 $('#auto-result').textContent='Checking pending matches...';
 try{
  proposal=await load('/review',{action:'auto_preview',version:stats.version});
  if(proposal.version!==stats.version)throw Error('Queue changed. Refresh before running again.');
  const {merge,separate,manual}=proposal;
  const summary=merge+' pairs will be merged, '+separate+' will be kept separate, '+manual+' remain for manual review.';
  $('#auto-result').textContent=summary;
  if(merge+separate){
   $('#auto-summary').textContent=summary+' Each decision can be undone individually.';
   $('#auto-dialog').showModal();
  }
 }catch(e){$('#auto-result').textContent=e.message}
 finally{busy=false;controls()}
};
$('#auto-cancel').onclick=()=>$('#auto-dialog').close();
$('#auto-confirm').onclick=async()=>{
 if(busy||!$('#auto-dialog').open)return;
 $('#auto-dialog').close();
 busy=true;controls();++selection;
 try{
  const {version,preview,merge,separate}=proposal;
  const result=await load('/review',{action:'auto_resolve',confirmed:true,version,preview});
  Object.assign(stats,result);
  if(selected&&!stats.review_pairs.some(r=>r.a===selected.a&&r.b===selected.b)){
   selected=null;$('#review').hidden=true;
  }
  pairList();historyTable();
  $('#auto-result').textContent=merge+' merged, '+separate+' kept separate. Undo in Recent corrections.';
 }catch(e){$('#auto-result').textContent=e.message}
 finally{busy=false;controls()}
};

// Classification evidence is always text, never markup or a remote resource.

async function classifications(page=1){
 const serial=++classificationRequest, list=$('#class-list'), status=$('#class-status');
 const filter=$('#class-filter').value;
 list.replaceChildren();
 status.textContent='Reading private ledger...';
 $('#class-prev').disabled=$('#class-next').disabled=true;
 try{
  const result=await load('/classifications?view='+filter+'&page='+page);
  if(serial!==classificationRequest)return;
  if(!result.configured){status.textContent='No private classification ledger configured.';return}
  if(!result.rows.length&&page>1)return classifications(page-1);
  status.textContent=result.count+' entries \u00b7 Page '+page+' \u00b7 All batches: '+result.tokens+
   ' tokens \u00b7 '+result.known+' known USD nanodollars'+(result.missing?' \u00b7 Additional cost unknown':' \u00b7 Costs complete');
  for(const row of result.rows){
   const card=document.createElement('div'), p=row.proposal;
   const add=(tag,text)=>{
    const el=document.createElement(tag);el.textContent=text;card.append(el);return el;
   };
   add('small',row.batch+' / '+row.item+' \u00b7 '+stamp(row.at));
   if(p){
    add('h3',(row.current??'Unknown')+' \u2192 '+(p.proposed_label??'Abstained')+' \u00b7 '+p.confidence+'%');
    if(row.stale)add('strong','Stale proposal \u00b7 Re-ingest before review');
    if(!p.abstain)add('blockquote',p.quote);
    add('p',p.url);
    add('small','Capture: '+(p.captured_at??'unknown')+' \u00b7 Hash '+(p.abstain?'verified':'and quote verified')+' at ingestion \u00b7 Source not independently verified');
   }else{
    add('h3',row.status);
    add('p',row.reason?row.reason+' \u00b7 SHA-256 '+row.digest:row.reviewer);
   }
   const actions=row.undo?['undo']:p&&!row.stale?(p.abstain?['reject','defer']:['approve','reject','defer']):[];
   for(const action of actions){
    const btn=add('button',action[0].toUpperCase()+action.slice(1));
    btn.type='button';
    btn.onclick=async()=>{
     card.querySelectorAll('button').forEach(b=>b.disabled=true);
     try{
      await load('/classifications',{batch:row.batch,item:row.item,action});
      if(serial===classificationRequest)await classifications(page);
     }catch(e){if(serial===classificationRequest)status.textContent=e.message+' Reload to continue.'}
    };
   }
   list.append(card);
  }
  $('#class-prev').disabled=page===1;
  $('#class-next').disabled=!result.more;
  $('#class-prev').onclick=()=>classifications(page-1);
  $('#class-next').onclick=()=>classifications(page+1);
 }catch(e){if(serial===classificationRequest)status.textContent=e.message}
}
$('#class-filter').onchange=$('#class-reload').onclick=()=>classifications();
