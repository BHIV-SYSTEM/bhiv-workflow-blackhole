'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const testFiles = fs
  .readdirSync(__dirname)
  .filter((name) => name.endsWith('.test.js'))
  .sort()
  .map((name) => path.join(__dirname, name));

if (testFiles.length === 0) {
  console.error('No *.test.js files found in', __dirname);
  process.exit(1);
}

let exitCode = 0;

// Run each test file directly in its own Node process instead of `node --test`
// multi-file IPC, which intermittently throws `#processRawBuffer`
// ("Unable to deserialize cloned data") on Linux CI runners.
for (const file of testFiles) {
  console.log(`\n=== Running ${path.basename(file)} ===`);
  const result = spawnSync(process.execPath, [file], {
    stdio: 'inherit'
  });

  if (result.error) {
    console.error(result.error);
    exitCode = 1;
    continue;
  }

  if (result.status !== 0) {
    exitCode = result.status == null ? 1 : result.status;
  }
}

process.exit(exitCode);
