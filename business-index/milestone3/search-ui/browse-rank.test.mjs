import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compareListings} from './browse-rank.js';
const row=(name,order,extra={})=>({name,n:name.toLowerCase().replace(/[^a-z0-9]+/g,' ').trim(),id:'place-'+order,order,score:1,distance:0,featured:false,...extra});
const list=[row('"Jasmine\'s Bail Bonds"',0),row('Zeta',1),row('Alpha',2),row('Coinstar',3,{clutter:true}),row('Omega',4,{featured:true})];
const sort=(rows,options={})=>[...rows].sort((a,b)=>compareListings(a,b,{query:'',origin:null,area:null,demote:r=>Number(!!r.clutter),...options})).map(r=>r.id);
test('blank browse normalizes punctuation while preserving feature and kiosk priorities',()=>assert.deepEqual(sort(list),['place-4','place-2','place-0','place-1','place-3']));
test('query and scoped map retain earlier ordering and distance priority',()=>{
 assert.deepEqual(sort(list,{query:'business'}),['place-4','place-0','place-1','place-2','place-3']);
 assert.deepEqual(sort(list,{area:true}),['place-4','place-0','place-1','place-2','place-3']);
 assert.deepEqual(sort([row('Alpha',2,{distance:5}),row('Zeta',1,{distance:1})],{origin:[29,-82]}),['place-1','place-2']);
 assert.deepEqual(sort([row('Alpha',2,{score:1}),row('Zeta',1,{score:12})],{query:'zeta'}),['place-1','place-2']);
});
