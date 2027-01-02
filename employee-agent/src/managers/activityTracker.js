/**
 * Activity Tracker - REAL Implementation with uiohook-napi
 * 
 * Tracks actual employee activity using uiohook-napi for precise event capture:
 * - Keyboard presses
 * - Mouse clicks and movements
 * - System idle time via powerMonitor
 * 
 * This provides more accurate metrics than the previous implementation.
 */

const { EventEmitter } = require('events');
const electron = require('electron');
const powerMonitor = electron && electron.powerMonitor;
const { uIOhook } = require('uiohook-napi');
const { spawn } = require('child_process');
const activeAppWatcher = require('../utils/activeAppWatcher');

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const PERSIST_THROTTLE_MS = 3000;

// Live telemetry cadence. The admin console polls at the same 5 s and the server
// normalises every stored counter to a per-minute rate, so shortening this window
// changes freshness only, not the scale of the scores.
const SEND_INTERVAL_MS = 5_000;

// --- AI-tool engagement detection (counts as WORK, never idle) ---------------
// (1) Foreground window (process name or title) matching a known AI assistant.
const AI_WINDOW_PATTERNS = [
  'chatgpt', 'openai', 'claude', 'copilot', 'gemini', 'cursor', 'windsurf',
  'antigravity', 'codeium', 'tabnine', 'perplexity', 'deepseek', 'opencode',
  'open code', 'claude code', 'aider', 'qwen', 'chatbot', 'ai assistant'
];

// (2) Only *clearly* AI/agent desktop tools are worth a process scan — node,
// code, chrome etc. are far too broad and would mark everyone engaged.
const AI_PROCESS_NAMES = ['opencode', 'claude', 'cursor', 'chatgpt', 'windsurf', 'codeium'];

// When one of those processes is running, engagement is only counted if the
// foreground window is a terminal/editor/AI tool (i.e. the user is plausibly
// driving the assistant rather than it idling in the background).
const AI_FOREGROUND_CONTEXTS = [
  'windowsterminal', 'windows terminal', 'cmd', 'powershell', 'pwsh',
  'conhost', 'hyper', 'alacritty', 'wezterm', 'terminal', 'code', 'vs code',
  'cursor', 'windsurf', 'sublime', 'devedition', 'idea', 'pycharm', 'vim',
  'nvim', 'notepad++'
];

// Process scan cadence: cheap enough for every ~20 s, and never blocks the tick
// (spawn is async; the flag is refreshed when the child exits).
const AI_PROCESS_SCAN_INTERVAL_MS = 20_000;

class ActivityTracker {
  constructor(apiService, options = {}) {
    this.apiService = apiService;
    this.store = options.store || null;
    this.eventEmitter = new EventEmitter();
    this.isTracking = false;
    this.attendanceId = null;

    // Idle Time Configuration synced from the backend TRINETRA Policy
    // (GET /api/trinetra/agent/config). Defaults match the server defaults:
    // idle detection on, 5-minute threshold.
    this.idlePolicy = { enabled: true, thresholdSeconds: 300 };
    this.policyInterval = null;
    
    this.stats = {
      mouseEvents: 0,
      keyboardEvents: 0,
      idleSeconds: 0,
      activeApp: 'System',
      lastActivity: Date.now()
    };

    // Cumulative totals for the active workday session (shown in UI)
    this.sessionTotals = {
      mouseEvents: 0,
      keyboardEvents: 0
    };
    this.lastAttendanceId = null;
    this.lastStartTime = null;
    this.sessionDateKey = null;
    this._lastPersistAt = 0;
    
    this.sendInterval = null;

    // Task the employee selected in the agent UI; stamped onto each telemetry sample
    // so TRINETRA can attribute tracked time to that task.
    this.activeTaskId = null;

    this.offlineBuffer = [];
    this.MAX_BUFFER_SIZE = 50;

    // AI-tool engagement state (see AI_* constants above). The window check is
    // synchronous and cheap; the process flag is refreshed by a throttled,
    // non-blocking PowerShell scan.
    this.lastAiEngaged = false;
    this._aiProcessesRunning = false;
    this._aiScanRunning = false;
    this._lastAiScanAt = 0;

    console.log('✅ ActivityTracker initialized (uiohook-napi)');

    // Bind event handlers to the class instance
    this.handleKeyDown = this.handleKeyDown.bind(this);
    this.handleMouseClick = this.handleMouseClick.bind(this);
    this.handleMouseMove = this.handleMouseMove.bind(this);
    this.handleWheel = this.handleWheel.bind(this);
    this._lastMouseMove = 0;
  }

  getTodayKey(now = new Date()) {
    return new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
  }

  getCurrentUserId() {
    try {
      if (this.apiService && typeof this.apiService.getUserIdFromToken === 'function') {
        const uid = this.apiService.getUserIdFromToken();
        return uid ? String(uid) : null;
      }
    } catch (e) { /* ignore */ }
    return null;
  }

  loadPersistedTotals(attendanceId, dateKey) {
    if (!this.store || typeof this.store.get !== 'function') return null;
    try {
      const saved = this.store.get('activitySessionTotals');
      if (!saved || typeof saved !== 'object') return null;
      if (saved.dateKey !== dateKey) return null;

      const currentUserId = this.getCurrentUserId();
      if (currentUserId && saved.userId && String(saved.userId) !== currentUserId) {
        return null;
      }

      if (attendanceId && saved.attendanceId && String(saved.attendanceId) !== String(attendanceId)) {
        // Still allow same-day same-user continuity if attendance record was re-opened today.
        if (!currentUserId || !saved.userId) return null;
      }

      return {
        mouseEvents: Math.max(0, Math.floor(Number(saved.mouseEvents) || 0)),
        keyboardEvents: Math.max(0, Math.floor(Number(saved.keyboardEvents) || 0))
      };
    } catch (e) {
      return null;
    }
  }

  persistSessionTotals({ immediate = false } = {}) {
    if (!this.store || typeof this.store.set !== 'function') return;
    const now = Date.now();
    if (!immediate && now - this._lastPersistAt < PERSIST_THROTTLE_MS) return;
    this._lastPersistAt = now;

    try {
      this.store.set('activitySessionTotals', {
        userId: this.getCurrentUserId(),
        attendanceId: this.attendanceId ? String(this.attendanceId) : null,
        dateKey: this.sessionDateKey || this.getTodayKey(),
        mouseEvents: Math.max(0, Math.floor(Number(this.sessionTotals.mouseEvents) || 0)),
        keyboardEvents: Math.max(0, Math.floor(Number(this.sessionTotals.keyboardEvents) || 0)),
        updatedAt: now
      });
    } catch (e) { /* best-effort persistence */ }
  }

  clearPersistedTotals() {
    this.sessionTotals = { mouseEvents: 0, keyboardEvents: 0 };
    this.sessionDateKey = null;
    this.lastAttendanceId = null;
    if (this.store && typeof this.store.delete === 'function') {
      try {
        this.store.delete('activitySessionTotals');
      } catch (e) { /* ignore */ }
    }
  }

  /**
   * Reconcile cumulative UI totals against authoritative backend daily-summary
   * totals so restarts and full reinstalls never reset today's mouse/keystroke counts.
   * Note: 5s delta transmission (`this.stats`) is unaffected, preventing double-counting.
   */
  reconcileTodayTotals({ mouseEvents, keyboardEvents, dateKey, attendanceId } = {}) {
    const todayKey = this.getTodayKey();
    const targetDateKey = dateKey || todayKey;
    if (targetDateKey !== todayKey) return this.sessionTotals;

    if (!this.sessionDateKey) {
      this.sessionDateKey = targetDateKey;
    } else if (this.sessionDateKey !== targetDateKey) {
      return this.sessionTotals;
    }

    if (attendanceId && !this.attendanceId) {
      this.attendanceId = attendanceId;
    }

    const persisted = this.loadPersistedTotals(this.attendanceId || attendanceId, targetDateKey);
    const serverMouse = Math.max(0, Math.floor(Number(mouseEvents) || 0));
    const serverKeys = Math.max(0, Math.floor(Number(keyboardEvents) || 0));

    const nextMouse = Math.max(
      this.sessionTotals.mouseEvents || 0,
      persisted?.mouseEvents || 0,
      serverMouse
    );
    const nextKeys = Math.max(
      this.sessionTotals.keyboardEvents || 0,
      persisted?.keyboardEvents || 0,
      serverKeys
    );

    const changed =
      nextMouse !== this.sessionTotals.mouseEvents ||
      nextKeys !== this.sessionTotals.keyboardEvents;

    this.sessionTotals = {
      mouseEvents: nextMouse,
      keyboardEvents: nextKeys
    };

    if (changed) {
      this.persistSessionTotals({ immediate: true });
    }

    return this.sessionTotals;
  }

  setActiveTask(taskId) {
    this.activeTaskId = taskId ? String(taskId) : null;
    console.log(this.activeTaskId ? `🎯 Active task set: ${this.activeTaskId}` : '🎯 Active task cleared');
  }

  handleKeyDown(event) {
    if (this.isTracking) {
      this.stats.keyboardEvents++;
      this.sessionTotals.keyboardEvents++;
      this.stats.lastActivity = Date.now();
      this.persistSessionTotals();
    }
  }

  handleMouseClick(event) {
    if (this.isTracking) {
      this.stats.mouseEvents++;
      this.sessionTotals.mouseEvents++;
      this.stats.lastActivity = Date.now();
      this.persistSessionTotals();
    }
  }

  handleMouseMove(event) {
    if (this.isTracking) {
      const now = Date.now();
      // Throttle mousemove events to at most 10 per second to keep CPU low
      if (now - this._lastMouseMove >= 100) {
        this._lastMouseMove = now;
        this.stats.mouseEvents++;
        this.sessionTotals.mouseEvents++;
        this.stats.lastActivity = now;
        this.persistSessionTotals();
      }
    }
  }

  handleWheel(event) {
    if (this.isTracking) {
      this.stats.mouseEvents++;
      this.sessionTotals.mouseEvents++;
      this.stats.lastActivity = Date.now();
      this.persistSessionTotals();
    }
  }

  /**
   * Start tracking activity - REAL IMPLEMENTATION
   * @param {string} attendanceId - The attendance record ID from backend
   */
  start(attendanceId, startTime = null, forceReset = false) {
    const todayKey = this.getTodayKey();
    const isSameSession =
      !forceReset &&
      this.lastAttendanceId &&
      String(this.lastAttendanceId) === String(attendanceId) &&
      this.sessionDateKey === todayKey &&
      (!startTime || !this.lastStartTime || String(this.lastStartTime) === String(startTime));

    if (this.isTracking) {
      if (isSameSession) {
        console.log('⚠️  Tracking already started for this session');
        return;
      }
      // Session rolled over to a new day or restarted: restore persisted today totals if available
      console.log('🔄 Workday/session update detected — syncing keystroke & mouse counters');
      this.attendanceId = attendanceId;
      this.lastAttendanceId = attendanceId;
      this.lastStartTime = startTime || this.lastStartTime;
      this.sessionDateKey = todayKey;
      this.resetStats();
      const persisted = !forceReset ? this.loadPersistedTotals(attendanceId, todayKey) : null;
      this.sessionTotals = persisted || { mouseEvents: 0, keyboardEvents: 0 };
      this.persistSessionTotals({ immediate: true });
      return;
    }

    console.log('🟢 Starting REAL activity tracking for attendance:', attendanceId);
    this.attendanceId = attendanceId;
    this.lastAttendanceId = attendanceId;
    this.lastStartTime = startTime || null;
    this.sessionDateKey = todayKey;
    this.isTracking = true;
    
    this.resetStats();
    const persisted = this.loadPersistedTotals(attendanceId, todayKey);
    if (persisted) {
      this.sessionTotals = {
        mouseEvents: Math.max(this.sessionTotals.mouseEvents || 0, persisted.mouseEvents),
        keyboardEvents: Math.max(this.sessionTotals.keyboardEvents || 0, persisted.keyboardEvents)
      };
    } else if (!isSameSession) {
      this.sessionTotals = { mouseEvents: 0, keyboardEvents: 0 };
    }
    this.persistSessionTotals({ immediate: true });
    
    // Register uiohook listeners (keyboard, clicks, movement, scrolling)
    uIOhook.on('keydown', this.handleKeyDown);
    uIOhook.on('click', this.handleMouseClick);
    uIOhook.on('mousemove', this.handleMouseMove);
    uIOhook.on('wheel', this.handleWheel);
    uIOhook.start();
    
    // Start active window watcher
    activeAppWatcher.start();
    
    this.startDataTransmission();
    this.startIdlePolicySync();

    console.log('✅ Activity tracking started successfully with uiohook-napi');
  }

  /**
   * Keep the idle threshold in sync with the admin-configured Idle Time
   * Configuration. Fetched on start and re-fetched every 5 minutes so policy
   * changes reach running agents without a restart. Failures keep the last
   * known-good policy.
   */
  startIdlePolicySync() {
    this.refreshIdlePolicy();
    if (this.policyInterval) return;
    this.policyInterval = setInterval(() => this.refreshIdlePolicy(), 5 * 60 * 1000);
  }

  async refreshIdlePolicy() {
    try {
      const cfg = await this.apiService.fetchAgentConfig();
      const idle = cfg && cfg.idle;
      if (idle) {
        const thresholdSeconds = Number(idle.threshold_seconds) ||
          (Number(idle.threshold_minutes) || 5) * 60;
        this.idlePolicy = {
          enabled: idle.enabled !== false,
          thresholdSeconds: Math.max(30, Math.round(thresholdSeconds))
        };
        console.log('⚙️  [Agent] Idle policy updated:', this.idlePolicy);
      }
    } catch (error) {
      // Keep the previous policy; retry on the next sync tick.
      console.warn('⚠️  [Agent] Idle policy refresh failed:', error.message);
    }
  }

  /**
   * Stop tracking activity
   */
  async stop() {
    if (!this.isTracking && !this.sendInterval) {
      return;
    }

    console.log('🔴 Stopping activity tracking...');
    this.isTracking = false;

    // Clear timer synchronously BEFORE flushing final stats so no further intervals fire
    if (this.sendInterval) {
      clearInterval(this.sendInterval);
      this.sendInterval = null;
    }
    if (this.policyInterval) {
      clearInterval(this.policyInterval);
      this.policyInterval = null;
    }
    
    // Stop active window watcher
    activeAppWatcher.stop();
    
    // Unregister uiohook listeners
    uIOhook.off('keydown', this.handleKeyDown);
    uIOhook.off('click', this.handleMouseClick);
    uIOhook.off('mousemove', this.handleMouseMove);
    uIOhook.off('wheel', this.handleWheel);
    
    // Stop uiohook if it's running
    try {
      uIOhook.stop();
    } catch (e) {
      // Ignore errors if already stopped
    }
    
    // Persist cumulative totals synchronously before flushing final stats
    this.persistSessionTotals({ immediate: true });

    // Send final buffered interval if any events accumulated while active
    if (this.attendanceId && (this.stats.mouseEvents > 0 || this.stats.keyboardEvents > 0)) {
      await this.sendActivityData({ flushFinal: true });
    }
    this.attendanceId = null;
    this.resetStats();
    
    console.log('✅ Activity tracking stopped');
  }

  /**
   * Get REAL idle time using Electron's powerMonitor
   * @returns {number} Idle seconds
   */
  getRealIdleTime() {
    try {
      return powerMonitor.getSystemIdleTime();
    } catch (error) {
      console.error('Error getting idle time:', error.message);
      return 0;
    }
  }

  /**
   * (1) Is the foreground window an AI/coding assistant? Pure string checks on
   * the already-tracked active app/title — no IPC, no blocking.
   */
  matchesAiWindow() {
    const haystack = `${activeAppWatcher.getCurrentApp() || ''} ${activeAppWatcher.getCurrentTitle() || ''}`.toLowerCase();
    return AI_WINDOW_PATTERNS.some((pattern) => haystack.includes(pattern));
  }

  /**
   * Is the foreground window a terminal/editor (the context in which an AI
   * assistant process would actually be driven)?
   */
  isAiForegroundContext() {
    const haystack = `${activeAppWatcher.getCurrentApp() || ''} ${activeAppWatcher.getCurrentTitle() || ''}`.toLowerCase();
    return AI_FOREGROUND_CONTEXTS.some((pattern) => haystack.includes(pattern));
  }

  /**
   * (2) Throttled, non-blocking scan for clearly-AI desktop processes.
   * Runs at most once per AI_PROCESS_SCAN_INTERVAL_MS; the spawn is async so
   * the 5s telemetry tick is never delayed. Only one child at a time.
   */
  maybeScanAiProcesses(now = Date.now()) {
    if (this._aiScanRunning) return;
    if (now - this._lastAiScanAt < AI_PROCESS_SCAN_INTERVAL_MS) return;
    this._lastAiScanAt = now;
    this._aiScanRunning = true;

    try {
      const child = process.platform === 'win32'
        ? spawn('powershell.exe', [
          '-NoProfile',
          '-ExecutionPolicy', 'Bypass',
          '-Command',
          `Get-Process -Name ${AI_PROCESS_NAMES.join(',')} -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Name`
        ], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
        : spawn('ps', ['-eo', 'comm='], { stdio: ['ignore', 'pipe', 'ignore'] });

      let out = '';
      child.stdout.on('data', (chunk) => { out += chunk.toString(); });
      child.on('error', () => { this._aiScanRunning = false; });
      child.on('close', () => {
        const found = out
          .split(/[\r\n,]+/)
          .map((line) => line.trim().split('/').pop().toLowerCase())
          .filter((name) => name && AI_PROCESS_NAMES.some((ai) => name === ai || name.startsWith(`${ai} `) || name === `${ai}.app`));
        this._aiProcessesRunning = found.length > 0;
        this._aiScanRunning = false;
      });
    } catch (e) {
      this._aiScanRunning = false;
      // Scan is best-effort; the window pattern check still works without it.
    }
  }

  /**
   * True when an AI/coding assistant is being used: either the foreground
   * window itself is an AI tool, or a known AI process is running while a
   * terminal/editor/AI tool is in the foreground.
   */
  detectAiEngaged() {
    if (this.matchesAiWindow()) return true;
    if (!this._aiProcessesRunning) return false;
    return this.isAiForegroundContext();
  }

  /**
   * Start sending data to the backend every 5 seconds (live monitoring).
   */
  startDataTransmission() {
    this.sendActivityData();

    this.sendInterval = setInterval(() => {
      this.sendActivityData();
    }, SEND_INTERVAL_MS);
  }

  /**
   * Send activity data to backend with offline buffering
   */
  async sendActivityData({ flushFinal = false } = {}) {
    if (!this.attendanceId || (!this.isTracking && !flushFinal)) {
      return;
    }

    try {
      // Fire the throttled (async, non-blocking) AI process scan, then decide
      // engagement for this tick: AI-tool use counts as WORK, never idle.
      this.maybeScanAiProcesses();
      const aiEngaged = this.detectAiEngaged();
      this.lastAiEngaged = aiEngaged;

      let idleSeconds = this.getRealIdleTime();
      if (!Number.isFinite(idleSeconds) || idleSeconds < 0) idleSeconds = 0;
      // AI assistant in use → report the tick as fully active (real mouse and
      // keyboard counts are still reported below).
      if (aiEngaged) idleSeconds = 0;
      this.stats.idleSeconds = idleSeconds;

      const idleThreshold = this.idlePolicy.enabled ? this.idlePolicy.thresholdSeconds : 0;
      const isProductive = !this.idlePolicy.enabled || idleSeconds < idleThreshold;
      const productivePercentage = isProductive
        ? 100
        : Math.max(0, 100 - ((idleSeconds - idleThreshold) / 60));

      const currentApp = activeAppWatcher.getCurrentApp() || 'Desktop';
      this.stats.activeApp = currentApp;

      const payload = {
        attendanceId: this.attendanceId,
        timestamp: new Date().toISOString(),
        mouseEvents: this.stats.mouseEvents,
        keyboardEvents: this.stats.keyboardEvents,
        idleSeconds: idleSeconds,
        // Persisted server-side as AI-tool engagement (treated as work).
        aiEngaged,
        activeApp: currentApp,
        // Window title enables website/app attribution; no keystroke content is sent.
        activeAppTitle: activeAppWatcher.getCurrentTitle() || currentApp,
        activeTaskId: this.activeTaskId,
        productivePercentage: Math.round(productivePercentage),
        trackingMode: 'UIOHOOK_NAPI', // Using uiohook-napi
        source: 'desktop_agent',
        intervalDuration: SEND_INTERVAL_MS / 1000
      };

      console.log(`📤 Sending activity [${payload.trackingMode}]:`, {
        mouse: payload.mouseEvents,
        keyboard: payload.keyboardEvents,
        app: payload.activeApp,
        idle: payload.idleSeconds + 's',
        ai: payload.aiEngaged ? 'ai-engaged' : 'no',
        productive: payload.productivePercentage + '%'
      });

      // Send to backend if tracking is active
      if (this.isTracking || this.sendInterval === null) { // Also send if it's the last time
        const response = await this.apiService.ingestActivity(payload);
        
        if (response.success) {
          console.log('✅ Activity data sent successfully');
          this.eventEmitter.emit('activity-recorded', {
            mouseEvents: payload.mouseEvents,
            keyboardEvents: payload.keyboardEvents,
            idleSeconds: payload.idleSeconds,
            aiEngaged: payload.aiEngaged,
            productivePercentage: payload.productivePercentage
          });

          this.resetStats();
          this.persistSessionTotals({ immediate: true });

          await this.flushOfflineBuffer();
        }
      }

    } catch (error) {
      console.error('❌ Failed to send activity data:', error.message);

      const status = error.response?.status;
      const code = error.response?.data?.code;

      if (status === 403 && (code === 'MONITORING_PAUSED' || code === 'CONSENT_DENIED')) {
        // Explicit opt-out: stop collecting entirely until re-enabled.
        console.log('🛑 Monitoring paused or consent denied, stopping tracking');
        this.stop();
      } else if (status === 403 && code === 'DAY_NOT_ACTIVE') {
        // Day not started yet (agent boots before the employee starts their day).
        // Discard this interval and keep tracking so telemetry flows once the day opens.
        console.log('⏸ Workday not started yet; discarding interval and retrying next tick');
        this.resetStats();
      } else {
        // Network/5xx/400: keep the interval in the offline buffer for a later flush.
        this.bufferActivityData();
      }

      this.eventEmitter.emit('activity-error', error);
    }
  }
  
  /**
   * Buffer activity data when offline
   */
  bufferActivityData() {
    // Must mirror the normal send payload exactly (top-level fields). The
    // previous nested stats:{...} shape was rejected by the ingest endpoint
    // with a 400, creating an endless buffer->flush->400 loop while offline.
    const idleSeconds = this.stats.idleSeconds || 0;
    const bufferedData = {
      attendanceId: this.attendanceId,
      timestamp: new Date().toISOString(),
      mouseEvents: this.stats.mouseEvents || 0,
      keyboardEvents: this.stats.keyboardEvents || 0,
      idleSeconds,
      aiEngaged: !!this.lastAiEngaged,
      activeApp: this.stats.activeApp || 'Unknown',
      activeAppTitle: this.stats.activeAppTitle || this.stats.activeApp || 'Unknown',
      activeTaskId: this.activeTaskId,
      productivePercentage: Math.max(0, Math.min(100, Math.round(100 - ((idleSeconds / 300) * 100)))),
      trackingMode: 'UIOHOOK_NAPI',
      intervalDuration: SEND_INTERVAL_MS / 1000
    };
    
    if (this.offlineBuffer.length < this.MAX_BUFFER_SIZE) {
      this.offlineBuffer.push(bufferedData);
      console.log(`💾 Buffered activity data (${this.offlineBuffer.length}/${this.MAX_BUFFER_SIZE})`);
    } else {
      console.warn('⚠️  Offline buffer full, oldest data will be lost');
      this.offlineBuffer.shift();
      this.offlineBuffer.push(bufferedData);
    }
    
    this.resetStats();
  }
  
  /**
   * Flush buffered offline data to backend
   */
  async flushOfflineBuffer() {
    if (this.offlineBuffer.length === 0) return;
    
    console.log(`🔄 Flushing ${this.offlineBuffer.length} buffered activity records...`);
    
    const toSend = [...this.offlineBuffer];
    this.offlineBuffer = [];
    
    for (const data of toSend) {
      try {
        await this.apiService.ingestActivity(data);
        console.log('✅ Buffered data sent successfully');
      } catch (error) {
        console.error('❌ Failed to send buffered data:', error.message);
        if (this.offlineBuffer.length < this.MAX_BUFFER_SIZE) {
          this.offlineBuffer.push(data);
        }
      }
    }
  }

  /**
   * Reset statistics
   */
  resetStats() {
    this.stats = {
      mouseEvents: 0,
      keyboardEvents: 0,
      idleSeconds: 0,
      activeApp: this.stats.activeApp || 'System',
      lastActivity: Date.now()
    };
  }

  /**
   * Get current statistics (for UI display)
   */
  getCurrentStats() {
    // Live idle bout: the real system idle seconds (floored at 0), forced to 0
    // while an AI assistant is engaged, and always 0 before tracking starts so
    // the UI never shows a stale or arbitrary number.
    let idleSeconds = 0;
    let aiEngaged = false;
    if (this.isTracking) {
      aiEngaged = this.detectAiEngaged();
      this.lastAiEngaged = aiEngaged;
      if (!aiEngaged) {
        const realIdle = this.getRealIdleTime();
        idleSeconds = Number.isFinite(realIdle) && realIdle > 0 ? Math.floor(realIdle) : 0;
      }
      this.stats.idleSeconds = idleSeconds;
    }

    return {
      mouseEvents: (this.sessionTotals && this.sessionTotals.mouseEvents !== undefined) 
        ? this.sessionTotals.mouseEvents 
        : this.stats.mouseEvents,
      keyboardEvents: (this.sessionTotals && this.sessionTotals.keyboardEvents !== undefined) 
        ? this.sessionTotals.keyboardEvents 
        : this.stats.keyboardEvents,
      intervalMouseEvents: this.stats.mouseEvents,
      intervalKeyboardEvents: this.stats.keyboardEvents,
      idleSeconds,
      aiEngaged,
      activeApp: activeAppWatcher.getCurrentApp() || 'Desktop',
      isTracking: this.isTracking
    };
  }
}

module.exports = ActivityTracker;
