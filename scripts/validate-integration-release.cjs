'use strict';

const crypto = require('node:crypto');
const { existsSync, readFileSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const manifestRelative = 'docs/recovery/INTEGRATION_RELEASE_MANIFEST.json';
const manifestPath = path.join(root, ...manifestRelative.split('/'));

function git(args, options = {}) {
  return execFileSync('git', args, { cwd: root, ...options });
}

function outputLines(args) {
  return git(args, { encoding: 'utf8' }).trim().split(/\r?\n/).filter(Boolean)
    .map((file) => file.replace(/\\/g, '/'));
}

function indexBlobSha256(file) {
  const blob = git(['show', `:${file}`], { maxBuffer: 50 * 1024 * 1024 });
  return crypto.createHash('sha256').update(blob).digest('hex');
}

function rejectUnstagedChanges(files) {
  for (const file of files) {
    try {
      git(['diff', '--quiet', '--', file], { stdio: 'ignore' });
    } catch (error) {
      if (error.status === 1) throw new Error(`Stage the final contents before validating: ${file}`);
      throw error;
    }
  }
}

function changedInventory(base) {
  const changed = new Set(outputLines(['diff', '--name-only', base, '--']));
  for (const file of outputLines(['ls-files', '--others', '--exclude-standard'])) changed.add(file);
  changed.delete(manifestRelative);
  return [...changed].sort();
}

if (!existsSync(manifestPath)) throw new Error('Integration release manifest is missing.');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
if (manifest.frozenBase !== '80e9dd0645b689bb787dafa7a8c35f75bec2c422') {
  throw new Error('Frozen Recovery base mismatch.');
}
if (manifest.candidateBoundary !== 'INTAKE_RECEIVED') {
  throw new Error('Recovery candidate must stop at the auditable Intake receipt.');
}
if (!Array.isArray(manifest.files)) throw new Error('Manifest file inventory is missing.');

const inventory = changedInventory(manifest.frozenBase);
if (inventory.some((file) => /(\.env(?:\.|$)|(^|\/)debug\.log$|(^|\/)(node_modules|\.git|\.copilot|tmp|temp)(\/|$))/i.test(file)
  || /\b(secret|credential|token|private[_-]?key)\b/i.test(file))) {
  throw new Error('A credential, temporary, or generated artifact is present in the candidate inventory.');
}
if (process.argv.includes('--write')) {
  rejectUnstagedChanges(inventory);
  const files = inventory.map((file) => ({ path: file, sha256: indexBlobSha256(file) }));
  manifest.files = files;
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`WROTE: ${files.length} staged Git blobs; stage the manifest, then run the validator for its final digest.`);
} else {
  const listed = new Map();
  for (const entry of manifest.files) {
    if (!entry.path || typeof entry.sha256 !== 'string' || listed.has(entry.path)) {
      throw new Error('Manifest entry is incomplete or duplicated.');
    }
    listed.set(entry.path, entry.sha256);
  }
  const expected = new Set(inventory);
  const actual = new Set(listed.keys());
  const missing = inventory.filter((file) => !actual.has(file));
  const extra = [...actual].filter((file) => !expected.has(file)).sort();
  if (missing.length || extra.length) {
    throw new Error(`Manifest coverage mismatch; missing=${missing.join(',')} extra=${extra.join(',')}`);
  }
  rejectUnstagedChanges(inventory);
  for (const [file, expectedHash] of listed) {
    if (!existsSync(path.join(root, ...file.split('/')))) throw new Error(`Manifest file is missing: ${file}`);
    const actualHash = indexBlobSha256(file);
    if (actualHash !== expectedHash) throw new Error(`Git blob SHA-256 mismatch: ${file}`);
  }
  console.log(`PASS: ${listed.size} changed files match their staged Git blob SHA-256 values`);
  console.log(`PASS: no unstaged or untracked release artifacts; boundary=${manifest.candidateBoundary}`);
  console.log(`MANIFEST_BLOB_SHA256=${indexBlobSha256(manifestRelative)}`);
}
