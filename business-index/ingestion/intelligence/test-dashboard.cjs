const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
(async()=>{
 const browser=await chromium.launch();
 try{
  const page=await browser.newPage({viewport:{width:1300,height:900}});
  page.setDefaultTimeout(35000);
  const host='http://127.0.0.1:45837/';
  for(const route of ['stats','record/unknown','../private/operator.key'])assert.equal((await page.request.get(host+route)).status(),401);
  await page.goto(host);
  await page.fill('#key',fs.readFileSync(path.join(__dirname,'private/operator.key'),'utf8').trim());
  await page.click('form button');
  await page.waitForSelector('#stats');
  assert.match(await page.locator('#cards').innerText(),/8,340/);
  await page.locator('#issues button').first().click();
  await page.waitForFunction(()=>document.querySelector('#facts').textContent.includes('Original ID'));
  await page.evaluate(()=>scrollTo(0,0));
  await page.screenshot({path:path.join(__dirname,'private/dashboard.png')});
  console.log('PASS authentication, scope, field evidence and dashboard metrics');
 }finally{await browser.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1});
