const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {REVIEW_HOST,REVIEW_KEY}=process.env;
assert(/^127\.0\.0\.1:\d+$/.test(REVIEW_HOST)&&REVIEW_HOST!=='127.0.0.1:45837'&&REVIEW_KEY);
const host='http://'+REVIEW_HOST;
(async()=>{
 const browser=await chromium.launch();
 try{
  const p=await browser.newPage({viewport:{width:1280,height:900}});
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  const headers={Authorization:'Bearer '+REVIEW_KEY,Origin:host};
  const api=async path=>(await p.request.get(host+path,{headers})).json();
  const click=s=>p.locator(s).first().click();
  const text=s=>p.locator(s).first().innerText();
  assert.equal((await p.request.post(host+'/review',{data:{},headers:{Origin:host}})).status(),401);
  assert.equal((await p.request.post(host+'/review',{data:{},headers:{Authorization:'Bearer '+REVIEW_KEY}})).status(),403);
  assert.equal((await p.request.post(host+'/review',{data:{},headers:{...headers,Origin:'https://example.org'}})).status(),403);
  const stats=await api('/stats');
  await p.goto(host+'/#'+REVIEW_KEY);
  await p.waitForSelector('#stats');
  if(process.env.TEST_BULK){
   const items=stats.ready.slice(0,2);
   assert.equal(items.length,2);
   for(let i=0;i<2;i++)await p.locator('#ready input').nth(i).check();
   assert(await p.locator('#bulk').isEnabled());
   await click('#bulk');
   await p.getByText(/2 pairs kept separate/).waitFor();
   const after=await api('/stats');
   assert.equal(after.version,stats.version+2);
   assert(after.history.slice(0,2).every(r=>r.action==='separate'));
   for(const count of [1,0]){
    const response=p.waitForResponse(r=>r.url()===host+'/review');
    await click('#undo');
    const result=await (await response).json();
    assert.equal(result.review_pairs.length,stats.review_pairs.length-count);
   }
   console.log('PASS bulk selection and individual Undo');
   return;
  }
  assert.equal(await p.locator('#issues tbody tr').count(),25);
  assert.equal(await p.locator('#ready tbody tr').count(),stats.ready.length);
  assert(stats.ready.every((r,i)=>!i||r.score<stats.ready[i-1].score||
    (r.score===stats.ready[i-1].score&&r.matches<=stats.ready[i-1].matches)));
  await click('#ready button');
  await p.waitForSelector('#review');
  await p.setViewportSize({width:1100,height:620});
  await click('[data-action=merge]');
  for(const selector of ['#preview-title','#canonical','#duplicate','#confirm']){
   const rect=await p.locator(selector).boundingBox();
   assert(rect.y>=0&&rect.y+rect.height<=620);
  }
  await p.setViewportSize({width:1280,height:900});
  await click('#cancel');
  assert.equal((await api('/stats')).version,stats.version);
  const blocked=stats.ready.findIndex(p=>!p.eligible);
  if(blocked>=0){
   await p.locator('#ready input').nth(blocked).check();
   assert(await p.locator('#bulk').isDisabled());
   assert.equal((await p.request.post(host+'/review',{headers,data:{version:stats.version,
    action:'bulk_separate',items:[stats.ready[blocked]]}})).status(),409);
  }
  await click('#all');
  assert.equal(await p.locator('#issues tbody tr').count(),stats.exceptions);
  for(const option of ['branch','name','other','conflict']){
   await p.selectOption('#reason',option);
   assert(await p.locator('#issues tbody tr').count()>0);
  }
  await click('#issues td');
  await p.waitForSelector('#values');
  assert.match(await text('#facts'),/Original ID/);
  assert.match(await text('#facts'),/Overture/);
  assert(await p.locator('#facts a').count()>0);
  await p.fill('#record','no-such-record');await click('#lookup button');
  await p.getByText('No evidence is stored for this record.').waitFor();
  await click('#all');
  assert.equal(await p.locator('#pairs tbody tr').count(),stats.review_pairs.length);
  const pair=stats.review_pairs.find(r=>!r.flagged);
  const target=p.locator('#pairs tbody tr').filter({hasText:pair.a}).filter({hasText:pair.b}).first();
  const record=()=>api('/record/'+pair.b);
  const apply=async (selector,label)=>{
   const saved=p.waitForResponse(r=>r.url()===host+'/review');
   await click(selector);
   if(selector==='[data-action=merge]'){
    assert(await p.locator('#preview').isVisible());
    for(const id of [pair.a,pair.b])assert((await text('#kept')).includes(id));
    assert((await text('#canonical')).includes(pair.a));
    assert((await text('#duplicate')).includes(pair.b));
    await click('#confirm');
   }
   assert.equal((await saved).status(),200);
   await p.waitForFunction(label=>document.querySelector('#history tbody td:nth-child(2)')?.textContent===label,label);
   assert((await text('#history tbody tr')).includes(pair.b));
  };
  for(const [action,label] of [['merge','Merge'],['separate','Keep Separate'],['flag','Flag for later']]){
   await target.locator('td').nth(2).click();
   await p.waitForSelector('#review');
   assert.equal(await p.locator('#compare tbody tr').count(),8);
   assert(await p.locator('#compare .changed').count()>0);
   for(const side of ['a','b']){
    await p.getByRole('button',{name:'Evidence '+side.toUpperCase()}).click();
    await p.waitForFunction(id=>document.querySelector('#facts').textContent.includes(id),pair[side]);
   }
   await p.fill('#note','Review check '+action);
   await apply('[data-action='+action+']',label);
   assert((await text('#history tbody tr')).includes('Review check '+action));
   const saved=(await record()).reviews.find(r=>r.a===pair.a&&r.b===pair.b);
   assert.equal(saved.action,action);
   if(action==='merge'){
    assert.equal(await target.count(),0);
    const row=(await api('/stats')).history[0];
    assert(row.action==='merge'&&row.a===pair.a&&row.b===pair.b&&Date.parse(row.observed));
    assert((await text('#history tbody tr')).includes('Kept: '+pair.a));
   }
   assert.equal((await p.request.post(host+'/review',{headers,data:{action:'undo',version:stats.version,target:saved.seq}})).status(),409);
   if(action==='flag'){
    await target.getByText('Flagged').waitFor();
    await target.click();await apply('[data-action=merge]','Merge');
    await apply('#undo','Undo');await target.getByText('Flagged').waitFor();
   }
   await apply('#undo','Undo');
   await target.getByText('Pending').waitFor();
  }
  assert.deepEqual(errors,[]);
  console.log('PASS filters, evidence, all three actions, stale requests and Undo');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
