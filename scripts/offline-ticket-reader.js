// Included only in the single-file offline export. One isolated worker per photo.
(() => {
'use strict';
const byId=id=>document.getElementById(id),image=byId('local-image'),read=byId('read-photo');
const status=byId('read-status'),text=byId('read-text');
const bytes=id=>Uint8Array.from(atob(byId(id).textContent),char=>char.charCodeAt(0));
let worker,url,timer,version=0;
// Show recognized numbers near the selected field. Never infer which number is a price or a weight.
const choices=document.createElement('div');
choices.className='number-choices';
let active=null,numbers=[];
function clearChoices(){
  choices.remove();choices.replaceChildren();numbers=[];active=null;
}
byId('receipt-math').addEventListener('focusin',event=>{
  if(!numbers.length||choices.contains(event.target))return;
  if(!event.target.matches('input[inputmode="decimal"]')){choices.remove();return}
  active=event.target;
  const field=active.closest('label').textContent.trim();
  const title=document.createElement('strong');
  title.textContent='Use a number from the photo for '+field.toLowerCase();
  choices.replaceChildren(title);
  for(const number of numbers){
    const button=document.createElement('button');
    button.type='button';button.className='button secondary';button.textContent=number;
    button.onclick=()=>{
      if(!active?.isConnected)return;
      active.value=number;
      active.dispatchEvent(new Event('input',{bubbles:true}));
      active.focus();choices.remove();
    };
    choices.append(button);
  }
  active.closest('.ticket-line,.ticket-totals').after(choices);
});

function stop(){
  clearTimeout(timer);
  worker?.terminate();worker=null;
  if(url)URL.revokeObjectURL(url);
  url=null;read.disabled=false;
}
function reset(){
  version++;stop();clearChoices();text.textContent=status.textContent='';
  text.hidden=read.parentElement.hidden=true;
}
image.addEventListener('load',()=>{
  reset();
  read.parentElement.hidden=false;
});
byId('remove-photo').addEventListener('click',reset);
byId('local-photo').addEventListener('change',reset);
byId('receipt-math').addEventListener('reset',reset);
read.onclick=async()=>{
  const current=++version;
  const fail=()=>{
    if(version!==current)return;
    stop();status.textContent='Could not read the photo. Try a sharper image or enter the numbers by hand.';
  };
  try{
    clearChoices();read.disabled=true;status.textContent='Reading this photo locally…';text.hidden=true;text.textContent='';
    const canvas=document.createElement('canvas');
    const scale=Math.min(1,2400/Math.max(image.naturalWidth,image.naturalHeight));
    canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(image,0,0,canvas.width,canvas.height);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    const png=new Uint8Array(await blob.arrayBuffer());
    if(version!==current)return;
    url=URL.createObjectURL(new Blob([bytes('engine')],{type:'text/javascript'}));
    worker=new Worker(url);
    worker.onerror=fail;
    worker.onmessage=({data})=>{
      if(version!==current)return;
      if(!data.text?.trim()){fail();return}
      stop();text.textContent=data.text.trim();text.hidden=false;
      const found=data.text.match(/(?<![\w.,+\-/])(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?![\w.,/\-])/g)||[];
      numbers=[...new Set(found.filter(n=>n.length<=15))].slice(0,30);
      status.textContent='Check each digit against the photo.'+(numbers.length?' Select a field below to use a number from the ticket.':'');
    };
    timer=setTimeout(fail,60000);
    const model=bytes('model');
    worker.postMessage({model,image:png},[model.buffer,png.buffer]);
  }catch{fail()}
};
})();
