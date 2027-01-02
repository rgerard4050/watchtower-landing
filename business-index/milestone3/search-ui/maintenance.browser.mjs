// Run against a fresh export and the saved, public Vercel /business HTML.
// All requests are intercepted. Only GETs on the two known origins are served.
// The map uses the real county boundary and export coordinates, without remote tiles.
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {join,resolve,extname,sep} from 'node:path';
import {chromium,firefox,webkit} from 'playwright';
import worker from './listings-worker.mjs';

const root=resolve(process.argv[2]), form=readFileSync(process.argv[3],'utf8');
const site='https://directory.ocalaassetsecurity.com', start=site+'/business-index/';
const business='https://www.ocalaassetsecurity.com/business';
const json=file=>JSON.parse(readFileSync(join(root,'business-index/assets',file+'.json')));
const rows=json('search-fl'), coords=json('marion-coordinates'), sources=json('listing-sources');
const stable=rows.find(r=>r[0]==='Leprechaun Stables LLC')[1];
const service=rows.find(r=>r[0]==='Peter Built Fence, LLC')[1];
const name=id=>rows.find(r=>r[1]===id)[0];
assert(sources.sunbiz.includes(service)&&!coords[service]);
const boundary=JSON.parse(readFileSync(new URL('marion-rings.json',import.meta.url)));
const style={version:8,sources:{marion:{type:'geojson',data:{type:'Polygon',coordinates:boundary}}},
 layers:[{id:'county',type:'fill',source:'marion',paint:{'fill-color':'#f6f1e7'}}]};
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.json':'application/json','.css':'text/css','.svg':'image/svg+xml','.png':'image/png'};
const engines={chromium,firefox,webkit,edge:chromium};
const engine=process.env.BI_BROWSER||'chromium';
if(!Object.hasOwn(engines,engine))throw Error('Unsupported BI_BROWSER: '+engine);
const browser=await engines[engine].launch(engine==='edge'?{channel:'msedge',args:['--enable-unsafe-swiftshader']}:engine==='chromium'?{args:['--enable-unsafe-swiftshader']}:engine==='firefox'?{firefoxUserPrefs:{'permissions.default.geo':2}}:{});
console.log('Browser:',engine);
try{
 for(const [width,height] of [[1440,960],[390,844]]){
  const mobile=width<500;
  const context=await browser.newContext({viewport:{width,height},...(engine==='firefox'?{}:{isMobile:mobile}),hasTouch:mobile,
   serviceWorkers:'block',permissions:['geolocation'],geolocation:{latitude:29.1872,longitude:-82.1401}});
  const errors=[], writes=[], missing=[];
  await context.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());
   if(req.method()!=='GET'){writes.push(req.method());return route.abort()}
   // MapLibre workers use a browser-local blob URL; WebKit exposes it to routing.
   if(u.protocol==='blob:'&&u.origin===site)return route.continue();
   if(u.origin+u.pathname===business)return route.fulfill({contentType:mime['.html'],body:form});
   if(u.origin==='https://tiles.openfreemap.org'&&u.pathname.startsWith('/styles/'))return route.fulfill({json:style,headers:{'access-control-allow-origin':'*'}});
   if(u.origin!==site)return route.abort();
   if(u.pathname.startsWith('/api/')){
    const r=await worker.fetch(new Request(u),{});
    return route.fulfill({status:r.status,contentType:'application/json',body:await r.text()});
   }
   let file=resolve(root,'.'+u.pathname);
   if(u.pathname.endsWith('/'))file=join(file,'index.html');
   else if(!extname(file))file+='.html';
   if(!file.startsWith(root+sep)||!existsSync(file)){missing.push(u.pathname);return route.fulfill({status:404})}
   return route.fulfill({path:file,contentType:mime[extname(file)]||'application/octet-stream'});
  });
  const page=await context.newPage();
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(15000);
  await page.addInitScript(()=>{
   document.addEventListener('DOMContentLoaded',()=>{
    if(!window.maplibregl)return;
    const proto=maplibregl.Map.prototype, original=proto.on;
    proto.on=function(...args){window.realMap=this;proto.on=original;return original.apply(this,args)};
   });
  });
  const el=s=>page.locator(s), click=async s=>mobile?el(s).tap():el(s).click();
  const query=async term=>{await el('[name=q]').fill(term);await el('[name=q]').press('Enter')};
  const noOverflow=async()=>assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'horizontal overflow '+width+' '+page.url());
  await page.goto(start);
  await el('.wt-card').first().waitFor();
  await noOverflow();
  assert.match(await el('#search-status').textContent(),/^10,464 .*7,462 mapped/);
  try {
    await page.waitForFunction(()=>window.realMap?.getLayer('places')&&realMap.isSourceLoaded('public-businesses')&&realMap.queryRenderedFeatures({layers:['groups']}).length>0);
  } catch (error) {
    console.error('Map diagnostic',JSON.stringify(await page.evaluate(()=>{
      const m=window.realMap;
      return {mapLibrary:!!window.maplibregl,map:!!m,places:!!m?.getLayer('places'),source:!!m?.getSource('public-businesses'),loaded:m?.loaded(),groups:m?.getLayer('groups')?m.queryRenderedFeatures({layers:['groups']}).length:null};
    })),{errors,missing});
    throw error;
  }
  await click('#plus');
  await page.waitForFunction(()=>realMap.getZoom()>12&&!realMap.isMoving());
  await click('#home');
  await page.waitForFunction(()=>!realMap.isMoving());
  console.log(width,'PASS load, real MapLibre clusters, zoom and recenter');
  await query('Orlando');
  await el('.empty').waitFor({state:'attached'});
  await el('[name=q]').fill('Leprechaun Stab');
  await el('#suggestions button').first().waitFor();
  await el('[name=q]').press('ArrowDown');
  await el('[name=q]').press('Enter');
  const item='.wt-card[data-id="'+stable+'"]';
  await el(item).waitFor({state:'attached'});
  assert(await el(item+' .equine-badge').evaluate(b=>b.offsetHeight<32&&b.scrollWidth<=b.clientWidth),'Equine label must fit on one line');
  assert.equal(await el(item+' .category-icon').evaluate(b=>b.offsetWidth),43);
  assert.equal(new URL(page.url()).searchParams.get('q'),name(stable));
  if(mobile)await click('#sheet-toggle');
  await page.waitForFunction(id=>realMap.getZoom()>=14&&!realMap.isMoving()&&realMap.loaded()&&realMap.queryRenderedFeatures({layers:['places']}).some(f=>f.properties.id===id),stable);
  await page.evaluate(()=>document.getAnimations().filter(a=>a.playState==='running'&&a.effect.getTiming().iterations!==Infinity).reduce((p,a)=>Promise.all([p,a.finished.catch(()=>{})]),Promise.resolve()));
  const hit=await page.evaluate(id=>{
   const f=realMap.queryRenderedFeatures({layers:['places']}).find(v=>v.properties.id===id);
   const r=realMap.getContainer().getBoundingClientRect(),pt=realMap.project(f.geometry.coordinates);
   const x=r.left+pt.x,y=r.top+pt.y-14;
   return {latlon:[...f.geometry.coordinates].reverse(),x,y,badge:f.properties.badge,
    target:document.elementFromPoint(x,y)?.tagName,
    picked:realMap.queryRenderedFeatures([pt.x,pt.y-14],{layers:['places']}).map(g=>g.properties.id)};
  },stable);
  assert(hit.latlon.every((c,i)=>Math.abs(c-coords[stable][i])<0.00003));
  assert.doesNotMatch(hit.badge,/verified/i);
  assert.equal(hit.target,'CANVAS',JSON.stringify(hit));
  assert(hit.picked.includes(stable),JSON.stringify(hit));
  if(mobile)await page.touchscreen.tap(hit.x,hit.y);else await page.mouse.click(hit.x,hit.y);
  await el('#facts .actions').waitFor();
  assert.match(await el('#facts a[href*="maps/dir"]').getAttribute('href'),/6650/);
  assert.equal(await el('#detail .profile-link').getAttribute('href'),'/business-index/profiles/'+stable);
  await click('#back');
  await el('#results').waitFor();
  await query('');
  console.log(width,'PASS search, suggestions, geographic exclusion, pin location, directions and back');
  await click('.wt-near');
  await el('.user-dot').waitFor({state:'attached'});
  await el('#radius').selectOption('1');
  const dist=(await el('.wt-card b').allTextContents()).map(parseFloat);
  assert(dist.length&&dist.every((n,i)=>n<=1&&(i===0||n>=dist[i-1])));
  assert(!page.url().includes('29.1872')&&!page.url().includes('82.1401'));
  await click('#reset');
  await context.clearPermissions();
  // The native WebKit permission prompt is not answerable in this headless
  // environment. Exercise the actual watchPosition denial callback after
  // positive geolocation, and report native-prompt coverage separately.
  if(engine==='webkit'){
    await page.evaluate(()=>Object.defineProperty(navigator.geolocation,'watchPosition',{
      configurable:true,value:(_success,denied)=>{
        queueMicrotask(()=>denied({code:1,message:'User denied geolocation'}));
        return -1;
      }
    }));
    console.log(width,'WebKit denial callback emulated (native prompt not exercised)');
  }
  await click('.wt-near');
  await el('#manual-form').waitFor();
  assert.match(await el('.wt-hints').textContent(),/denied|unavailable/i);
  await el('#manual-form input').fill('6650 NW 35th St');
  await click('#manual-form button:first-of-type');
  await page.waitForFunction(()=>document.querySelector('.wt-hints').textContent.includes('Listed address'));
  assert.equal(await el(item+' b').textContent(),'0.0 mi');
  await click('#reset');
  assert.equal(await el('.wt-card b,.user-dot').count(),0);
  console.log(width,'PASS Near Me, sorted 1-mile results, denial, listed address and reset');
  await query(name(service));
  const card='.wt-card[data-id="'+service+'"]';
  await el(card).waitFor({state:'attached'});
  assert.match(await el(card).textContent(),/Source: FL Sunbiz/);
  assert.equal(await el(card+' [data-action=directions]').count(),0);
  await click(card+' a');
  await el('#facts .actions').waitFor();
  assert.doesNotMatch(await el('#facts').textContent(),/Directions|Copy address|Show on map/);
  await click('#detail .profile-link');
  await el('.profile-actions').waitFor();
  assert.equal(page.url(),start+'profiles/'+service);
  assert.equal(await el('h1').textContent(),name(service));
  assert.doesNotMatch(await el('.profile-actions').textContent(),/Directions|Copy address/);
  await noOverflow();
  const profile=page.url();
  for(const [selector,choice] of [['.profile-actions a.cta:first-child','claim'],['.profile-actions a[href*="type=correction"]','correction'],['.free-website-offer a.cta','free-website']]){
   await click(selector);
   await el('#inquiry').waitFor();
   const url=new URL(page.url());
   assert.equal(url.origin+url.pathname,business);
   assert.equal(await el('[name=plan_tier]').inputValue(),choice);
   assert.equal(await el('[name=business_name]').inputValue(),name(service));
   assert.equal(await el('#inquiry').getAttribute('action'),'/api/commercial-inquiry');
   assert.equal(await el('[name=consent]').isChecked(),false);
   await page.goto(profile);
  }
  for(const index of [0,1]){
   await page.goto(start+'free-website');
   const links=el('a.cta[href*="type=free-website"]');
   assert.equal(await links.count(),2);
   if(mobile)await links.nth(index).tap();else await links.nth(index).click();
   await el('#inquiry').waitFor();
   assert.equal(await el('[name=plan_tier]').inputValue(),'free-website');
   assert.equal(await el('[name=business_name]').inputValue(),'');
  }
  await page.goto(start+'profiles/'+stable);
  await el('.profile-actions a[href*="maps/dir"]').waitFor();
  assert.match(await el('.profile-actions a[href*="maps/dir"]').getAttribute('href'),/6650/);
  await noOverflow();
  assert.deepEqual(errors,[]);assert.deepEqual(missing,[]);assert.deepEqual(writes,[]);
  console.log(width,'PASS full profiles, service-area guard, claim, correction, three free website links, zero writes');
  await context.close();
 }
}finally{await browser.close()}
