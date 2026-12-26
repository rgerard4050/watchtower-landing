// Local only. Serve the existing Pages tree with three in-memory overrides, never the acquisition root.
const {createHash} = require('node:crypto');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {Miniflare,convertV4MiniflareOptions} = require('miniflare');
const {serveFiles} = require('../serve_catalog.cjs');

async function emulator(directory, recordMeta = () => {}) {
  const sql = fs.readFileSync(path.join(directory,'search.sql'));
  if (createHash('sha256').update(sql).digest('hex') !== '14f9756bffea15141dfd2559fd38e727c8df2c7f9bd177321ba5b8f117294103')
    throw Error('Unexpected import. Rebuild with the approved snapshot and pinned Python environment.');
  const mf = new Miniflare(await convertV4MiniflareOptions({modules:true,
    scriptPath:path.join(__dirname,'search.mjs'),compatibilityDate:'2026-08-04',d1Databases:['SEARCH']}));
  try {
    const db=await mf.getD1Database('SEARCH');
    for (const line of sql.toString().trim().split('\n')) {
      const {meta}=await db.prepare(line).run();
      recordMeta(meta);
    }
    return mf;
  } catch (error) {
    await mf.dispose();
    throw error;
  }
}

function serve(mf,root,port=0) {
  const site=path.join(root,'pages-upload');
  const home='business-index/index.html';
  const html=execFileSync(process.env.WT_PYTHON || 'python',['-B','-c',
    'import sys;from prepare import search_home;sys.stdout.buffer.write(search_home(sys.stdin.buffer.read().decode()).encode())'],
    {cwd:__dirname,input:fs.readFileSync(path.join(site,home))});
  const overlay=new Map([[home,html]]);
  for(const ext of ['css','js'])overlay.set('business-index/assets/directory.'+ext,
    fs.readFileSync(path.join(__dirname,'../catalog.'+ext)));
  return serveFiles({site,port,overlay,search:async (req,res)=>{
    const response=await mf.dispatchFetch('http://localhost'+req.url,{method:req.method});
    res.writeHead(response.status,{'Content-Type':'application/json','Cache-Control':'no-store'});
    res.end(await response.text());
  }});
}

if(require.main===module){
  (async()=>{
    const mf=await emulator(process.env.WT_SEARCH);
    try {
      const local=await serve(mf,process.env.WT_BI_OUT,Number(process.argv[2] || 8794));
      console.log(local.origin+'/business-index/');
      process.once('SIGINT',async()=>{await local.close();await mf.dispose()});
    } catch(error) {
      await mf.dispose();
      throw error;
    }
  })().catch(error=>{console.error(error.message);process.exitCode=1});
}
module.exports={emulator,serve};
