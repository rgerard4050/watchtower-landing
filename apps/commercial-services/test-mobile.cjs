const {createRequire}=require('node:module');
const {chromium}=createRequire(require('node:path').join(process.env.OAS_REUSE_DEPENDENCIES,'package.json'))('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const artifact=path.resolve(process.argv[2]);
(async()=>{
  const browser=await chromium.launch();
  try {
    const context=await browser.newContext({viewport:{width:320,height:800}});
    const page=await context.newPage();
    page.setDefaultTimeout(5000);
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    let intake;
    let verifiedSession=false;
    await context.route('https://commercial.test/**',route=>{
      const url=new URL(route.request().url());
      if(url.pathname==='/api/commercial'){
        if(url.searchParams.get('resource')==='email-identity'){
          return verifiedSession
            ? route.fulfill({status:200,json:{verified:true,role:'Watchtower Operator'}})
            : route.fulfill({status:401,json:{error:'No verified email session.'}});
        }
        if(url.searchParams.get('resource')==='email-start'){
          return route.fulfill({status:429,json:{error:'Email requests are rate-limited. Check your inbox for the latest sign-in email.'}});
        }
        if(url.searchParams.get('resource')==='email-verify'){
          assert.equal(route.request().postDataJSON().token,'123456');
          verifiedSession=true;
          return route.fulfill({status:200,json:{verified:true,role:'Watchtower Operator'}});
        }
        if(url.searchParams.get('resource')==='session'){
          const payload=route.request().postDataJSON();
          if(payload.action==='logout'){
            verifiedSession=false;
            return route.fulfill({status:200,json:{signedIn:false}});
          }
          assert.equal(payload.action,'verify_existing_operator');
          verifiedSession=true;
          return route.fulfill({status:200,json:{verified:true,role:'Watchtower Operator'}});
        }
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
    for(const name of ['Website Conversion & Technical Audit','Website Rescue','Verified Business Intelligence','Business Automation Repair'])
      await page.getByRole('heading',{name,exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'View Illustrative Sample'}).count(),4);
    await page.getByRole('button',{name:'View Illustrative Sample'}).first().click();
    await page.getByText('Illustrative sample',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Close sample'}).click();
    await page.getByRole('button',{name:/Request Quote \(\$49\)/}).click();
    assert.equal(await page.getByLabel('Service',{exact:true}).inputValue(),'OAS-SVC-049-AUD');
    for(const [label,value] of [['Business name','TEST ONLY'],['Contact name','Tester'],['Contact email','test@example.test'],['Requested scope','Validate this form flow.']])
      await page.getByLabel(label).fill(value);
    await page.getByRole('checkbox').check();
    await page.getByRole('button',{name:'Submit quote request'}).click();
    await page.getByText(/mobile-test-reference/).waitFor();
    assert.equal(intake.sku,'OAS-SVC-049-AUD');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.getByRole('link',{name:'Operator sign-in'}).click();
    await page.getByRole('button',{name:'Sign in',exact:true}).waitFor();
    assert.equal(await page.getByText('Fulfillment history').count(),0);
    await page.goto('https://commercial.test/?view=operator&verify=operator&email=retry');
    await page.getByText('This sign-in link could not be verified.',{exact:false}).waitFor();
    await page.getByLabel('Operator email',{exact:true}).fill('operator@example.test');
    await page.getByLabel('Password').fill('synthetic fixture');
    await page.getByRole('button',{name:'Verify existing account'}).click();
    await page.getByText('Verified staging identity: Watchtower Operator.').waitFor();
    // Verify persistence across reload, second browser tab, and stale ?email=retry cleanup
    await page.reload();
    await page.getByText('Verified staging identity: Watchtower Operator.').waitFor();
    assert.ok(!page.url().includes('email=retry'));
    const tab2=await context.newPage();
    await tab2.goto('https://commercial.test/?view=operator&verify=operator');
    await tab2.getByText('Verified staging identity: Watchtower Operator.').waitFor();
    await tab2.close();
    await page.getByRole('button',{name:'Sign out'}).click();
    await page.getByText('Signed out of staging identity check.').waitFor();
    // Verify secondary email fallback: rate limit + same-tab 6-digit OTP code
    await page.getByText('Email sign-in fallback').click();
    await page.getByLabel('Verified operator email',{exact:true}).fill('operator@example.test');
    const requestLink=page.getByRole('button',{name:'Email me a sign-in link'});
    await requestLink.click();
    await page.getByText('Email requests are rate-limited.',{exact:false}).waitFor();
    assert.equal(await requestLink.isEnabled(),true);
    await page.getByLabel('Operator email for code',{exact:true}).fill('operator@example.test');
    await page.getByLabel('6-digit verification code',{exact:true}).fill('123456');
    await page.getByRole('button',{name:'Complete email verification'}).click();
    await page.getByText('Verified staging identity: Watchtower Operator.').waitFor();
    assert.equal(await page.getByText('Fulfillment history').count(),0);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert.deepEqual(errors,[]);
    console.log('Chromium 320px passed packages, samples, SKU selection, mocked intake receipt, signed-out console, persistent password verification, reload, same-tab OTP verification and horizontal fit.');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
