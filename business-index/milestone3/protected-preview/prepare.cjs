const path=require('node:path');
const root=path.resolve(__dirname,'../../..');
const target=path.resolve(process.argv[2]);
const {boot}=require('../serve_catalog.cjs');
const fs=require('fs'),assert=require('assert/strict');
(async()=>{
 const svc=await boot({site:process.env.WT_BI_CANDIDATE,seed:process.env.WT_BI_CANDIDATE_SEED});
 try{
 const coverage=svc.release;
 assert.equal(coverage.profiles,3265);
 coverage.published_at=null;
 const rows=[];
 for(let page=1;rows.length<3265;page++){
 const result=(await svc.db.query("select public.wt_bi_directory_read('search',$1::jsonb) as data",[JSON.stringify({page,limit:100})])).rows[0].data;
 assert.ok(result.items.length);
 for(const row of result.items){
 const url=new URL(row.canonical_url);assert.ok(url.pathname.startsWith('/business-index/profiles/'));
 row.canonical_url='https://directory.ocalaassetsecurity.com'+url.pathname;rows.push(row);
 }
 }
 assert.equal(new Set(rows.map(x=>x.id)).size,3265);
 console.log(Object.keys(rows[0]),coverage);
 fs.mkdirSync(target);
 fs.mkdirSync(path.join(target,'api'));
 fs.mkdirSync(path.join(target,'lib'));
 for(const name of ['bi-api.cjs','bi-mcp.cjs'])fs.copyFileSync(path.join(root,'lib',name),path.join(target,'lib',name));
 fs.copyFileSync(path.join(__dirname,'snapshot.cjs'),path.join(target,'lib/snapshot.cjs'));
 fs.copyFileSync(path.join(__dirname,'bi.js'),path.join(target,'api/bi.js'));
 fs.copyFileSync(path.join(__dirname,'vercel.json'),path.join(target,'vercel.json'));
 fs.writeFileSync(path.join(target,'lib/cohort.json'),JSON.stringify({coverage,rows}));
 }finally{await svc.close()}
})()
