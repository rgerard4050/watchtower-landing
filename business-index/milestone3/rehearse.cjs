const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {boot}=require(process.env.ROOT_B+'/business-index/milestone3/serve_catalog.cjs');
const dir=process.argv[2], summary=JSON.parse(fs.readFileSync(path.join(dir,'summary.json')));
(async()=>{
const ctx=await boot({site:process.env.WT_BI_CANDIDATE,seed:process.env.WT_BI_CANDIDATE_SEED});
try{
 const {db}=ctx;
 const read=async(op,p={})=>(await db.query('select public.wt_bi_directory_read($1,$2::jsonb) as result',[op,JSON.stringify(p)])).rows[0].result;
 const before=await read('coverage');
 assert.equal(before.profiles,3265);
 await db.exec('RESET ROLE');
 const sql=fs.readFileSync(path.join(dir,'inactive.sql'),'utf8');
 await db.exec(sql);await db.exec(sql);
 assert.deepEqual(await read('coverage'),before);
 assert.equal((await read('search',{state:summary.state})).total,0);
 await db.exec('BEGIN; UPDATE business_index.directory_releases SET active=false WHERE active');
 await db.query('UPDATE business_index.directory_releases SET active=true,published_at=now() WHERE release_id=$1',[summary.release_id]);
 const simulated=await read('coverage');
 assert.equal(simulated.profiles,before.profiles+summary.added);
 const regional=await read('search',{state:summary.state});
 assert.equal(regional.total,summary.added);
 const stable=(await db.query("select count(*)::int as n from business_index.directory_release_profiles a join business_index.directory_release_profiles b using (business_id) where a.release_id=$1 and b.release_id=$2 and (a.document - 'canonical_url')=(b.document - 'canonical_url')",[before.release_id,summary.release_id])).rows[0].n;
 assert.equal(stable,before.profiles);
 await db.exec('ROLLBACK');
 assert.deepEqual(await read('coverage'),before);
 console.log(JSON.stringify({original:before.profiles,unchanged:stable,inactiveReplay:true,simulated:simulated.profiles,regional:regional.total,rollback:true}));
}finally{await ctx.close()}
})()
