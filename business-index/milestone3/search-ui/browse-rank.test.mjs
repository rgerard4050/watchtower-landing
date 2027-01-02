import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compareListings,categories,discoveryCounts,matchesCategory} from './browse-rank.js';
const row=(name,order,extra={})=>({name,n:name.toLowerCase().replace(/[^a-z0-9]+/g,' ').trim(),id:'place-'+order,order,score:1,distance:0,featured:false,...extra});
const list=[row('"Jasmine\'s Bail Bonds"',0),row('Zeta',1),row('Alpha',2),row('Coinstar',3,{clutter:true}),row('Omega',4,{featured:true})];
const sort=(rows,options={})=>[...rows].sort((a,b)=>compareListings(a,b,{query:'',origin:null,area:null,demote:r=>Number(!!r.clutter),...options})).map(r=>r.id);
test('blank browse normalizes punctuation and demotes kiosk clutter without promotion bias',()=>assert.deepEqual(sort(list),['place-2','place-0','place-4','place-1','place-3']));
test('query and scoped map retain organic tie ordering and distance priority despite Featured badge',()=>{
 assert.deepEqual(sort(list,{query:'business'}),['place-0','place-1','place-2','place-4','place-3']);
 assert.deepEqual(sort(list,{area:true}),['place-0','place-1','place-2','place-4','place-3']);
 assert.deepEqual(sort([row('Alpha',2,{distance:5,featured:true}),row('Zeta',1,{distance:1})],{origin:[29,-82]}),['place-1','place-2']);
 assert.deepEqual(sort([row('Alpha',2,{score:1,featured:true}),row('Zeta',1,{score:12})],{query:'zeta'}),['place-1','place-2']);
});
test('category shortcuts filter the same published taxonomy used for counts',()=>{
 const sample=[
  {type:'Hvac Service'},{type:'Plumbing'},{type:'Building Contractor'},{type:'Doctors Office'},{type:'Dentist'},
  {type:'Auto Parts Store'},{type:'Horse Boarding',local:{equine:true}},{type:'Restaurant'},{type:'Charity Organization'},{type:'Real Estate Agent'}
 ];
 const counts=Object.fromEntries(discoveryCounts(sample).map(x=>[x.label,x.count]));
 assert.equal(counts.Construction,3);assert.equal(counts.Healthcare,2);assert.equal(counts.Automotive,1);assert.equal(counts.Retail,1);
 assert.equal(counts.Equine,1);assert.equal(counts.Restaurants,1);assert.equal(counts['Community organizations'],1);assert.equal(counts['Professional services'],1);
 assert.equal(matchesCategory({type:'Horse Boarding'},'Equine'),false,'equine requires published explicit tag');
 assert.equal(matchesCategory({type:'Government Service'},'Professional services'),false,'avoid generic services false positives');
 for(const [label] of categories)assert.equal(counts[label]||0,sample.filter(x=>matchesCategory(x,label)).length);
});

import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
const preserved=process.env.SENTINEL_PUBLIC_RELEASE;
test('category counts and organic browse on preserved public release',{skip:!preserved},()=>{
 const asset=name=>readFileSync(join(preserved,'business-index','assets',name+'.json'));
 const shard=asset('search-fl'),map=asset('marion-coordinates'),equine=new Set(JSON.parse(asset('equine')));
 assert.equal(createHash('sha256').update(shard).digest('hex'),'6958693656e49128f55797992bb1fe2d152012007b3d4164c85f03c11eb2a4af');
 assert.equal(createHash('sha256').update(map).digest('hex'),'dc6ae971f089fe8570ec5aef58636d730030b6fd357f7c3e070ed7bc87a468e8');
 const publicRows=JSON.parse(shard),points=JSON.parse(map);
 const rows=publicRows.map(([name,id,city,county,type],order)=>({
  name,id,city,type,order,n:name.toLowerCase().normalize('NFKD').replace(/\p{M}/gu,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim(),score:1,local:{equine:equine.has(id)}
 }));
 const ids=new Set(rows.map(r=>r.id));
 assert.equal(rows.length,10464);assert.equal(ids.size,10464);assert.equal(Object.keys(points).length,7462);
 assert.ok(Object.keys(points).every(id=>ids.has(id)));
 assert.ok(publicRows.every(r=>r[3]==='Marion County'));
 const counts=discoveryCounts(rows);
 assert.equal(counts.length,categories.length);
 for(const {label,count} of counts)assert.equal(count,rows.filter(r=>matchesCategory(r,label)).length);
 assert.deepEqual(rows.map(r=>r.id).sort(),[...rows].sort((a,b)=>compareListings(a,b,{query:'',origin:null,area:null,demote:()=>0})).map(r=>r.id).sort());
 console.log('Public discovery counts (overlapping categories, not verification):',Object.fromEntries(counts.map(x=>[x.label,x.count])));
});
