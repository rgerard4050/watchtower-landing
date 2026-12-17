'use strict';

const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { existsSync, readFileSync } = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const frozenRoot = 'C:\\Users\\rdg83\\wt-pilot-staging';
const frozenManifest = path.join(frozenRoot, 'docs', 'recovery', 'RECOVERY_RC_2026-12-10.sha256');

function sha(file) {
  return crypto.createHash('sha256').update(readFileSync(file)).digest('hex');
}

function fail(message) {
  throw new Error(message);
}

if (!existsSync(frozenManifest)) fail(`Frozen manifest missing: ${frozenManifest}`);
const frozenLines = readFileSync(frozenManifest, 'utf8').trim().split(/\r?\n/).filter(Boolean);
let frozenErrors = 0;
for (const line of frozenLines) {
  const match = line.match(/^([0-9a-f]{64})  (.+)$/);
  if (!match) { frozenErrors++; continue; }
  const file = path.join(frozenRoot, match[2]);
  if (!existsSync(file) || sha(file) !== match[1]) frozenErrors++;
}
if (frozenErrors) fail(`Frozen manifest verification failed: ${frozenErrors} entries`);

execFileSync(process.execPath, [path.join(__dirname, 'validate-integration-release.cjs')], {
  cwd: root,
  stdio: 'inherit',
});

const head = execFileSync('git', ['--no-pager', 'rev-parse', 'HEAD'], {
  cwd: root,
  encoding: 'utf8',
}).trim();
console.log(`PASS frozen Recovery manifest: ${frozenLines.length} files, digest ${sha(frozenManifest)}`);
console.log(`PASS release checkpoint HEAD: ${head}`);
