/**
 * Agent auto-update manager.
 *
 * The backend decides policy: every heartbeat response carries an `update`
 * payload (latest_version, minimum_supported_version, update_available,
 * update_required, sha256, download_url). This manager:
 *
 *   1. keeps that decision in memory and pushes it to the renderer so the
 *      employee sees "Update available" / a blocking "Update required" prompt,
 *   2. downloads the installer on demand, verifies its sha256 against the
 *      hash the server published (a corrupted or tampered file is refused),
 *   3. runs the installer and restarts the agent.
 *
 * Enforcement: when `update_required` is true the main process blocks
 * Start Day and stops active monitoring — the server also refuses ingest
 * with UPDATE_REQUIRED, so this is defense in depth, not the only gate.
 */

const { app, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

class UpdateManager {
  /**
   * @param {object|Function} apiServiceOrProvider ApiService instance, or a
   *   provider function returning the current instance (main.js creates the
   *   ApiService only at login, so a lazy provider keeps IPC usable always).
   * @param {{notify?: Function}} options renderer push function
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
    this.notify = options.notify || (() => {}); // (channel, payload) => renderer push
  }

  get apiService() {
    return this._provider();
  }

  /* ---------------------------------------------------------------- state */

  /**
   * Fold a heartbeat's `update` payload into local state.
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
    return changed;
  }

  getState() {
    return { ...this.state, downloading: this.downloading };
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
   * Download → verify → run the installer.
   * @returns {Promise<{success: boolean, error?: string}>}
   */
  async downloadAndInstall() {
    if (this.downloading) {
      return { success: false, error: 'An update download is already in progress' };
    }
    this.downloading = true;
    this.pushState();

    try {
      if (!this.apiService) {
        return { success: false, error: 'Agent is not signed in yet' };
      }
      // Prefer the release payload from the heartbeat (it is what the server
      // used to decide update_required); fall back to /installer/info.
      let release = this.release;
      if (!release || !release.sha256) {
        release = await this.apiService.fetchInstallerInfo();
        if (!release || !release.available) {
          return { success: false, error: 'No installer is available on the server yet' };
        }
      }
      if (!release.sha256) {
        return { success: false, error: 'Server did not publish a checksum for the installer' };
      }

      console.log(`⬇️  [Agent] Downloading installer v${release.latest_version || '?'}...`);
      const download = await this.apiService.downloadInstaller();
      if (!download.success || !download.data) {
        return { success: false, error: download.error || 'Installer download failed' };
      }

      // sha256 verification — refuse to run anything that does not match the
      // hash the server published (tamper/corruption guard).
      const buffer = Buffer.from(download.data);
      const actual = crypto.createHash('sha256').update(buffer).digest('hex').toUpperCase();
      const expected = String(release.sha256).toUpperCase();
      if (actual !== expected) {
        console.error(`❌ [Agent] Installer checksum mismatch (expected ${expected}, got ${actual})`);
        return {
          success: false,
          error: 'Installer verification failed: checksum mismatch. The download was discarded.'
        };
      }

      const fileName = release.file_name ||
        `Employee Activity Agent Setup ${release.latest_version || 'update'}.exe`;
      const target = path.join(app.getPath('temp'), fileName);
      fs.writeFileSync(target, buffer);
      console.log(`✅ [Agent] Installer verified (sha256 ok) → ${target}`);

      // Launch the installer detached, then quit so it can replace our files.
      const child = spawn(target, [], { detached: true, stdio: 'ignore' });
      child.unref();

      setTimeout(() => {
        try { app.quit(); } catch (e) { /* ignore */ }
      }, 1500);

      return { success: true, path: target };
    } catch (error) {
      console.error('[Agent] Update failed:', error);
      return { success: false, error: error.message || 'Update failed' };
    } finally {
      this.downloading = false;
      this.pushState();
    }
  }

  /* ------------------------------------------------------------------ ipc */

  registerIpc() {
    ipcMain.handle('get-update-status', () => this.getState());
    ipcMain.handle('run-agent-update', () => this.downloadAndInstall());
  }
}

module.exports = UpdateManager;
