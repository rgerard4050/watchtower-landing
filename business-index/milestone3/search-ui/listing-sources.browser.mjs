// Run against a fresh public export. The browser cannot reach external sites or submit data.
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {join,extname} from 'node:path';
import {createRequire} from 'node:module';
const {chromium,firefox,webkit}=createRequire(import.meta.url)('playwright');
const dir=join(process.argv[2],'business-index');
const data=name=>JSON.parse(readFileSync(join(dir,'assets',name+'.json'),'utf8'));
const names=new Map(data('search-fl').map(row=>[row[1],row[0]]));
const sources=data('listing-sources'),coords=data('marion-coordinates');
const site='https://directory.test/business-index/';
const engines={chromium,firefox,webkit,edge:chromium};
const engine=process.env.BI_BROWSER||'chromium';
if(!Object.hasOwn(engines,engine))throw Error('Unsupported BI_BROWSER: '+engine);
const browser=await engines[engine].launch(engine==='edge'?{channel:'msedge'}:engine==='chromium'?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}:{});
console.log('Browser:',engine);
try{
 const page=await browser.newPage();
 // Functional acceptance on software-rendered browsers is separate from latency measurement.
 page.setDefaultTimeout(20000);
 const errors=[];
 page.on('pageerror',err=>errors.push(err.message));
 let offline=false;
 await page.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(route.request().method()!=='GET'||!url.href.startsWith(site))return route.abort();
  let path=url.pathname.slice('/business-index/'.length)||'index.html';
  if(offline&&path==='assets/listing-sources.json')return route.abort();
  if(path.startsWith('profiles/'))path+='.html';
  const file=join(dir,path);
  if(!existsSync(file))return route.fulfill({status:404});
  const type={'.html':'text/html','.js':'text/javascript','.json':'application/json','.css':'text/css'};
  return route.fulfill({path:file,contentType:type[extname(path)]||'application/octet-stream'});
 });
 const mapped=Object.keys(coords).find(id=>names.get(id)==='Exxon'&&!sources.irsMatches.includes(id));
 const first=key=>sources[key].find(id=>existsSync(join(dir,'profiles',id+'.html')));
 for(const [id,label,service] of [[first('dbpr'),'FL DBPR',true],[first('sunbiz'),'FL Sunbiz',true],
   [first('irs'),'IRS 501(c)(3)',true],[first('irsMatches'),'IRS 501(c)(3)',false],[mapped,'Overture Maps',false]]){
  assert(names.has(id),'Expected a public profile for '+label);
  await page.goto(site+'?q='+encodeURIComponent(names.get(id)));
  const card=page.locator('.wt-card[data-id="'+id+'"]');
  try{await card.waitFor({state:'attached'})}catch(error){
    console.error('Source card diagnostic',JSON.stringify(await page.evaluate(()=>({
      mapLibrary:!!window.maplibregl,cards:document.querySelectorAll('.wt-card').length,
      status:document.querySelector('#search-status')?.textContent||''
    }))),{errors});
    throw error;
  }
  const body=await card.textContent();
  assert(body.includes(label),body);
  assert(!/Not yet verified|Owner verified/.test(body),body);
  if(service){
   assert(body.includes('Service area only')&&!body.includes('Overture'),body);
   assert.equal(await card.locator('[data-action=directions]').count(),0);
  }
  await card.locator('a').first().evaluate(a=>a.click());
  await page.locator('#facts .actions').waitFor({state:'attached'});
  const facts=await page.locator('#facts').textContent();
  if(service){
   assert.match(facts,/Service area/);
   assert.doesNotMatch(facts,/Directions|Copy address/);
  }else if(coords[id])assert.match(facts,/Directions/);
 }
 offline=true;
 await page.goto(site+'?q='+encodeURIComponent(names.get(first('dbpr'))));
 const entry=page.locator('.wt-card[data-id="'+first('dbpr')+'"]');
 assert.match(await entry.textContent(),/See profile for source/);
 await entry.locator('a').first().evaluate(a=>a.click());
 await page.locator('#facts .actions').waitFor({state:'attached'});
 assert.doesNotMatch(await page.locator('#facts').textContent(),/Directions|Copy address/);
 assert.deepEqual(errors,[]);
 console.log('PASS directory sources, owner separation, address actions and source outage');
}finally{await browser.close()}
