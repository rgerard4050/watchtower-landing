'use strict';
// Local review-only export. Never writes to the database or network.
const fs=require('node:fs');
const {loadFacilityCrosswalk}=require('../server/facility-crosswalk');
const [exportFile,sourceReference,approvalsFile]=process.argv.slice(2);
if(!exportFile||!sourceReference){console.error('Usage: node scripts/prepare-ticket-facilities.js <public-export.json> <source-reference> [approved-links.json]');process.exit(2);}
try{
  if(fs.statSync(exportFile).size>100_000_000||(approvalsFile&&fs.statSync(approvalsFile).size>5_000_000))throw Error('Export exceeds local review bounds.');
  const records=JSON.parse(fs.readFileSync(exportFile,'utf8'));
  const approvals=approvalsFile?JSON.parse(fs.readFileSync(approvalsFile,'utf8')):[];
  process.stdout.write(JSON.stringify(loadFacilityCrosswalk(records,{approvals,sourceReference}),null,2)+'\n');
}catch(e){console.error('Facility export rejected: '+e.message);process.exitCode=1;}
