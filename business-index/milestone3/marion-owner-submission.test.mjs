import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {ownerSubmission,ownerSubmissionRow,addOwnerSubmission,ownerSubmissionProfile} from './marion-owner-submission.mjs';
import {projectRows} from './marion-dispositions.mjs';
import {validate} from './search-ui/coverage.mjs';
const root=process.env.BI_ACCEPTED_ARTIFACT;if(!root)throw Error('Set BI_ACCEPTED_ARTIFACT to exact retained cbb0c20 artifact');
const source=readFileSync(join(root,'business-index/assets/search-fl.json'));
test('exact owner-authorized row preserves all original retained identities and history hash',()=>{const rows=JSON.parse(source);addOwnerSubmission(rows);rows.sort((a,b)=>a[0].localeCompare(b[0],'en'));const result=projectRows(JSON.stringify(rows));assert.equal(result.length,10465);assert.deepEqual(result.find(r=>r[1]===ownerSubmission.id),ownerSubmissionRow);assert.deepEqual(result.filter(r=>r[1]!==ownerSubmission.id),projectRows(source));assert.throws(()=>addOwnerSubmission(rows),/already exists/);rows.find(r=>r[1]===ownerSubmission.id)[2]='Other';assert.throws(()=>projectRows(JSON.stringify(rows)),/Owner-approved/);});
test('approved public fields only, city-level no pin/street or verified badge',()=>{const h=ownerSubmissionProfile();assert(h.includes(ownerSubmission.website)&&h.includes('owner-authorized submission')&&h.includes('Service area'));assert(!/href="(?:tel:|mailto:)|streetAddress|Owner verified|Founding Member/.test(h));const data=JSON.parse(h.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)[1]);assert.deepEqual(data.address,{'@type':'PostalAddress',addressLocality:'Ocala',addressRegion:'FL',addressCountry:'US'});assert.deepEqual(data.sameAs,[ownerSubmission.website]);});

test('real retained coordinates cannot acquire an owner city-only pin',()=>{const rows=JSON.parse(source);const coords=JSON.parse(readFileSync(join(root,'business-index/assets/marion-coordinates.json')));addOwnerSubmission(rows);assert.deepEqual(validate(rows,coords),coords);const p=Object.values(coords)[0];assert.throws(()=>validate(rows,{...coords,[ownerSubmission.id]:p}),/cannot receive a pin/);});
