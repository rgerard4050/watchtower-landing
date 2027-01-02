// Run with Node 20+ after npm ci. Keep outreach reports outside the public export.
import { readFile, readdir, stat, mkdir, writeFile } from 'node:fs/promises';
import { join, basename } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import http from 'node:http';
import https from 'node:https';
import { lookup } from 'node:dns';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';
import { getDomain } from 'tldts';
import { parse } from 'parse5';

const columns = 'id,name,city,industry,listed_url,status_bucket,http_status,final_url,page_title,has_tel_link,profile_url'.split(',');
const buckets = ['ok','blocked_403_429','malformed_url','suspected_hijacked_spam','redirect_domain_changed','parked_or_for_sale','broken_4xx_5xx','ssl_or_network_error'];
const profileBase = 'https://directory.ocalaassetsecurity.com/business-index/profiles/';

export function inspect(html, profile = false) {
  const data = { title: '', tel: false, website: '', body: '' };
  function visit(node, inBody) {
    const tag = node.tagName;
    if (profile && tag === 'script' && node.attrs.some(a => a.name === 'type' && a.value === 'application/ld+json')) {
      try {
        const json = JSON.parse(node.childNodes.map(c => c.value).join(''));
        const business = [json].flat().find(x => ['LocalBusiness','Place'].includes(x?.['@type']));
        const city = business?.address?.addressLocality;
        if (typeof city === 'string' && city.trim()) data.city = city.trim();
      } catch { /* Fall back to the visible address. */ }
    }
    if (['script','style','template','noscript'].includes(tag)) return '';
    if (node.nodeName === '#text') return node.value;
    const attr = key => node.attrs?.find(a => a.name === key)?.value || '';
    const text = (node.childNodes || []).map(c => visit(c, inBody || tag === 'body')).join(' ');
    const clean = () => text.replace(/\s+/g,' ').trim();
    if (tag === 'title' && !inBody) data.title ||= clean();
    if (tag === 'body') data.body = clean();
    if (tag === 'a') {
      if (/^tel:/i.test(attr('href').trim())) data.tel = true;
      if (profile && clean() === 'Visit business website') data.website = attr('href');
    }
    if (profile) {
      if (tag === 'h1') data.name ||= clean();
      if (tag === 'link' && attr('rel') === 'canonical') data.profile_url = attr('href');
      if (tag === 'p' && attr('class').split(' ').includes('eyebrow') && text.includes('·')) {
        [data.industry] = clean().split(/\s*\u00b7\s*/);
        data.city ||= clean().match(/\u00b7\s*([^,]+),\s*FL$/i)?.[1];
      }
      if (tag === 'dd') {
        data.city ||= clean().match(/(?:^|,\s*)([^,]+),\s*FL(?:\s+\d{5}(?:-\d{4})?)?$/i)?.[1];
      }
    }
    return text;
  }
  visit(parse(html), false);
  return data;
}

async function listings(input, limit) {
  if (!(await stat(input)).isDirectory()) {
    const rows = JSON.parse((await readFile(input,'utf8')).replace(/^\uFEFF/,''));
    if (!Array.isArray(rows)) throw Error('Expected a JSON array');
    return rows.slice(0, limit);
  }
  const files = (await readdir(input)).filter(f => /\.html$/i.test(f)).sort().slice(0,limit);
  if (!files.length) throw Error('No exported HTML profiles found');
  const rows = [];
  for (const file of files) {
    const id = basename(file).slice(0,-5);
    const { name, city, industry, website, profile_url } = inspect(await readFile(join(input,file),'utf8'),true);
    rows.push({ id, name, city, industry, website, profile_url });
  }
  return rows;
}

function publicAddress(address) {
  const ip = ipaddr.parse(address);
  if (ip.range() !== 'unicast') return false;
  return ip.kind() === 'ipv4' || (ip.match(ipaddr.parse('2000::'),3) &&
    !ip.match(ipaddr.parse('2001::'),23) && !ip.match(ipaddr.parse('3fff::'),20));
}

// Validate the actual socket addresses, without a second DNS resolution.
function safeLookup(host, options, callback) {
  lookup(host, { all:true }, (err, addresses) => {
    if (err) return callback(err);
    const valid = addresses.filter(a => publicAddress(a.address));
    if (!valid.length) return callback(Error('Non-public destination'));
    if (options.all) callback(null,valid);
    else callback(null,valid[0].address,valid[0].family);
  });
}

function destination(value, local, base) {
  const url = new URL(value,base);
  const host = url.hostname.replace(/^\[|\]$/g,'').replace(/\.$/,'');
  if (!['http:','https:'].includes(url.protocol) || url.username || url.password)
    throw Error('Invalid website URL');
  // Fixture mode can never contact a public website, even via a redirect.
  if (local ? !['localhost','127.0.0.1','::1'].includes(host) :
      isIP(host) ? !publicAddress(host) : !host.includes('.') || /\.(localhost|local|internal)$/i.test(host))
    throw Error('Disallowed destination');
  return url;
}

function request(url, signal, local) {
  return new Promise((resolve,reject) => {
    const transport = url.protocol === 'https:' ? https : http;
    transport.get(url, {
      signal, agent:false,
      lookup: local ? (_,opts,cb) => opts.all ? cb(null,[{address:'127.0.0.1',family:4}]) : cb(null,'127.0.0.1',4) : safeLookup,
      headers: { 'user-agent':'Sentinel-Marion-Website-Audit/1.0', 'accept-encoding':'identity' }
    },resolve).on('error',reject);
  });
}

const parking = /\b(?:this domain(?: name)? (?:is |may be )?(?:available |listed )?for sale|buy this domain|domain[- ]for[- ]sale|domain (?:is )?parked|parked (?:free[ ,]+)?(?:courtesy of |with |by )?(?:godaddy|sedo|afternic)|sedo domain parking|hugedomains\.com|(?:dan\.com|afternic|sedo|godaddy).{0,60}(?:domain parking|for sale|buy now)|[\w.-]{1,253}\.[a-z]{2,63} is (?:available )?for sale|(?:this |the )?domain name .{1,253} (?:is |may be )?for sale|(?:buy|purchase) (?:the )?domain name)\b/i;
const domain = url => getDomain(url.hostname,{allowPrivateDomains:true}) || url.hostname;

export function malformed(value) {
  if (/^https?:\/\/https?:\/\//i.test(value)) return true;
  try { new URL(value); return false; } catch { return true; }
}

export function suspicious(row) {
  let target = row.final_url || '';
  try {
    const url = new URL(target);
    target = decodeURIComponent(url.hostname + url.pathname);
  } catch { /* Keep the literal URL for malformed escape sequences. */ }
  return /unitogel|lightclinic21|uniqrestoran|selroar|sbobet|togel|slot[\s_-]*(?:gacor|online|deposit|\d+)|situs[\s_-]+slot|pragmatic[\s_-]+play|\b(?:judi|bandar|casinos?|gambling|slots?\s+(?:games?|online|jackpot))\b|toto88\b/i.test(
    target + ' ' + (row.page_title || ''));
}

async function audit(row, local, timeout) {
  if (malformed(row.listed_url)) return 'malformed_url';
  const signal = AbortSignal.timeout(timeout);
  try {
    let url = destination(row.listed_url,local);
    const original = domain(url);
    for (let hop = 0; ; hop++) {
      row.final_url = url.href;
      row.http_status = null;
      const response = await request(url,signal,local);
      const code = row.http_status = response.statusCode;
      try {
        if ([403,429].includes(code)) return 'blocked_403_429';
        if (code >= 400) return 'broken_4xx_5xx';
        if ([301,302,303,307,308].includes(code) && response.headers.location) {
          if (hop === 5) throw Error('Redirect limit exceeded');
          url = destination(response.headers.location,local,url);
          continue;
        }
        if (code >= 300) return domain(url) !== original ? 'redirect_domain_changed' : 'ssl_or_network_error';
        const chunks = [];
        let remaining = 1024 * 1024;
        for await (const chunk of response) {
          chunks.push(chunk.subarray(0,remaining));
          remaining -= chunk.length;
          if (remaining <= 0) break;
        }
        const page = inspect(Buffer.concat(chunks).toString());
        row.page_title = page.title;
        row.has_tel_link = page.tel;
        if (suspicious(row)) return 'suspected_hijacked_spam';
        if (parking.test(page.title+' '+page.body)) return 'parked_or_for_sale';
        return domain(url) === original ? 'ok' : 'redirect_domain_changed';
      } finally { response.destroy(); }
    }
  } catch (err) {
    row.error = signal.aborted ? 'timeout' : err.code || err.message;
    return 'ssl_or_network_error';
  }
}

function csvLine(values) {
  return values.map(value => '"' + String(value ?? '').replaceAll('"','""') + '"').join(',') + '\r\n';
}

async function main() {
  const { values: args } = parseArgs({options:{
    input:{type:'string'}, out:{type:'string'}, concurrency:{type:'string',default:'10'},
    'timeout-ms':{type:'string',default:'8000'}, limit:{type:'string'}, 'allow-localhost':{type:'boolean'}
  }});
  if (!args.input || !args.out) throw Error('Usage: --input <profiles-dir|listings.json> --out <dir> [--concurrency 10] [--timeout-ms 8000] [--limit n] [--allow-localhost (fixtures only)]');
  function number(key) {
    const n = Number(args[key]);
    if (!Number.isInteger(n) || n < 1 || n > 2147483647) throw Error('Invalid --'+key);
    return n;
  }
  const concurrency = number('concurrency'), timeout = number('timeout-ms');
  const rows = await listings(args.input, args.limit === undefined ? Infinity : number('limit'));
  const results = rows.filter(r => r.website?.trim()).map(r => ({
    id:r.id, name:r.name, city:r.city, industry:r.industry, listed_url:r.website.trim(),
    status_bucket:null, http_status:null, final_url:'', page_title:'', has_tel_link:false,
    profile_url:r.profile_url || (r.id == null ? '' : profileBase+encodeURIComponent(r.id))
  }));
  const summary = { total_count:rows.length, no_website_count:rows.length-results.length,
    counts:Object.fromEntries(buckets.map(b => [b,0])) };
  const work = results.values();
  async function worker() {
    for (const row of work) {
      row.status_bucket = await audit(row,args['allow-localhost'],timeout);
      summary.counts[row.status_bucket]++;
    }
  }
  await Promise.all(Array.from({length:Math.min(concurrency,results.length)},worker));
  await mkdir(args.out,{recursive:true});
  const csv = results.filter(r => !['ok','blocked_403_429'].includes(r.status_bucket)).map(r => csvLine(columns.map(k => r[k])));
  await writeFile(join(args.out,'website-audit-report.json'), JSON.stringify({summary,results},null,2)+'\n');
  await writeFile(join(args.out,'website-audit-outreach.csv'),csvLine(columns)+csv.join(''));
  console.log(JSON.stringify(summary));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(err => { console.error(err.message); process.exitCode = 1; });
