// Run with Node 22+ for a loopback preview, or pass a disposable static export root to patch it.
import {createServer} from 'node:http';
import {readFileSync,writeFileSync,readdirSync,existsSync} from 'node:fs';
import {join} from 'node:path';
const origin = 'https://directory.ocalaassetsecurity.com';
const prefix = '/business-index/';
const ui = new Map([
  ['index.html', ['search-ui/index.html','text/html; charset=utf-8']],
  ['assets/modern-search.css', ['search-ui/modern-search.css','text/css']],
  ['assets/sentinel-logo.png', ['sentinel-logo.png','image/png']]
]);
const asset = file => readFileSync(new URL(file,import.meta.url));
const actions = `const group = document.querySelector('.profile-actions');
const address = document.querySelector('dl.facts dd')?.textContent.trim();
if (group && address) {
  const map = document.createElement('a');
  map.className = 'cta';
  map.href = 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(address);
  map.textContent = 'Directions';
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'cta';
  copy.textContent = 'Copy address';
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(address);
      copy.textContent = 'Address copied';
    } catch {
      window.prompt('Copy this address', address);
    }
  };
  group.append(map, copy);
}`;
function patch(path, body) {
  if (path.endsWith('.js')) return body.replaceAll('search-FL.json','search-fl.json');
  if (path.endsWith('.xml') || body.includes('<html')) {
    body = body.replaceAll(' | Watchtower</title>', ' | Sentinel</title>')
      .replaceAll(' | Watchtower">',' | Sentinel">')
      .replaceAll('>WATCHTOWER BUSINESS INDEX</a>', '><img width="44" height="44" src="/business-index/assets/sentinel-logo.png" alt="" style="vertical-align:middle"> Sentinel Business Index</a>');
    body = body.replaceAll('https://www.ocalaassetsecurity.com/business-index',origin+'/business-index');
    if (path.includes('/profiles/') && body.includes('Marion County') && !body.includes('marion-actions.js')) {
      body = body.replace('</body>','<script type="module" src="/business-index/assets/marion-actions.js"></script></body>');
    }
  }
  return body;
}
if (process.argv[2]) {
  const dir = join(process.argv[2],'business-index');
  if (!existsSync(join(dir,'assets/search-fl.json'))) throw Error('Missing Florida search data');
  for (const file of readdirSync(dir,{recursive:true})) {
    if (!/\.(html|xml|js)$/.test(file)) continue;
    const path = join(dir,file);
    const body = readFileSync(path,'utf8');
    const next = patch(prefix+file.replaceAll('\\','/'),body);
    if (body !== next) writeFileSync(path,next);
  }
  writeFileSync(join(dir,'assets/marion-actions.js'),actions);
  for (const [name,[file]] of ui) writeFileSync(join(dir,name),asset(file));
} else {
  createServer(async (req,res)=>{
    try {
      const url = new URL(req.url,origin);
      if (req.method !== 'GET' || url.origin !== origin || !url.pathname.startsWith('/business-index')) {
        res.writeHead(403).end();
        return;
      }
      res.setHeader('Content-Security-Policy',"form-action 'none'; connect-src 'self'");
      const local = ui.get(url.pathname.slice(prefix.length) || 'index.html');
      if (local) {
        res.writeHead(200,{'Content-Type':local[1]}).end(asset(local[0]));
        return;
      }
      if (url.pathname === prefix+'assets/marion-actions.js') {
        res.writeHead(200,{'Content-Type':'text/javascript'}).end(actions);
        return;
      }
      const response = await fetch(url);
      const type = response.headers.get('content-type') || 'application/octet-stream';
      res.writeHead(response.status,{'Content-Type':type});
      res.end(/html|javascript|xml/.test(type) ? patch(url.pathname,await response.text()) : Buffer.from(await response.arrayBuffer()));
    } catch { res.writeHead(502).end(); }
  }).listen(Number(process.env.PORT || 4183),'127.0.0.1');
}
