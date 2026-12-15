'use strict';

const { spawnSync } = require('node:child_process');
const path = require('node:path');

const repositoryRoot = path.resolve(__dirname, '..');
const playwrightCli = require.resolve('@playwright/test/cli', { paths: [repositoryRoot] });
const projects = ['desktop', 'tablet', 'mobile'];
// This Windows release workstation has less than 1 GiB free during normal use.
// Thirteen shards cap each Chromium worker at two scanner scenarios without
// creating enough short-lived browsers to exhaust Windows process resources.
const shardCount = 13;

for (const project of projects) {
  for (let shard = 1; shard <= shardCount; shard += 1) {
    const result = spawnSync(process.execPath, [
      playwrightCli,
      'test',
      'tests/canonical-scanner.spec.js',
      `--project=${project}`,
      '--fully-parallel',
      '--workers=1',
      '--timeout=60000',
      '--trace=off',
      `--shard=${shard}/${shardCount}`,
    ], {
      cwd: repositoryRoot,
      env: process.env,
      stdio: 'inherit',
    });

    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status ?? 1);
  }
}
