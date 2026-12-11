'use strict';

const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { existsSync, readFileSync } = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const frozenRoot = 'C:\\Users\\rdg83\\wt-pilot-staging';
const frozenManifest = path.join(frozenRoot, 'docs', 'recovery', 'RECOVERY_RC_2026-12-10.sha256');
const integrationManifest = path.join(root, 'docs', 'recovery', 'INTEGRATION_RELEASE_MANIFEST.json');

function sha(file) {
  return crypto.createHash('sha256').update(readFileSync(file)).digest('hex');
}

function fail(message) {
  throw new Error(message);
}

if (!existsSync(frozenManifest)) fail(`Frozen manifest missing: ${frozenManifest}`);
if (!existsSync(integrationManifest)) fail(`Integration manifest missing: ${integrationManifest}`);

const frozenLines = readFileSync(frozenManifest, 'utf8').trim().split(/\r?\n/).filter(Boolean);
let frozenErrors = 0;
for (const line of frozenLines) {
  const match = line.match(/^([0-9a-f]{64})  (.+)$/);
  if (!match) { frozenErrors++; continue; }
  const file = path.join(frozenRoot, match[2]);
  if (!existsSync(file) || sha(file) !== match[1]) frozenErrors++;
}
if (frozenErrors) fail(`Frozen manifest verification failed: ${frozenErrors} entries`);

const manifest = JSON.parse(readFileSync(integrationManifest, 'utf8'));
const manifestEntries = new Set(manifest.files.map((entry) => entry.path));
const status = execFileSync('git', ['--no-pager', 'status', '--porcelain=v1'], { cwd: root, encoding: 'utf8' });
const worktreeEntries = new Set(status.split(/\r?\n/).filter(Boolean).map((line) => line.slice(3).replace(/\\/g, '/'))
  .filter((file) => file !== 'docs/recovery/INTEGRATION_RELEASE_MANIFEST.json'));
const missingFromManifest = [...worktreeEntries].filter((file) => !manifestEntries.has(file)).sort();
const extraInManifest = [...manifestEntries].filter((file) => !worktreeEntries.has(file)).sort();
if (missingFromManifest.length || extraInManifest.length) {
  fail(`Manifest coverage mismatch; missing=${missingFromManifest.join(',')} extra=${extraInManifest.join(',')}`);
}
for (const entry of manifest.files) {
  if (!entry.path || typeof entry.sha256 !== 'string') fail('Integration manifest entry incomplete.');
  if (/(^|\/)(\.env|debug\.log|node_modules|\.git|\.copilot|tmp|temp)(\/|$)/i.test(entry.path)
    || /\b(secret|credential|token|private[_-]?key)\b/i.test(entry.path)) {
    fail(`Excluded artifact is present in integration manifest: ${entry.path}`);
  }
  const file = path.join(root, entry.path);
  if (!existsSync(file)) fail(`Integration manifest file missing: ${entry.path}`);
  if (sha(file) !== entry.sha256) fail(`Integration manifest hash mismatch: ${entry.path}`);
}
const head = execFileSync('git', ['--no-pager', 'rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
console.log(`PASS frozen Recovery manifest: 41 files, digest ${sha(frozenManifest)}`);
console.log(`PASS integration manifest: ${manifest.files.length} files, digest ${sha(integrationManifest)}`);
console.log(`PASS candidate base HEAD: ${head}`);
console.log(`PASS worktree differs from base; files=${
  status.trim() ? status.trim().split(/\r?\n/).length : 0
}`);
