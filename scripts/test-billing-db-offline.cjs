'use strict';
const fs=require('node:fs');
const path=require('node:path');
if(!process.env.WATCHTOWER_PGLITE)throw Error('Use scripts/test-billing-db.ps1 -Engine PGlite');
const {PGlite}=require(process.env.WATCHTOWER_PGLITE);
(async()=>{
  const db=new PGlite();
  try {
    for(const file of ['tests/business-billing-db.fixture.sql','docs/recovery/BILLING_ATOMIC_EVENT_CANDIDATE.sql','tests/business-billing-db.test.sql']){
      await db.exec(fs.readFileSync(path.join(__dirname,'..',file),'utf8'));
      console.log('PASS:',file);
    }
    console.log('PASS: PostgreSQL engine transaction and role checks');
  } finally {await db.close();}
})().catch(error=>{console.error(error.message,error.code,error.detail,error.where);process.exitCode=1;});