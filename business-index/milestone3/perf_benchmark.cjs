// Read-only loopback performance benchmark. No production traffic.
const { chromium } = require('playwright');
const fs = require('node:fs');
(async () => {
 const browser = await chromium.launch({headless:true});
 const results = [];
 try {
  for (const width of [375, 1366]) {
   const page = await browser.newPage({viewport:{width,height:850}});
   const errors=[]; page.on('pageerror', e=>errors.push(e.message));
   const started=Date.now();
   const response=await page.goto('http://127.0.0.1:8789/business-index/',{waitUntil:'load'});
   await page.waitForSelector('#directory-search');
   const navigation=await page.evaluate(()=>{const n=performance.getEntriesByType('navigation')[0];return {domContentLoadedMs:Math.round(n.domContentLoadedEventEnd),loadMs:Math.round(n.loadEventEnd),transferBytes:n.transferSize,encodedBodyBytes:n.encodedBodySize}});
   const samples=[];
   for(const query of ['Ocala Pharmacy','8153384','aamcoo transmissions','noexactmatch4598798','tampa']){
    await page.fill('[name=q]',query);
    const duration=await page.evaluate(async()=>{const t=performance.now(),status=document.querySelector('#search-status');const done=new Promise(resolve=>{const obs=new MutationObserver(()=>{if(!status.textContent.startsWith('Searching')){obs.disconnect();resolve(performance.now()-t)}});obs.observe(status,{childList:true})});document.querySelector('#directory-search').requestSubmit();return done});
    samples.push({query,ms:Math.round(duration*10)/10});
   }
   const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);
   results.push({width,httpStatus:response.status(),elapsedWallMs:Date.now()-started,navigation,samples,overflow,pageErrors:errors});
   await page.close();
  }
 } finally {await browser.close()}
 const report={timestamp:new Date().toISOString(),environment:'localhost loopback, no throttling',results};
 console.log(JSON.stringify(report,null,2));
 if(results.some(x=>x.httpStatus!==200||x.overflow||x.pageErrors.length))process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1});
