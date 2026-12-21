const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const base=process.argv[2],out=process.argv[3]||'ui-review';
(async()=>{
 const b=await chromium.launch({args:['--enable-unsafe-swiftshader']});
 try{
 const p=await b.newPage({viewport:{width:390,height:844}});
 p.setDefaultTimeout(25000);
 const apple='place-fed1bb5a-4f95-43a0-bde2-de532ab25a18';
 const shot=async n=>p.screenshot({path:out+'/'+n+'.png'});
 const loaded=()=>p.waitForFunction(()=>document.querySelector('.sentinel-photo img')?.naturalWidth>100);
 await p.goto(base+'profiles/'+apple);await loaded();
 const img=p.locator('.sentinel-photo img');
 const first=await img.getAttribute('src');
 await p.getByRole('button',{name:'Next photograph'}).click();await loaded();
 assert.notEqual(await img.getAttribute('src'),first);
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),390);
 await shot('licensed-gallery');
 await p.goto(base+'profiles/place-e5f0f6ce-1170-47a5-87dc-3fbed2f0a2ff');
 assert.match(await p.locator('.evidence').textContent(),/Published hours/);
 assert.match(await p.locator('.evidence .cta').getAttribute('href'),/marionpediatricsofocala.com/);
 await p.goto(base+'profiles/place-175820d8-6aaa-4975-afbd-de9959063007');
 assert.equal(await p.locator('.sentinel-photo').count(),0);
 await p.setViewportSize({width:1360,height:900});
 await p.goto(base+'?q=Marion%20Theatre');await loaded();
 await p.waitForTimeout(2500);await shot('licensed-search');
 await p.locator('.has-photo').first().click();
 await p.waitForSelector('#detail .sentinel-photo');await shot('licensed-detail');
 await p.locator('#back').click();
 await p.waitForSelector('#results');
 assert.equal((await p.request.get(base+'private/evidence.sqlite')).status(),404);
 console.log('PASS photo card, gallery, source links, hours, appointment, fallback, private data exclusion');
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
