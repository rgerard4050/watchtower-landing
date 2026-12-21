// Run against the patched December static export before uploading it to Pages.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {join} from 'node:path';

const root = process.argv[2];
assert(root, 'Supply the export root');
const read = file => readFileSync(join(root, 'business-index', file), 'utf8');
const rows = JSON.parse(read('assets/search-fl.json')).filter(row => row[3] === 'Marion County');
const ids = new Set(rows.map(row => row[1]));
assert.equal(rows.length, 8340);
assert.equal(ids.size, rows.length);
assert(read('assets/modern-search.js').includes('/assets/search-fl.json'));
assert(read('assets/marion-actions.js').includes('Copy address'));
const files = readdirSync(join(root, 'business-index', 'profiles'));
assert.equal(files.length, 10740);
const sitemap = ['directory-1', 'marion-expanded'].map(name => read('sitemaps/' + name + '.xml')).join('');
const listed = new Set([...sitemap.matchAll(/<loc>https:\/\/directory\.ocalaassetsecurity\.com\/business-index\/profiles\/(place-[a-f0-9-]+)<\/loc>/g)].map(match => match[1]));
assert.equal(listed.size, files.length);
for (const file of files) {
  const id = file.replace(/\.html$/, '');
  assert(listed.has(id), file);
  const html = read('profiles/' + file);
  assert(html.includes(id) && html.includes('<h1'), file);
  if (!ids.has(id)) continue;
  assert(html.includes('Marion County'), file);
  assert(html.includes('class="profile-actions"'), file);
  assert(/<dl class="facts">[\s\S]*?<dd>[^<]+<\/dd>/.test(html), file);
  assert.equal(html.split('marion-actions.js').length, 2, file);
  ids.delete(id);
}
assert.equal(ids.size, 0);
console.log(files.length, 'profiles checked, including', rows.length, 'interactive Marion County profiles');
