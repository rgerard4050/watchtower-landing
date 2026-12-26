// Run against the populated loopback review site only. Output screenshots are optional.
const {chromium}=require('playwright'),assert=require('node:assert/strict');
(async()=>{
const b=await chromium.launch({headless:true});
try{
for(const width of [1366,375]){
 const p=await b.newPage({viewport:{width,height:850},isMobile:width<500,hasTouch:width<500});
 const errors=[];p.on('pageerror',e=>errors.push(e.message));
 p.setDefaultTimeout(7000);
 const base='http://127.0.0.1:8789/business-index/';
 await p.goto(base);
 const shot=async name=>process.env.WT_BI_SCREENSHOTS && p.screenshot({path:require('node:path').join(process.env.WT_BI_SCREENSHOTS,name+width+'.png')});
 await shot('search');
 const times=[];
 await p.goto(base+'?q=Ocala+Pharmacy');
 await p.waitForSelector('#matched-businesses a');
 console.log('Ocala Pharmacy first',await p.locator('#matched-businesses a').first().innerText());
 assert.match(await p.locator('#matched-businesses a').first().innerText(),/Ocala Pharmacy/i);
 await p.goto(base);
 for(const [q,state,industry,match] of [['1000 Ocean LLC','','','1000 OCEAN LLC'],['8153384','ny','','1000 OCEAN LLC'],['AAMCO Transmissions','fl','','AAMCO Transmissions'],['ocala','fl','pharmacy',''],['','ct','Residential Remodelers',''],['wallcoverings mart','fl','','Wallcoverings Mart Tampa'],['101 west first street llc','ny','','101 WEST FIRST STREET LLC'],['noexactmatch4598798','ny','',null],['1000 ocean llc','tx','',null],['aamcoo transmissions','fl','','AAMCO Transmissions'],['tampa','','','']]){
  await p.fill('[name=q]',q);await p.selectOption('[name=state]',state);await p.fill('[name=industry]',industry);
  let t=await p.evaluate(async()=>{let start=performance.now();const status=document.querySelector('#search-status');const done=new Promise(resolve=>{const o=new MutationObserver(()=>{if(!status.textContent.startsWith('Searching')){o.disconnect();resolve(performance.now()-start)}});o.observe(status,{childList:true})});document.querySelector('#directory-search').requestSubmit();return done});
  let first=await p.locator('#matched-businesses h2').allTextContents();
  let status=await p.locator('#search-status').innerText();
  console.log(width,q,Math.round(t),status,first[0]||'-');
  assert(!status.includes('unavailable'));assert(match===null?!first.length:match?first[0]===match:first.length);
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  if(q==='1000 Ocean LLC'){
   await p.locator('#matched-businesses a').first().click();await p.waitForURL('**/profiles/us-ny-8153384');
   assert((await p.locator('body').innerText()).includes('2026-12-10'));await shot('registration');
   assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   await p.goBack();await p.waitForSelector('#matched-businesses a');
  }
  times.push(t);
 }
 console.log('median',times.sort((a,b)=>a-b)[5],errors);assert.equal(errors.length,0);await p.close();
}
}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
