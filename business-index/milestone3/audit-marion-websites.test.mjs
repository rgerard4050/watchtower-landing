import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const cli = fileURLToPath(new URL('./audit-marion-websites.mjs',import.meta.url));
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(),'marion-audit-'));
  const hits = [];
  const server = http.createServer((req,res) => {
    hits.push(req.url);
    const redirect = location => res.writeHead(302,{location}).end();
    switch(req.url) {
      case '/ok': return res.end('<title>Fences &amp; Gates</title><a href="TEL:123">Call</a>');
      case '/plain': return res.end('<title>Plain</title>Hosted by GoDaddy<script>buy this domain</script>');
      case '/403': return res.writeHead(403).end();
      case '/429': return res.writeHead(429).end();
      case '/spam': return res.end('<title>Situs Slot Gacor</title>');
      case '/broken': return res.writeHead(404).end();
      case '/brand': return redirect(base.replace('127.0.0.1','localhost')+'/ok');
      case '/park': return res.end('<title>Sale, "Today"</title>This domain is for sale on Sedo');
      case '/godaddy': return res.end('Parked free, courtesy of GoDaddy');
      case '/dan': return res.end('<title>The domain name example.com is for sale | Dan.com</title>');
      case '/slow': return;
      case '/blocked': return redirect('http://192.168.1.1/');
      default: {
        const n = Number(req.url.slice(1));
        return redirect(n > 1 ? '/'+(n-1) : '/ok');
      }
    }
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const base = 'http://127.0.0.1:'+server.address().port;
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    await rm(dir,{recursive:true,force:true});
  });
  async function run(input, ...flags) {
    if (Array.isArray(input)) {
      const path = join(dir,'input.json');
      await writeFile(path,JSON.stringify(input));
      input = path;
    }
    const {stdout} = await promisify(execFile)(process.execPath,[cli,'--input',input,'--out',dir,...flags]);
    const report = JSON.parse(await readFile(join(dir,'website-audit-report.json'),'utf8'));
    assert.deepEqual(JSON.parse(stdout),report.summary);
    const csv = await readFile(join(dir,'website-audit-outreach.csv'),'utf8');
    return {...report,csv};
  }
  return {run,base,dir,hits};
}

test('CLI classifies sites and writes ordered, quoted non-ok outreach', async t => {
  const {run,base} = await fixture(t);
  const rows = ['ok','plain','broken','brand','park','slow',''].map((path,id) => ({
    id, name:'A, "B"', city:'Ocala', industry:'Fence', website:path && base+'/'+path
  }));
  const {summary,results,csv} = await run(rows,'--allow-localhost','--timeout-ms','500','--concurrency','2');
  assert.deepEqual(summary,{total_count:7,no_website_count:1,counts:{
    blocked_403_429:0,malformed_url:0,suspected_hijacked_spam:0,ok:2,broken_4xx_5xx:1,redirect_domain_changed:1,parked_or_for_sale:1,ssl_or_network_error:1
  }});
  assert.deepEqual(results.map(r=>r.status_bucket),['ok','ok','broken_4xx_5xx','redirect_domain_changed','parked_or_for_sale','ssl_or_network_error']);
  assert.deepEqual(results.map(r=>r.http_status),[200,200,404,200,200,null]);
  assert.deepEqual(results.map(r=>r.has_tel_link),[true,false,false,true,false,false]);
  assert.equal(results[3].final_url,base.replace('127.0.0.1','localhost')+'/ok');
  assert.equal(results[3].page_title,'Fences & Gates');
  assert.equal(results[5].error,'timeout');
  const lines = csv.split('\r\n');
  assert.equal(lines.length,6);
  assert.equal(lines[0].replaceAll('"',''),'id,name,city,industry,listed_url,status_bucket,http_status,final_url,page_title,has_tel_link,profile_url');
  for (const r of results.slice(2)) assert.ok(lines[r.id-1].includes('"'+r.status_bucket+'"'));
  assert.equal(lines[3],'"4","A, ""B""","Ocala","Fence","'+base+'/park","parked_or_for_sale","200","'+base+'/park","Sale, ""Today""","false","https://directory.ocalaassetsecurity.com/business-index/profiles/4"');
});

test('profile export uses only the business link and respects listing limit', async t => {
  const {run,dir,base,hits} = await fixture(t);
  const profiles = join(dir,'profiles');
  await mkdir(profiles);
  for (const id of ['a','b','c']) {
    const site = id === 'b' ? '' : '<a href="'+base+'/ok">Visit business website</a>';
    await writeFile(join(profiles,id+'.html'),'<link rel="canonical" href="'+base+'/'+id+'">'+
      '<article class="profile"><p class="eyebrow">Fence &amp; Gate · Ocala, FL</p><h1>A &amp; B</h1>'+
      '<div class="profile-actions">'+site+'<a href="/maps">Maps</a></div></article>');
  }
  const {results,summary,csv} = await run(profiles,'--allow-localhost','--limit','2');
  assert.equal(summary.no_website_count,1);
  assert.deepEqual(hits,['/ok']);
  const {id,name,city,industry,profile_url} = results[0];
  assert.deepEqual([id,name,city,industry,profile_url],['a','A & B','Ocala','Fence & Gate',base+'/a']);
  assert.equal(csv.trim().split('\n').length,1);
});

test('public mode blocks private addresses and non-HTTP URLs before connecting', async t => {
  const {run,base,hits} = await fixture(t);
  const {results} = await run([base,'http://localhost/','http://[::ffff:127.0.0.1]/','file:///x','ftp://localhost/','http://[::1]/'].map(website=>({website})));
  assert.ok(results.every(r=>r.status_bucket==='ssl_or_network_error' && !r.final_url));
  assert.deepEqual(hits,[]);
});

test('checks redirect targets and follows at most five hops', async t => {
  const {run,base,hits} = await fixture(t);
  const {results} = await run(['5','6','blocked'].map(path=>({website:base+'/'+path})),'--allow-localhost');
  assert.equal(results[0].status_bucket,'ok');
  assert.equal(results[1].error,'Redirect limit exceeded');
  assert.equal(results[2].error,'Disallowed destination');
  assert.equal(hits.length,13);
});

test('parking signals distinguish offers from ordinary hosting credits', async t => {
  const {run,base} = await fixture(t);
  const {results} = await run(['godaddy','dan','plain'].map(p=>({website:base+'/'+p})),'--allow-localhost');
  assert.deepEqual(results.map(r=>r.status_bucket),['parked_or_for_sale','parked_or_for_sale','ok']);
});

test('blocked responses stay out of outreach; spam and malformed remain distinct',async t=>{
  const {run,base}=await fixture(t);
  const {results,csv}=await run([base+'/403',base+'/429',base+'/spam','http://https://invalid.example'].map((website,id)=>({id,website})),'--allow-localhost');
  assert.deepEqual(results.map(r=>r.status_bucket),['blocked_403_429','blocked_403_429','suspected_hijacked_spam','malformed_url']);
  assert.doesNotMatch(csv,/blocked_403_429/);
});

test('city comes from address, never a publisher label',async()=>{
  const {inspect}=await import('./audit-marion-websites.mjs');
  const html='<p class="eyebrow">Shop \u00b7 Publisher-listed</p>';
  assert.equal(inspect(html,true).city,undefined);
  assert.equal(inspect(html+'<dl><dt>Published address</dt><dd>Example, Silver Springs, FL 34488</dd></dl>',true).city,'Silver Springs');
  assert.equal(inspect(html+'<script type="application/ld+json">{"@type":"LocalBusiness","address":{"addressLocality":"Ocala"}}</script>',true).city,'Ocala');
});
