import {execFileSync} from 'node:child_process';
import {randomUUID,createHash} from 'node:crypto';
import {join} from 'node:path';

import {mkdirSync,existsSync,readFileSync,writeFileSync} from 'node:fs';
import {setTimeout as pause} from 'node:timers/promises';
import assert from 'node:assert/strict';
const out=process.argv[2];
assert.equal(process.env.WT_INDEX_TRANSPORT,'protected-preview');
assert.equal(process.env.WT_COHORT_SIZE,'2');
// Accept only the reviewed runner, including its offline source checker.
for(const [name,digest] of Object.entries({
  "local-index-mission.mjs": "feaaa2137de9ec090c812e0065d6d6b9da1dd4cf695f7e55203e0e56089d7b23",
  "index-source-check.py": "29bcf0185d3ee0bb7a295b6d70de60f2c68265237b5de6b016369a6d1db49b4b"
})) {
 const input=readFileSync(join(process.env.WT_RC_SCRIPTS,name),'utf8').replaceAll('\r\n','\n');
 assert.equal(createHash('sha256').update(input).digest('hex'),digest);
}
mkdirSync(out,{recursive:true});
const lock=join(out,'cycle.json'),start=Date.now(),ids=[randomUUID(),randomUUID()];
writeFileSync(lock,JSON.stringify({start,ids,intervalSeconds:120,repeat:false}),{flag:'wx'});
for(const [i,id] of ids.entries()){
 const due=start+120000*i;
 await pause(Math.max(0,due-Date.now()));

 const result={id,due,started:new Date(),complete:false};
 try{
 if(existsSync(join(out,'STOP'))||Date.now()>due+30000)throw Error('Stopped or stale');
 const url='https://directory.ocalaassetsecurity.com/business-index/assets/search-fl.json';
 const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(12000)});
 assert.equal(res.status,200);
 const bytes=Buffer.from(await res.arrayBuffer());
 result.public={url,count:JSON.parse(bytes).length,hash:createHash('sha256').update(bytes).digest('hex'),date:res.headers.get('date')};
 execFileSync(process.execPath,[join(process.env.WT_RC_SCRIPTS,'local-index-mission.mjs'),out,id],{windowsHide:true,timeout:175000,stdio:['ignore','inherit','ignore']});
 const packet=JSON.parse(readFileSync(join(out,id+'.json')));
 assert.ok(packet.receipts.length===2&&packet.receipts.every(r=>r.status==='completed'&&r.costMicrosUSD===0&&r.usageTokens===0&&r.mission===id));
 result.profiles=packet.receipts.find(r=>r.review).review.findings.map(f=>{assert.ok(f.identity&&f.category);return f.id});
 result.complete=true;
 }catch(e){result.failure=e.code||e.name;throw e}
 finally{result.finished=new Date();writeFileSync(join(out,id+'.check'),JSON.stringify(result,null,2),{flag:'wx'})}
}
