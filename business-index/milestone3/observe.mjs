import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
const root=path.join(process.env.ROOT_B,'business-index/milestone3');
const {inspect}=await import(pathToFileURL(path.join(root,'worker.mjs')));
const source=fs.readFileSync(path.join(root,'01b-seed-targets.proposed.sql'),'utf8');
const targets=JSON.parse(source.match(/jsonb_to_recordset\('(.+)'::jsonb/)[1].replaceAll("''","'"));
const hash=x=>createHash('sha256').update(x).digest('hex');
const folder=process.argv[2];
const sites=targets.filter(t=>['www.idrhvac.com','www.palsocalaautorepair.com','ocalaheatingandair.com','www.cfeocala.com','www.ocalalandscape.com','www.stevensroofinginc.com'].includes(new URL(t.website).hostname));
if(!sites.length||sites.length>6)throw Error('Unexpected cohort');
if(process.argv.includes('--list'))console.log(sites.map(t=>[t.slug,t.registration_id]));
else{
 fs.mkdirSync(folder,{recursive:true});
 for(const t of sites){
  if(fs.existsSync(path.join(folder,'STOP')))break;
  const key=hash(t.registration_id+'|'+t.website);
  const file=path.join(folder,key+'.json');
  if(fs.existsSync(file))continue;
  const checked=new Date().toISOString();
  const {complete,evidence,requests}=await inspect(t.website);
  const facts={registration:t.registration_id,website:t.website,registrySource:t.registry_evidence,priorReview:t.reviewed_on,checked,complete,requests,evidence};
  fs.writeFileSync(file,JSON.stringify({...facts,sha256:hash(JSON.stringify(facts))},null,2),{flag:'wx'});
  console.log(t.slug,requests,evidence.robots.status,evidence.home?.status,evidence.sitemap?.status);
 }
}
