// Renderer Application Logic

let currentScreen = 'consent';
let statsInterval = null;
let activeTimerInterval = null;
let summarySyncInterval = null;
let alertAutoHideTimer = null;

let currentAppState = {
  isLoggedIn: false,
  user: null,
  isDayStarted: false,
  startTime: null
};

let dailySummaryState = {
  baseActiveSeconds: null,
  syncedAtMs: null,
  productivityScore: 0,
  idleSeconds: 0,
  rawIdleSeconds: 0,
  startTimeIso: null,
  latestSummary: null
};

let cachedTasks = [];

/**
 * End Day is gated behind a daily progress submission. The flag is set only
 * after a progress update is successfully saved for the current work day, so
 * an employee can never close the day without recording progress.
 */
let endDayProgressConfirmed = false;

/**
 * Backend task payloads use `id`; local/aim payloads use `_id`.
 * Normalise so task selectors never end up with an "undefined" value.
 */
function getTaskId(task) {
  if (!task) return null;
  const id = task._id || task.id || task.task_id || null;
  return id && id !== 'undefined' && id !== 'null' ? String(id) : null;
}

/**
 * Initialize application on DOM load
 */
async function init() {
  console.log('Renderer initialized');

  try {
    const appState = await window.electronAPI.getAppState();
    currentAppState = appState || currentAppState;

    const consentGiven = await window.electronAPI.getConsentStatus();

    if (!consentGiven) {
      showScreen('consent');
    } else if (!appState.isLoggedIn) {
      showScreen('login');
    } else {
      showScreen('dashboard');
      updateDashboard(appState);
      await refreshDailySummary();
      if (appState.isDayStarted) {
        startStatsUpdate();
        await loadTasks();
      } else {
        await loadTasks();
      }
      startSummarySync();
    }
  } catch (error) {
    console.error('Init error:', error);
    showScreen('login');
  }

  setupEventListeners();
  updateTodayDateBadge();

  // Prime the stats panel immediately (idle shows 0m until tracking starts).
  updateStats();

  // Prime the auto-update status; the heartbeat keeps it fresh afterwards.
  try {
    const updateState = await window.electronAPI.getUpdateStatus();
    renderUpdateStatus(updateState);
  } catch (e) { /* ignore */ }
}

/**
 * Show a specific screen
 */
function showScreen(screenName) {
  document.querySelectorAll('.screen').forEach((screen) => {
    screen.classList.remove('active');
  });

  const targetScreen = document.getElementById(`${screenName}Screen`);
  if (targetScreen) {
    targetScreen.classList.add('active');
    currentScreen = screenName;
  }
}

/**
 * Show inline alert on login screen
 */
function showLoginError(message) {
  const errEl = document.getElementById('loginError');
  const textEl = document.getElementById('loginErrorText');
  if (!errEl || !textEl) return;

  textEl.textContent = message;
  errEl.classList.add('visible');

  setTimeout(() => {
    errEl.classList.remove('visible');
  }, 6000);
}

/**
 * Show inline feedback alert directly on dashboard screen
 * @param {'error'|'success'|'warning'|'info'} type
 * @param {string} message
 */
function showDashboardAlert(type, message) {
  const banner = document.getElementById('dashboardAlert');
  const textEl = document.getElementById('dashboardAlertText');
  if (!banner || !textEl) return;

  if (alertAutoHideTimer) {
    clearTimeout(alertAutoHideTimer);
    alertAutoHideTimer = null;
  }

  banner.className = `alert-banner visible ${type || 'info'}`;
  textEl.textContent = message;

  if (type === 'success' || type === 'info') {
    alertAutoHideTimer = setTimeout(() => {
      hideDashboardAlert();
    }, 6000);
  }
}

function hideDashboardAlert() {
  const banner = document.getElementById('dashboardAlert');
  if (banner) {
    banner.className = 'alert-banner';
  }
}

/* ──────────────── Auto-update (agent version policy) ──────────────── */
// The main process pushes 'agent-update-status' whenever the heartbeat's
// release decision changes; init() also primes it once at startup.
let updateUiState = {
  updateAvailable: false,
  updateRequired: false,
  updateDismissed: false,
  downloading: false,
  autoUpdating: false,
  statusPhase: 'idle',
  lastError: null,
  autoUpdateEnabled: false,
  installedVersion: null,
  latestVersion: null,
  minimumVersion: null,
  releaseNotes: ''
};
let lastAlertedUpdateVersion = null;

function renderUpdateStatus(state) {
  const prevVersion = updateUiState.latestVersion;
  if (state && typeof state === 'object') {
    const versionChanged = state.latestVersion && state.latestVersion !== prevVersion;
    updateUiState = {
      ...updateUiState,
      ...state,
      // Un-dismiss if a newer version rolled out
      updateDismissed: versionChanged ? false : updateUiState.updateDismissed
    };
  }

  const overlay = document.getElementById('updateRequiredOverlay');
  const banner = document.getElementById('updateBanner');
  const bannerTitle = banner ? banner.querySelector('.update-banner-body strong') : null;
  const updateNowBtn = document.getElementById('updateNowBtn');
  const updateRequiredBtn = document.getElementById('updateRequiredBtn');

  // Show an immediate dashboard alert once per newly discovered release version
  if (
    updateUiState.updateAvailable === true &&
    updateUiState.latestVersion &&
    lastAlertedUpdateVersion !== updateUiState.latestVersion &&
    currentScreen === 'dashboard'
  ) {
    lastAlertedUpdateVersion = updateUiState.latestVersion;
    showDashboardAlert(
      updateUiState.updateRequired ? 'warning' : 'info',
      updateUiState.autoUpdateEnabled
        ? `Update v${updateUiState.latestVersion} available — downloading & installing automatically...`
        : `Update v${updateUiState.latestVersion} is available! Please click Update Now.`
    );
  }

  const phaseText = (() => {
    if (updateUiState.statusPhase === 'downloading') {
      return updateUiState.autoUpdating
        ? `Auto-downloading v${updateUiState.latestVersion || ''}…`
        : `Downloading v${updateUiState.latestVersion || ''}…`;
    }
    if (updateUiState.statusPhase === 'verifying') {
      return 'Verifying installer checksum (SHA-256)…';
    }
    if (updateUiState.statusPhase === 'installing') {
      return 'Opening verified installer…';
    }
    if (updateUiState.statusPhase === 'launched') {
      return '✅ Verified installer opened — follow the installer window to finish updating.';
    }
    if (updateUiState.statusPhase === 'error' && updateUiState.lastError) {
      return `❌ ${updateUiState.lastError}`;
    }
    return '';
  })();

  ['updateProgress', 'updateRequiredProgress'].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (phaseText) {
      el.style.display = 'block';
      el.textContent = phaseText;
      el.classList.toggle('error', updateUiState.statusPhase === 'error');
    } else if (!updateUiState.downloading) {
      el.style.display = 'none';
      el.textContent = '';
      el.classList.remove('error');
    }
  });

  [updateNowBtn, updateRequiredBtn].forEach((btn) => {
    if (!btn) return;
    btn.disabled = updateUiState.downloading === true;
    btn.textContent = updateUiState.downloading
      ? (updateUiState.statusPhase === 'installing' ? 'Installing…' : 'Updating…')
      : (updateUiState.statusPhase === 'error' ? 'Retry Update' : 'Update Now');
  });

  // Blocking prompt: server's minimum-version floor is not met, monitoring
  // is paused until the employee updates.
  if (overlay) {
    const required = updateUiState.updateRequired === true;
    overlay.style.display = required ? 'flex' : 'none';
    const detail = document.getElementById('updateRequiredText');
    if (detail && required) {
      detail.textContent =
        `Your agent (v${updateUiState.installedVersion || 'unknown'}) is below the minimum supported ` +
        `version (v${updateUiState.minimumVersion || 'unknown'}). Monitoring is paused until you ` +
        `update to v${updateUiState.latestVersion || 'the latest version'}.` +
        (updateUiState.releaseNotes ? ` — ${updateUiState.releaseNotes}` : '');
    }
  }

  // Non-blocking banner: a newer version exists but the current one still
  // meets the policy. Dismissible until the next version change (kept visible while downloading).
  if (banner) {
    const show = updateUiState.updateAvailable === true &&
      updateUiState.updateRequired !== true &&
      (!updateUiState.updateDismissed || updateUiState.downloading || updateUiState.statusPhase === 'error');
    banner.style.display = show ? 'flex' : 'none';
    if (bannerTitle && show) {
      bannerTitle.textContent = updateUiState.downloading
        ? 'Auto-updating Infiverse Agent…'
        : 'Agent update available — Please update';
    }
    const detail = document.getElementById('updateBannerDetail');
    if (detail && show) {
      detail.textContent = `v${updateUiState.installedVersion || '?'} → v${updateUiState.latestVersion || 'latest'}` +
        (updateUiState.releaseNotes ? ` · ${updateUiState.releaseNotes}` : '');
    }
  }
}

/**
 * Download the installer, verify its sha256 against the server-published
 * checksum and run it. The main process restarts the agent afterwards.
 */
async function runAgentUpdate() {
  const requiredMode = updateUiState.updateRequired === true;
  const progress = document.getElementById(requiredMode ? 'updateRequiredProgress' : 'updateProgress');
  const buttons = ['updateNowBtn', 'updateRequiredBtn']
    .map((id) => document.getElementById(id))
    .filter(Boolean);
  buttons.forEach((button) => { button.disabled = true; });
  updateUiState.downloading = true;
  if (progress) {
    progress.classList.remove('error');
    progress.style.display = 'block';
    progress.textContent = 'Downloading and verifying the installer…';
  }

  try {
    const result = await window.electronAPI.runAgentUpdate();
    if (result && result.success) {
      if (progress) {
        progress.textContent = '✅ Verified installer opened — follow the installer window to finish updating.';
      }
      updateUiState.downloading = false;
      buttons.forEach((button) => { button.disabled = false; });
    } else {
      if (progress) {
        progress.classList.add('error');
        progress.textContent = `❌ ${(result && result.error) || 'Update failed'}`;
      }
      updateUiState.downloading = false;
      buttons.forEach((button) => { button.disabled = false; });
    }
  } catch (error) {
    if (progress) {
      progress.classList.add('error');
      progress.textContent = `❌ ${error.message || 'Update failed'}`;
    }
    updateUiState.downloading = false;
    buttons.forEach((button) => { button.disabled = false; });
  }
}

/**
 * Format duration in seconds to readable Hh MMm SSs
 */
function formatDurationSeconds(totalSeconds) {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds || 0));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const seconds = safeSeconds % 60;

  return `${hours}h ${String(minutes).padStart(2, '0')}m ${String(seconds).padStart(2, '0')}s`;
}

/**
 * Format ISO timestamp to local HH:MM
 */
function formatClockTime(isoString) {
  if (!isoString) return '--:--';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '--:--';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/**
 * Update header date badge
 */
function updateTodayDateBadge() {
  const badge = document.getElementById('todayDateBadge');
  if (!badge) return;
  const now = new Date();
  badge.textContent = now.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

/**
 * Fetch authoritative daily summary from backend
 */
async function refreshDailySummary() {
  if (!window.electronAPI.getDailySummary) return;

  try {
    const res = await window.electronAPI.getDailySummary();
    if (res && res.success && res.summary && res.summary.metrics) {
      const m = res.summary.metrics;
      dailySummaryState.baseActiveSeconds = Number(m.activeSeconds || 0);
      dailySummaryState.syncedAtMs = Date.now();
      dailySummaryState.productivityScore = Number(m.dayProductivity?.score ?? m.productivityScore ?? 0);
      dailySummaryState.idleSeconds = Math.max(0, Number(m.idleSeconds || 0));
      dailySummaryState.rawIdleSeconds = Math.max(0, Number(m.rawIdleSeconds || 0));
      dailySummaryState.latestSummary = res.summary;
      updateActiveTimeUI();
      updateIdleTimeUI();
      updateStats({ skipIdleSync: false });
      renderDayEndSummaryCard(res.summary);
    }
  } catch (error) {
    console.warn('Could not refresh daily summary:', error.message);
  }
}

function renderDayEndSummaryCard(summary = dailySummaryState.latestSummary) {
  const card = document.getElementById('dayEndSummaryCard');
  if (!card) return;

  const isStarted = Boolean(currentAppState.isDayStarted);
  if (isStarted) {
    card.classList.remove('visible');
    return;
  }

  const m = (summary && summary.metrics) || {};
  const tc = (summary && summary.taskCounts) || {};
  const ws = (summary && summary.workSummary) || {};
  const hasSummaryData =
    Boolean(currentAppState.dayEndedToday) ||
    Number(m.activeSeconds || 0) > 0 ||
    Number(m.keystrokes || 0) > 0 ||
    Number(ws.updatesCount || 0) > 0;

  if (!hasSummaryData) {
    card.classList.remove('visible');
    return;
  }

  const hoursEl = document.getElementById('summaryHours');
  const prodEl = document.getElementById('summaryProd');
  const keysEl = document.getElementById('summaryKeys');
  const mouseEl = document.getElementById('summaryMouse');
  const effBadge = document.getElementById('summaryEffBadge');
  const tasksLine = document.getElementById('summaryTasksLine');
  const noteLine = document.getElementById('summaryWorkNote');

  if (hoursEl) hoursEl.textContent = m.activeHoursFormatted || formatDurationSeconds(m.activeSeconds || 0);
  if (prodEl) prodEl.textContent = `${Number(m.dayProductivity?.score ?? m.productivityScore ?? 0)}%`;
  if (keysEl) keysEl.textContent = Number(m.keystrokes || 0).toLocaleString();
  if (mouseEl) mouseEl.textContent = Number(m.mouseEvents || 0).toLocaleString();
  if (effBadge) effBadge.textContent = m.efficiencyLabel && m.efficiencyLabel !== 'No Activity' ? m.efficiencyLabel : 'Day Ended';
  if (tasksLine) {
    tasksLine.textContent = `Tasks Completed: ${tc.completed || 0} • Daily Progress: ${ws.progressPercentage || 0}% (${ws.updatesCount || 0} updates)`;
  }
  if (noteLine) {
    noteLine.textContent = ws.aim && ws.aim !== 'No aim set for today' ? ws.aim : '';
  }

  card.classList.add('visible');
}

/**
 * Recompute and render Today's Active Time card
 */
function updateActiveTimeUI() {
  const activeTimeDisplay = document.getElementById('activeTimeDisplay');
  const startTimeLabel = document.getElementById('startTimeLabel');
  const productivityBadge = document.getElementById('productivityBadge');
  const activeHeroCard = document.getElementById('activeHeroCard');

  if (!activeTimeDisplay) return;

  const isStarted = Boolean(currentAppState.isDayStarted);

  if (activeHeroCard) {
    activeHeroCard.classList.toggle('inactive-state', !isStarted);
  }

  let displaySeconds = 0;

  if (isStarted) {
    if (dailySummaryState.baseActiveSeconds !== null && dailySummaryState.syncedAtMs) {
      const elapsedSinceSync = Math.max(0, Math.floor((Date.now() - dailySummaryState.syncedAtMs) / 1000));
      displaySeconds = dailySummaryState.baseActiveSeconds + elapsedSinceSync;
    } else if (currentAppState.startTime) {
      const startMs = new Date(currentAppState.startTime).getTime();
      if (!Number.isNaN(startMs)) {
        displaySeconds = Math.max(0, Math.floor((Date.now() - startMs) / 1000));
      }
    }
  } else if (dailySummaryState.baseActiveSeconds !== null) {
    // Freeze at verified today total when day is ended or standby
    displaySeconds = dailySummaryState.baseActiveSeconds;
  }

  activeTimeDisplay.textContent = formatDurationSeconds(displaySeconds);

  if (startTimeLabel) {
    startTimeLabel.textContent = formatClockTime(currentAppState.startTime || dailySummaryState.startTimeIso);
  }

  if (productivityBadge) {
    const pct = dailySummaryState.productivityScore || 0;
    productivityBadge.textContent = `${pct}% Prod`;
  }
}

/**
 * Start live 1-second timer tick for active time display
 */
function startActiveTimerLoop() {
  updateActiveTimeUI();
  if (activeTimerInterval) return;

  activeTimerInterval = setInterval(() => {
    updateActiveTimeUI();
  }, 1000);
}

function stopActiveTimerLoop() {
  if (activeTimerInterval) {
    clearInterval(activeTimerInterval);
    activeTimerInterval = null;
  }
}

function formatIdleMinutes(totalSeconds) {
  const safeSeconds = Math.max(0, Number(totalSeconds) || 0);
  const mins = Math.floor(safeSeconds / 60);
  return `${mins}m`;
}

function updateIdleTimeUI(liveStats = null) {
  const idleTimeEl = document.getElementById('idleTime');
  if (!idleTimeEl) return;

  // Canonical counted idle time from backend daily-summary — identical to the
  // web dashboard (Team Overview / Daily View / Employee Detail Modal).
  const countedIdleSeconds = Math.max(0, Number(dailySummaryState.idleSeconds || 0));
  const rawIdleSeconds = Math.max(0, Number(dailySummaryState.rawIdleSeconds || 0));
  idleTimeEl.textContent = formatIdleMinutes(countedIdleSeconds);

  const countedMins = Math.floor(countedIdleSeconds / 60);
  const rawMins = Math.floor(rawIdleSeconds / 60);
  const liveStretchSec = liveStats && !liveStats.aiEngaged
    ? Math.max(0, Math.floor(Number(liveStats.idleSeconds) || 0))
    : 0;
  idleTimeEl.title = liveStretchSec > 0
    ? `Web Idle (after 1h grace): ${countedMins}m • Raw idle today: ${rawMins}m • Current idle: ${liveStretchSec}s`
    : `Web Idle (after 1h grace): ${countedMins}m • Raw idle today: ${rawMins}m`;
}

/**
 * Start periodic 10s backend daily-summary sync while on dashboard
 */
function startSummarySync() {
  if (summarySyncInterval) return;

  summarySyncInterval = setInterval(() => {
    if (currentScreen === 'dashboard' && currentAppState.isLoggedIn) {
      refreshDailySummary();
    }
  }, 10000);
}

function stopSummarySync() {
  if (summarySyncInterval) {
    clearInterval(summarySyncInterval);
    summarySyncInterval = null;
  }
}

/**
 * Setup UI event listeners
 */
function setupEventListeners() {
  const alertCloseBtn = document.getElementById('dashboardAlertClose');
  if (alertCloseBtn) {
    alertCloseBtn.addEventListener('click', hideDashboardAlert);
  }

  // Auto-update: Update Now buttons (banner + blocking overlay) and the
  // banner's dismiss (only available for the non-required case).
  const updateNowBtn = document.getElementById('updateNowBtn');
  if (updateNowBtn) {
    updateNowBtn.addEventListener('click', runAgentUpdate);
  }
  const updateRequiredBtn = document.getElementById('updateRequiredBtn');
  if (updateRequiredBtn) {
    updateRequiredBtn.addEventListener('click', runAgentUpdate);
  }
  const updateBannerClose = document.getElementById('updateBannerClose');
  if (updateBannerClose) {
    updateBannerClose.addEventListener('click', () => {
      updateUiState.updateDismissed = true;
      renderUpdateStatus(null);
    });
  }

  // Consent button
  const consentBtn = document.getElementById('consentBtn');
  if (consentBtn) {
    consentBtn.addEventListener('click', async () => {
      consentBtn.disabled = true;
      await window.electronAPI.giveConsent();
      const appState = await window.electronAPI.getAppState();
      currentAppState = appState || currentAppState;
      if (appState.isLoggedIn) {
        showScreen('dashboard');
        updateDashboard(appState);
        await refreshDailySummary();
        startSummarySync();
      } else {
        showScreen('login');
      }
      consentBtn.disabled = false;
    });
  }

  // Login button
  const loginBtn = document.getElementById('loginBtn');
  if (loginBtn) {
    loginBtn.addEventListener('click', async () => {
      const email = document.getElementById('email').value.trim();
      const password = document.getElementById('password').value;

      if (!email || !password) {
        showLoginError('Please enter your work email and password.');
        return;
      }

      loginBtn.disabled = true;
      loginBtn.textContent = 'Signing in...';

      const result = await window.electronAPI.login({ email, password });

      if (result.success) {
        const appState = await window.electronAPI.getAppState();
        currentAppState = appState || currentAppState;
        showScreen('dashboard');
        updateDashboard(appState);
        await refreshDailySummary();
        await loadTasks();
        startSummarySync();
        if (appState.isDayStarted) {
          startStatsUpdate();
        }
      } else {
        showLoginError(result.error || 'Login failed. Please check your credentials.');
      }

      loginBtn.disabled = false;
      loginBtn.textContent = 'Sign In';
    });

    const passwordInput = document.getElementById('password');
    if (passwordInput) {
      passwordInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') {
          loginBtn.click();
        }
      });
    }
  }

  // Start Day button
  const startDayBtn = document.getElementById('startDayBtn');
  if (startDayBtn) {
    startDayBtn.addEventListener('click', async () => {
      hideDashboardAlert();
      startDayBtn.disabled = true;
      const originalHtml = startDayBtn.innerHTML;
      startDayBtn.textContent = 'Starting Day...';

      const result = await window.electronAPI.startDay();

      if (result.success) {
        endDayProgressConfirmed = false;
        dailySummaryState.baseActiveSeconds = 0;
        dailySummaryState.syncedAtMs = Date.now();
        dailySummaryState.idleSeconds = 0;
        dailySummaryState.rawIdleSeconds = 0;
        dailySummaryState.latestSummary = null;

        const appState = await window.electronAPI.getAppState();
        currentAppState = appState || currentAppState;
        updateDashboard(appState);
        await refreshDailySummary();
        startStatsUpdate();
        await loadTasks();
        showDashboardAlert('success', 'Work day started! Activity tracking is now active.');
      } else {
        showDashboardAlert('error', result.error || 'Failed to start work day.');
      }

      startDayBtn.disabled = false;
      startDayBtn.innerHTML = originalHtml;
    });
  }

  // End Day button
  const endDayBtn = document.getElementById('endDayBtn');
  if (endDayBtn) {
    endDayBtn.addEventListener('click', async () => {
      await handleEndDayClick();
    });
  }

  // Quick Daily Progress drawer controls
  const cancelProgressBtn = document.getElementById('cancelProgressBtn');
  if (cancelProgressBtn) {
    cancelProgressBtn.addEventListener('click', () => {
      hideQuickProgressCard();
    });
  }

  const saveProgressEndBtn = document.getElementById('saveProgressEndBtn');
  if (saveProgressEndBtn) {
    saveProgressEndBtn.addEventListener('click', async () => {
      await handleSaveProgressAndEndDay();
    });
  }

  // Active Task dropdown
  const activeTaskSelect = document.getElementById('activeTaskSelect');
  if (activeTaskSelect && window.electronAPI.setActiveTask) {
    activeTaskSelect.addEventListener('change', async () => {
      const taskId = activeTaskSelect.value || null;
      await window.electronAPI.setActiveTask(taskId);
    });
  }

  // Logout button
  const logoutBtn = document.getElementById('logoutBtn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', async () => {
      stopStatsUpdate();
      stopActiveTimerLoop();
      stopSummarySync();
      hideQuickProgressCard();
      hideDashboardAlert();
      await window.electronAPI.logout();
      dailySummaryState = {
        baseActiveSeconds: null,
        syncedAtMs: null,
        productivityScore: 0,
        idleSeconds: 0,
        rawIdleSeconds: 0,
        startTimeIso: null,
        latestSummary: null
      };
      const summaryCard = document.getElementById('dayEndSummaryCard');
      if (summaryCard) summaryCard.classList.remove('visible');
      showScreen('login');
      document.getElementById('password').value = '';
    });
  }
}

/**
 * Execute End Day flow with clear UI feedback & daily progress fallback
 */
async function handleEndDayClick() {
  const endDayBtn = document.getElementById('endDayBtn');
  if (!endDayBtn) return;

  hideDashboardAlert();

  // Hard gate: progress must be recorded for today before the day may close.
  if (!endDayProgressConfirmed) {
    showDashboardAlert(
      'warning',
      'Daily progress is required to end the day. Submit the quick update below — your day cannot be closed without it.'
    );
    await openQuickProgressCard();
    return;
  }

  endDayBtn.disabled = true;
  const originalHtml = endDayBtn.innerHTML;
  endDayBtn.textContent = 'Ending Day...';

  try {
    const result = await window.electronAPI.endDay();

    if (result.success) {
      hideQuickProgressCard();
      stopStatsUpdate();
      const appState = await window.electronAPI.getAppState();
      currentAppState = appState || currentAppState;
      updateDashboard(appState);
      await refreshDailySummary();
      showDashboardAlert('success', result.message || 'Work day ended cleanly. Great work today!');
    } else if (result.code === 'PROGRESS_NOT_SET') {
      // Server still refuses: drop the local confirmation and force progress again.
      endDayProgressConfirmed = false;
      showDashboardAlert(
        'warning',
        'Daily progress update is required before ending your day. Fill out the quick update below or update it on the web Progress tab.'
      );
      await openQuickProgressCard();
    } else {
      showDashboardAlert('error', result.error || 'Failed to end day. Please try again.');
    }
  } catch (error) {
    showDashboardAlert('error', error.message || 'Unexpected error ending day.');
  } finally {
    endDayBtn.disabled = false;
    endDayBtn.innerHTML = originalHtml;
  }
}

/**
 * Open inline Quick Daily Progress card prefilled with user tasks
 */
async function openQuickProgressCard() {
  const card = document.getElementById('quickProgressCard');
  const select = document.getElementById('progressTaskSelect');
  const activeTaskSelect = document.getElementById('activeTaskSelect');
  if (!card || !select) return;

  if (cachedTasks.length === 0) {
    await loadTasks();
  }

  select.innerHTML = '';
  if (cachedTasks.length === 0) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'No assigned tasks found';
    select.appendChild(opt);
  } else {
    cachedTasks.forEach((task) => {
      const opt = document.createElement('option');
      opt.value = getTaskId(task) || '';
      opt.textContent = task.title || 'Untitled Task';
      select.appendChild(opt);
    });
    if (activeTaskSelect && activeTaskSelect.value) {
      select.value = activeTaskSelect.value;
    }
  }

  card.classList.add('visible');
  const notesEl = document.getElementById('progressNotes');
  if (notesEl) notesEl.focus();
}

function hideQuickProgressCard() {
  const card = document.getElementById('quickProgressCard');
  if (card) {
    card.classList.remove('visible');
  }
}

/**
 * Submit progress update and automatically retry End Day
 */
async function handleSaveProgressAndEndDay() {
  const saveBtn = document.getElementById('saveProgressEndBtn');
  let taskId = getTaskId({ id: document.getElementById('progressTaskSelect')?.value });
  const pct = document.getElementById('progressPercent')?.value || '75';
  const notes = document.getElementById('progressNotes')?.value?.trim() || '';
  const achievements = document.getElementById('progressAchievements')?.value?.trim() || '';
  const blockers = document.getElementById('progressBlockers')?.value?.trim() || '';

  if (!taskId && cachedTasks.length > 0) {
    // Fall back to the first cached task if the dropdown value is unusable
    taskId = getTaskId(cachedTasks[0]);
  }
  if (!taskId) {
    showDashboardAlert('error', 'No assigned task available here. Please submit daily progress from the web Progress tab.');
    return;
  }

  if (!notes) {
    showDashboardAlert('warning', 'Please enter a brief note describing today’s work.');
    document.getElementById('progressNotes')?.focus();
    return;
  }
  if (!achievements) {
    showDashboardAlert('warning', 'Please list your key achievements for today.');
    document.getElementById('progressAchievements')?.focus();
    return;
  }
  if (!blockers) {
    showDashboardAlert('warning', 'Please record today’s blockers — enter “None” if there were none.');
    document.getElementById('progressBlockers')?.focus();
    return;
  }

  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving...';
  }

  try {
    const progRes = await window.electronAPI.submitProgress({
      taskId,
      progressPercentage: Number(pct),
      notes,
      achievements,
      blockers
    });

    if (!progRes || !progRes.success) {
      showDashboardAlert('error', progRes?.error || 'Could not save daily progress.');
      return;
    }

    // Progress is on record for today -> the End Day gate may now open.
    endDayProgressConfirmed = true;
    hideQuickProgressCard();
    ['progressNotes', 'progressAchievements', 'progressBlockers'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    await handleEndDayClick();
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save Progress & End Day';
    }
  }
}

/**
 * Compute crisp two-letter initials for employee avatar
 */
function getInitials(name) {
  if (!name || typeof name !== 'string') return 'EM';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/**
 * Update dashboard display with app state
 */
function updateDashboard(appState) {
  currentAppState = appState || currentAppState;
  updateTodayDateBadge();
  if (currentAppState.startTime) {
    dailySummaryState.startTimeIso = currentAppState.startTime;
  }
  const userNameEl = document.getElementById('userName');
  const userEmailEl = document.getElementById('userEmail');
  const userAvatarEl = document.getElementById('userAvatar');
  const trackingStatus = document.getElementById('trackingStatus');
  const trackingStatusText = document.getElementById('trackingStatusText');
  const startDayBtn = document.getElementById('startDayBtn');
  const endDayBtn = document.getElementById('endDayBtn');
  const statsContainer = document.getElementById('statsContainer');
  const taskBox = document.getElementById('taskBox');

  if (appState.user) {
    const name = appState.user.name || 'Employee';
    userNameEl.textContent = name;
    userEmailEl.textContent = appState.user.email || '';
    if (userAvatarEl) {
      userAvatarEl.textContent = getInitials(name);
    }
  }

  if (appState.isDayStarted) {
    trackingStatus.className = 'status-pill active';
    if (trackingStatusText) trackingStatusText.textContent = 'Tracking Active';
    startDayBtn.style.display = 'none';
    endDayBtn.style.display = 'inline-flex';
    statsContainer.style.display = 'grid';
    if (taskBox) taskBox.style.display = 'block';
    startActiveTimerLoop();
  } else {
    trackingStatus.className = 'status-pill inactive';
    if (trackingStatusText) trackingStatusText.textContent = appState.dayEndedToday ? 'Day Ended' : 'Standby';
    startDayBtn.style.display = 'inline-flex';
    endDayBtn.style.display = 'none';
    statsContainer.style.display = 'none';
    if (taskBox) taskBox.style.display = 'none';
    stopActiveTimerLoop();
    updateActiveTimeUI();
  }

  renderDayEndSummaryCard();
}

/**
 * Load assigned tasks into dropdown
 */
async function loadTasks() {
  if (!window.electronAPI.getTasks) return;
  try {
    const res = await window.electronAPI.getTasks();
    renderTasks(Array.isArray(res) ? res : (res?.tasks || []));
  } catch (e) {
    console.warn('Could not load tasks:', e.message);
  }
}

function renderTasks(tasks) {
  cachedTasks = Array.isArray(tasks) ? tasks : (tasks?.tasks || []);
  const select = document.getElementById('activeTaskSelect');
  if (!select) return;

  const previous = select.value;
  select.innerHTML = '<option value="">— Not attributed to a task —</option>';

  cachedTasks.forEach((task) => {
    const opt = document.createElement('option');
    opt.value = getTaskId(task) || '';
    opt.textContent = task.status ? `${task.title} (${task.status})` : task.title;
    select.appendChild(opt);
  });

  if (previous) select.value = previous;
}

/**
 * Update TRINETRA capture indicator
 */
function updateCaptureStatus(status) {
  const dot = document.getElementById('captureDot');
  const text = document.getElementById('captureStatus');
  if (!dot || !text) return;

  // NOTE: the "next screenshot in Xm" countdown is intentionally not shown.
  // The capture schedule stays hidden from the employee; it remains fully
  // controlled by the backend policy (interval/jitter) and the screenshot
  // engine keeps running exactly as before.

  if (status.disabled) {
    dot.className = 'capture-dot';
    text.textContent = 'Capture: disabled (privacy)';
    return;
  }

  if (!status || !status.running) {
    dot.className = 'capture-dot';
    text.textContent = status && status.stop_reason === 'policy'
      ? 'Capture: paused by admin policy'
      : 'Capture: standby';
    return;
  }

  if (status.paused) {
    dot.className = 'capture-dot paused';
    text.textContent = `Capture paused (${status.pauseReason || 'idle'})`;
    return;
  }

  const uploadsCount = status.uploads ?? status.captureCount ?? 0;
  dot.className = 'capture-dot active';
  text.textContent = `Capture active (${uploadsCount} today)`;
}

/**
 * Update activity telemetry counters from main process
 */
async function updateStats() {
  try {
    const stats = await window.electronAPI.getTrackingStats();
    const mouseCountEl = document.getElementById('mouseCount');
    const keyCountEl = document.getElementById('keyCount');
    const activeAppEl = document.getElementById('activeApp');
    const idleTimeEl = document.getElementById('idleTime');

    if (mouseCountEl) mouseCountEl.textContent = (stats.mouseEvents || 0).toLocaleString();
    if (keyCountEl) keyCountEl.textContent = (stats.keyboardEvents || 0).toLocaleString();

    if (activeAppEl) {
      const appName = stats.activeApp || 'Desktop';
      activeAppEl.textContent = appName;
      activeAppEl.title = appName;
    }

    if (idleTimeEl) {
      updateIdleTimeUI(stats);
    }

    if (window.electronAPI.getScreenshotStatus) {
      const ss = await window.electronAPI.getScreenshotStatus();
      updateCaptureStatus(ss);
    }
  } catch (error) {
    console.error('Error updating stats:', error);
  }
}

function startStatsUpdate() {
  updateStats();
  if (statsInterval) clearInterval(statsInterval);
  statsInterval = setInterval(updateStats, 2000);
}

function stopStatsUpdate() {
  if (statsInterval) {
    clearInterval(statsInterval);
    statsInterval = null;
  }
}

// IPC listeners from main process
if (window.electronAPI.onTasksUpdated) {
  window.electronAPI.onTasksUpdated((tasks) => {
    if (currentScreen === 'dashboard') renderTasks(tasks);
  });
}

if (window.electronAPI.onScreenshotStatus) {
  window.electronAPI.onScreenshotStatus((status) => {
    if (currentScreen === 'dashboard') updateCaptureStatus(status);
  });
}

// Update policy changes pushed by the main process (heartbeat-driven).
if (window.electronAPI.onUpdateStatus) {
  window.electronAPI.onUpdateStatus((state) => renderUpdateStatus(state));
}

window.electronAPI.onShowConsent(() => {
  showScreen('consent');
});

window.electronAPI.onShowLogin(() => {
  stopStatsUpdate();
  stopActiveTimerLoop();
  stopSummarySync();
  showScreen('login');
});

if (window.electronAPI.onShowDashboard) {
  window.electronAPI.onShowDashboard(async () => {
    showScreen('dashboard');
    const appState = await window.electronAPI.getAppState();
    updateDashboard(appState);
    await refreshDailySummary();
    await loadTasks();
    startSummarySync();
    if (appState.isDayStarted) {
      startStatsUpdate();
    } else {
      stopStatsUpdate();
    }
  });
}

window.addEventListener('focus', async () => {
  if (currentScreen === 'dashboard') {
    const appState = await window.electronAPI.getAppState();
    updateDashboard(appState);
    await refreshDailySummary();
    if (appState.isDayStarted) {
      startStatsUpdate();
    } else {
      stopStatsUpdate();
    }
  }
});

window.electronAPI.onDayStatusChanged(async (data) => {
  console.log('Day status changed from backend:', data);
  const appState = await window.electronAPI.getAppState();

  if (currentScreen === 'dashboard') {
    updateDashboard(appState);
    await refreshDailySummary();

    if (appState.isDayStarted) {
      startStatsUpdate();
      await loadTasks();
    } else {
      stopStatsUpdate();
      hideQuickProgressCard();
    }
  }
});

document.addEventListener('DOMContentLoaded', init);
