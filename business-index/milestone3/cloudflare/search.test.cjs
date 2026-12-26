// Integration suite against the approved Pages export, with no external HTTP access.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const {DatabaseSync} = require('node:sqlite');
const {emulator,serve} = require('./search_local.cjs');
const {serveFiles} = require('../serve_catalog.cjs');
const {chromium} = require('playwright');

const root = process.env.WT_BI_OUT;
const snapshot = path.join(root,'approved-downloads.json');
const site = path.join(root,'pages-upload/business-index');
const input = process.env.WT_SEARCH;
const digest = data => createHash('sha256').update(data).digest('hex');
const manifest = JSON.parse(fs.readFileSync(path.join(root,'production-manifest.json')));
const raw = fs.readFileSync(snapshot);
assert.equal(digest(raw),manifest.approved_snapshot_sha256);
const records = JSON.parse(raw).rows;
const approved = new Map(records.map(r=>[r.id,r]));
const statements = fs.readFileSync(path.join(input,'search.sql'),'utf8');
test('independent reimport reproduces SQL and SQLite bytes',()=>{
  execFileSync(process.env.WT_PYTHON || 'python',['-B','-c',`
from search_import import build
from pathlib import Path
import sys,tempfile
with tempfile.TemporaryDirectory() as tmp:
    target=Path(tmp)/'replay'
    build(Path(sys.argv[1]),target)
    for name in ['search.sql','search.sqlite']:
        assert (target/name).read_bytes()==(Path(sys.argv[2])/name).read_bytes()
`,snapshot,input],{cwd:__dirname});
  assert.equal(digest(statements),'14f9756bffea15141dfd2559fd38e727c8df2c7f9bd177321ba5b8f117294103');
});
const queries = {
  exact:{q:'Boulon Brasserie and Bakery'}, prefix:{q:'Boulon Bras'},
  city:{city:'Ocala'}, county:{county:'Marion County'}, industry:{industry:'pharmacy'},
  combined:{city:'Ocala',county:'Marion',state:'fl',industry:'pharm',website:'yes'},
  missing:{q:'zzznosuchlisting777'}, broad:{state:'FL'}, punctuation:{q:'211 Restaurant & Lounge'},
  noWebsite:{website:'no'}, location:{q:'Ocala Pharmacy'}, zip:{q:'34471'},
  freeTextCity:{q:'Ocala'}, suggestion:{q:'oc',limit:5,suggest:1},
};
const url = params => 'http://localhost/api/search?' + new URLSearchParams(params);
const percentile = (series,p) => series.slice().sort((a,b)=>a-b)[Math.ceil(series.length*p)-1];
const p95 = series => percentile(series,.95);
const p50 = series => percentile(series,.50);

test('pinned source rejects substituted Tampa, registration and modified records',()=>{
  const result = execFileSync(process.env.WT_PYTHON || 'python',['-B','-c',String.raw`
from search_import import projection
from pathlib import Path
import json,sys,tempfile
source = Path(sys.argv[1])
data = json.loads(source.read_bytes())
assert len(list(projection(source))) == 3265
with tempfile.TemporaryDirectory() as tmp:
    f = Path(tmp)/'tampered.json'
    for extra in (dict(slug='us-ny-8153384'),dict(slug='place-c0aecbc3-ecfa-49b4-ab1e-95b246bdf21f'),dict(private_note='forbidden')):
        f.write_text(json.dumps({**data,'rows':[{**data['rows'][0],**extra},*data['rows'][1:]]}))
        try: list(projection(f))
        except ValueError: continue
        raise AssertionError("modified release accepted")
`,snapshot],{cwd:__dirname});
  assert.equal(result.length,0);
});

test('local D1 candidate',{timeout:180000},async t=>{
  const {plan} = await import('./search.mjs');
  let writes=0;
  const mf = await emulator(input,meta=>{writes+=meta.rows_written});
  console.log('local D1 import rows written',writes);
  t.after(()=>mf.dispose());
  const d1 = await mf.getD1Database('SEARCH');
  const send = params => mf.dispatchFetch(url(params));
  const get = async params=>{
    const r=await send(params);
    assert.equal(r.status,200);
    return r.json();
  };
  await t.test('every imported field and canonical URL matches the published records',async()=>{
    const {results} = await d1.prepare('SELECT id,name,slug,city,county,state,industry,address,postal,latitude,longitude,has_website FROM places').all();
    assert.equal(results.length,3265);
    assert.equal(new Set(results.map(r=>r.id)).size,3265);
    const index = fs.readFileSync(path.join(site,'sitemaps/directory-1.xml'),'utf8');
    const locations = new Set(Array.from(index.matchAll(/<loc>(.*?)<\/loc>/g),m=>m[1]));
    for(const item of results){
      const r=approved.get(item.id);
      assert.ok(r && locations.has(r.canonical_url));
      assert.equal(r.canonical_url,'https://directory.ocalaassetsecurity.com/business-index/profiles/'+item.slug);
      for(const field of ['name','slug','city','county','industry','address']) assert.equal(item[field],r[field]);
      assert.equal(item.state,r.state_code);
      assert.equal(item.postal,r.postal_code);
      assert.equal(item.has_website,Number(!!r.website));
      for(const field of ['latitude','longitude'])assert.ok(Math.abs(item[field]-r[field])<1e-10);
    }
  });
  await t.test('invalid, repeated, hostile and unbounded requests are rejected',async()=>{
    for(const query of ['','q=%00','page=0&q=a','q=a&limit=37','q=a&page=101','q=a&q=b','q=***',
      'state=123','website=true','order=name','q=%FF','q='+'x'.repeat(101),'city=%0a','q=%22*%22',
      'suggest=1&q=oc&limit=6','suggest=1&q=a&limit=5','suggest=0&q=oc']){
      assert.equal((await mf.dispatchFetch('http://localhost/api/search?'+query)).status,400,query);
    }
    assert.equal((await mf.dispatchFetch(url({q:'a'}),{method:'POST'})).status,405);
    assert.equal((await mf.dispatchFetch('http://localhost/api/other')).status,404);
    assert.deepEqual((await get({q:"zz' OR 1=1 --"})).items,[]);
  });
  await t.test('relevance, filters, empty, stable nonoverlapping pages',async()=>{
    for(const k of ['exact','prefix'])assert.equal((await get(queries[k])).items[0].name,'Boulon Brasserie and Bakery');
    assert.equal((await get(queries.punctuation)).items[0].name,'211 Restaurant & Lounge');
    assert.deepEqual((await get(queries.missing)).items,[]);
    assert.equal((await get(queries.combined)).items.length,6);
    for(const k of ['city','county','industry','combined','broad','noWebsite']){
      const q=queries[k],r=await get(q);
      assert(r.items.length>0 && r.items.length<=36);
      for(const item of r.items){
        if(q.city)assert.equal(item.city,q.city);
        if(q.state)assert.equal(item.state,q.state.toUpperCase());
        if(q.county)assert.equal(item.county,'Marion County');
        if(q.industry)assert.match(item.industry,/pharm/i);
        if(q.website)assert.equal(item.has_website,Number(q.website==='yes'));
      }
    }
    const first=await get(queries.broad),second=await get({state:'FL',page:2});
    assert(first.hasMore && second.hasMore);
    assert.equal(new Set([...first.items,...second.items].map(r=>r.slug)).size,72);
    assert.deepEqual(second,await get({state:'FL',page:2}));
  });
  await t.test('database failure returns a sanitized 503',async()=>{
    const worker = (await import('./search.mjs')).default;
    const response = await worker.fetch(new Request(url(queries.zip)),{
      SEARCH:{prepare(){throw Error('private database detail')}}
    });
    assert.equal(response.status,503);
    assert.deepEqual(await response.json(),{error:'Directory search unavailable'});
  });
  await t.test('geographic lookups match the complete ranked FTS sequence, including later pages',async()=>{
    const db = new DatabaseSync(path.join(input,'search.sqlite'),{readOnly:true});
    try {
      const keys = db.prepare('SELECT DISTINCT token FROM geo_hits').all().map(r=>r.token);
      assert(keys.includes('ocala') && keys.includes('34471'));
      for(const q of [...keys,'boulon','pharmacy','zzzzmissing']){
        const original=plan(new URLSearchParams({q}),false);
        const all=db.prepare(original.sql).all(...original.args.slice(0,-2),-1,0);
        for(let offset=0;offset<=all.length+36;offset+=36){
          const params={q,page:1+offset/36};
          const {sql,args}=plan(new URLSearchParams(params));
          assert.deepEqual(db.prepare(sql).all(...args),all.slice(offset,offset+37),q+' at '+offset);
        }
      }
      for(const q of ['Ocala','34471']){
        for(const page of [1,2,8,50]){
          const params = new URLSearchParams({q,page,limit:17});
          const regular=plan(params,false);
          const reference=await d1.prepare(regular.sql).bind(...regular.args).all();
          const data=await get({q,page,limit:17});
          assert.deepEqual(data.items,reference.results.slice(0,17));
          assert.equal(data.hasMore,reference.results.length>17);
        }
      }
    }finally{db.close()}
  });
  await t.test('indexed plans, real workerd response time and reads',async()=>{
    const db = new DatabaseSync(path.join(input,'search.sqlite'),{readOnly:true});
    const totals=[];
    try{
      for(const [name,q] of Object.entries(queries)){
        const {sql,args}=plan(new URLSearchParams(q));
        const explain=db.prepare('EXPLAIN QUERY PLAN '+sql).all(...args).map(r=>r.detail).join(';');
        assert(!/SCAN p\b/.test(explain),explain);
        assert(/VIRTUAL TABLE INDEX|SEARCH p USING/.test(explain),explain);
        const {meta}=await d1.prepare(sql).bind(...args).all();
        if(['zip','freeTextCity'].includes(name)){
          const prior=plan(new URLSearchParams(q),false);
          const reference=await d1.prepare(prior.sql).bind(...prior.args).all();
          assert(meta.rows_read<=80 && meta.rows_read<reference.meta.rows_read/10);
          assert.match(explain,/SEARCH g USING PRIMARY KEY/);
        }
        if(name==='suggestion'){
          assert(meta.rows_read<=6);
          const {items}=await get(q);
          assert.equal(items.length,5);
          assert(items.every(r=>r.name.toLowerCase().startsWith('oc')));
        }
        const times=[];
        let body;
        for(let i=0;i<12;i++){
          const start=performance.now();
          const res=await send(q);
          body=await res.text();
          assert.equal(res.status,200);
          times.push(performance.now()-start);
        }
        totals.push(...times);
        console.log(name,JSON.parse(body).items.length,Buffer.byteLength(body),meta.rows_read,p50(times).toFixed(2),p95(times).toFixed(2));
      }
      console.log('local p50/p95 ms',p50(totals).toFixed(2),p95(totals).toFixed(2),'samples',totals.length);
    }finally{db.close()}
  });
  await browserChecks(t,mf);
});

async function browserChecks(t,mf){
  const browser=await chromium.launch({headless:true});
  t.after(()=>browser.close());
  const local=await serve(mf,root);
  const baseline=await serveFiles({site:path.join(root,'pages-upload')});
  t.after(()=>Promise.all([local.close(),baseline.close()]));
  async function open(width,mode){
    const p=await browser.newPage({viewport:{width,height:850},isMobile:width<500,hasTouch:width<500});
    p.setDefaultTimeout(5000);
    const errors=[], traffic=[];
    p.on('pageerror',e=>errors.push(e.message));
    const origin = mode==='static' ? baseline.origin : local.origin;
    await p.route('**/*',async route=>{
      const u=new URL(route.request().url());
      if(u.origin!==origin)return route.abort();
      const api=u.pathname==='/api/search';
      if(api && mode==='down')return route.fulfill({status:503,body:'offline'});
      if(!api && !u.pathname.endsWith('.json'))return route.continue();
      const response=await route.fetch();
      traffic.push([api?'api':'static',(await response.body()).length]);
      return route.fulfill({response});
    });
    await p.goto(origin+'/business-index/');
    const search=async q=>{
      await p.fill('[name=q]',q);
      await p.locator('#directory-search').evaluate(el=>el.requestSubmit());
      await p.waitForFunction(()=>!document.querySelector('#search-status').textContent.startsWith('Searching'));
      return p.locator('#matched-businesses h2').allTextContents();
    };
    return {p,search,traffic,errors};
  }
  await t.test('published baseline vs candidate bytes and relevance',async()=>{
    for(const mode of ['static','candidate']){
      const {p,search,traffic,errors}=await open(1366,mode);
      for(const k of ['exact','prefix','punctuation','missing','location','zip']){
        const names=await search(queries[k].q);
        console.log(mode,k,names.length,names[0],traffic.reduce((n,r)=>n+r[1],0));
        if(k==='missing')assert.equal(names.length,0);
        else assert(names.length>0);
        if(k==='exact'||k==='prefix')assert.equal(names[0],'Boulon Brasserie and Bakery');
      }
      assert(traffic.length && traffic.every(x=>x[0]===(mode==='static'?'static':'api')));
      assert.deepEqual(errors,[]);
      await p.close();
    }
  });
  for(const width of [375,1366])await t.test('responsive search, filters, pagination and keyboard '+width,async()=>{
    const {p,search,traffic,errors}=await open(width,'candidate');
    await p.selectOption('[name=state]','fl');
    assert.equal((await search('')).length,36);
    await p.click('#more-matches');
    await p.waitForFunction(()=>document.querySelectorAll('#matched-businesses h2').length===72);
    await p.click('.extra-filters summary');
    await p.fill('[name=city]','Ocala');
    await p.fill('[name=county]','Marion');
    await p.selectOption('[name=website]','yes');
    await p.fill('[name=industry]','Pharmacy');
    assert.equal((await search('')).length,6);
    await p.reload();
    await p.waitForSelector('#matched-businesses h2');
    assert.equal(await p.locator('#matched-businesses h2').count(),6);
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await p.click('#reset-search');
    const input=p.locator('[name=q]');
    await input.fill('Boulon Bras');
    await p.waitForSelector('[role=option]');
    await input.press('Escape');
    assert(await p.locator('#business-suggestions').isHidden());
    await input.fill('Boulon Brass');
    await p.waitForSelector('[role=option]');
    await input.press('ArrowDown');
    await input.press('Enter');
    await p.waitForURL('**/profiles/place-6076acbc-7f90-4cf0-a375-c66400fd1c8d');
    assert.equal(await p.locator('link[rel=canonical]').getAttribute('href'),
      'https://directory.ocalaassetsecurity.com'+new URL(p.url()).pathname);
    assert(traffic.every(r=>r[0]==='api'));
    assert.deepEqual(errors,[]);
    await p.close();
  });
  await t.test('explicit broader matching preserves the regional spelling fallback',async()=>{
    const {p,search,traffic}=await open(375,'candidate');
    assert.deepEqual(await search('Boulonn Brasserie'),[]);
    assert(traffic.every(x=>x[0]==='api'));
    await p.getByRole('button',{name:/Try broader/}).click();
    await p.waitForSelector('#matched-businesses h2');
    assert.match(await p.innerText('#matched-businesses'),/Boulon Brasserie/);
    assert(traffic.some(x=>x[0]==='static'));
    await p.close();
  });
  await t.test('service outage retains static search and never drops the website filter',async()=>{
    const {p,search,traffic,errors}=await open(375,'down');
    await p.fill('[name=q]','Boulon');
    await p.waitForTimeout(500);
    assert.equal(traffic.length,0);
    await p.click('.extra-filters summary');
    await p.selectOption('[name=website]','no');
    assert.deepEqual(await search('Boulon'),[]);
    assert.match(await p.innerText('#search-status'),/unavailable/);
    await p.selectOption('[name=website]','');
    assert.equal((await search('Boulon'))[0],'Boulon Brasserie and Bakery');
    assert.match(await p.innerText('#search-status'),/regional/);
    assert.deepEqual(errors,[]);
    await p.close();
  });
}
