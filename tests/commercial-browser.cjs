'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {chromium}=require('@playwright/test');
const {PGlite}=require('@electric-sql/pglite');
const {randomUUID}=require('node:crypto');
const setup=require('./commercial-inquiry.test.cjs');
const {createHandler,retry}=require('../server/commercial-inquiry');
async function verify(){
  const dir=fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(),'sentinel-'));
  const {db,store}=await setup(dir);
  const handler=createHandler(store,randomUUID(),null);
  let posts=0;
  const server=require('node:http').createServer((req,res)=>{
    if(req.url==='/api/commercial-inquiry'){posts++;return handler(req,res)}
    res.setHeader('content-type','text/html');
    res.end(fs.readFileSync('business.html'));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch();
  const errors=[];
  let receipt,provider=randomUUID();
  try{
    for(const width of [320,1440,390]){
      const page=await browser.newPage({viewport:{width,height:820},serviceWorkers:'block'});
      page.setDefaultTimeout(8000);
      page.on('pageerror',e=>errors.push(e.message));
      page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
      page.on('response',r=>{if(r.status()>=500)errors.push(r.status())});
      await page.route('**/*',route=>{
        const url=route.request().url();
        if([origin+'/',origin+'/api/commercial-inquiry'].includes(url))return route.continue();
        return route.fulfill({contentType:url.includes('fonts')?'text/css':'application/javascript',
          body:url.includes('supabase')?'window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})}})}':''});
      });
      await page.goto(origin);
      await page.click('[data-plan=inventory]');
      assert.equal(await page.inputValue('[name=plan_tier]'),'inventory');
      assert.ok(await page.locator('[name=name]').evaluate(el=>el===document.activeElement));
      assert.ok(await page.locator('#inquiry').evaluate(el=>el.getBoundingClientRect().right<=innerWidth+1 && el.scrollWidth<=el.clientWidth+1));
      console.log(width,'focus, plan and fit passed');
      if(width!==390)continue;
      await page.fill('[name=name]','[SMOKE-TEST]');
      await page.fill('[name=business_name]','Test Workshop');
      await page.fill('[name=email]','qa@example.invalid');
      await page.fill('textarea[name=message]','[SMOKE-TEST] Inventory request');
      await page.check('[name=consent]');
      await page.waitForTimeout(2100);
      const response=page.waitForResponse(origin+'/api/commercial-inquiry');
      await page.locator('#inquiry').evaluate(form=>{form.requestSubmit();form.requestSubmit()});
      const r=await response,body=await r.json();
      console.log(r.status(),JSON.stringify(body));
      assert.equal(r.status(),202);
      receipt=body.receipt;
      await page.getByText('Inquiry received. Reference '+receipt).waitFor();
    }
    assert.deepEqual(errors,[]);
    assert.equal(posts,1);
    assert.equal(await retry(store,async job=>{
      assert.equal(job.receipt,receipt);assert.equal(job.lead.plan_tier,'inventory');assert.equal(job.lead.request_type,'featured');assert.equal(job.lead.business_name,'Test Workshop');return provider;
    }),'delivered');
    assert.equal(await retry(store,async()=>null),'empty');
  } finally {await browser.close();server.close();await db.close()}
  const reopened=new PGlite(dir);
  const {rows}=await reopened.query('select receipt,provider_id,attempts,delivered_at from sentinel_private.inquiries');
  console.log(dir,rows,'errors',errors,'posts',posts);
  await reopened.close();
  assert.equal(rows.length,1);
  assert.equal(rows[0].receipt,receipt);
  assert.equal(rows[0].provider_id,provider);
  assert.ok(rows[0].delivered_at);
}
verify().catch(error=>{console.error(error);process.exit(1)});
