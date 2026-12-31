(() => {
'use strict';
const API='/api/resident?resource=tickets',MAX=30,MAX_BYTES=2_750_000;
const $=id=>document.getElementById(id);
const queue=[], results=[], ids=new Set();
let session=false,busy=false,widget=null,sitekey=null,contributed=0;
const text=(tag,value,cls)=>{const el=document.createElement(tag);el.textContent=String(value??'');if(cls)el.className=cls;return el;};
function errorMessage(message){$('session-message').textContent=message;}
async function api(body,asBlob=false){
  const res=await fetch(API,{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({guest:true,...body})});
  if(asBlob&&res.ok)return res.blob();
  const json=await res.json().catch(()=>({}));
  if(!res.ok)throw new Error(json.error?.message||'Ticket service unavailable. Try again.');
  return json;
}
function update(){
  document.dispatchEvent(new CustomEvent('watchtower-ticket-session',{detail:{active:session,busy}}));
  $('selection-count').textContent=queue.length+' / '+MAX;
  $('queue').replaceChildren();
  queue.forEach((f,i)=>{const li=text('li','');li.append(text('span','Receipt '+(i+1)+' · '+Math.ceil(f.size/1024)+' KB'));const remove=text('button','Remove');remove.type='button';remove.disabled=busy;remove.addEventListener('click',()=>{queue.splice(i,1);resetConsent();update();});li.append(remove);$('queue').append(li);});
  $('scan').disabled=busy||!session||!queue.length||!$('process-consent').checked;
  $('process-consent').disabled=busy;$('anonymous-consent').disabled=busy;
  $('camera-input').disabled=busy;$('file-input').disabled=busy;
  $('export').disabled=busy||!ids.size;
}
function resetConsent(){
  $('process-consent').checked=false;
  $('anonymous-consent').checked=false;
}
function add(files){
  if(busy)return;
  let invalid=0;const previous=queue.length;
  for(const f of files){
    if(queue.length>=MAX){invalid++;continue;}
    if(!f.size||f.size>(f.type==='application/pdf'?MAX_BYTES:30_000_000)||(!f.type.startsWith('image/')&&f.type!=='application/pdf')){invalid++;continue;}
    queue.push(f);
  }
  if(queue.length!==previous)resetConsent();
  if(invalid)errorMessage('Skipped '+invalid+'. Choose up to 30 files. Photos must be 30 MB or less and PDFs 2.75 MB or less.');
  else if(session)errorMessage('Ready to scan.');
  update();
}
for(const id of ['camera-input','file-input'])$(id).addEventListener('change',e=>{add(e.target.files);e.target.value='';});
$('drop-zone').addEventListener('dragover',e=>{e.preventDefault();$('drop-zone').classList.add('drag');});
$('drop-zone').addEventListener('dragleave',()=>$('drop-zone').classList.remove('drag'));
$('drop-zone').addEventListener('drop',e=>{e.preventDefault();$('drop-zone').classList.remove('drag');add(e.dataTransfer.files);});
$('process-consent').addEventListener('change',update);
async function initialize(){
  try{
    const value=await api({action:'guest_config'});sitekey=value.sitekey;session=value.session_active;
    if(session){errorMessage('Ready to scan.');update();return;}
    if(!sitekey)throw new Error('Guest scanning is not enabled.');
    errorMessage('Complete the security check to scan.');$('challenge').hidden=false;
    const script=document.createElement('script');
    script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.onload=()=>{
      widget=window.turnstile.render('#challenge',{sitekey,action:'ticket_guest',callback:async token=>{
        try{await api({action:'guest_start',challenge_token:token});session=true;$('challenge').hidden=true;errorMessage('Ready to scan.');update();}
        catch(e){errorMessage(e.message);window.turnstile.reset(widget);}
      },'error-callback':()=>errorMessage('Security check unavailable. Reload to try again.'),
        'expired-callback':()=>{if(!session)window.turnstile.reset(widget);}});
    };
    script.onerror=()=>errorMessage('Security check unavailable. Reload to try again.');
    document.head.append(script);
  }catch(e){errorMessage(e.message);}
  update();
}
async function fileData(file){
  let blob=file,type=file.type;
  if(type==='application/pdf'){
    if(file.size>MAX_BYTES)throw new Error('PDF is too large. Save one receipt per PDF under 2.75 MB.');
  }else{ // Re-encode every raster to remove EXIF/GPS before upload and bound dimensions.
    let img;
    try{img=await createImageBitmap(file);}catch(_){throw new Error('This photo format cannot be opened. Save it as a JPEG and try again.');}
    try{
      const scale=Math.min(1,2800/Math.max(img.width,img.height)),canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(img.width*scale));canvas.height=Math.max(1,Math.round(img.height*scale));
      const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);
      blob=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('Could not prepare photo.')),'image/jpeg',.84));type='image/jpeg';
    }finally{img.close();}
  }
  if(blob.size>MAX_BYTES)throw new Error('Image is too large. Retake with the receipt filling the frame.');
  const data=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=()=>reject(new Error('Could not open receipt.'));r.readAsDataURL(blob);});
  return {mime_type:type,data};
}
const messages={verified_math_and_yard:'Math and yard checked — not independent settlement verification',needs_review:'Needs review — excluded from benchmark',unverified_facility:'Unverified facility — bookkeeping only',duplicate:'Already scanned in this session',duplicate_private_copy:'Private bookkeeping copy — no benchmark or credit',failed:'Could not scan'};
function render(result,number){
  const article=text('article','','receipt'),head=text('div','','section-head');head.append(text('h3','Receipt '+number),text('span',result.status==='failed'?'Not processed':result.ticket_total!=null?'$'+result.ticket_total:'','status'));article.append(head);
  article.append(text('p',messages[result.status]||'Review required','status '+(result.status==='verified_math_and_yard'?'':'warn')));
  if(result.message)article.append(text('p',result.message));
  if(result.ticket_date||result.yard_name)article.append(text('p',[result.ticket_date,result.yard_name].filter(Boolean).join(' · '),'meta'));
  if(result.reward_status==='backfill_bookkeeping_only')article.append(text('p','Older than 90 days — private tax record only.','status'));
  for(const reason of result.reasons||[])article.append(text('p',reason.replaceAll('_',' ').toLowerCase(),'issue'));
  for(const line of result.lines||[]){
    const card=text('div','','line');card.append(text('strong',line.material_name||'Unmapped material'));
    const values=text('div','','values');values.append(text('span',(line.net_wt??'—')+' '+(line.wt_unit??'')),text('span','$'+(line.unit_price??'—')+' / '+(line.price_unit??'unit')),text('span','$'+(line.line_total??'—')));card.append(values);
    if(line.grade_id)card.append(text('p','Grade: '+line.grade_id,'meta'));
    const b=line.benchmark||{};
    if(b.status==='available')card.append(text('p','Regional median $'+b.median+' / '+line.normalized_unit+' · '+b.relation.replaceAll('_',' ')+' · '+b.independent_sources+' independent sources','benchmark'));
    else if(b.status==='building_baseline')card.append(text('p','Building Central FL baseline'+(result.reward_status==='pending_corroboration'?' — checked observation #'+(++contributed)+' in this batch; awaiting independent confirmation.':'.'),'benchmark'));
    else card.append(text('p','No eligible regional comparison.','meta'));
    if(line.issues?.includes('LINE_TOTAL_MISMATCH')&&line.expected_line_total!==null&&line.expected_line_total!==undefined)card.append(text('p','Calculated line total: $'+line.expected_line_total+'; printed payout: $'+(line.line_total??'—'),'issue'));
    if(line.issues?.length)card.append(text('p',line.issues.map(s=>s.replaceAll('_',' ').toLowerCase()).join(' · '),'issue'));
    if(line.guidance)card.append(text('p',line.guidance,'tip'));
    article.append(card);
  }
  if(result.status==='needs_review'&&result.ticket_id){
    const review=text('button','Acknowledge flagged arithmetic / review','button secondary');review.type='button';
    review.addEventListener('click',async()=>{review.disabled=true;try{await api({action:'review',ticket_id:result.ticket_id,acknowledge:true});review.textContent='Acknowledged — still held for review';}catch(e){review.disabled=false;article.append(text('p',e.message,'issue'));}});
    article.append(review);
  }
  $('results').append(article);
}
$('scan').addEventListener('click',async()=>{
  if(busy||!session||!$('process-consent').checked||!queue.length)return;
  busy=true;contributed=0;const files=queue.splice(0),retry=[],share=$('anonymous-consent').checked;update();$('results-section').hidden=false;$('progress-region').hidden=false;
  $('progress').max=files.length;$('progress').value=0;
  for(let i=0;i<files.length;i++){
    $('progress-label').textContent='Processing receipt '+(i+1)+' of '+files.length;
    let result;
    try{const document=await fileData(files[i]);const data=await api({action:'upload',consent_to_process:true,publication_consent:false,anonymous_stats_consent:share,documents:[document]});result=data.results?.[0]||{status:'failed',message:'No receipt response.'};}
    catch(e){result={status:'failed',message:e.message};}
    if(result.status==='failed')retry.push(files[i]);
    results.push(result);if(result.ticket_id)ids.add(result.ticket_id);render(result,results.length);
    $('progress').value=i+1;$('progress-count').textContent=(i+1)+' / '+files.length;
  }
  queue.push(...retry);
  $('progress-label').textContent=retry.length?'Batch complete · '+retry.length+' not processed. Review before retrying.':'Batch complete';
  if(retry.length)errorMessage('Unprocessed receipts are still selected. Remove any you want to replace. Review consent before trying again.');
  else errorMessage('Ready to scan.');
  const pending=results.filter(r=>r.reward_status==='pending_corroboration').length;
  $('reward-summary').textContent='WTWR dry-run only · '+pending+' receipt'+(pending===1?'':'s')+' pending independent review · no credits issued';
  resetConsent();
  busy=false;update();
});
$('export').addEventListener('click',async()=>{
  if(!ids.size||busy)return;
  try{const csv=await api({action:'export',ticket_ids:[...ids]},true);const url=URL.createObjectURL(csv),a=document.createElement('a');a.href=url;a.download='watchtower-ticket-bookkeeping.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  catch(e){errorMessage(e.message);}
});
resetConsent();
if(document.body.dataset.commodityIndex==='true'){
  document.addEventListener('watchtower-commodity-index-ready',initialize,{once:true});
}else initialize();
window.WatchtowerTicketScanner=Object.freeze({request:(body,asBlob=false)=>{if(!['bookkeeping','export'].includes(body?.action)||!session||busy)return Promise.reject(new Error('Complete the scanner session and wait for uploads to finish.'));return api(body,asBlob);}});
})();
