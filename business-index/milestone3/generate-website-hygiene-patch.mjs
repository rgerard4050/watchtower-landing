// Offline only. Write review output outside the public tree.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { malformed, suspicious } from './audit-marion-websites.mjs';

const reasons = ['suspected_hijacked_spam','malformed_url','parked_or_for_sale'];
function reason(r) {
  const status = Number(r.http_status);
  if ([403,429].includes(status) || r.status_bucket === 'blocked_403_429' ||
      /timeout|timedout|timed out/i.test([r.error,r.status_bucket].join(' ')) || !r.listed_url?.trim()) return;
  if (malformed(r.listed_url)) return 'malformed_url';
  if (r.error || r.status_bucket === 'ssl_or_network_error' || !status) return;
  let final;
  try { final = new URL(r.final_url || r.listed_url); } catch { return; }
  const changed = final.hostname !== new URL(r.listed_url).hostname;
  const lander = /(^|\.)(expireddomains\.(com|net)|godaddy\.com|sedo\.(com|de)|dan\.com|afternic\.com)$/i;
  if (changed && lander.test(final.hostname) &&
      (/^\/(domains?|lander|buy-domain|forsale|parking)(\/|$)/i.test(final.pathname) ||
       /for sale|parked|domain parking/i.test(r.page_title))) return 'parked_or_for_sale';
  if (status < 200 || status >= 300) return;
  if (suspicious(r)) return 'suspected_hijacked_spam';
  // The legacy parking regex searched all body copy, including unrelated ads.
  if (r.status_bucket === 'parked_or_for_sale' &&
      (!r.page_title || /for sale|parked|domain parking|buy this domain|premium domain/i.test(r.page_title)))
    return 'parked_or_for_sale';
}

export function review(results, cities = new Map()) {
  const counts = Object.fromEntries(reasons.map(k => [k,0]));
  const candidates = [];
  const ids = new Set();
  for (const row of results) {
    const why = reason(row);
    if (!why) continue;
    const {id,name,listed_url,final_url,http_status} = row;
    if (!id || ids.has(id)) throw Error('Missing or duplicate candidate ID');
    ids.add(id);
    counts[why]++;
    const city = cities.get(id) ?? (/publisher-listed|sunbiz/i.test(row.city) ? null : row.city ?? null);
    candidates.push({id,name,city,listed_url,final_url,http_status,reason:why});
  }
  candidates.sort((a,b) => reasons.indexOf(a.reason)-reasons.indexOf(b.reason) ||
    (a.id < b.id ? -1 : 1));
  return {counts,candidates};
}

async function main() {
  const {values:a} = parseArgs({options:{
    input:{type:'string'},out:{type:'string'},cities:{type:'string'},apply:{type:'boolean'}
  }});
  if (!a.input || !a.out) throw Error('--input report.json --out private-directory [--cities search-fl.json] [--apply]');
  const read = async file => JSON.parse(await readFile(file,'utf8'));
  const cities = new Map(a.cities ? (await read(a.cities)).map(([,id,city])=>[id,city]) : []);
  const report = review((await read(a.input)).results,cities);
  await mkdir(a.out,{recursive:true});
  const json = value => JSON.stringify(value,null,2)+'\n';
  await writeFile(join(a.out,'website-hygiene-candidates.json'),json(report));
  if (a.apply) {
    const file = new URL('./marion-hygiene-overrides.json',import.meta.url);
    const data = await read(file);
    const clears = new Map((data.websiteClears || []).map(x=>[x.id,x]));
    for (const {id,listed_url} of report.candidates) {
      if (clears.has(id) && clears.get(id).listed_url !== listed_url) throw Error('Conflicting website override');
      clears.set(id,{id,listed_url});
    }
    data.websiteClears = [...clears.values()];
    await writeFile(file,json(data));
  }
  console.log(JSON.stringify(report.counts));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(err=>{console.error(err.message);process.exitCode=1});
