// Repeatable mobile release gate on the local candidate, with emulated slow 4G and CPU.
const {chromium}=require('playwright');
const fs=require('node:fs');
const path=require('node:path');
(async()=>{
 const browser=await chromium.launch({headless:true});
 const out=[];
 try {
  for(const width of [320,375,390]){
   const context=await browser.newContext({viewport:{width,height:780},isMobile:true,hasTouch:true,deviceScaleFactor:2});
   const page=await context.newPage();
   const client=await context.newCDPSession(page);
   await client.send('Emulation.setCPUThrottlingRate',{rate:4});
   await client.send('Network.emulateNetworkConditions',{offline:false,latency:120,downloadThroughput:1.6*1024*1024/8,uploadThroughput:750*1024/8});
   const errors=[];page.on('pageerror',e=>errors.push(e.message));
   const response=await page.goto('http://127.0.0.1:8789/business-index/',{waitUntil:'load',timeout:45000});
   const nav=await page.evaluate(()=>{const n=performance.getEntriesByType('navigation')[0];return {dclMs:Math.round(n.domContentLoadedEventEnd),loadMs:Math.round(n.loadEventEnd)}});
   const queries=[];
   for(const q of ['Ocala Pharmacy','8153384','aamcoo transmissions','noexactmatch4598798','tampa']){
    await page.fill('[name=q]',q);
    const ms=await page.evaluate(async()=>{const t=performance.now(),s=document.querySelector('#search-status');const done=new Promise(resolve=>{const o=new MutationObserver(()=>{if(!s.textContent.startsWith('Searching')){o.disconnect();resolve(performance.now()-t)}});o.observe(s,{childList:true})});document.querySelector('#directory-search').requestSubmit();return done});
    queries.push({q,ms:Math.round(ms),status:await page.locator('#search-status').innerText()});
   }
   const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);
   out.push({width,http:response.status(),nav,queries,overflow,errors});
   await context.close();
  }
 }finally{await browser.close()}
 const passed=out.every(x=>x.http===200&&!x.overflow&&!x.errors.length&&x.queries.every(q=>!q.status.includes('unavailable'))&&x.queries.find(q=>q.q==='noexactmatch4598798').ms<1500);
 const report={environment:'Chromium emulation: 4x CPU slowdown, 120ms RTT, 1.6Mbps down; localhost origin',passed,out};
 const dest=path.join(__dirname,'mobile-perf-report.json');
 fs.writeFileSync(dest,JSON.stringify(report,null,2)+'\n');
 console.log(JSON.stringify(report,null,2));
 if(!passed)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1});
