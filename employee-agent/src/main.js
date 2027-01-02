const { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, Notification, session } = require('electron');
if (process.platform === 'linux' && app && app.commandLine) {
  // Ubuntu 24.04+ restricts unprivileged user namespaces via AppArmor, which
  // causes Electron 28's Chromium zygote to abort with SIGTRAP on launch.
  app.commandLine.appendSwitch('no-sandbox');
  app.commandLine.appendSwitch('disable-gpu-sandbox');
}
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const { execFile } = require('child_process');
const Store = require('electron-store');
const ActivityTracker = require('./managers/activityTracker');
const AttendanceStatusPoller = require('./managers/attendancePoller');
const ScreenshotEngine = require('./managers/screenshotEngine');
const ApiService = require('./services/apiService');
const UpdateManager = require('./services/updateManager');
const { resolveLocation, getLocationFailure, setRendererLocationProvider } = require('./utils/geolocation');
const { getNetworkInfo } = require('./utils/networkInfo');

// Real agent version from package.json (bumped with each agent release) so the
// loopback /status endpoint and heartbeats never report a stale hard-coded value.
const AGENT_VERSION = (() => {
  try {
    return require('../package.json').version || '0.0.0';
  } catch (e) {
    return '0.0.0';
  }
})();

// Initialize store for persistent data
const store = new Store();

// A single agent must own tracking. Without this lock, a boot-started login
// item plus a manual double-click runs two agents that fight over counters,
// the electron-store config and duplicate activity payloads.
const gotSingleInstanceLock = app.requestSingleInstanceLock();

function registerSecondInstanceHandler() {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

// ── Reclaim the lock/status port from an OLDER agent ──────────────────────
// An outdated install (or a dev `electron .` instance) can keep owning the
// single-instance lock and 127.0.0.1:48121. A freshly updated agent then
// exits silently, the loopback /status keeps reporting the OLD version, and
// the web dashboard's Update button never disappears. When — and only when —
// the squatter reports a version strictly older than this build, take over.
function fetchLocalAgentStatus(timeoutMs = 1200) {
  return new Promise((resolve) => {
    try {
      const req = http.get(
        { host: '127.0.0.1', port: 48121, path: '/status', timeout: timeoutMs },
        (res) => {
          let body = '';
          res.on('data', (chunk) => { body += chunk; });
          res.on('end', () => {
            try { resolve(JSON.parse(body)); } catch (e) { resolve(null); }
          });
        }
      );
      req.on('error', () => resolve(null));
      req.on('timeout', () => { req.destroy(); resolve(null); });
    } catch (e) {
      resolve(null);
    }
  });
}

function isOlderVersion(candidate, current) {
  const left = String(candidate || '').split('.');
  const right = String(current || '').split('.');
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i += 1) {
    const l = parseInt(left[i] || '0', 10) || 0;
    const r = parseInt(right[i] || '0', 10) || 0;
    if (l !== r) return l < r;
  }
  return false;
}

function findStatusPortOwner() {
  return new Promise((resolve) => {
    if (process.platform === 'win32') {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command',
          '(Get-NetTCPConnection -LocalPort 48121 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1).OwningProcess'],
        { timeout: 4000 },
        (err, stdout) => {
          const pid = parseInt(String(stdout || '').trim(), 10);
          resolve(Number.isFinite(pid) && pid > 0 ? pid : null);
        }
      );
      return;
    }

    execFile(
      'lsof',
      ['-ti', 'tcp:48121', '-sTCP:LISTEN'],
      { timeout: 4000 },
      (err, stdout) => {
        const pid = parseInt(String(stdout || '').trim().split(/\s+/)[0], 10);
        resolve(Number.isFinite(pid) && pid > 0 ? pid : null);
      }
    );
  });
}

function killProcessTree(pid) {
  return new Promise((resolve) => {
    if (process.platform === 'win32') {
      execFile('taskkill.exe', ['/PID', String(pid), '/F', '/T'], { timeout: 5000 }, () => resolve());
      return;
    }
    try {
      process.kill(Number(pid), 'SIGKILL');
    } catch (_) {}
    resolve();
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function reclaimLockFromOlderAgent() {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const squatter = await fetchLocalAgentStatus();
    if (!squatter) {
      // No agent HTTP server is listening on 48121 — an exiting instance (e.g.
      // during an auto-update relaunch) may still be releasing Electron's
      // SingleInstanceLock handle. Wait briefly and retry acquiring the lock.
      for (let w = 0; w < 10; w += 1) {
        await sleep(300);
        if (app.requestSingleInstanceLock()) return true;
      }
      return false;
    }
    if (!squatter.version || !isOlderVersion(squatter.version, AGENT_VERSION)) {
      // Holder is the same or newer build — never kill a peer.
      return false;
    }
    // Prefer the live port owner (authoritative for the resource we need);
    // fall back to the pid the squatter reports about itself.
    const pid = (await findStatusPortOwner()) || Number(squatter.pid) || null;
    if (!pid || pid === process.pid) return false;
    console.warn(`♻️ Releasing agent lock/status port from older agent v${squatter.version} (pid ${pid})`);
    await killProcessTree(pid);
    for (let i = 0; i < 16; i += 1) {
      await sleep(250);
      if (!(await fetchLocalAgentStatus(400))) break;
    }
    if (app.requestSingleInstanceLock()) return true;
  }
  return false;
}

const lockReady = gotSingleInstanceLock
  ? Promise.resolve(true)
  : reclaimLockFromOlderAgent().catch(() => false);

if (gotSingleInstanceLock) registerSecondInstanceHandler();

// checkAttendanceStatus() never throws — it returns {error:true} for both a
// rejected token and a transient network failure. Only auth-shaped errors
// should trigger a re-login; everything else is recoverable by the poller.
function isAuthFailure(status) {
  return /401|403|unauthorized|not valid|authorization denied/i.test(
    String(status?.errorMessage || '')
  );
}

function loadEnvConfig() {
  const envPath = path.join(__dirname, '../.env');
  const env = {};
  if (fs.existsSync(envPath)) {
    const content = fs.readFileSync(envPath, 'utf-8');
    content.split('\n').forEach(line => {
      const trimmed = line.trim();
      if (trimmed && !trimmed.startsWith('#')) {
        const match = trimmed.match(/^([^=]+)=(.*)$/);
        if (match) {
          env[match[1].trim()] = match[2].trim();
        }
      }
    });
  }
  return env;
}

const envConfig = loadEnvConfig();

let tray = null;
let mainWindow = null;
let activityTracker = null;
let attendancePoller = null;
let agentHeartbeatTimer = null;
let apiService = null;
let reauthInFlight = false;

function notifyAgentUpdateAvailable(state) {
  if (!state || !state.updateAvailable || !state.latestVersion) return;
  const title = state.updateRequired
    ? `Infiverse Agent Update Required (v${state.latestVersion})`
    : `Infiverse Agent Update Available (v${state.latestVersion})`;
  const body = state.autoUpdateEnabled
    ? `Version v${state.latestVersion} is available. Downloading & updating automatically...`
    : `Version v${state.latestVersion} is available. Please open the agent and update now.`;

  try {
    if (Notification && Notification.isSupported()) {
      const iconPath = path.join(__dirname, '../assets/icon.png');
      const notif = new Notification({
        title,
        body,
        ...(fs.existsSync(iconPath) ? { icon: iconPath } : {})
      });
      notif.on('click', () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.show();
          mainWindow.focus();
        }
      });
      notif.show();
    }
  } catch (e) { /* ignore notification errors */ }

  try {
    if (process.platform === 'win32' && tray && typeof tray.displayBalloon === 'function') {
      tray.displayBalloon({ title, content: body });
    }
  } catch (e) { /* ignore tray balloon errors */ }
}

// Auto-update: heartbeat-carried release decisions drive the renderer's
// update prompt, desktop notifications, and silent automatic upgrade.
const updateManager = new UpdateManager(() => apiService, {
  notify: sendToRenderer,
  onUpdateAvailable: notifyAgentUpdateAvailable
});
updateManager.registerIpc();
let screenshotEngine = null;
let assignedTasks = [];
let assignedAims = [];

// App state
let appState = {
  isLoggedIn: false,
  isDayStarted: false,
  dayEndedToday: false,
  user: null,
  startTime: null,
  endTime: null,
  // Open attendance session — kept so the capture watchdog can revive a
  // screenshot engine that stopped while the workday is still open.
  attendanceId: null,
  // Set once the server's minimum-version floor has paused local monitoring.
  // Cleared when the policy allows the current version again (or after the
  // update restarts the agent).
  updateEnforced: false,
  consentGiven: true
};

function createWindow() {
  const windowOptions = {
    width: 460,
    height: 740,
    minWidth: 420,
    minHeight: 640,
    backgroundColor: '#090d16',
    title: 'Infiverse Activity Agent',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    },
    show: false,
    frame: true,
    resizable: true
  };
  
  // Add icon if file exists
  const iconPath = path.join(__dirname, '../assets/icon.png');
  if (fs.existsSync(iconPath)) {
    windowOptions.icon = iconPath;
  }
  
  mainWindow = new BrowserWindow(windowOptions);

  mainWindow.loadFile(path.join(__dirname, 'renderer/index.html'));

  mainWindow.on('close', (event) => {
    if (!app.isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.once('ready-to-show', () => {
    store.set('consentGiven', true);
    appState.consentGiven = true;

    // Always surface the window on launch so the agent appears in the
    // taskbar immediately (closing it still hides it to the tray).
    if (appState.isLoggedIn) {
      mainWindow.webContents.send('show-dashboard', { user: appState.user });
    } else {
      mainWindow.webContents.send('show-login');
    }
    mainWindow.show();
    mainWindow.focus();
  });
}

function createTray() {
  const icoPath = path.join(__dirname, '../assets/icon.ico');
  const pngPath = path.join(__dirname, '../assets/tray-icon.png');
  let icon;

  if (process.platform === 'win32' && fs.existsSync(icoPath)) {
    icon = nativeImage.createFromPath(icoPath);
  } else if (fs.existsSync(pngPath)) {
    icon = nativeImage.createFromPath(pngPath);
    if (process.platform === 'darwin') {
      icon = icon.resize({ width: 22, height: 22 });
    }
  } else {
    icon = nativeImage.createFromDataURL('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAABHNCSVQICAgIfAhkiAAAAAlwSFlzAAAAdgAAAHYBTnsmCAAAABl0RVh0U29mdHdhcmUAd3d3Lmlua3NjYXBlLm9yZ5vuPBoAAABHSURBVDiN7dMxDgAgCAPA1v//5o6NJk0aF3EgJCRwAwAA/1YZY1lr7d57cc49hqiqqqoqMzPGmKp67NZ1XVVVVd/rAwD8sQNJMwstxTIWbQAAAABJRU5ErkJggg==');
  }
  
  tray = new Tray(icon);
  updateTrayMenu();
  
  tray.on('click', () => {
    if (mainWindow) {
      if (mainWindow.isVisible()) {
        mainWindow.hide();
      } else {
        mainWindow.show();
        mainWindow.webContents.send('show-dashboard');
      }
    }
  });
}

function updateTrayMenu() {
  const contextMenu = Menu.buildFromTemplate([
    {
      label: appState.isLoggedIn ? `Logged in as: ${appState.user?.email || 'User'}` : 'Not logged in',
      enabled: false
    },
    { type: 'separator' },
    {
      label: appState.isDayStarted ? 'Day Started ✓' : 'Day Not Started',
      enabled: false
    },
    { type: 'separator' },
    {
      label: 'Open Dashboard',
      click: () => {
        if (mainWindow) {
          mainWindow.show();
          mainWindow.webContents.send('show-dashboard');
        }
      }
    },
    {
      label: 'Quit',
      click: () => {
        app.isQuitting = true;
        app.quit();
      }
    }
  ]);

  tray.setContextMenu(contextMenu);
  const status = appState.isDayStarted ? 'Tracking Active' : 'Tracking Inactive';
  tray.setToolTip(`Employee Agent - ${status}`);
}

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

/**
 * Start both collectors for an open workday. Kept in one place so attendance,
 * activity and screenshot capture can never drift out of sync.
 */
async function beginTracking(attendanceId, startTime = null, forceReset = false) {
  if (!attendanceId) {
    console.warn('⚠️ beginTracking skipped: no attendanceId for the open workday');
    return;
  }
  // Minimum-version enforcement: an outdated agent must not start collectors
  // the server would refuse anyway (UPDATE_REQUIRED). The renderer shows the
  // blocking update prompt; the heartbeat clears this once the policy allows.
  if (updateManager.isUpdateRequired()) {
    console.warn('⛔ [Agent] beginTracking blocked — agent below minimum supported version');
    sendToRenderer('agent-update-status', updateManager.getState());
    return;
  }
  // Remembered so the capture watchdog can revive a stopped engine (a missed
  // poller transition or a tracker crash must never leave capture on standby
  // for the rest of the day).
  appState.attendanceId = attendanceId;

  if (activityTracker) {
    try {
      activityTracker.start(attendanceId, startTime, forceReset);
    } catch (error) {
      console.warn('Activity tracker failed to start:', error.message);
    }
  }

  syncTrackerTotalsFromServer().catch(() => {});

  // Restore the task the employee had selected before the app restarted.
  const rawStoredTaskId = store.get('activeTaskId');
  const storedTaskId =
    rawStoredTaskId && rawStoredTaskId !== 'undefined' && rawStoredTaskId !== 'null'
      ? String(rawStoredTaskId)
      : null;
  if (rawStoredTaskId && !storedTaskId) {
    store.set('activeTaskId', null);
  }
  if (storedTaskId) {
    if (activityTracker) activityTracker.setActiveTask(storedTaskId);
    if (screenshotEngine) screenshotEngine.setActiveTask(storedTaskId);
  }

  if (screenshotEngine) {
    try {
      await screenshotEngine.start(attendanceId);
    } catch (error) {
      console.warn('Screenshot engine failed to start:', error.message);
    }
  }

  refreshTasks().catch(() => {});
}

async function endTracking() {
  if (activityTracker) {
    await activityTracker.stop();
  }
  if (screenshotEngine) {
    screenshotEngine.stop();
  }
}

async function syncTrackerTotalsFromServer() {
  if (!apiService || !activityTracker || !appState.isLoggedIn) return null;
  const res = await apiService.getDailySummary();
  if (res && res.success && res.summary && res.summary.metrics) {
    const m = res.summary.metrics;
    activityTracker.reconcileTodayTotals({
      mouseEvents: m.mouseEvents,
      keyboardEvents: m.keystrokes,
      dateKey: res.summary.date,
      attendanceId: appState.attendanceId
    });
  }
  return res;
}

async function refreshTasks() {
  if (!apiService) return { success: false, tasks: [], aims: [] };
  const result = await apiService.fetchMyTasks();
  if (result.success) {
    assignedTasks = result.tasks || [];
    assignedAims = result.aims || [];
    sendToRenderer('tasks-updated', { tasks: assignedTasks, aims: assignedAims });
  }
  return result;
}

// IPC Handlers
ipcMain.handle('get-consent-status', () => {
  return appState.consentGiven;
});

ipcMain.handle('give-consent', () => {
  appState.consentGiven = true;
  store.set('consentGiven', true);
  return { success: true };
});

ipcMain.handle('login', async (event, credentials) => {
  try {
    const result = await apiService.login(credentials);
    
    if (result.success) {
      appState.isLoggedIn = true;
      appState.user = result.user;
      store.set('authToken', result.token);
      store.set('user', result.user);
      store.set('savedCredentials', credentials);
      apiService.setAuthToken(result.token);
      store.set('apiBaseUrl', apiService.getBaseUrl());
      if (attendancePoller) {
        attendancePoller.sessionInvalidNotified = false;
        attendancePoller.lastRecoveryAttemptAt = 0;
      }
      
      startAttendancePoller();
      startAgentHeartbeat();
      
      const currentStatus = await apiService.checkAttendanceStatus();
      if (currentStatus.dayStarted && !appState.isDayStarted) {
        console.log('🟢 Day already started on backend! Syncing...');
        appState.isDayStarted = true;
        await beginTracking(currentStatus.attendanceId);
      }
      
      updateTrayMenu();
      
      if (mainWindow) {
        mainWindow.webContents.send('day-status-changed', { 
          dayStarted: appState.isDayStarted,
          attendanceId: currentStatus.attendanceId 
        });
      }
    }
    
    return result;
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('logout', async () => {
  if (attendancePoller) {
    attendancePoller.stop();
  }
  stopAgentHeartbeat();

  // Notify the backend BEFORE dropping the token: clearing agentInstalled is
  // what makes the web app's "Download Agent" button come back after logout.
  try { await apiService.notifyUninstall(); } catch (e) { /* best-effort */ }

  if (appState.isDayStarted) {
    await Promise.resolve(endTracking());
    appState.isDayStarted = false;
    appState.startTime = null;
  }
  
  appState.isLoggedIn = false;
  appState.user = null;
  appState.startTime = null;
  store.delete('authToken');
  store.delete('savedCredentials');
  store.delete('apiBaseUrl');
  if (activityTracker) {
    activityTracker.clearPersistedTotals();
  }
  apiService.setAuthToken(null);
  updateTrayMenu();
  
  return { success: true };
});

ipcMain.handle('start-day', async (event, payload) => {
  try {
    // Mandatory update gate: refuse to start a monitored day while the
    // server's minimum-version floor is not met (server would reject it too).
    if (updateManager.isUpdateRequired()) {
      const release = updateManager.release || {};
      return {
        success: false,
        code: 'UPDATE_REQUIRED',
        error: `Agent update required (v${release.installed_version || 'unknown'} → v${release.latest_version || 'latest'}). Update the agent, then retry.`,
        update: release
      };
    }
    const result = await apiService.startDay(payload || {});
    if (result.success) {
      appState.isDayStarted = true;
      appState.dayEndedToday = false;
      appState.startTime = result.startTime || new Date().toISOString();
      appState.endTime = null;
      await beginTracking(result.attendanceId, appState.startTime, true);
      if (attendancePoller) {
        attendancePoller.currentStatus.dayStarted = true;
        attendancePoller.currentStatus.dayEndedToday = false;
        attendancePoller.currentStatus.attendanceId = result.attendanceId || null;
        attendancePoller.currentStatus.startTime = appState.startTime;
        attendancePoller.currentStatus.endTime = null;
      }
      updateTrayMenu();
      sendToRenderer('day-status-changed', {
        dayStarted: true,
        dayEndedToday: false,
        attendanceId: result.attendanceId || null,
        startTime: appState.startTime
      });
    }
    return result;
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('end-day', async () => {
  try {
    const result = await apiService.endDay();
    if (result.success) {
      const endTimeIso = (result.data && result.data.endTime) || new Date().toISOString();
      appState.isDayStarted = false;
      appState.dayEndedToday = true;
      appState.endTime = endTimeIso;
      await endTracking();
      if (attendancePoller) {
        attendancePoller.currentStatus.dayStarted = false;
        attendancePoller.currentStatus.dayEndedToday = true;
        attendancePoller.currentStatus.attendanceId = null;
        attendancePoller.currentStatus.endTime = endTimeIso;
      }
      updateTrayMenu();
      sendToRenderer('day-status-changed', {
        dayStarted: false,
        dayEndedToday: true,
        startTime: appState.startTime,
        endTime: endTimeIso
      });
    }
    return result;
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('get-daily-summary', async () => {
  try {
    const res = await apiService.getDailySummary();
    if (res && res.success && res.summary && res.summary.metrics && activityTracker) {
      const m = res.summary.metrics;
      activityTracker.reconcileTodayTotals({
        mouseEvents: m.mouseEvents,
        keyboardEvents: m.keystrokes,
        dateKey: res.summary.date,
        attendanceId: appState.attendanceId
      });
    }
    return res;
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('submit-progress', async (event, payload) => {
  try {
    return await apiService.submitProgress(payload);
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('get-app-state', async () => {
  // Guarantee user info is loaded from token/store if not present or placeholder
  if (!appState.user || !appState.user.name || appState.user.name === 'Employee') {
    const tokenUser = apiService ? apiService.getUserFromToken() : null;
    const savedUser = store.get('user');
    if (tokenUser?.name && tokenUser.name !== 'Employee') {
      appState.user = { name: tokenUser.name, email: tokenUser.email || appState.user?.email || '' };
      store.set('user', appState.user);
    } else if (savedUser?.name && savedUser.name !== 'Employee') {
      appState.user = savedUser;
    }
  }

  if (appState.isLoggedIn && attendancePoller) {
    try {
      const currentStatus = await attendancePoller.forceCheck();
      appState.isDayStarted = currentStatus.dayStarted;
      appState.dayEndedToday = !!currentStatus.dayEndedToday;
      appState.startTime = currentStatus.startTime || null;
      appState.endTime = currentStatus.endTime || null;
      const tokenUser = apiService ? apiService.getUserFromToken() : null;
      const realName = currentStatus.userName || tokenUser?.name || appState.user?.name;
      const realEmail = currentStatus.userEmail || tokenUser?.email || appState.user?.email;
      if (realName && realName !== 'Employee') {
        appState.user = { 
          name: realName, 
          email: realEmail || '' 
        };
        store.set('user', appState.user);
      }
    } catch (error) {
      console.error('Error fetching app state:', error);
    }
  }
  
  const rawStoredTaskId = store.get('activeTaskId');
  const cleanStoredTaskId =
    rawStoredTaskId && rawStoredTaskId !== 'undefined' && rawStoredTaskId !== 'null'
      ? String(rawStoredTaskId)
      : null;
  if (rawStoredTaskId && !cleanStoredTaskId) {
    store.set('activeTaskId', null);
  }

  return {
    isLoggedIn: appState.isLoggedIn,
    isDayStarted: appState.isDayStarted,
    dayEndedToday: appState.dayEndedToday,
    user: appState.user,
    startTime: appState.startTime,
    endTime: appState.endTime,
    consentGiven: appState.consentGiven,
    activeTaskId: cleanStoredTaskId
  };
});

ipcMain.handle('get-tracking-stats', () => {
  if (activityTracker) {
    return activityTracker.getCurrentStats();
  }
  return null;
});

ipcMain.handle('get-tasks', async () => {
  if (assignedTasks.length === 0) {
    await refreshTasks().catch(() => {});
  }
  return { tasks: assignedTasks, aims: assignedAims };
});

ipcMain.handle('set-active-task', (event, taskId) => {
  const normalizedTaskId =
    taskId && taskId !== 'undefined' && taskId !== 'null' ? String(taskId) : null;
  if (activityTracker) {
    activityTracker.setActiveTask(normalizedTaskId);
  }
  if (screenshotEngine) {
    screenshotEngine.setActiveTask(normalizedTaskId);
  }
  store.set('activeTaskId', normalizedTaskId);
  return { success: true, activeTaskId: normalizedTaskId };
});

ipcMain.handle('get-screenshot-status', () => {
  return screenshotEngine ? screenshotEngine.getStatus() : null;
});

ipcMain.handle('capture-now', async () => {
  if (!screenshotEngine || !appState.isDayStarted) {
    return { captured: false, reason: 'day_not_active' };
  }
  return screenshotEngine.captureOnce('manual');
});

// App lifecycle
app.on('open-url', (event) => { event.preventDefault(); if (mainWindow && !mainWindow.isDestroyed()) { mainWindow.show(); mainWindow.focus(); } });
app.whenReady().then(async () => {
  try { app.setAsDefaultProtocolClient('niyantran'); } catch (e) { console.warn('protocol register failed', e && e.message); }
  // Allow geolocation requests from the trusted local Electron renderer on macOS/Linux.
  try {
    if (session && session.defaultSession) {
      session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
        if (permission === 'geolocation') {
          return callback(true);
        }
        return callback(false);
      });
    }
  } catch (e) {
    console.warn('Could not configure geolocation permission handler:', e && e.message);
  }

  // Register Chromium/OS geolocation fallback for macOS & Linux.
  setRendererLocationProvider(async () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      return { error: 'Agent window is not ready to read location.' };
    }
    return mainWindow.webContents.executeJavaScript(`
      new Promise((resolve) => {
        if (!navigator || !navigator.geolocation) {
          resolve({ error: 'Geolocation API is unavailable in this environment.' });
          return;
        }
        navigator.geolocation.getCurrentPosition(
          (pos) => resolve({
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            accuracy: pos.coords.accuracy,
            source: ${JSON.stringify(process.platform === 'darwin' ? 'macos' : 'linux')}
          }),
          (err) => resolve({ error: (err && err.message) || 'Location permission denied or unavailable.' }),
          { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
        );
      })
    `);
  });

  const hasLock = await lockReady;
  if (!hasLock) {
    console.warn('⛔ Another agent instance owns the lock and is not older than this build — exiting.');
    app.quit();
    return;
  }
  if (!gotSingleInstanceLock) registerSecondInstanceHandler();

  // 1. Setup auto-start on PC boot (Windows, macOS, and Linux XDG autostart)
  if (envConfig.AGENT_AUTO_START_ON_BOOT !== 'false') {
    try {
      if (process.platform === 'win32') {
        // Electron 28 writes the Run entry by joining path + args with no
        // quoting, so dev builds (`electron .`) must pass the app path as a
        // quoted arg — otherwise the boot launch starts a bare electron.exe
        // with nothing to run.
        const launchArgs = app.isPackaged ? [] : [`"${app.getAppPath()}"`];
        app.setLoginItemSettings({
          openAtLogin: true,
          path: process.execPath,
          args: launchArgs
        });
        console.log('✓ Configured to launch automatically on Windows boot');
      } else if (process.platform === 'darwin' && app.isPackaged) {
        app.setLoginItemSettings({
          openAtLogin: true,
          openAsHidden: false
        });
        console.log('✓ Configured to launch automatically on macOS login');
      } else if (process.platform === 'linux' && app.isPackaged) {
        const autostartDir = path.join(os.homedir(), '.config', 'autostart');
        const desktopFile = path.join(autostartDir, 'niyantran-activity-agent.desktop');
        const execTarget = process.env.APPIMAGE || process.execPath;
        fs.mkdirSync(autostartDir, { recursive: true });
        fs.writeFileSync(
          desktopFile,
          [
            '[Desktop Entry]',
            'Type=Application',
            'Name=Employee Activity Agent',
            `Exec="${execTarget}" --no-sandbox`,
            'Terminal=false',
            'X-GNOME-Autostart-enabled=true'
          ].join('\n') + '\n',
          'utf8'
        );
        console.log('✓ Configured Linux XDG autostart entry');
      }
    } catch (e) {
      console.warn('Could not set OS auto-start:', e.message);
    }
  }

  // 2. Initialize services
  apiService = new ApiService();

  // Reuse the backend that accepted the last successful login. Without this
  // the agent could restore a token issued by one database against a
  // different deployment and show no employee record/tasks.
  const savedBaseUrl = store.get('apiBaseUrl');
  if (savedBaseUrl) {
    apiService.setBaseUrl(savedBaseUrl);
    console.log('✓ Reusing saved backend:', savedBaseUrl);
  }

  activityTracker = new ActivityTracker(apiService, { store });

  // TRINETRA periodic capture engine (starts/stops with the workday)
  screenshotEngine = new ScreenshotEngine(apiService);
  screenshotEngine.on('status', (status) => sendToRenderer('screenshot-status', status));

  // 3. Show the UI immediately. Session recovery below performs network calls
  // that can take seconds (or time out at 30s), so creating the window first
  // is what makes the agent appear on launch instead of silently starting.
  createWindow();
  createTray();
  startLocalStatusServer();
  startCaptureWatchdog();

  // 4. Mark consent as automatically given
  store.set('consentGiven', true);
  appState.consentGiven = true;

  // 5. Automatic session recovery / login
  const savedToken = store.get('authToken');
  const savedUser = store.get('user');
  const savedCredentials = store.get('savedCredentials') || 
    (envConfig.AGENT_AUTO_LOGIN_EMAIL && envConfig.AGENT_AUTO_LOGIN_PASSWORD ? {
      email: envConfig.AGENT_AUTO_LOGIN_EMAIL,
      password: envConfig.AGENT_AUTO_LOGIN_PASSWORD
    } : null);

  let sessionRestored = false;

  if (savedToken) {
    apiService.setAuthToken(savedToken);

    // Confirm the token belongs to an account that exists on THIS backend
    // before restoring. A shared JWT_SECRET can make a token issued by
    // another deployment verify while the employee record does not exist
    // there, which showed up as an agent with no tasks/records.
    const session = await apiService.verifySession();
    let status;

    if (session.valid) {
      store.set('apiBaseUrl', apiService.getBaseUrl());
      status = await apiService.checkAttendanceStatus();
    } else if (session.network) {
      // Backend unreachable right now (typical at boot). Keep the previous
      // behaviour: restore the session and let the poller reconcile.
      status = await apiService.checkAttendanceStatus();
    } else {
      console.log(`⚠️ Saved token rejected by ${apiService.getBaseUrl()}: ${session.error}. Re-login required...`);
      status = { error: true, errorMessage: `401 ${session.error}` };
    }

    if (status.error && isAuthFailure(status)) {
      // Rejected token: fall through to the saved-credentials re-login below.
      // The old try/catch around this call never fired because the helper
      // swallows HTTP errors, so expired tokens used to skip re-login and
      // leave the agent polling with a dead token — launched, never tracking.
      console.log('⚠️ Saved token expired, attempting automatic re-login...');
    } else if (status.error) {
      // Server unreachable right now (typical at boot before the network is
      // up). Keep the session; the poller reconciles day state and starts
      // tracking as soon as the server is reachable again.
      console.log('⚠️ Server unreachable at startup — restoring session, poller will sync when it reconnects...');
      const tokenUser = apiService.getUserFromToken();
      appState.isLoggedIn = true;
      appState.user = {
        name: tokenUser?.name || savedUser?.name || savedCredentials?.email?.split('@')[0] || 'Employee',
        email: tokenUser?.email || savedUser?.email || savedCredentials?.email || ''
      };
      sessionRestored = true;
      startAttendancePoller();
      startAgentHeartbeat();
      updateTrayMenu();
      sendToRenderer('show-dashboard', { user: appState.user });
    } else {
      const tokenUser = apiService.getUserFromToken();
      appState.isLoggedIn = true;
      appState.startTime = status.startTime || null;
      appState.endTime = status.endTime || null;
      appState.dayEndedToday = !!status.dayEndedToday;
      appState.user = {
        name: status.userName || tokenUser?.name || savedUser?.name || savedCredentials?.email?.split('@')[0] || 'Employee',
        email: status.userEmail || tokenUser?.email || savedUser?.email || savedCredentials?.email || ''
      };
      sessionRestored = true;
      store.set('apiBaseUrl', apiService.getBaseUrl());
      console.log(`✓ Automatically restored session for: ${appState.user.name} (${appState.user.email})`);

        startAttendancePoller();
        startAgentHeartbeat();
        const activeDevice = status.activeDevice || null;
        const ownsWorkday = !activeDevice || activeDevice.deviceType !== 'Mobile';
        if (attendancePoller) {
        // Seed the poller with the fresh status so its first poll does not
        // re-emit a day-started transition for a day that is already active.
        attendancePoller.currentStatus = {
          dayStarted: !!status.dayStarted,
          dayEndedToday: !!status.dayEndedToday,
          attendanceId: status.attendanceId || null,
          startTime: status.startTime || null,
          endTime: status.endTime || null,
          workLocation: status.workLocation || null,
          userName: appState.user.name,
          userEmail: appState.user.email,
          activeDevice,
          ownsWorkday,
          trackingActive: Boolean(status.dayStarted && ownsWorkday)
        };
      }

      if (status.dayStarted) {
        appState.isDayStarted = true;
        if (ownsWorkday) {
          console.log('🟢 Workday is active! Starting tracking automatically...');
          appState.isDayPaused = false;
          await beginTracking(status.attendanceId, status.startTime, false);
        } else {
          console.log('⏸️ Workday started on Mobile — desktop tracking paused until switched to PC.');
          appState.isDayPaused = true;
        }
      }

      updateTrayMenu();
      // The window was created before this restore ran, so tell the renderer
      // to flip from the login screen to the dashboard now that we are in.
      sendToRenderer('show-dashboard', { user: appState.user });
    }
  }

  if (!sessionRestored && savedCredentials) {
    console.log('🔐 Auto-logging in with saved credentials for:', savedCredentials.email);
    try {
      const result = await apiService.login(savedCredentials);
      if (result.success) {
        appState.isLoggedIn = true;
        appState.user = result.user;
        store.set('authToken', result.token);
        store.set('user', result.user);
        store.set('savedCredentials', savedCredentials);
        apiService.setAuthToken(result.token);
        store.set('apiBaseUrl', apiService.getBaseUrl());
        sessionRestored = true;
        console.log('✓ Automatic login successful!');

        startAttendancePoller();
        startAgentHeartbeat();

        const status = await apiService.checkAttendanceStatus();
        const activeDevice = status.activeDevice || null;
        const ownsWorkday = !activeDevice || activeDevice.deviceType !== 'Mobile';
        if (attendancePoller) {
          attendancePoller.currentStatus = {
            dayStarted: !!status.dayStarted,
            dayEndedToday: !!status.dayEndedToday,
            attendanceId: status.attendanceId || null,
            startTime: status.startTime || null,
            endTime: status.endTime || null,
            workLocation: status.workLocation || null,
            userName: appState.user.name,
            userEmail: appState.user.email,
            activeDevice,
            ownsWorkday,
            trackingActive: Boolean(status.dayStarted && ownsWorkday)
          };
        }
        if (status.dayStarted) {
          appState.isDayStarted = true;
          if (ownsWorkday) {
            console.log('🟢 Workday is active! Starting tracking automatically...');
            appState.isDayPaused = false;
            await beginTracking(status.attendanceId, status.startTime, true);
          } else {
            console.log('⏸️ Workday started on Mobile — desktop tracking paused until switched to PC.');
            appState.isDayPaused = true;
          }
        }

        updateTrayMenu();
        sendToRenderer('show-dashboard', { user: appState.user });
      }
    } catch (err) {
      console.error('❌ Automatic login error:', err.message);
    }
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  // Don't quit on window close - keep running in tray
});

app.on('before-quit', () => {
  // Any quit path (tray Quit, /shutdown, installer teardown) must bypass the
  // window 'close' → hide-to-tray handler, otherwise app.quit() is aborted
  // and the old process keeps the lock and status port forever.
  app.isQuitting = true;
  if (activityTracker) {
    activityTracker.persistSessionTotals({ immediate: true });
  }
  endTracking();
  if (attendancePoller) {
    attendancePoller.stop();
  }
});

/**
 * Capture watchdog — self-heal "Capture: standby" during an open workday.
 *
 * The screenshot engine normally starts from beginTracking() on the poller's
 * day-started transition. A missed transition (a race while seeding the poller
 * at login) or a crash in the activity tracker used to leave the engine stopped
 * for the entire day with no retry. With the workday open and desktop-owned,
 * a stopped engine is always restarted — unless server policy forbids capture.
 */
let captureWatchdogTimer = null;

function startCaptureWatchdog() {
  if (captureWatchdogTimer) return;
  captureWatchdogTimer = setInterval(async () => {
    try {
      // Update enforcement pauses collectors — the watchdog must not fight it.
      if (updateManager.isUpdateRequired()) return;
      if (!appState.isDayStarted || appState.isDayPaused || !screenshotEngine) return;
      const attendanceId =
        appState.attendanceId ||
        (attendancePoller && attendancePoller.currentStatus && attendancePoller.currentStatus.attendanceId) ||
        null;
      if (!attendanceId) return;
      const status = screenshotEngine.getStatus();
      if (status.disabled || status.running) return;
      if (status.policy_allowed === false) return; // server policy says no capture
      console.log('🔁 Capture engine was on standby during an open workday — restarting it');
      await screenshotEngine.start(attendanceId);
    } catch (error) {
      console.warn('Capture watchdog error:', error.message);
    }
  }, 30 * 1000);
}

function startAgentHeartbeat() {
  if (agentHeartbeatTimer) return;
  const send = async () => {
    if (!appState.isLoggedIn) return;
    try {
      const response = await apiService.sendHeartbeat();
      // The heartbeat response carries the server's release decision
      // (latest vs minimum vs installed version). Fold it into the update
      // manager so the renderer prompt and enforcement stay in sync with the
      // server on the normal 30 s cadence — no extra polling needed.
      if (response && response.update) {
        const changed = updateManager.handleHeartbeatRelease(response.update);
        if (changed && updateManager.isUpdateRequired()) {
          await enforceUpdateRequired();
        } else if (changed && appState.updateEnforced && !updateManager.isUpdateRequired()) {
          // Admin lowered the floor (or the version was grandfathered in):
          // resume monitoring on the still-open workday.
          appState.updateEnforced = false;
          console.log('✅ [Agent] Version policy allows this agent again — resuming monitoring');
          if (appState.isDayStarted && appState.attendanceId) {
            await beginTracking(appState.attendanceId, appState.startTime, false);
          }
        }
      }
    } catch (e) { /* ignore */ }
  };
  send();
  agentHeartbeatTimer = setInterval(send, 30000);
}

/**
 * Local enforcement of the server's minimum-version floor: stop the
 * collectors so an outdated agent does not keep hammering an ingest API that
 * refuses it (the server independently blocks with UPDATE_REQUIRED), and tell
 * the renderer to show the blocking update prompt. The workday itself stays
 * open server-side; monitoring resumes after the employee updates and the
 * agent restarts.
 */
async function enforceUpdateRequired() {
  if (appState.updateEnforced) return;
  appState.updateEnforced = true;
  console.warn('⛔ [Agent] Below minimum supported version — pausing local monitoring until updated');
  if (appState.isDayStarted) {
    try { await endTracking(); } catch (e) { /* ignore */ }
  }
  sendToRenderer('agent-update-status', updateManager.getState());
}

function stopAgentHeartbeat() {
  if (agentHeartbeatTimer) {
    clearInterval(agentHeartbeatTimer);
    agentHeartbeatTimer = null;
  }
}

function startLocalStatusServer() {
  try {
    const server = http.createServer((req, res) => {
      if (req.url === '/status' || req.url === '/status/') {
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.end(JSON.stringify({
          status: 'ok',
          loggedIn: !!appState.isLoggedIn,
          version: AGENT_VERSION,
          pid: process.pid,
          // Which backend/database this agent is signed into, so the web app
          // can surface a mismatch instead of silently showing no records.
          backend: apiService ? apiService.getBaseUrl() : null
        }));
      } else if (req.url === '/location' || req.url === '/location/') {
        // Exact Windows Location fix for the web app's Start Day dialog.
        // Browsers on employee PCs frequently cannot produce any fix (Windows
        // Location service off, blocked network provider), while the agent's
        // Windows Location call works — so the dialog reads the fix from here
        // instead of the browser. Never an IP/approximate fallback.
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Access-Control-Allow-Origin', '*');
        (async () => {
          try {
            const loc = await resolveLocation({ allowCache: false });
            if (!loc) {
              res.end(JSON.stringify({ success: false, error: getLocationFailure() }));
              return;
            }
            res.end(JSON.stringify({
              success: true,
              latitude: loc.latitude,
              longitude: loc.longitude,
              accuracy: loc.accuracy,
              address: loc.address || '',
              source: loc.source || process.platform,
              timestamp: Date.now()
            }));
          } catch (e) {
            res.end(JSON.stringify({ success: false, error: getLocationFailure() }));
          }
        })();
      } else if (req.url === '/network' || req.url === '/network/') {
        // Office network attestation evidence (Tier 1): the Wi-Fi SSID/BSSID
        // this PC is joined to, its LAN address and the default gateway.
        // Read-only — no coordinates are produced here; the backend verifies
        // the request's own address before accepting an office start.
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Access-Control-Allow-Origin', '*');
        (async () => {
          try {
            const network = await getNetworkInfo({ allowCache: false });
            if (!network) {
              res.end(JSON.stringify({ success: false, error: 'Network details are unavailable on this PC.' }));
              return;
            }
            res.end(JSON.stringify({ success: true, network, timestamp: Date.now() }));
          } catch (e) {
            res.end(JSON.stringify({ success: false, error: 'Network details are unavailable on this PC.' }));
          }
        })();
      } else if (req.url === '/shutdown' || req.url === '/shutdown/') {
        // Called by the NSIS uninstaller: notify the backend (so the web
        // app's Download Agent button returns), then quit gracefully.
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.end(JSON.stringify({ status: 'shutting_down' }));
        (async () => {
          try {
            if (appState.isLoggedIn && apiService) await apiService.notifyUninstall();
          } catch (e) { /* best-effort */ }
          setTimeout(() => { try { app.quit(); } catch (e) { /* ignore */ } }, 300);
        })();
      } else {
        res.statusCode = 404;
        res.end();
      }
    });
    server.listen(48121, '127.0.0.1', () => {
      console.log('Local agent status server listening on 127.0.0.1:48121');
    });
    server.on('error', (e) => console.warn('Local status server error:', e && e.message));
  } catch (e) {
    console.warn('Failed to start local status server:', e && e.message);
  }
}

function startAttendancePoller() {
  if (!attendancePoller) {
    attendancePoller = new AttendanceStatusPoller(apiService);

    const handleStartOrRestart = (data, forceReset) => {
      console.log('🟢 Workday started! Attendance ID:', data.attendanceId);
      appState.isDayStarted = true;
      appState.dayEndedToday = false;
      appState.startTime = data.startTime || new Date().toISOString();
      appState.endTime = null;
      if (data.userName) {
        appState.user = { ...(appState.user || {}), name: data.userName, email: data.userEmail || appState.user?.email };
      }

      beginTracking(data.attendanceId, appState.startTime, forceReset).catch((error) =>
        console.warn('Failed to start tracking:', error.message)
      );

      updateTrayMenu();
      sendToRenderer('day-status-changed', {
        dayStarted: true,
        dayEndedToday: false,
        startTime: appState.startTime,
        user: appState.user
      });
    };

    attendancePoller.on('day-started', (data) => handleStartOrRestart(data, true));
    attendancePoller.on('day-restarted', (data) => handleStartOrRestart(data, true));

    // The workday was handed to the phone: keep the day open, pause collectors.
    attendancePoller.on('day-suspended', async (data = {}) => {
      console.log('⏸️ Workday now owned by Mobile. Pausing desktop monitoring...');
      await endTracking();
      appState.isDayPaused = true;
      updateTrayMenu();
      sendToRenderer('day-status-changed', {
        dayStarted: true,
        dayPaused: true,
        startTime: appState.startTime,
        activeDevice: data.activeDevice || null
      });
    });

    // Handed back to the laptop/PC: resume collectors without resetting counters.
    attendancePoller.on('day-resumed', (data = {}) => {
      console.log('▶️ Workday now owned by Laptop / PC. Resuming desktop monitoring...');
      appState.isDayPaused = false;
      handleStartOrRestart(data, false);
      sendToRenderer('day-status-changed', {
        dayStarted: true,
        dayPaused: false,
        startTime: appState.startTime,
        activeDevice: data.activeDevice || null
      });
    });

    attendancePoller.on('day-ended', async (data = {}) => {
      console.log('🔴 Workday ended! Stopping tracking...');
      appState.isDayStarted = false;
      appState.isDayPaused = false;
      appState.attendanceId = null;
      appState.dayEndedToday = Boolean(data.dayEndedToday ?? true);
      appState.startTime = data.startTime || appState.startTime;
      appState.endTime = data.endTime || new Date().toISOString();

      await endTracking();

      updateTrayMenu();
      sendToRenderer('day-status-changed', {
        dayStarted: false,
        dayEndedToday: appState.dayEndedToday,
        startTime: appState.startTime,
        endTime: appState.endTime
      });
    });

    attendancePoller.on('status-refreshed', (data = {}) => {
      appState.dayEndedToday = !!data.dayEndedToday;
      appState.startTime = data.startTime || null;
      appState.endTime = data.endTime || null;
      if (!data.dayStarted) appState.attendanceId = null;
      sendToRenderer('day-status-changed', {
        dayStarted: false,
        dayEndedToday: appState.dayEndedToday,
        startTime: appState.startTime,
        endTime: appState.endTime
      });
    });

    // Poller probed the other known backends with the saved token and found
    // the right deployment: persist it so future launches start there.
    attendancePoller.on('backend-recovered', (data = {}) => {
      const baseUrl = data.baseUrl || apiService.getBaseUrl();
      if (baseUrl) store.set('apiBaseUrl', baseUrl);
      console.log('✅ Agent backend recovered:', baseUrl);
    });

    // Token rejected by every reachable backend: re-login with saved
    // credentials (which themselves probe all backends) instead of leaving
    // the agent stuck polling with an expired token.
    attendancePoller.on('session-invalid', async () => {
      if (reauthInFlight) return;
      const savedCredentials = store.get('savedCredentials');
      if (!savedCredentials) return;
      reauthInFlight = true;
      try {
        const result = await apiService.login(savedCredentials);
        if (result.success) {
          apiService.setAuthToken(result.token);
          store.set('authToken', result.token);
          store.set('user', result.user);
          store.set('apiBaseUrl', apiService.getBaseUrl());
          appState.user = result.user || appState.user;
          if (attendancePoller) {
            attendancePoller.sessionInvalidNotified = false;
            attendancePoller.lastRecoveryAttemptAt = 0;
          }
          console.log('✅ Automatic re-login after session rejection succeeded:', apiService.getBaseUrl());
        } else {
          console.warn('Automatic re-login failed:', result.error);
        }
      } catch (error) {
        console.warn('Automatic re-login error:', error.message);
      } finally {
        reauthInFlight = false;
      }
    });
  }
  
  attendancePoller.start();
}

process.on('uncaughtException', (error) => {
  console.error('Uncaught exception:', error);
});

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection:', reason);
});
