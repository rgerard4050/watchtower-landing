// Standalone arithmetic only. No storage, network calls or benchmark observations.
(() => {
'use strict';
const $=id=>document.getElementById(id);
const form=$('receipt-math'),lines=$('ticket-lines'),answer=$('math-answer'),photo=$('local-image');
let objectUrl;
function clearAnswer(){
  answer.hidden=true;
  answer.replaceChildren();
  for(const input of form.querySelectorAll('input'))input.setCustomValidity('');
}
function refresh(){
  clearAnswer();
  Array.from(lines.children).forEach((row,i)=>{
    row.querySelector('legend').textContent='Ticket line '+(i+1);
    const remove=row.querySelector('[data-remove]');
    remove.hidden=lines.childElementCount===1;
    remove.setAttribute('aria-label','Remove line '+(i+1));
  });
}
function add(){
  const row=$('line-template').content.firstElementChild.cloneNode(true);
  row.querySelector('[data-remove]').onclick=()=>{row.remove();refresh()};
  row.querySelector('[data-unit]').onchange=event=>{
    row.querySelector('[data-rate-label]').textContent='USD per '+event.target.value;
    clearAnswer();
  };
  lines.append(row);
  refresh();
  return row;
}
function clearPhoto(){
  photo.removeAttribute('src');
  photo.hidden=$('remove-photo').hidden=true;
  if(objectUrl)URL.revokeObjectURL(objectUrl);
  objectUrl=null;
  $('local-photo').value='';
  $('photo-note').textContent='Optional · JPEG, PNG or WebP';
}
$('remove-photo').onclick=clearPhoto;
$('local-photo').onchange=event=>{
  const file=event.target.files[0];
  if(!file)return;
  clearPhoto();
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)||!file.size||file.size>30_000_000){
    $('photo-note').textContent='Choose a JPEG, PNG or WebP up to 30 MB.';
    return;
  }
  const url=objectUrl=URL.createObjectURL(file);
  photo.onload=()=>{
    if(objectUrl!==url)return;
    photo.hidden=$('remove-photo').hidden=false;
    $('photo-note').textContent='Photo ready. Confirm each number against the original.';
  };
  photo.onerror=()=>{
    if(objectUrl===url){clearPhoto();$('photo-note').textContent='Unable to open this image.'}
  };
  photo.src=url;
};
function amount(input,digits,positive=false){
  const raw=input.value.trim();
  // Accept either ungrouped digits or correctly grouped US thousands.
  const match=/^((?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]*))(?:\.([0-9]+))?$/.exec(raw);
  if(match&&(match[1]||match[2])&&(match[2]||'').length<=digits){
    const value=BigInt(match[1].replaceAll(',','')+(match[2]||'').padEnd(digits,'0'));
    if(!positive||value>0n)return value;
  }
  input.setCustomValidity('Enter '+(positive?'a positive':'a nonnegative')+' number'+(digits?' with up to '+digits+' decimal places.':' in whole units.'));
  input.reportValidity();
  return null;
}
const usd=cents=>'$'+(cents/100n).toLocaleString('en-US')+'.'+String(cents%100n).padStart(2,'0');
function show(title,detail){
  const strong=document.createElement('strong');
  strong.textContent=title;
  answer.replaceChildren(strong,detail);
  answer.hidden=false;
}
form.oninput=clearAnswer;
form.onsubmit=event=>{
  event.preventDefault();
  clearAnswer();
  let total=0n;
  for(const row of lines.children){
    const precision=row.querySelector('[data-unit]').value==='each'?0:6;
    const quantity=amount(row.querySelector('[data-qty]'),precision,true);
    if(quantity===null)return;
    const rate=amount(row.querySelector('[data-rate]'),8);
    if(rate===null)return;
    const scale=10n**BigInt(precision+8-2);
    total+=(quantity*rate+scale/2n)/scale;
  }
  const fee=$('ticket-fee').value.trim()?amount($('ticket-fee'),2):0n;
  if(fee===null)return;
  if(fee>total){show('Check the deductions','They exceed the line total of '+usd(total)+'.');return}
  const paid=amount($('ticket-paid'),2);
  if(paid===null)return;
  const expected=total-fee,difference=paid-expected;
  show(difference===0n?'The amounts match':usd(difference<0n?-difference:difference)+(difference<0n?' below':' above')+' the calculated payout',
    'Lines '+usd(total)+' − deductions '+usd(fee)+' = '+usd(expected)+'. Paid '+usd(paid)+'.');
};
form.onreset=()=>{clearPhoto();lines.replaceChildren();add()};
$('add-line').onclick=()=>add().querySelector('[data-qty]').focus();
window.addEventListener('pagehide',()=>form.reset());
add();
})();
