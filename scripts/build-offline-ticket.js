'use strict';
// Optional desktop export. Install tesseract.js-core@6.1.2 and @tesseract.js-data/eng@1.0.0
// in a separate tools folder and place its node_modules on NODE_PATH. No server code or API keys.
const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib');
const root=path.resolve(__dirname,'..');
const read=name=>fs.readFileSync(path.join(root,name),'utf8');
const dep=name=>fs.readFileSync(require.resolve(name));
const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;');
const html=read('commodity-index.html');
const check=html.match(/<details id="local-check"[\s\S]*?<\/details>/)?.[0];
if(!check||!check.includes('id="receipt-math"'))throw Error('Receipt view missing');
const core=dep('tesseract.js-core/tesseract-core-lstm.wasm.js');
const english=zlib.gunzipSync(dep('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'));
const engine=core.toString()+'\n'+`
self.onmessage=async({data})=>{
  try{
    const module=await TesseractCore({print:()=>{},printErr:()=>{}});
    module.FS.writeFile('eng.traineddata',data.model);
    module.FS.writeFile('/input',data.image);
    const api=new module.TessBaseAPI();
    if(api.Init(null,'eng',1,null)!==0||api.SetImageFile(1,0)===1)throw Error();
    api.SetVariable('tessedit_pageseg_mode','6');
    api.SetVariable('preserve_interword_spaces','1');
    api.Recognize(null);
    const text=api.GetUTF8Text();
    api.End();
    self.postMessage({text});
  }catch{self.postMessage({error:true})}
};`;
const output=process.argv[2];
if(!output||!output.endsWith('.html'))throw Error('Supply a new .html output path');
const style=read('ticket-scanner.css')+read('commodity-index.css');
const page=`<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; worker-src blob:; img-src blob: data:; form-action 'none'; base-uri 'none'; connect-src 'none'">
<title>Sentinel · Offline ticket scanner</title>
<style>${style}
.mast{padding-inline:max(16px,calc((100% - 890px)/2))}
.number-choices{display:flex;flex-wrap:wrap;gap:6px;background:#f3f7fb;padding:12px;border-radius:10px;margin-bottom:14px}
.number-choices strong{width:100%;color:var(--accent);font-size:.84rem;margin-bottom:4px}
.number-choices .button{font-variant-numeric:tabular-nums;font-size:14px}
.mast>.brand{font-size:18px;color:#fff}
.ocr{width:100%;min-width:0}.ocr pre{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.6;background:white;padding:14px;border-radius:8px;user-select:text}
.licenses{font-size:12px;color:var(--muted);padding:0 4px}.licenses pre{white-space:pre-wrap;overflow-wrap:anywhere}
.ticket-viewer:has(img:not([hidden])){display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
.ticket-viewer #photo-note{grid-column:1/-1}
@media(max-width:640px){.ticket-viewer:has(img:not([hidden])){grid-template-columns:1fr}}
</style></head>
<body><header class="mast"><span class="brand">Sentinel</span><span>Offline · No uploads</span></header>
<main class="index-main"><section class="intro"><p class="kicker">COMMODITY INDEX</p><h1>Scale ticket scanner</h1>
<p>Choose a clear photo to read the printed text on this device. Check the numbers against the original, then enter each line to verify the payout.</p></section>
${check.replace('Check a payout by hand','Check a payout').replace('View ticket photo','Choose ticket photo')
.replace('<img id="local-image" alt="Your ticket for manual entry" hidden>',`<img id="local-image" alt="Your scale ticket" hidden>
<div class="ocr" hidden><button type="button" id="read-photo" class="button secondary">Read photo</button>
<p id="read-status" role="status" class="small"></p><pre id="read-text" hidden></pre></div>`)}
<p class="small">This offline copy checks your arithmetic. Regional benchmarks and account records require the online service.</p>
<details class="licenses"><summary>Offline recognition and licenses</summary><pre>Tesseract.js-core 6.1.2 · Tesseract OCR · English trained data from @tesseract.js-data/eng 1.0.0.
${escape(dep('tesseract.js-core/LICENSE').toString())}
English data packaging · MIT License · Balearica and contributors
Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.</pre></details>
</main>
<script type="application/octet-stream" id="engine">${Buffer.from(engine).toString('base64')}</script>
<script type="application/octet-stream" id="model">${english.toString('base64')}</script>
<script>${read('receipt-check.js')}</script>
<script>${read('scripts/offline-ticket-reader.js')}</script></body></html>`;
fs.writeFileSync(output,page,{flag:'wx'});
