const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {REVIEW_HOST,REVIEW_KEY}=process.env;
assert(/^127\.0\.0\.1:\d+$/.test(REVIEW_HOST)&&REVIEW_HOST!=='127.0.0.1:45837');
(async()=>{
 const browser=await chromium.launch();
 try{
  const p=await browser.newPage();
  const host='http://'+REVIEW_HOST;
  const api=async()=> (await p.request.get(host+'/stats',{headers:{Authorization:'Bearer '+REVIEW_KEY}})).json();
  const before=await api();
  await p.goto(host+'/#'+REVIEW_KEY);
  await p.click('#auto-run');
  await p.click('#auto-cancel');
  assert.equal((await api()).version,before.version);
  await p.click('#auto-run');
  await p.click('#auto-confirm');
  await p.getByText(/Undo in Recent corrections/).waitFor();
  const after=await api();
  const n=after.version-before.version;
  assert(n>0);
  assert.equal(after.review_pairs.length,before.review_pairs.length-n);
  assert.equal(await p.locator('#pairs tbody tr').count(),after.review_pairs.length);
  assert.equal(await p.locator('#ready tbody tr').count(),after.ready.length);
  for(const item of after.history.slice(0,n))assert(item.note.startsWith('Automatic: '+(item.action==='merge'?'merge v2':'keep separate v1')+' - '));
  for(let i=0;i<n;i++){
   await p.click('#undo');
   await p.waitForFunction(count=>document.querySelectorAll('#pairs tbody tr').length===count,after.review_pairs.length+i+1);
  }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
