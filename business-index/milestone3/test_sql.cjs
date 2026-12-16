const { PGlite } = require(process.env.WT_PGLITE_PATH || "@electric-sql/pglite");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const path = require("node:path");

async function test() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema business_index;
    create table business_index.businesses(id bigserial primary key,slug text unique,publication_state text);
    create table business_index.sources(id bigserial primary key,business_id bigint references business_index.businesses,
      url text, source_type text,reuse_status text,retrieved_at timestamptz,unique(business_id,url));
    create table business_index.observations(business_id bigint,source_id bigint,field text,evidence_status text,value jsonb);
  `);
  const snapshot = JSON.parse(fs.readFileSync(
    process.env.WT_BI_PROFILE_FIXTURE || path.join(__dirname, "../website-profiles.json"), "utf8"
  ));
  const profiles = Array.isArray(snapshot) ? snapshot : snapshot.profiles;
  for (const profile of profiles.filter(p=>p.association)) {
    const {rows:[b]}=await db.query("insert into business_index.businesses(slug,publication_state) values($1,'draft') returning id",[profile.slug]);
    const {rows:[s]}=await db.query("insert into business_index.sources(business_id,url) values($1,$2) returning id",[b.id,profile.registry_url]);
    await db.query("insert into business_index.observations values($1,$2,'fl_registration','verified',$3)",[b.id,s.id,{registration_id:profile.registration_id}]);
  }
  for (const file of ["01-private-operations.sql","01b-seed-targets.proposed.sql","01b-seed-targets.proposed.sql"])
    await db.exec(fs.readFileSync(path.join(__dirname,file),"utf8"));
  assert.equal((await db.query("select count(*)::int n from business_index.website_targets")).rows[0].n,6);
  assert.deepEqual((await db.query("select has_function_privilege('anon','public.wt_bi_claim_website_check()','EXECUTE') a,has_table_privilege('authenticated','business_index.website_runs','SELECT') b")).rows[0],{a:false,b:false});
  async function claim() {
    const {rows:[job]}=await db.query("select * from public.wt_bi_claim_website_check()");
    return job;
  }
  async function finish(id,complete,fingerprint) {
    return (await db.query("select public.wt_bi_finish_website_check($1,$2,$3,$4,1,200) outcome",
      [id,complete,fingerprint.repeat(64),{test:true}])).rows[0].outcome;
  }
  const first=await claim();
  assert.ok(first.lease_id);
  assert.equal(await claim(),undefined);
  assert.equal(await finish(first.lease_id,true,"a"),"baseline");
  assert.equal(await finish(first.lease_id,true,"a"),"baseline");
  async function reschedule() {
    await db.query("update business_index.website_runs set started_at=started_at-interval '31 minutes'");
    await db.query("update business_index.website_targets set next_due=case when url=$1 then now() else now()+interval '14 days' end",[first.website]);
    return claim();
  }
  assert.equal(await finish((await reschedule()).lease_id,false,"b"),"incomplete");
  assert.equal(await finish((await reschedule()).lease_id,true,"a"),"unchanged");
  assert.equal(await finish((await reschedule()).lease_id,true,"c"),"changed");
  const {rows:[count]}=await db.query("select count(*)::int n from business_index.website_runs");
  assert.equal(count.n,4);
  await db.close();
  console.log("Local PostgreSQL (PGlite) passed: schema, seed replay, privileges, lease exclusion, idempotent completion, incomplete/unchanged/changed.");
}
test().catch(err=>{ console.error(err); process.exitCode=1; });
