const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const base=process.argv[2];
(async()=>{
 const browser=await chromium.launch();
 try {
  const page=await browser.newPage({viewport:{width:390,height:850}});
  page.setDefaultTimeout(10000);
  const cities={Ocala:8262,'Silver Springs':76,Belleview:1,Summerfield:1};
  const forbidden=['Tampa','Orlando','Savannah'];
  await page.goto(base);
  const query=page.locator('[name=q]');
  const expectCount=async count=>{
   await page.waitForFunction(s=>document.querySelector('#search-status').textContent.startsWith(s),count.toLocaleString('en-US')+' Marion County');
  };
  await expectCount(8340);
  assert.equal(await page.getByText('Explore states',{exact:true}).count(),0);
  const cityLinks=page.locator('main a[href*="/locations/fl/12083/"]');
  assert.equal(await cityLinks.count(),4);
  for(const [city,count] of Object.entries(cities)){
   assert.equal(await cityLinks.filter({hasText:city}).locator('span').textContent(),count.toLocaleString('en-US'));
   await query.fill(city);
   await expectCount(count);
   await page.locator('.wt-card-location').filter({hasText:city+', FL'}).first().waitFor();
   for(const text of await page.locator('.wt-card-location').allTextContents())assert.equal(text,city+', FL · Marion County');
  }
  for(const city of forbidden){
   await query.fill(city);
   assert.equal(await page.locator('.wt-suggest button').count(),0);
   await query.press('Enter');
   await page.waitForTimeout(350);
   await expectCount(0);
   assert.equal(await page.locator('.wt-suggest button,.wt-card').count(),0);
   assert.equal(await page.locator('.wt-hints').textContent(),'');
  }
  await query.fill('');
  await expectCount(8340);
  await query.focus();
  for(const s of await page.locator('.wt-suggest button').allTextContents())assert(!forbidden.includes(s));
  await query.press('Escape'); await page.locator('.wt-category').selectOption({label:'Hair Salon'});
  await expectCount(120);
  await page.locator('#menu').click(); await page.locator('#nav-dialog').getByText('Industries').click();
  assert.equal(await page.locator('.directory-links li').count(),921);
  await page.locator('a[href$="/industries/hair-salon"]').click();
  assert.equal(await page.locator('.listings li').count(),100);
  await page.getByText('Next',{exact:true}).click();
  assert.equal(await page.locator('.listings li').count(),20);
  await page.locator('header nav').getByText('Locations').click();
  assert.equal(await page.locator('.directory-links li').count(),4);
  await page.locator('a[href$="/summerfield"]').click();
  await page.locator('.listings a').click();
  assert((await page.locator('main').textContent()).includes('Marion County'));
  for(const path of ['locations/ga','locations/ga/13051/savannah','locations/fl/12095/orlando','locations/fl/12057/tampa','assets/search-ga.json','sitemaps/directory-1.xml']){
   const response=await page.request.get(base+path);
   assert.equal(response.status(),404,path);
  }
  console.log('PASS county boundaries, city counts, suggestions, industry counts, profile navigation and retired URLs');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
