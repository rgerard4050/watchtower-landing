// Low-memory alternative to regenerating the original accepted public export.
// The exact integrated disposition stage is shared with marion-preview.mjs.
import fs from 'node:fs';
import os from 'node:os';
import {resolve,join,dirname} from 'node:path';
import assert from 'node:assert/strict';
import {applyDispositionStage,projectRows,projectCoords} from './marion-dispositions.mjs';
const [baseArg,outArg]=process.argv.slice(2);
assert(baseArg&&outArg,'Provide accepted cbb0c20 artifact and isolated destination');
const base=resolve(baseArg),out=resolve(outArg);assert(base!==out&&!out.startsWith(base+'\\')&&!out.startsWith(base+'/'),'Destination must be separate from source');
assert(!fs.existsSync(join(out,'business-index/assets/listing-dispositions.json')),'Projection already started/completed; use new destination after review');
assert(os.freemem()>=1400*1024*1024,'Insufficient RAM for sequential derivation');
projectRows(fs.readFileSync(join(base,'business-index/assets/search-fl.json')));projectCoords(fs.readFileSync(join(base,'business-index/assets/marion-coordinates.json')));
fs.mkdirSync(out,{recursive:true});let count=0,retained=0,copied=0;
function copy(from,to){for(const e of fs.readdirSync(from,{withFileTypes:true})){const a=join(from,e.name),b=join(to,e.name);
 if(e.isDirectory()){fs.mkdirSync(b,{recursive:true});copy(a,b);}else if(e.isFile()){
  if(fs.existsSync(b)&&fs.statSync(b).isFile()&&fs.statSync(b).size===fs.statSync(a).size&&fs.readFileSync(a).equals(fs.readFileSync(b)))retained++;
  else{fs.copyFileSync(a,b);copied++;}
  if(++count%100===0&&os.freemem()<750*1024*1024)throw Error('RAM fell below guarded threshold; partial exact copy can resume');
 }else throw Error('Unexpected non-file '+a);}}
copy(base,out);console.log({acceptedFiles:count,retained,copied});
const normalized=b=>b.toString('utf8').replace(/\r?\n/g,'\r\n');
for(const [from,to] of [['search-ui/listings-worker.mjs','_worker.js'],['search-ui/modern-search.js','business-index/assets/modern-search.js'],['../assets/marion-actions.js','business-index/assets/marion-actions.js']])fs.writeFileSync(join(out,to),normalized(fs.readFileSync(new URL(from,import.meta.url))));
assert(os.freemem()>=750*1024*1024,'RAM fell below guarded threshold before projection');
applyDispositionStage(out);
console.log('Projection derived; run verify-marion-dispositions.mjs before acceptance.');
