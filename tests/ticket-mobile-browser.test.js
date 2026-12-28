'use strict';
// Optional real browser acceptance, requires Playwright Chromium installed.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const date=new Date().toISOString().slice(0,10);
const pdf=Buffer.from('%PDF-1.4\n% TEST ONLY\n%%EOF\n');
test('mobile browser: 2-file shoebox, camera input, progress, mismatch acknowledgement and one-click CSV',async t=>{
  const http=require('node:http'),{chromium}=require('playwright');
  const root=path.resolve(__dirname,'..'),uploads=[],reviews=[];
  const sid1='11111111-1111-4111-8111-111111111111',sid2='22222222-2222-4222-8222-222222222222';
  const server=http.createServer(async(req,res)=>{
    if(req.url.startsWith('/api/resident')){
      let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw);
      assert.equal(body.guest,true);
      if(body.action==='export'){assert.deepEqual(body.ticket_ids,[sid1,sid2]);res.writeHead(200,{'Content-Type':'text/csv'});res.end('date,yard,material,net_wt,unit_price,total\r\nTEST ONLY\r\n');return;}
      res.setHeader('Content-Type','application/json');
      if(body.action==='guest_config'){res.end(JSON.stringify({session_active:true,sitekey:'TEST ONLY'}));return;}
      if(body.action==='review'){reviews.push(body.ticket_id);res.end(JSON.stringify({status:'needs_review',acknowledged:true}));return;}
      if(body.action==='upload'){
        uploads.push(body);assert.equal(body.documents.length,1);assert.equal(body.consent_to_process,true);
        const first=uploads.length===1;
        res.end(JSON.stringify({results:[{ticket_id:first?sid1:sid2,status:first?'verified_math_and_yard':'needs_review',ticket_date:date,ticket_total:'10.00',yard_name:'TEST ONLY YARD',reward_status:first?'pending_corroboration':'ineligible_review',reasons:[],lines:[{material_name:'Steel scrap',net_wt:'10',wt_unit:'lb',unit_price:'1',price_unit:'lb',line_total:'10',expected_line_total:first?'10':'11',issues:first?[]:['LINE_TOTAL_MISMATCH'],benchmark:{status:'building_baseline'},guidance:'Keep grades separate.'}]}]}));return;
      }
      res.writeHead(400);res.end('{}');return;
    }
    const files={'/':'ticket-scanner.html','/ticket-scanner.js':'ticket-scanner.js','/ticket-scanner.css':'ticket-scanner.css','/icon-192.png':'icon-192.png'};
    const f=files[req.url];if(!f){res.writeHead(404);res.end();return;}
    res.setHeader('Content-Type',({'html':'text/html','js':'application/javascript','css':'text/css','png':'image/png'})[f.split('.').pop()]);res.end(fs.readFileSync(path.join(root,f)));
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
  const executablePath=process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||(fs.existsSync('/usr/lib/chromium/chromium')?'/usr/bin/chromium':undefined);
  const browser=await chromium.launch({executablePath,headless:true,args:['--no-sandbox']});t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,acceptDownloads:true});
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.getByText('Ready to scan.').waitFor();
  assert.equal(await page.locator('#camera-input').getAttribute('capture'),'environment');
  assert.equal(await page.locator('#scan').isDisabled(),true);
  await page.locator('#file-input').setInputFiles([{name:'test-1.pdf',mimeType:'application/pdf',buffer:pdf},{name:'test-2.pdf',mimeType:'application/pdf',buffer:pdf}]);
  const optIn=page.locator('#anonymous-consent');
  assert.equal(await optIn.isChecked(),false);
  await page.locator('#process-consent').check();await optIn.check();
  await page.locator('#scan').click();
  await page.getByText('Batch complete').waitFor();assert.equal(uploads.length,2);
  assert(uploads.every(u=>u.anonymous_stats_consent===true&&u.publication_consent===false));
  assert.equal(await optIn.isChecked(),false);
  assert.equal(await page.locator('.receipt').count(),2);assert.equal(await page.locator('#progress').getAttribute('value'),'2');
  await page.getByRole('button',{name:'Acknowledge flagged arithmetic / review'}).click();
  await page.getByText('Acknowledged — still held for review').waitFor();assert.deepEqual(reviews,[sid2]);
  const waiting=page.waitForEvent('download');await page.getByRole('button',{name:'Export Tax CSV'}).click();
  const download=await waiting;assert.equal(download.suggestedFilename(),'watchtower-ticket-bookkeeping.csv');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
});
