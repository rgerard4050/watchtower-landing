const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
 const host=process.argv[2];
 assert.match(host,/^127\.0\.0\.1:\d+$/);
 const browser=await chromium.launch();
 try{
  const page=await browser.newPage({viewport:{width:390,height:844}});
  page.setDefaultTimeout(8000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>r.request().url().startsWith('http://'+host+'/')?r.continue():r.abort());
  await page.goto('http://'+host+'/');
  await page.fill('#key','fixture-key');
  await page.click('form button');
  await page.click('#classification summary');
  await page.waitForSelector('#class-list blockquote');
  assert.equal(await page.textContent('#class-list blockquote'),'<b>fixture</b>');
  assert.equal(await page.locator('#class-list b').count(),0);
  await page.click('#class-list button:text("Approve")');
  await page.waitForFunction(()=>document.querySelector('#class-status').textContent.startsWith('0 entries'));
  await page.selectOption('#class-filter','history');
  await page.click('#class-list button:text("Undo")');
  await page.waitForFunction(()=>document.querySelector('#class-status').textContent.startsWith('2 entries'));
  assert.deepEqual(errors,[]);
 }finally{await browser.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1});
