'use strict';

const crypto = require('node:crypto');
const { existsSync, readFileSync } = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const manifestPath = path.join(root, 'docs', 'recovery', 'INTEGRATION_RELEASE_MANIFEST.json');

function sha256(filePath) {
  return crypto.createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

if (!existsSync(manifestPath)) throw new Error('Integration release manifest is missing.');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
if (manifest.frozenBase !== '80e9dd0645b689bb787dafa7a8c35f75bec2c422') throw new Error('Frozen Recovery base mismatch.');
if (manifest.candidateBoundary !== 'PICKUP_VERIFIED') throw new Error('Release boundary mismatch.');
if (!Array.isArray(manifest.files)) throw new Error('Manifest file inventory is missing.');

const status = execFileSync('git', ['--no-pager', 'status', '--porcelain=v1'], { cwd: root, encoding: 'utf8' });
const current = new Set(status.split(/\r?\n/).filter(Boolean).map((line) => line.slice(3)).map((file) => file.replace(/\\/g, '/')));

for (const entry of manifest.files) {
  if (!entry.path || typeof entry.sha256 !== 'string') throw new Error('Manifest entry is incomplete.');
  const filePath = path.join(root, entry.path);
  if (!existsSync(filePath)) throw new Error(`Manifest file is missing: ${entry.path}`);
  const actual = sha256(filePath);
  if (actual !== entry.sha256) throw new Error(`Manifest hash mismatch: ${entry.path}`);
  if (!current.has(entry.path)) throw new Error(`Manifest file is not present in worktree status: ${entry.path}`);
}

console.log(`PASS: integration manifest validates ${manifest.files.length} changed files`);
