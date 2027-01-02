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

const result = spawnSync(process.execPath, ['--test', ...testFiles], {
  stdio: 'inherit'
});

if (result.error) {
  console.error(result.error);
  process.exit(1);
}

process.exit(result.status == null ? 1 : result.status);

