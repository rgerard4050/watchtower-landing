const assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),{pathToFileURL}=require('url');
const {chromium}=require(process.env.PW);
const [customer,desk,out]=process.argv.slice(2);
(async()=>{
 const browser=await chromium.launch({headless:true});
 try{
 const pg=await browser.newPage({viewport:{width:1280,height:960}});
 pg.setDefaultTimeout(6000);
 const errors=[],network=[];
 pg.on('pageerror',e=>errors.push(e.message));
 await pg.route(/^https?:/,r=>{network.push(r.request().url());return r.abort()});
 const open=async file=>pg.goto(pathToFileURL(path.resolve(file)).href);
 const save=async id=>{const [f]=await Promise.all([pg.waitForEvent('download'),pg.click('#'+id)]);return fs.readFileSync(await f.path())};
 await open(customer);
 for(const width of [1280,390,320]){
 await pg.setViewportSize({width,height:970});
 assert.equal(await pg.evaluate(()=>document.documentElement.scrollWidth),width);
 if(width!==320)await pg.screenshot({fullPage:true,path:path.join(out,'Audit-'+width+'.png')});
 }
 for(const [k,v] of Object.entries({business:'Example Test',target:'https://user:password@example.test/',name:'Example',email:'test@example.test',notes:'Inspect mobile contact path.'}))await pg.fill('[name='+k+']',v);
 await pg.check('[name=confirm]');await pg.click('#form button');
 assert.match(await pg.innerText('#status'),/public website/);
 await pg.fill('[name=target]','example.test');await pg.click('#form button');
 const draft=await pg.inputValue('#draft');assert.ok(draft.includes('https://example.test/'));
 const href=new URL(await pg.getAttribute('#send','href'));
 assert.equal(href.protocol,'mailto:');assert.equal(href.pathname,'contact.watchtowerer@gmail.com');assert.equal(href.searchParams.get('body'),draft);
 assert.equal((await save('save')).toString(),draft);
 await open(desk);
 await pg.locator('summary').first().click();
 for(const [k,v] of Object.entries({business:'Test',target:'shop.example.test',contact:'Owner',email:'test@example.test',goal:'Call'}))await pg.fill('#assist [name='+k+']',v);
 await pg.check('#assist [type=checkbox]');await pg.click('#assist button');
 assert.match(await pg.inputValue('#request'),/shop.example.test/);
 await pg.fill('#request',draft);await pg.click('#load');
 await pg.waitForSelector('#desk:visible');
 assert.equal(await pg.evaluate(()=>document.documentElement.scrollWidth),320);
 const advance=async text=>{await pg.fill('#detail',text);await pg.click('#commit')};
 await advance('Desktop and mobile contact path, by Friday 12pm ET.');
 assert.match(await pg.innerText('#message'),/Reply with your written approval/);
 await advance('Test consent 001');await advance('INV-123');
 await pg.fill('#invoice','INV-123');await pg.fill('#amount','4.90');await pg.check('#settled');
 await advance('PAY-123');assert.match(await pg.innerText('#status'),/Match the invoice/);
 await pg.fill('#amount','49');await advance('PAY-123');
 assert.match(await pg.innerText('#state'),/PAID/);
 const pass=require('crypto').randomUUID();await pg.fill('#password',pass);
 const data=await save('save');assert.equal(data.includes('Example Test'),false);
 await pg.reload();await pg.setInputFiles('#restore',{name:'test.wtcase',mimeType:'application/octet-stream',buffer:data});
 await pg.fill('#unlock','incorrect test');await pg.click('#resume');await pg.getByText(/Cannot open this case/).waitFor();
 await pg.fill('#unlock',pass);await pg.click('#resume');await pg.waitForSelector('#desk:visible');assert.match(await pg.innerText('#state'),/PAID/);
 await advance('Started test work');
 for(const k of ['observed','technical','fixes','limits'])await pg.fill('#'+k,'Synthetic '+k);
 await pg.check('#verified');await advance('Internal note only');
 const print=await pg.innerText('#message');assert.ok(print.includes('Synthetic observed'));assert.doesNotMatch(print,/Internal note|PAY-123|Test consent/);
 await pg.emulateMedia({media:'print'});assert.equal(await pg.locator('#desk').isVisible(),false);assert.ok(await pg.locator('#print').isVisible());
 await pg.emulateMedia({media:'screen'});await advance('Test delivery note');assert.match(await pg.innerText('#state'),/DELIVERED/);
 assert.deepEqual(errors,[]);assert.deepEqual(network,[]);
 console.log('PASS 320/390/1280, customer validation, email and text, quote, approval, invoice, amount mismatch rejected, encrypted save, wrong password rejected, restore, work, report privacy, delivery, zero network');
 }finally{await browser.close()}
})().catch(e=>{console.error(e.message.slice(0,220),e.stack.split('\n').filter(x=>x.includes('.cjs:')).slice(-1));process.exitCode=1})
