const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const [base,out]=process.argv.slice(2);
fs.mkdirSync(out,{recursive:true});
(async()=>{
 const browser=await chromium.launch({args:['--enable-unsafe-swiftshader']});
 try{
 const page=await browser.newPage({viewport:{width:1440,height:960},permissions:['geolocation'],geolocation:{latitude:29.1872,longitude:-82.1401}});
 page.setDefaultTimeout(28000);
 page.on('pageerror',e=>console.error('browser:',e.message));
 await page.addInitScript(()=>{
  document.addEventListener('DOMContentLoaded',()=>{
   const proto=maplibregl.Map.prototype,real=proto.on;
   proto.on=function(...args){
    window.realMap=this;proto.on=real;return real.apply(this,args);
   };
  });
 });
 await page.goto(base,{waitUntil:'domcontentloaded'});
 const q=page.locator('[name=q]'),click=s=>page.locator(s).click();
 await page.waitForSelector('.wt-card');
 const waitMap=()=>page.waitForFunction(()=>window.realMap?.getLayer('places')&&realMap.isSourceLoaded('public-businesses')&&!realMap.isMoving()&&realMap.queryRenderedFeatures({layers:['groups','places']}).length>0);
 await waitMap();
 const time=await page.evaluate(()=>({directory:Math.round(performance.getEntriesByName('directory-ready')[0].startTime),pins:Math.round(performance.now()),clusters:realMap.queryRenderedFeatures({layers:['groups']}).length}));
 assert(time.clusters>0);console.log(time);
 await page.waitForFunction(()=>realMap.areTilesLoaded()&&!!document.querySelector('.maplibregl-ctrl-attrib a'));
 console.log('visible tiles ready ms',Math.round(await page.evaluate(()=>performance.now())));
 await page.waitForTimeout(750);
 const snap=async name=>page.screenshot({path:out+'/'+name+'.png'});
 await snap('desktop');
 const xy=await page.evaluate(()=>{
  const rect=realMap.getContainer().getBoundingClientRect();
  const hit=realMap.queryRenderedFeatures({layers:['groups']}).map(f=>realMap.project(f.geometry.coordinates)).find(p=>p.x>140&&p.y>170&&p.x<rect.width-140&&p.y<rect.height-100);
  return [hit.x+rect.x,hit.y+rect.y,realMap.getZoom()];
 });
 await page.mouse.click(xy[0],xy[1]);await page.waitForFunction(z=>realMap.getZoom()>z,xy[2]);
 await page.waitForTimeout(700);await click('#home');await page.waitForTimeout(900);
 await page.mouse.move(950,400);await page.mouse.down();await page.mouse.move(835,465,{steps:8});await page.mouse.up();
 await click('#area');await page.waitForSelector('#scope');await click('#scope');
 await click('#collapse');await click('#collapse');
 await click('#view');assert(await page.locator('#map').isHidden());await click('#view');
 console.log('cluster, pan, area and view controls OK');
 const marker='place-175820d8-6aaa-4975-afbd-de9959063007';
 const pt=(await (await page.request.get(base+'assets/marion-coordinates.json')).json())[marker];
 await page.evaluate(()=>performance.mark('query-start'));
 await q.fill('Leprechaun Stables');await q.press('Enter');
 await page.waitForFunction(()=>realMap.getZoom()>=14&&!realMap.isMoving()&&realMap.queryRenderedFeatures({layers:['places']}).some(f=>f.properties.id==='place-175820d8-6aaa-4975-afbd-de9959063007'));
 console.log('search and animated flight ms',Math.round(await page.evaluate(()=>performance.measure('query','query-start').duration)));
 const pin=await page.evaluate(id=>{
  const f=realMap.queryRenderedFeatures({layers:['places']}).find(f=>f.properties.id===id);
  const rect=realMap.getContainer().getBoundingClientRect(),p=realMap.project(f.geometry.coordinates);
  return {point:f.geometry.coordinates,xy:[rect.x+p.x,rect.y+p.y-15],center:realMap.getCenter().toArray()};
 },marker);
 assert(Math.abs(pt[0]-pin.point[1])<0.00002&&Math.abs(pt[1]-pin.point[0])<0.00002);
 await page.locator('.wt-card').first().hover();await page.waitForSelector('.focus-dot');
 await page.mouse.click(...pin.xy);
 await page.waitForSelector('#facts .actions');
 assert.match(await page.getByText('Directions',{exact:true}).getAttribute('href'),/6650/);
 await snap('detail');await click('#back');await page.waitForSelector('#results');
 assert.deepEqual(await page.evaluate(()=>realMap.getCenter().toArray()),pin.center);
 console.log('pin, hover, details, back, coordinate check OK',pt);
 await q.fill('');await q.press('Enter');
 await click('.wt-near');await page.waitForSelector('.user-dot');
 await page.selectOption('#radius','1');
 const dist=await page.locator('.wt-card b').allTextContents();
 assert(dist.length&&dist.every((s,i)=>parseFloat(s)<=1&&(!i||parseFloat(s)>=parseFloat(dist[i-1]))));
 await click('.wt-chips button:first-child');await click('.wt-chips button:first-child');await click('#reset');
 assert.equal(await page.locator('.wt-card b,.user-dot').count(),0);
 assert.match(await page.locator('#search-status').textContent(),/^8,340/);
 await page.context().clearPermissions();await click('.wt-near');await page.waitForSelector('#manual-form');
 await page.locator('#manual-form input').fill(pt.join(', '));await click('#manual-form button:first-of-type');
 await page.waitForSelector('.user-dot');await click('#manual');
 await page.locator('#manual-form input').fill('6650 NW 35th St');
 await click('#manual-form button:first-of-type');
 await page.waitForFunction(()=>document.querySelector('.wt-hints').textContent.includes('Listed address'));
 await click('#reset');await click('#home');
 await q.fill('7 Hill Gastroenterology');await q.press('Enter');
 await page.locator('.wt-card').filter({hasText:'7 Hill Gastroenterology'}).getByText('Address only').waitFor();
 await q.fill('');await q.press('Enter');
 console.log('radius, distance order, reset, unavailable and manual location OK');
 await click('#theme');await page.waitForTimeout(3400);await waitMap();await snap('dark');await click('#theme');
 for(const w of [320,390,430,683,768,800,853,900,1024,1280,1440,1920]){
  await page.setViewportSize({width:w,height:w===320?640:844});await page.waitForTimeout(w===390?2500:180);
  if(w===390)await snap('mobile');
  const problems=await page.evaluate(()=>{
   const issues=[];
   if(document.documentElement.scrollWidth>innerWidth)issues.push('overflow');
   const nodes=[...document.querySelectorAll('header .brand,header nav a,#directory-search button,[name=q],.filterbar>*,#handle,.tools button,#collapse,#search-status')].filter(el=>el.getClientRects().length);
   for(const [i,a] of nodes.entries()){
    const r=a.getBoundingClientRect();
    if(r.left<-.5||r.right>innerWidth+.5||r.bottom>innerHeight+.5||r.top<-.5||a.scrollWidth>a.clientWidth+2&&a.clientWidth)issues.push(a.id||a.className||a.tagName);
    for(const b of nodes.slice(i+1)){
     const s=b.getBoundingClientRect();
     if(Math.min(s.right,r.right)-Math.max(s.left,r.left)>2&&Math.min(s.bottom,r.bottom)-Math.max(s.top,r.top)>2)issues.push([a.id||a.className,b.id||b.className]);
    }
   }
   return issues;
  });
  assert.deepEqual(problems,[],String(w));
 }
 await page.setViewportSize({width:390,height:844});const handle=await page.locator('#handle').boundingBox();
 await page.mouse.move(handle.x+100,handle.y+15);await page.mouse.down();await page.mouse.move(handle.x+100,handle.y-90,{steps:5});await page.mouse.up();
 assert.equal(await page.getAttribute('body','data-sheet'),'expanded');await page.waitForTimeout(450);
 await click('#handle');assert.equal(await page.getAttribute('body','data-sheet'),'collapsed');
 console.log('PASS breakpoints and sheet');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
