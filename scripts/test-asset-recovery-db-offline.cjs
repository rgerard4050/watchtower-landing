const fs=require('node:fs');const path=require('node:path');
if(!process.env.WATCHTOWER_PGLITE)throw Error('Set WATCHTOWER_PGLITE to local disposable engine');
const {PGlite}=require(process.env.WATCHTOWER_PGLITE);
(async()=>{const db=new PGlite();try{
for(const file of ['tests/asset-recovery-db.fixture.sql','supabase/migrations/20261129053000_operator_asset_recovery_plans.sql','supabase/tests/operator_asset_recovery_plans_test.sql','supabase/rollbacks/20261129053000_operator_asset_recovery_plans.rollback.sql']){
await db.exec(fs.readFileSync(path.resolve(__dirname,'..',file),'utf8'));console.log('PASS:',file);
}
const {rows}=await db.query("select has_function_privilege('service_role','public.operator_read_asset_recovery_plans(uuid,uuid)','execute') as readable,has_function_privilege('service_role','public.operator_record_asset_recovery_plan(uuid,uuid,uuid,bigint,text,text,text,text,text)','execute') as writable,to_regclass('public.operator_asset_recovery_plans') is not null as retained");
if(rows[0].readable||rows[0].writable||!rows[0].retained)throw Error('Rollback privilege or retention failure');
console.log('PASS: rollback revokes commands and retains table');
}finally{await db.close()}})().catch(e=>{console.error(e.message,e.code,e.detail,e.where);process.exitCode=1});
