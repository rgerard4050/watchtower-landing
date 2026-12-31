(() => {
'use strict';
const $=id=>document.getElementById(id),el=(tag,value,cls)=>{const node=document.createElement(tag);node.textContent=String(value??'');if(cls)node.className=cls;return node;};
const money=value=>{
  const [whole,fraction='']=String(value??'0').split('.');
  return '$'+whole+'.'+fraction.replace(/0+$/,'').padEnd(2,'0');
};
let index,sessionActive=false,working=false,scannerBusy=false;
function buttons(){for(const id of ['book-summary','book-export'])$(id).disabled=!sessionActive||working||scannerBusy;}
document.addEventListener('watchtower-ticket-session',event=>{sessionActive=event.detail.active;scannerBusy=event.detail.busy;buttons();if(sessionActive&&!working)$('book-status').textContent='Choose a date range for your private records.';});
function region(){
  const county=$('region').value,rows=index.benchmarks.filter(b=>b.region_county===county);
  $('benchmark-rows').replaceChildren();$('facility-links').replaceChildren();
  $('baseline').textContent=rows.length?'Published historical settlements':'Building Central Florida baseline — insufficient independently corroborated data.';
  $('benchmark-table').hidden=rows.length===0;
  for(const b of rows){
    const tr=el('tr',''),material=el('td',b.material_name);material.append(el('span',b.grade_id,'grade'));
    const sample=el('td','');sample.append(el('span',b.independent_sources+' yard groups · '+b.independent_contributors+' contributors · '+b.observation_count+' observations','sample'));
    tr.append(material,el('td',money(b.median)+' / '+b.unit),sample);$('benchmark-rows').append(tr);
  }
  $('index-period').textContent=rows.length?'Observation window: '+rows[0].from+' to '+rows[0].through+'.':'No median or sample count is published below the threshold.';
  for(const f of index.facilities.filter(f=>f.region_county===county)){
    const id=f.yard_id;if(!/^place-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id))continue;
    const li=el('li',''),a=el('a',f.display_name);a.href='https://directory.ocalaassetsecurity.com/business-index/profiles/'+id;a.rel='noopener noreferrer';a.target='_blank';li.append(a);$('facility-links').append(li);
  }
  if(!$('facility-links').children.length)$('facility-links').append(el('li','No operator-approved directory links published for this county.'));
}
async function load(){
  try{
    const res=await fetch('/api/resident?resource=commodity-index',{cache:'no-store',credentials:'same-origin'});
    if(!res.ok)throw Error();
    index=await res.json();
    if(!Array.isArray(index.counties)||!index.counties.length||!index.counties.every(c=>typeof c==='string'&&c.trim())||
       !Array.isArray(index.facilities)||!Array.isArray(index.benchmarks)||!index.as_of)throw Error();
    for(const county of index.counties){const option=el('option',county);option.value=county;$('region').append(option);}
    region();
    $('as-of').textContent='As of '+index.as_of;
    $('index-status').hidden=true;$('index-content').hidden=false;$('index-nav').hidden=false;
    if(!$('local-check').contains(document.activeElement)&&!$('local-image').src&&
       ![...$('receipt-math').querySelectorAll('input')].some(input=>input.value))$('local-check').open=false;
    document.dispatchEvent(new CustomEvent('watchtower-commodity-index-ready'));
  }catch{
    $('index-content').hidden=$('index-nav').hidden=true;
    $('index-status').textContent='Regional prices and online scanning are unavailable. You can still check a receipt below.';
  }
}
$('region').addEventListener('change',region);
const today=new Date().toISOString().slice(0,10);$('book-from').value=today.slice(0,4)+'-01-01';$('book-to').value=today;
function totals(rows,id,material){
  $(id).replaceChildren();
  for(const value of rows){const tr=el('tr','');tr.append(el('td',value.month+(material?' · '+value.material_name:'')),el('td',money(value.printed_line_total)),el('td',money(value.review_line_total)+(value.missing_line_totals?' · '+value.missing_line_totals+' unreadable':'')));$(id).append(tr);}
}
async function book(action){
  if(!sessionActive||scannerBusy||working)return;
  const from=$('book-from').value,to=$('book-to').value;
  if(!from||!to||from>to){$('book-status').textContent='Choose a valid date range.';return;}
  working=true;buttons();$('book-from').disabled=$('book-to').disabled=true;$('book-status').textContent='Reading private receipt records…';
  try{
    const result=await window.WatchtowerTicketScanner.request({action,from,to},action==='export');
    if(action==='export'){
      const url=URL.createObjectURL(result),a=document.createElement('a');a.href=url;a.download='watchtower-ticket-bookkeeping.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
      $('book-status').textContent='CSV exported for your selected date range.';
    }else{
      $('book-total').textContent=money(result.printed_receipt_total)+' printed receipt total · '+result.receipt_count+' receipts';
      $('book-review').textContent=result.review_receipt_count+' receipts require review; '+result.missing_receipt_totals+' missing receipt totals. Held line amounts are included in printed lines, not additional payouts.';
      totals(result.by_month,'month-rows',false);totals(result.by_material_month,'material-rows',true);
      $('book-results').hidden=false;$('book-status').textContent=result.receipt_count?'Private bookkeeping totals for selected range.':'No receipts in the selected range.';
    }
  }catch(e){$('book-results').hidden=true;$('book-status').textContent=e.message;}
  finally{working=false;$('book-from').disabled=$('book-to').disabled=false;buttons();}
}
$('book-summary').addEventListener('click',()=>book('bookkeeping'));$('book-export').addEventListener('click',()=>book('export'));
for(const id of ['book-from','book-to'])$(id).addEventListener('input',()=>{$('book-results').hidden=true;if(sessionActive)$('book-status').textContent='Choose a date range for your private records.';});
load();
})();
