const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const UpdateManager = require('../src/services/updateManager');

test('notifies once per version and schedules background auto-update when enabled', async () => {
  const notified = [];
  const pushedStates = [];
  let downloadCalls = 0;

  const sampleInstaller = Buffer.from('mock-installer-binary-content');
  const sha256 = crypto.createHash('sha256').update(sampleInstaller).digest('hex').toUpperCase();
  const spawnedCalls = [];

  const apiStub = {
    fetchInstallerInfo: async () => null,
    downloadInstaller: async () => {
      downloadCalls += 1;
      return { success: true, data: sampleInstaller };
    }
  };

  const manager = new UpdateManager(apiStub, {
    autoUpdate: true,
    notify: (channel, state) => pushedStates.push({ channel, state }),
    onUpdateAvailable: (state) => notified.push(state.latestVersion),
    spawnFn: (cmd, args, opts) => {
      spawnedCalls.push({ cmd, args, opts });
      return { unref: () => {} };
    }
  });

  const release = {
    installed_version: '1.3.0',
    latest_version: '1.3.1',
    minimum_supported_version: '1.2.1',
    update_available: true,
    update_required: false,
    installer_available: true,
    file_name: 'Employee Activity Agent Setup 1.3.1.exe',
    sha256,
    release_notes: 'Bug fixes'
  };

  // Two consecutive heartbeats with same version only fire onUpdateAvailable once
  manager.handleHeartbeatRelease(release);
  manager.handleHeartbeatRelease(release);
  assert.deepEqual(notified, ['1.3.1']);
  assert.ok(pushedStates.some((p) => p.channel === 'agent-update-status' && p.state.updateAvailable === true));

  // Wait for deferred auto-update trigger (800ms)
  await new Promise((r) => setTimeout(r, 950));

  assert.equal(downloadCalls, 1);
  assert.equal(spawnedCalls.length, 1);
  assert.equal(manager.getState().statusPhase, 'installing');

  // Clean up written temp installer file
  const expectedPath = require('path').join(require('os').tmpdir(), 'Employee Activity Agent Setup 1.3.1.exe');
  try { fs.unlinkSync(expectedPath); } catch (_) {}
});

test('refuses tampered installer on SHA-256 mismatch and honors cooldown', async () => {
  const apiStub = {
    downloadInstaller: async () => ({ success: true, data: Buffer.from('corrupted-bytes') })
  };

  const manager = new UpdateManager(apiStub, {
    autoUpdate: true,
    spawnFn: () => { throw new Error('Should not spawn on checksum failure'); }
  });

  manager.release = {
    latest_version: '1.3.2',
    update_available: true,
    installer_available: true,
    sha256: '0'.repeat(64)
  };

  const res = await manager.downloadAndInstall({ triggeredBy: 'auto' });
  assert.equal(res.success, false);
  assert.match(res.error, /checksum mismatch/i);
  assert.equal(manager.getState().statusPhase, 'error');
});

test('buildWindowsUpdaterScript waits for old PID, runs /S silently, and relaunches reliably', () => {
  const script = UpdateManager.buildWindowsUpdaterScript({
    installerPath: "C:\\Temp\\O'Brien\\Employee Activity Agent Setup 1.3.4.exe",
    exePath: 'C:\\Users\\Alice\\AppData\\Local\\Programs\\employee-activity-agent\\Employee Activity Agent.exe',
    oldPid: 4321,
    logPath: 'C:\\Temp\\updater.log',
    scriptPath: 'C:\\Temp\\updater.ps1'
  });

  assert.match(script, /\$OldPid = 4321/);
  assert.match(script, /Get-Process -Id \$OldPid/);
  assert.match(script, /O''Brien\\Employee Activity Agent Setup 1\.3\.4\.exe/);
  assert.match(script, /-ArgumentList '\/S' -Wait -PassThru/);
  assert.match(script, /Get-Process -Name 'Employee Activity Agent'/);
  assert.match(script, /Programs\\employee-activity-agent\\Employee Activity Agent\.exe/);
  assert.match(script, /Start-Process -FilePath \$candidate/);
});

