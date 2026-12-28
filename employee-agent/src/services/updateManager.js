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
 *   3. silently installs (/S) and restarts the updated agent automatically.
 *
 * Enforcement: when `update_required` is true the main process blocks
 * Start Day and stops active monitoring — the server also refuses ingest
 * with UPDATE_REQUIRED, so this is defense in depth, not the only gate.
 */

const electron = require('electron');
const app = electron && electron.app;
const ipcMain = electron && electron.ipcMain;
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const AUTO_RETRY_COOLDOWN_MS = 5 * 60 * 1000;
const MAX_AUTO_ATTEMPTS_PER_VERSION = 5;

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
    this._spawn = options.spawnFn || spawn;
    this.autoUpdateEnabled = typeof options.autoUpdate === 'boolean'
      ? options.autoUpdate
      : Boolean((app && app.isPackaged) || process.env.AGENT_AUTO_UPDATE === 'true');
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

  /**
   * Download -> verify -> run the installer (silently + auto-relaunch on Windows when packaged).
   * @param {{silent?: boolean, triggeredBy?: 'auto'|'manual'}} options
   * @returns {Promise<{success: boolean, error?: string}>}
   */
  async downloadAndInstall(options = {}) {
    if (this.downloading) {
      return { success: false, error: 'An update download is already in progress' };
    }
    const triggeredBy = options.triggeredBy === 'auto' ? 'auto' : 'manual';
    const preferSilent = options.silent !== false && Boolean(app && app.isPackaged) && process.platform === 'win32';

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
      const fileName = release.file_name ||
        release.fileName ||
        `Employee Activity Agent Setup ${targetVersion}.exe`;
      const tempDir = (app && typeof app.getPath === 'function') ? app.getPath('temp') : require('os').tmpdir();
      const target = path.join(tempDir, fileName);
      fs.writeFileSync(target, buffer);
      console.log(`✅ [Agent] Installer verified (sha256 ok) -> ${target}`);

      this.statusPhase = 'installing';
      this.pushState();

      if (preferSilent) {
        // Write a dedicated PowerShell updater script so paths with spaces/quotes
        // never break inline command parsing, wait for THIS exact PID to exit,
        // run NSIS silently (/S), log every step to %TEMP%, and relaunch the app.
        const updaterScriptPath = path.join(tempDir, 'niyantran-autoupdate.ps1');
        const logPath = path.join(tempDir, 'niyantran-autoupdate.log');
        const escapedInstaller = target.replace(/'/g, "''");
        const escapedExe = process.execPath.replace(/'/g, "''");
        const escapedLog = logPath.replace(/'/g, "''");
        const fallbackExe = path.join(
          process.env.LOCALAPPDATA || '',
          'Programs',
          'employee-activity-agent',
          'Employee Activity Agent.exe'
        ).replace(/'/g, "''");

        const psLines = [
          `$log = '${escapedLog}'`,
          `function Write-Log($msg) { try { Add-Content -LiteralPath $log -Value ("[" + (Get-Date -Format 'o') + "] " + $msg) } catch {} }`,
          `Write-Log "Starting silent auto-update to v${targetVersion} (waiting for PID ${process.pid})"`,
          `try { Wait-Process -Id ${process.pid} -Timeout 15 -ErrorAction SilentlyContinue } catch {}`,
          `Start-Sleep -Milliseconds 800`,
          `$installer = '${escapedInstaller}'`,
          `try {`,
          `  $proc = Start-Process -FilePath $installer -ArgumentList '/S' -Wait -PassThru`,
          `  Write-Log ("Installer exited with code " + $proc.ExitCode)`,
          `} catch {`,
          `  Write-Log ("Installer launch failed: " + $_.Exception.Message)`,
          `}`,
          `Start-Sleep -Milliseconds 800`,
          `$running = Get-Process -Name 'Employee Activity Agent' -ErrorAction SilentlyContinue`,
          `if (-not $running) {`,
          `  $exe = '${escapedExe}'`,
          `  if (-not (Test-Path -LiteralPath $exe)) { $exe = '${fallbackExe}' }`,
          `  if (Test-Path -LiteralPath $exe) {`,
          `    Write-Log ("Relaunching " + $exe)`,
          `    try { Start-Process -FilePath $exe } catch { Write-Log ("Relaunch failed: " + $_.Exception.Message) }`,
          `  } else {`,
          `    Write-Log "Executable not found for relaunch"`,
          `  }`,
          `} else {`,
          `  Write-Log "Agent already running after install"`,
          `}`,
          `try { Remove-Item -LiteralPath $MyInvocation.MyCommand.Path -Force -ErrorAction SilentlyContinue } catch {}`
        ];
        fs.writeFileSync(updaterScriptPath, psLines.join('\r\n'), 'utf8');

        const child = this._spawn('powershell.exe', [
          '-NoProfile',
          '-WindowStyle', 'Hidden',
          '-ExecutionPolicy', 'Bypass',
          '-File',
          updaterScriptPath
        ], { detached: true, stdio: 'ignore', windowsHide: true });
        if (child && typeof child.unref === 'function') child.unref();

        setTimeout(() => {
          try {
            if (app) {
              app.isQuitting = true;
              app.quit();
            }
          } catch (e) { /* ignore */ }
        }, 400);
        setTimeout(() => {
          try { if (app) app.exit(0); } catch (e) { /* ignore */ }
        }, 2500);
      } else {
        // Interactive installer (dev build or non-Windows): launch detached, then quit.
        const child = this._spawn(target, [], { detached: true, stdio: 'ignore' });
        if (child && typeof child.unref === 'function') child.unref();

        setTimeout(() => {
          try {
            if (app) {
              app.isQuitting = true;
              app.quit();
            }
          } catch (e) { /* ignore */ }
        }, 1200);
      }

      return { success: true, path: target, silent: preferSilent };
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
