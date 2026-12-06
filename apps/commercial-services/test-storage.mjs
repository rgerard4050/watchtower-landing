import assert from 'node:assert/strict';
import {readFile, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {test} from 'node:test';

const {PGlite}=await import(pathToFileURL(process.env.OAS_PGLITE_MODULE));
const sql=await readFile(new URL('../../supabase/migrations/20261206055609_commercial_services_order_ledger.sql',import.meta.url),'utf8');
test('real Postgres applies the migration, restricts roles and retains order history after reopen',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'oas-order-test-'));
  let db=new PGlite(dir);
  const id='10000000-0000-4000-8000-000000000001';
  try {
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create table auth.users(id uuid primary key);');
    await db.exec(sql);
    for (const role of ['anon','authenticated']) {
      const {rows:[grant]}=await db.query("select has_table_privilege($1,'public.oas_service_orders','SELECT') as can_read, has_table_privilege($1,'public.oas_service_staff','SELECT') as can_read_staff",[role]);
      assert.deepEqual(grant,{can_read:false,can_read_staff:false});
    }
    await db.exec('set role service_role');
    await db.query("insert into public.oas_service_orders (id,sku,intake) values ($1,'OAS-SVC-099-WBR',$2)",[id,JSON.stringify({name:'Synthetic test'})]);
    await db.query("update public.oas_service_orders set state='quoted',version=1,quote=$2,history=$3 where id=$1 and version=0",[id,JSON.stringify({amount_cents:9900}),JSON.stringify([{state:'quoted'}])]);
    const stale=await db.query("update public.oas_service_orders set state='paid' where id=$1 and version=0 returning id",[id]);
    assert.equal(stale.rows.length,0);
    await assert.rejects(db.query('delete from public.oas_service_orders where id=$1',[id]),/permission denied/);
    await db.close();
    db=new PGlite(dir);
    const {rows:[saved]}=await db.query('select state, version, quote, history from public.oas_service_orders where id=$1',[id]);
    assert.deepEqual(saved,{state:'quoted',version:1,quote:{amount_cents:9900},history:[{state:'quoted'}]});
  } finally {
    await db.close();
    // This directory was created exclusively by this test under the OS temp directory.
    await rm(dir,{recursive:true,force:true});
  }
});
