import assert from 'node:assert/strict';
import {
  agentUpdateDecision,
  compareVersions,
  resolveInstalledVersion,
} from '../src/lib/agentUpdateDecision.js';

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

check('numeric version comparison handles double digits', () => {
  assert.equal(compareVersions('1.10.0', '1.9.0'), 1);
  assert.equal(compareVersions('1.1.0', '1.1.0'), 0);
  assert.equal(compareVersions('1.0.0', '1.1.0'), -1);
});

check('local agent version wins over stale heartbeat', () => {
  assert.equal(
    resolveInstalledVersion({ version: '1.1.0' }, { version: '1.0.0' }),
    '1.1.0'
  );
});

check('local agent with no version stays unknown instead of using stale heartbeat', () => {
  assert.equal(resolveInstalledVersion({ version: null }, { version: '1.0.0' }), null);
});

check('updated agent present hides the update button', () => {
  const d = agentUpdateDecision({
    installed: true,
    version: '1.1.0',
    latestVersion: '1.1.0',
  });
  assert.equal(d.updateAvailable, false);
  assert.equal(d.showUpdate, false);
  assert.equal(d.showUpToDate, true);
});

check('older installed agent shows update', () => {
  const d = agentUpdateDecision({
    installed: true,
    version: '1.0.0',
    latestVersion: '1.1.0',
  });
  assert.equal(d.updateAvailable, true);
  assert.equal(d.showUpdate, true);
  assert.equal(d.showUpToDate, false);
});

check('unknown version hides both update and up-to-date', () => {
  const d = agentUpdateDecision({
    installed: true,
    version: null,
    latestVersion: '1.1.0',
  });
  assert.equal(d.updateAvailable, false);
  assert.equal(d.showUpdate, false);
  assert.equal(d.showUpToDate, false);
});

check('no installer artifact hides update and up-to-date', () => {
  const d = agentUpdateDecision({
    installed: true,
    version: '1.1.0',
    latestVersion: null,
  });
  assert.equal(d.updateAvailable, false);
  assert.equal(d.showUpdate, false);
  assert.equal(d.showUpToDate, false);
});

check('not installed shows neither update nor up-to-date', () => {
  const d = agentUpdateDecision({
    installed: false,
    version: '1.1.0',
    latestVersion: '1.1.0',
  });
  assert.equal(d.updateAvailable, false);
  assert.equal(d.showUpdate, false);
  assert.equal(d.showUpToDate, false);
});

console.log(`AGENT_UPDATE_DECISION_TESTS_PASSED=${passed}`);
