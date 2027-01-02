import {test} from 'node:test';
import assert from 'node:assert/strict';
import {review} from './generate-website-hygiene-patch.mjs';

const base={id:'x',city:'Publisher-listed',listed_url:'https://shop.example/',final_url:'https://shop.example/',status_bucket:'ok',http_status:200};
const classify=fields=>review([{...base,...fields}]).candidates[0]?.reason;

test('same-domain and redirected hijack signals',()=>{
  for(const page_title of ['Unitogel','Situs Slot Online','slot gacor','judi','sbobet','bandar togel','pragmatic play','Casino']) {
    assert.equal(classify({page_title}),'suspected_hijacked_spam');
  }
  for(const host of ['lightclinic21','uniqrestoran','selroar'])
    assert.equal(classify({final_url:'https://'+host+'.example/'}),'suspected_hijacked_spam');
});

test('blocks, timeouts, normal moves and ambiguous pages stay out',()=>{
  for(const fields of [{http_status:403},{http_status:429},{error:'timeout'},{status_bucket:'blocked_403_429'}])
    assert.equal(classify({...fields,page_title:'Slot Gacor'}),undefined);
  for(const fields of [{final_url:'https://new.example/'},{final_url:'https://sedo.com.example/domain/test'},
    {page_title:'Florida Judicial Circuit'},{status_bucket:'parked_or_for_sale',page_title:'Local Plumbing Repair'},
    {http_status:404},{final_url:'https://example.com/?ref=casino'}])
    assert.equal(classify(fields),undefined);
});

test('confirmed landers and malformed legacy reports',()=>{
  for(const host of ['expireddomains.com','www.godaddy.com','sedo.com','dan.com','afternic.com'])
    assert.equal(classify({final_url:'https://'+host+'/domain/shop.example'}),'parked_or_for_sale');
  assert.equal(classify({status_bucket:'parked_or_for_sale',page_title:'Buy this domain'}),'parked_or_for_sale');
  assert.equal(classify({listed_url:'http://https://shop.example',error:'Disallowed destination'}),'malformed_url');
});

test('stable order and authoritative city, no private row fields',()=>{
  const rows=['b','a'].map(id=>({...base,id,page_title:'slot gacor',internal:'private'}));
  const cities=new Map([['a','Ocala']]);
  const result=review(rows,cities);
  assert.deepEqual(result,review(rows.reverse(),cities));
  assert.deepEqual(result.candidates.map(c=>c.city),['Ocala',null]);
  assert.ok(!JSON.stringify(result).includes('private'));
});

test('ordinary appointment slots and explicit timeout buckets are excluded',()=>{
  assert.equal(classify({page_title:'Book appointment slots now'}),undefined);
  assert.equal(classify({status_bucket:'timeout',page_title:'Casino'}),undefined);
});

test('CLI defaults to deterministic private review with no override changes',async t=>{
  const {mkdtemp,readFile,writeFile,rm}=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const {execFileSync}=await import('node:child_process');
  const {fileURLToPath}=await import('node:url');
  const dir=await mkdtemp(join(tmpdir(),'marion-review-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const input=join(dir,'report.json');
  const overrides=new URL('./marion-hygiene-overrides.json',import.meta.url);
  const prior=await readFile(overrides,'utf8');
  await writeFile(input,JSON.stringify({results:[{...base,page_title:'Situs Slot Gacor'}]}));
  const run=()=>{
    execFileSync(process.execPath,[fileURLToPath(new URL('./generate-website-hygiene-patch.mjs',import.meta.url)),
      '--input',input,'--out',dir]);
    return readFile(join(dir,'website-hygiene-candidates.json'),'utf8');
  };
  const report=await run();
  assert.equal(JSON.parse(report).counts.suspected_hijacked_spam,1);
  assert.equal(report,await run());
  assert.equal(prior,await readFile(overrides,'utf8'));
});
