const {createRequire}=require('node:module');
const {chromium}=createRequire(require('node:path').join(process.env.OAS_REUSE_DEPENDENCIES,'package.json'))('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const artifact=path.resolve(process.argv[2]);
(async()=>{
  const browser=await chromium.launch();
  try {
    const page=await browser.newPage({viewport:{width:320,height:800}});
    page.setDefaultTimeout(5000);
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    let intake;
    await page.route('https://commercial.test/**',route=>{
      const url=new URL(route.request().url());
      if(url.pathname==='/api/commercial'){
        if(url.searchParams.get('resource')==='intake'){
          intake=route.request().postDataJSON();
          return route.fulfill({status:202,json:{reference:'mobile-test-reference'}});
        }
        return route.fulfill({status:401,json:{error:'Sign in'}});
      }
      const file=path.join(artifact,url.pathname==='/'?'index.html':url.pathname);
      return fs.existsSync(file)?route.fulfill({path:file}):route.fulfill({status:404});
    });
    await page.goto('https://commercial.test/');
    for(const name of ['Website Rescue','Verified Business Intelligence','Business Automation Repair'])
      await page.getByRole('heading',{name,exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'View Illustrative Sample'}).count(),3);
    await page.getByRole('button',{name:'View Illustrative Sample'}).first().click();
    await page.getByText('Illustrative sample',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Close sample'}).click();
    await page.getByRole('button',{name:/Request Quote.*299/}).click();
    assert.equal(await page.getByLabel('Service',{exact:true}).inputValue(),'OAS-SVC-299-BAR');
    for(const [label,value] of [['Business name','TEST ONLY'],['Contact name','Tester'],['Contact email','test@example.test'],['Requested scope','Validate this form flow.']])
      await page.getByLabel(label).fill(value);
    await page.getByRole('checkbox').check();
    await page.getByRole('button',{name:'Submit quote request'}).click();
    await page.getByText(/mobile-test-reference/).waitFor();
    assert.equal(intake.sku,'OAS-SVC-299-BAR');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.getByRole('link',{name:'Operator sign-in'}).click();
    await page.getByRole('button',{name:'Sign in',exact:true}).waitFor();
    assert.equal(await page.getByText('Fulfillment history').count(),0);
    assert.deepEqual(errors,[]);
    console.log('Chromium 320px passed packages, samples, SKU selection, mocked intake receipt and signed-out console.');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
