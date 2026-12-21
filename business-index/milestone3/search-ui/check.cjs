const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path'),os=require('node:os');
const [base,phase,out]=process.argv.slice(2);
const widths=[320,390,430,768,900,1024,1280,1440,1920,683,853];
const before=phase==='before';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sentinel-zoom-'));
fs.mkdirSync(out,{recursive:true});
fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify({manifest_version:3,name:'Layout zoom test',version:'1.0',permissions:['tabs'],background:{service_worker:'zoom.js'}}));
fs.writeFileSync(path.join(dir,'zoom.js'),'chrome.runtime.onInstalled.addListener(()=>{});');
async function layout(page,label){
 const issues=await page.evaluate(()=>{
  const errors=[];
  const nodes=[...document.querySelectorAll('header .brand,nav a,#directory-search input,#directory-search button,.filterbar button,.filterbar select,#search-status')].filter(el=>el.getClientRects().length);
  if(document.documentElement.scrollWidth>innerWidth)errors.push('page overflow');
  for(const [i,a] of nodes.entries()){
   const r=a.getBoundingClientRect(),name=a.className||a.tagName;
   if(r.left<-.5||r.right>innerWidth+.5||a.scrollHeight>a.clientHeight+2&&a.clientHeight||a.scrollWidth>a.clientWidth+2&&a.clientWidth)errors.push('clip '+name);
   for(const b of nodes.slice(i+1)){
    if(a.contains(b))continue;
    const s=b.getBoundingClientRect();
    if(Math.min(r.right,s.right)-Math.max(r.left,s.left)>1&&Math.min(r.bottom,s.bottom)-Math.max(r.top,s.top)>1)errors.push(name+' overlaps '+(b.className||b.tagName));
   }
  }
  const q=document.querySelector('[name=q]'),css=getComputedStyle(q),ctx=document.createElement('canvas').getContext('2d');
  ctx.font=css.font;
  if(ctx.measureText(q.placeholder).width>q.clientWidth-parseFloat(css.paddingLeft)-parseFloat(css.paddingRight))errors.push('placeholder clipped');
  return errors;
 });
 if(issues.length)console.log(label,issues.slice(0,4));
 if(!before)assert.deepEqual(issues,[],label);
}
(async()=>{
 const browser=await chromium.launchPersistentContext('',{channel:'chromium',headless:true,args:['--enable-unsafe-swiftshader','--disable-extensions-except='+dir,'--load-extension='+dir],permissions:['geolocation'],geolocation:{latitude:29.187,longitude:-82.14}});
 try{
 const page=browser.pages()[0];
 page.setDefaultTimeout(30000);
 page.on('pageerror',e=>console.error(e.message));
 await page.goto(base);
 await page.waitForSelector('.wt-chips button');
 await page.evaluate(()=>document.fonts.ready);
 for(const width of widths){
  await page.setViewportSize({width,height:1000});
  await page.waitForTimeout(120);
  await page.screenshot({path:path.join(out,phase+'-'+width+'.png')});
  await layout(page,String(width));
 }
 if(before)return;
 const sw=browser.serviceWorkers()[0]||await browser.waitForEvent('serviceworker',{timeout:5000});
 await page.setViewportSize({width:1280,height:900});
 for(const zoom of [1.25,1.5,2,1]){
  await sw.evaluate(async z=>{const [tab]=await chrome.tabs.query({active:true});await chrome.tabs.setZoom(tab.id,z)},zoom);
  await page.waitForTimeout(350);
  const w=await page.evaluate(()=>innerWidth);
  console.log('zoom',zoom,w);
  assert(Math.abs(w-1280/zoom)<2);
  await layout(page,'zoom '+zoom);
 }
 const input=page.locator('[name=q]');
 for(const width of widths){
  await page.setViewportSize({width,height:900});
  await input.fill('Leprechaun Sta');
  await page.locator('.wt-suggest button').first().waitFor();
  await layout(page,'suggestions '+width);
  await input.press('Escape');
  await page.locator('#directory-search button[type=submit]').click();
  await page.locator('#matched-businesses a').first().waitFor();
  await layout(page,'results '+width);
  await input.fill(''); await input.press('Escape');
 }
 await page.locator('.wt-chips button').first().click();
 await page.waitForSelector('.wt-chips [aria-pressed=true]');
 await page.locator('.wt-chips button').first().click();
 await page.locator('.wt-category').selectOption({index:1});
 await page.locator('.wt-card').first().waitFor();
 await page.locator('.wt-category').selectOption({index:0});
 await page.locator('.wt-near').click();
 await page.waitForSelector('.wt-near[aria-pressed=true]');
 await page.locator('.wt-near').click();
 await input.fill('Leprechaun Stables');
 await input.press('Enter');
 await page.getByText('Leprechaun Stables LLC',{exact:true}).first().click();
 await page.getByRole('button',{name:'Copy address'}).waitFor();
 assert.match(await page.getByText('Directions',{exact:true}).getAttribute('href'),/google.com\/maps/);
 console.log('PASS',page.url());
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
