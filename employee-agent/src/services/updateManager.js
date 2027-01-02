/**
 * Agent auto-update manager.
 *
 * The backend decides policy: every heartbeat response carries an `update`
 * payload (latest_version, minimum_supported_version, update_available,
 * update_required, sha256, download_url). This manager:
 *
 *   1. notifies both the renderer UI and OS desktop notifications as soon as
 *      a newer version is available ("Please update" / auto-updating),
 *   2. automatically downloads the installer in the background when running as
 *      a packaged Windows/desktop build (and on demand via Update Now),
 *      verifies its SHA-256 against the server-published hash,
 *   3. runs a detached updater script outside the agent's process tree that
 *      waits for the running agent to release file locks, installs silently (/S),
 *      and reliably relaunches the updated agent.
 *
 * Enforcement: when `update_required` is true the main process blocks
 * Start Day and stops active monitoring — the server also refuses ingest
 * with UPDATE_REQUIRED, so this is defense in depth, not the only gate.
 */

const electron = require('electron');
const app = electron && electron.app;
const ipcMain = electron && electron.ipcMain;
const shell = electron && electron.shell;
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const AUTO_RETRY_COOLDOWN_MS = 5 * 60 * 1000;
const MAX_AUTO_ATTEMPTS_PER_VERSION = 5;

function escapePsSingleQuotes(value) {
  return String(value || '').replace(/'/g, "''");
}

/**
 * Build a self-contained PowerShell script that:
 *   1. waits for the exiting agent PID to release all file locks (killing it if stuck),
 *   2. executes the NSIS installer silently (/S) and waits for completion,
 *   3. relaunches the updated executable if it is not already running (trying both
 *      the original execPath and standard electron-builder install paths).
 */
function buildWindowsUpdaterScript({ installerPath, exePath, oldPid, logPath, scriptPath }) {
  const escInstaller = escapePsSingleQuotes(installerPath);
  const escExe = escapePsSingleQuotes(exePath);
  const escLog = escapePsSingleQuotes(logPath);
  const escSelf = escapePsSingleQuotes(scriptPath || '');
  const safePid = Number.isFinite(Number(oldPid)) && Number(oldPid) > 0 ? Number(oldPid) : 0;

  return [
    `$ErrorActionPreference = 'Continue'`,
    `$LogPath = '${escLog}'`,
    `function Write-UpdateLog([string]$msg) {`,
    `  try { Add-Content -LiteralPath $LogPath -Value ("[" + (Get-Date -Format "yyyy-MM-dd HH:mm:ss") + "] " + $msg) } catch {}`,
    `}`,
    `Write-UpdateLog "Updater started (oldPid=${safePid}, installer='${escInstaller}', exe='${escExe}')"`,
    `$OldPid = ${safePid}`,
    `if ($OldPid -gt 0) {`,
    `  $deadline = (Get-Date).AddSeconds(6)`,
    `  while ((Get-Date) -lt $deadline) {`,
    `    $proc = Get-Process -Id $OldPid -ErrorAction SilentlyContinue`,
    `    if (-not $proc) { break }`,
    `    Start-Sleep -Milliseconds 250`,
    `  }`,
    `  $still = Get-Process -Id $OldPid -ErrorAction SilentlyContinue`,
    `  if ($still) {`,
    `    Write-UpdateLog "Force-stopping lingering agent process $OldPid"`,
    `    try { Stop-Process -Id $OldPid -Force -ErrorAction SilentlyContinue } catch {}`,
    `    Start-Sleep -Milliseconds 500`,
    `  }`,
    `}`,
    `$exitCode = -1`,
    `try {`,
    `  Write-UpdateLog "Launching silent installer..."`,
    `  $instProc = Start-Process -FilePath '${escInstaller}' -ArgumentList '/S' -Wait -PassThru`,
    `  $exitCode = if ($instProc) { $instProc.ExitCode } else { 0 }`,
    `  Write-UpdateLog "Installer exited with code $exitCode"`,
    `} catch {`,
    `  Write-UpdateLog ("Installer execution failed: " + $_.Exception.Message)`,
    `}`,
    `Start-Sleep -Milliseconds 1000`,
    `$alreadyRunning = Get-Process -Name 'Employee Activity Agent' -ErrorAction SilentlyContinue`,
    `if ($alreadyRunning) {`,
    `  Write-UpdateLog "Updated agent is already running (pid $($alreadyRunning[0].Id))"`,
    `} else {`,
    `  $candidates = @(`,
    `    '${escExe}',`,
    `    (Join-Path $env:LOCALAPPDATA 'Programs\\employee-activity-agent\\Employee Activity Agent.exe'),`,
    `    (Join-Path $env:LOCALAPPDATA 'Programs\\Employee Activity Agent\\Employee Activity Agent.exe')`,
    `  ) | Select-Object -Unique`,
    `  $launched = $false`,
    `  for ($attempt = 1; $attempt -le 4 -and -not $launched; $attempt++) {`,
    `    foreach ($candidate in $candidates) {`,
    `      if ($candidate -and (Test-Path -LiteralPath $candidate)) {`,
    `        try {`,
    `          Write-UpdateLog "Relaunching agent (attempt $attempt): $candidate"`,
    `          Start-Process -FilePath $candidate`,
    `          $launched = $true`,
    `          break`,
    `        } catch {`,
    `          Write-UpdateLog ("Relaunch failed on " + $candidate + ": " + $_.Exception.Message)`,
    `        }`,
    `      }`,
    `    }`,
    `    if (-not $launched) { Start-Sleep -Milliseconds 1000 }`,
    `  }`,
    `  if (-not $launched) { Write-UpdateLog "ERROR: Could not relaunch agent executable" }`,
    `}`,
    ...(escSelf ? [`try { Remove-Item -LiteralPath '${escSelf}' -Force -ErrorAction SilentlyContinue } catch {}`] : [])
  ].join('\r\n');
}

class UpdateManager {
  /**
   * @param {object|Function} apiServiceOrProvider ApiService instance, or a
   *   provider function returning the current instance (main.js creates the
   *   ApiService only at login, so a lazy provider keeps IPC usable always).
   * @param {{notify?: Function, onUpdateAvailable?: Function, autoUpdate?: boolean, spawnFn?: Function}} options
   */
  constructor(apiServiceOrProvider, options = {}) {
    this._provider = typeof apiServiceOrProvider === 'function'
      ? apiServiceOrProvider
      : () => apiServiceOrProvider;
    this.release = null;          // last heartbeat release payload
    this.installerInfo = null;    // last /installer/info payload
    this.state = {
      updateAvailable: false,
      updateRequired: false,
      latestVersion: null,
      minimumVersion: null,
      installedVersion: null,
      releaseNotes: ''
    };
    this.downloading = false;
    this.autoUpdating = false;
    this.statusPhase = 'idle'; // 'idle' | 'downloading' | 'verifying' | 'installing' | 'error'
    this.lastError = null;
    this.notifiedVersion = null;
    this.attemptsByVersion = new Map();
    this.notify = options.notify || (() => {}); // (channel, payload) => renderer push
    this.onUpdateAvailable = typeof options.onUpdateAvailable === 'function' ? options.onUpdateAvailable : null;
    this._hasCustomSpawn = typeof options.spawnFn === 'function';
    this._spawn = options.spawnFn || spawn;
    this._openPath = typeof options.openPathFn === 'function'
      ? options.openPathFn
      : (shell && typeof shell.openPath === 'function' ? (p) => shell.openPath(p) : null);
    this._showItemInFolder = typeof options.showItemInFolderFn === 'function'
      ? options.showItemInFolderFn
      : (shell && typeof shell.showItemInFolder === 'function' ? (p) => shell.showItemInFolder(p) : null);
    // Never auto-kill the running agent in the background by default; only
    // download & launch updates when the user explicitly clicks Update Now
    // (or when AGENT_AUTO_UPDATE=true is explicitly configured).
    this.autoUpdateEnabled = typeof options.autoUpdate === 'boolean'
      ? options.autoUpdate
      : process.env.AGENT_AUTO_UPDATE === 'true';
  }

  get apiService() {
    return this._provider();
  }

  /* ---------------------------------------------------------------- state */

  /**
   * Fold a heartbeat's `update` payload into local state.
   * Notifies once per version and triggers silent background auto-update
   * when running as a packaged agent.
   * @returns {boolean} true when the visible state changed
   */
  handleHeartbeatRelease(release) {
    if (!release || typeof release !== 'object') return false;
    this.release = release;
    const next = {
      updateAvailable: release.update_available === true,
      updateRequired: release.update_required === true,
      latestVersion: release.latest_version || null,
      minimumVersion: release.minimum_supported_version || null,
      installedVersion: release.installed_version || null,
      releaseNotes: release.release_notes || ''
    };
    const changed = JSON.stringify(next) !== JSON.stringify(this.state);
    this.state = next;
    if (changed) this.pushState();

    if (next.updateAvailable && next.latestVersion) {
      if (this.notifiedVersion !== next.latestVersion) {
        this.notifiedVersion = next.latestVersion;
        if (this.onUpdateAvailable) {
          try {
            this.onUpdateAvailable(this.getState(), release);
          } catch (e) { /* best-effort OS notification */ }
        }
      }

      if (this.shouldAutoUpdate(release)) {
        this.scheduleAutoUpdate(next.latestVersion);
      }
    }

    return changed;
  }

  shouldAutoUpdate(release) {
    if (!this.autoUpdateEnabled) return false;
    if (this.downloading) return false;
    if (!release || release.update_available !== true) return false;
    if (release.installer_available === false || !release.sha256) return false;
    const ver = release.latest_version;
    if (!ver) return false;

    const record = this.attemptsByVersion.get(ver);
    if (!record) return true;
    if (record.count >= MAX_AUTO_ATTEMPTS_PER_VERSION) return false;
    return Date.now() - record.lastAttemptAt >= AUTO_RETRY_COOLDOWN_MS;
  }

  scheduleAutoUpdate(version) {
    const prev = this.attemptsByVersion.get(version) || { count: 0, lastAttemptAt: 0 };
    this.attemptsByVersion.set(version, {
      count: prev.count + 1,
      lastAttemptAt: Date.now()
    });
    console.log(`🚀 [Agent] Auto-update queued for v${version} (attempt ${prev.count + 1}/${MAX_AUTO_ATTEMPTS_PER_VERSION})`);
    // Defer slightly so heartbeat state + OS notification flush cleanly first.
    setTimeout(() => {
      if (!this.downloading && this.state.updateAvailable && this.state.latestVersion === version) {
        this.downloadAndInstall({ silent: true, triggeredBy: 'auto' }).catch((err) => {
          console.warn('[Agent] Background auto-update error:', err && err.message);
        });
      }
    }, 800);
  }

  getState() {
    return {
      ...this.state,
      downloading: this.downloading,
      autoUpdating: this.autoUpdating,
      statusPhase: this.statusPhase,
      lastError: this.lastError,
      autoUpdateEnabled: this.autoUpdateEnabled
    };
  }

  pushState() {
    try {
      this.notify('agent-update-status', this.getState());
    } catch (e) {
      // Renderer may not be ready yet; get-update-status IPC covers that.
    }
  }

  /* -------------------------------------------------------------- enforce */

  /** True when the server's minimum-version floor blocks monitoring. */
  isUpdateRequired() {
    return this.state.updateRequired === true;
  }

  /* -------------------------------------------------------------- install */

  _quitForUpdate() {
    if (!app) return;
    setTimeout(() => {
      try {
        app.isQuitting = true;
        app.quit();
      } catch (e) { /* ignore */ }
    }, 350);

    // Guarantee exit so a stalled network flush in before-quit cannot keep
    // native binaries (uiohook-napi.node) locked past the updater wait window.
    const hardExit = setTimeout(() => {
      try { app.exit(0); } catch (e) { /* ignore */ }
    }, 3000);
    if (typeof hardExit.unref === 'function') hardExit.unref();
  }

  _launchWindowsDetachedUpdater(scriptPath) {
    const escapedScript = escapePsSingleQuotes(scriptPath);
    const runnerCmd = `powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "${scriptPath}"`;

    if (this._hasCustomSpawn) {
      const child = this._spawn('powershell.exe', [
        '-NoProfile',
        '-WindowStyle', 'Hidden',
        '-ExecutionPolicy', 'Bypass',
        '-File',
        scriptPath
      ], { detached: true, stdio: 'ignore', windowsHide: true });
      if (child && typeof child.unref === 'function') child.unref();
      return;
    }

    // Spawn via WMI Win32_Process.Create so the updater lives under WmiPrvSE.exe
    // instead of the Electron process tree (immune to taskkill /T or job objects),
    // falling back to direct detached spawn if CIM/WMI is unavailable.
    const bootstrap = [
      `$cmd = '${escapePsSingleQuotes(runnerCmd)}'`,
      `try {`,
      `  $res = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmd } -ErrorAction Stop`,
      `  if ($res.ReturnValue -ne 0) { throw "WMI return $($res.ReturnValue)" }`,
      `} catch {`,
      `  Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-NonInteractive','-WindowStyle','Hidden','-ExecutionPolicy','Bypass','-File','${escapedScript}') -WindowStyle Hidden`,
      `}`
    ].join('; ');

    const child = this._spawn('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-WindowStyle', 'Hidden',
      '-ExecutionPolicy', 'Bypass',
      '-Command',
      bootstrap
    ], { detached: true, stdio: 'ignore', windowsHide: true });
    if (child && typeof child.unref === 'function') child.unref();
  }

  /**
   * Launch a verified installer without force-killing the running agent.
   * On Windows, the NSIS installer (installer.nsh) cleanly closes the running
   * agent only once installation begins and relaunches the new version.
   * On macOS/Linux (or if OS launch fails), opens the installer or reveals it
   * in the file manager while keeping the agent running safely.
   */
  async _launchVerifiedInstaller(target) {
    if (!this._hasCustomSpawn && this._openPath) {
      try {
        const openError = await this._openPath(target);
        if (!openError) {
          return { launched: true, method: 'shell.openPath' };
        }
        console.warn(`[Agent] shell.openPath returned error for "${target}": ${openError}`);
      } catch (err) {
        console.warn(`[Agent] shell.openPath failed for "${target}": ${err && err.message}`);
      }
    }

    if (!this._hasCustomSpawn && this._showItemInFolder && process.platform !== 'linux') {
      try {
        this._showItemInFolder(target);
        return { launched: true, method: 'shell.showItemInFolder' };
      } catch (_) {}
    }

    return new Promise((resolve) => {
      try {
        let cmd = target;
        let args = [];
        if (process.platform === 'darwin') {
          cmd = 'open';
          args = [target];
        } else if (process.platform === 'linux') {
          cmd = target.endsWith('.AppImage') ? target : 'xdg-open';
          args = cmd === target ? [] : [target];
        }

        const child = this._spawn(cmd, args, {
          detached: true,
          stdio: 'ignore',
          windowsHide: false
        });
        let settled = false;
        const finish = (result) => {
          if (settled) return;
          settled = true;
          resolve(result);
        };
        if (child && typeof child.on === 'function') {
          child.on('error', (err) => {
            console.warn('[Agent] Installer spawn error:', err && err.message);
            finish({ launched: false, error: err && err.message });
          });
        }
        if (child && typeof child.unref === 'function') child.unref();
        setTimeout(() => finish({ launched: true, method: 'spawn' }), 150);
      } catch (err) {
        resolve({ launched: false, error: err && err.message });
      }
    });
  }

  /**
   * Download -> SHA-256 verify -> safely launch the installer without force-killing
   * the running agent process.
   * @param {{silent?: boolean, triggeredBy?: 'auto'|'manual'}} options
   * @returns {Promise<{success: boolean, path?: string, method?: string, error?: string}>}
   */
  async downloadAndInstall(options = {}) {
    if (this.downloading) {
      return { success: false, error: 'An update download is already in progress' };
    }
    const triggeredBy = options.triggeredBy === 'auto' ? 'auto' : 'manual';

    this.downloading = true;
    this.autoUpdating = triggeredBy === 'auto';
    this.statusPhase = 'downloading';
    this.lastError = null;
    this.pushState();

    try {
      if (!this.apiService) {
        throw new Error('Agent is not signed in yet');
      }
      // Prefer the release payload from the heartbeat (it is what the server
      // used to decide update_required); fall back to /installer/info.
      let release = this.release;
      if (!release || !release.sha256) {
        release = await this.apiService.fetchInstallerInfo();
        if (!release || !release.available) {
          throw new Error('No installer is available on the server yet');
        }
      }
      if (!release.sha256) {
        throw new Error('Server did not publish a checksum for the installer');
      }

      console.log(`⬇️  [Agent] Downloading installer v${release.latest_version || release.version || '?'} (${triggeredBy})...`);
      const download = await this.apiService.downloadInstaller();
      if (!download.success || !download.data) {
        throw new Error(download.error || 'Installer download failed');
      }

      this.statusPhase = 'verifying';
      this.pushState();

      // sha256 verification — refuse to run anything that does not match the
      // hash the server published (tamper/corruption guard).
      const buffer = Buffer.from(download.data);
      const actual = crypto.createHash('sha256').update(buffer).digest('hex').toUpperCase();
      const expected = String(release.sha256).toUpperCase();
      if (actual !== expected) {
        console.error(`❌ [Agent] Installer checksum mismatch (expected ${expected}, got ${actual})`);
        throw new Error('Installer verification failed: checksum mismatch. The download was discarded.');
      }

      const targetVersion = release.latest_version || release.version || 'update';
      const defaultExt = process.platform === 'darwin'
        ? '.dmg'
        : process.platform === 'linux'
          ? '.AppImage'
          : '.exe';
      const fileName = release.file_name ||
        release.fileName ||
        `Employee Activity Agent Setup ${targetVersion}${defaultExt}`;
      const tempDir = (app && typeof app.getPath === 'function')
        ? app.getPath('downloads')
        : os.tmpdir();
      let target = path.join(tempDir, fileName);
      try {
        fs.writeFileSync(target, buffer);
      } catch (writeErr) {
        if (writeErr && (writeErr.code === 'EBUSY' || writeErr.code === 'EPERM')) {
          const ext = path.extname(fileName) || defaultExt;
          const base = path.basename(fileName, ext);
          target = path.join(tempDir, `${base}-${Date.now()}${ext}`);
          fs.writeFileSync(target, buffer);
        } else {
          throw writeErr;
        }
      }
      if (process.platform === 'linux') {
        try { fs.chmodSync(target, 0o755); } catch (_) {}
      }
      console.log(`✅ [Agent] Installer verified (sha256 ok) -> ${target}`);

      this.statusPhase = 'installing';
      this.pushState();

      const launchResult = await this._launchVerifiedInstaller(target);
      if (!launchResult.launched) {
        throw new Error(launchResult.error || `Verified installer saved to ${target}, but could not be opened automatically.`);
      }

      this.downloading = false;
      this.autoUpdating = false;
      this.statusPhase = 'launched';
      this.pushState();

      return { success: true, path: target, method: launchResult.method, silent: false };
    } catch (error) {
      const msg = error.message || 'Update failed';
      console.error('[Agent] Update failed:', msg);
      this.statusPhase = 'error';
      this.lastError = msg;
      this.downloading = false;
      this.autoUpdating = false;
      this.pushState();
      return { success: false, error: msg };
    }
  }

  /* ------------------------------------------------------------------ ipc */

  registerIpc() {
    if (!ipcMain) return;
    ipcMain.handle('get-update-status', () => this.getState());
    ipcMain.handle('run-agent-update', () => this.downloadAndInstall({ silent: true, triggeredBy: 'manual' }));
  }
}

module.exports = UpdateManager;
module.exports.buildWindowsUpdaterScript = buildWindowsUpdaterScript;
