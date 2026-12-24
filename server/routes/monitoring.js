const express = require('express');
const router = express.Router();
const path = require('path');
const auth = require('../middleware/auth');
const adminAuth = require('../middleware/adminAuth');
const { floorManagerOrAboveAuth } = require('../middleware/adminAuth');
const { isFloorManagerOrAbove } = require('../utils/roles');
const WebsiteWhitelist = require('../models/WebsiteWhitelist');
const {
  invalidateScreenshotPolicyCache,
  ensureDefaultScreenshotExclusions
} = require('../utils/screenshotPolicy');
const User = require('../models/User');
const Department = require('../models/Department');
const EmployeeActivity = require('../models/EmployeeActivity');
const MonitoringAlert = require('../models/MonitoringAlert');
const ScreenCapture = require('../models/ScreenCapture');
const Aim = require('../models/Aim');
const Progress = require('../models/Progress');
const activityTracker = require('../services/activityTracker');
const websiteMonitor = require('../services/websiteMonitor');
const intelligentScreenCapture = require('../services/intelligentScreenCapture');
const groqAIService = require('../services/groqAIService');
const reportGenerator = require('../services/reportGenerator');
const { formatEmployeeId } = require('../utils/employeeId');
const escapeRegex = require('../utils/escapeRegex');
const {
  idleDisplayFields,
  formatIdleHoursMinutes
} = require('../utils/idleDisplay');
const {
  getDailyProgressWindow,
  findDailyProgressStatus,
  syncAttendanceCloseFromWorkSession
} = require('../utils/progressValidation');
const fs = require('fs').promises;
const { getViolationScreenshots, generateOptimizedScreenshotUrl } = require('../utils/cloudinary');
const {
  getLocalDateKey,
  getIstDayBounds,
  getIstRangeBounds,
  eachIstDateKey,
  evaluateSample,
  summarizeActivitiesWithSession,
  resolveSessionsMap,
  getIdlePolicy
} = require('../utils/telemetryMetrics');
const {
  computeDayProductivity,
  classifyZone,
  efficiencyLabelForDay,
} = require('../utils/dayProductivity');
const { applyDailyProgress } = require('../utils/dailyProgress');

// In-memory cache for /team-summary responses. The live dashboard polls this
// endpoint every 15 seconds for every employee; serving a 10-second-old
// snapshot keeps the database and CPU out of that polling loop.
const teamSummaryCache = new Map();
const TEAM_SUMMARY_CACHE_TTL_MS = 10000;

// Stale-while-revalidate window: an expired snapshot younger than this is
// served immediately while the same request recomputes it, so opening the
// monitoring page never blocks on a full day-score pass. Anything older than
// this waits for a fresh computation (same behaviour as before).
const TEAM_SUMMARY_STALE_MS = 120000;

// Concurrent identical requests share one computation. Without this, a cold
// cache plus the initial load, 15s poll and manual refresh all run the heavy
// day-score pass in parallel and multiply the very latency we are reducing.
const teamSummaryInflight = new Map();

// Prune expired keys and bound the cache without discarding still-fresh or
// still-usable stale-while-revalidate snapshots of other filters/tabs.
function pruneTeamSummaryCache() {
  const now = Date.now();
  for (const [key, entry] of teamSummaryCache) {
    const evictAt = entry.staleExpires || entry.expires;
    if (evictAt <= now) teamSummaryCache.delete(key);
  }
  const MAX_CACHE_KEYS = 80;
  if (teamSummaryCache.size > MAX_CACHE_KEYS) {
    let excess = teamSummaryCache.size - MAX_CACHE_KEYS;
    for (const key of teamSummaryCache.keys()) {
      teamSummaryCache.delete(key);
      if (--excess <= 0) break;
    }
  }
}

/**
 * Shared stale-while-revalidate + inflight-deduplication wrapper for heavy
 * monitoring aggregation endpoints.
 */
async function respondWithSwrCache(res, { cacheKey, ttlMs, staleMs = 0, errorMessage = 'Request failed' }, computeFn) {
  const cached = teamSummaryCache.get(cacheKey);
  const now = Date.now();
  if (cached && cached.expires > now) {
    return res.json(cached.body);
  }

  const staleBody = (cached && staleMs > 0 && typeof cached.at === 'number' && now - cached.at <= staleMs)
    ? cached.body
    : null;

  const inflight = teamSummaryInflight.get(cacheKey);
  if (inflight) {
    if (staleBody) return res.json(staleBody);
    try {
      return res.json(await inflight);
    } catch (err) {
      if (!res.headersSent) return res.status(500).json({ success: false, error: errorMessage });
      return undefined;
    }
  }

  let servedStale = false;
  if (staleBody) {
    servedStale = true;
    res.json(staleBody);
  }

  const computePromise = (async () => {
    const body = await computeFn();
    pruneTeamSummaryCache();
    const computedAt = Date.now();
    teamSummaryCache.set(cacheKey, {
      expires: computedAt + ttlMs,
      staleExpires: computedAt + Math.max(ttlMs, staleMs),
      at: computedAt,
      body
    });
    return body;
  })();

  // Prevent unhandled rejection when serving stale while background refresh fails.
  computePromise.catch(() => {});
  teamSummaryInflight.set(cacheKey, computePromise);

  try {
    const body = await computePromise;
    if (!servedStale && !res.headersSent) {
      res.json(body);
    }
  } catch (error) {
    console.error(errorMessage, error);
    if (!servedStale && !res.headersSent) {
      res.status(500).json({ success: false, error: errorMessage });
    }
  } finally {
    if (teamSummaryInflight.get(cacheKey) === computePromise) {
      teamSummaryInflight.delete(cacheKey);
    }
  }
  return undefined;
}

/**
 * Additive red/yellow/green day score for an employee's already-loaded samples.
 * Legacy productivity fields stay untouched; consumers that don't read
 * `dayProductivity` keep exactly the same data as before.
 */
function dayProductivityFor(activities, options = {}) {
  try {
    const opts = typeof options === 'boolean' ? { alreadySorted: options } : (options || {});
    let chronological;
    if (!Array.isArray(activities)) {
      chronological = [];
    } else if (opts.reverseInput) {
      // Mongo returns newest-first for the live grid; reversing is O(n) while
      // sorting would be O(n log n).
      chronological = [...activities].reverse();
    } else if (opts.alreadySorted) {
      chronological = activities;
    } else {
      chronological = [...activities].sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
    }
    const result = computeDayProductivity(chronological, {
      evalCache: opts.evalCache,
      details: opts.details !== false
    });
    return {
      score: result.score,
      zone: result.zone,
      hourly: (result.hourly || []).map((h) => ({ hour: h.hour, score: Math.round(h.score) }))
    };
  } catch (error) {
    return { score: 0, zone: 'none' };
  }
}

// Activity titles are shown in full — including the browser's active tab
// (e.g. "Some Video - YouTube - Google Chrome") so the Live Team Overview
// reports what people are actually working on. The one exception is privacy:
// windows matching the privacy patterns (messengers, mail, photos, drives)
// are redacted to "<App> — Private" and their titles never leave the API.
// Raw URLs are still never accepted as a display value.
const { isPrivacyWindow } = require('../utils/privacyPatterns');
function safeWindowTitle(appName, windowTitle) {
  const app = String(appName || '').trim();
  const title = String(windowTitle || '').trim();
  if (isPrivacyWindow(app, title)) return app ? `${app} — Private` : 'Private';
  if (!title) return app || 'No active session log';
  // Idempotent: some callers already pass an "App — Title" string.
  if (app && (title === app || title.startsWith(`${app} — `))) return title;
  return [app, title].join(' — ');
}

// Sanitize live service snapshots at the route boundary. The tracking services
// keep raw browser URLs internally for category rules; they must never leave
// the API in a monitoring response.
function safeLiveApplication(app) {
  if (!app || typeof app !== 'object') return null;
  const name = app.name || app.appName || '';
  const title = app.title || app.windowTitle || '';
  return {
    name: name || 'Unknown',
    title: safeWindowTitle(name, title),
  };
}

function safeActivitySnapshot(status) {
  if (!status || typeof status !== 'object') return status;
  const safe = { ...status };
  if (safe.currentApplication) safe.currentApplication = safeLiveApplication(safe.currentApplication);
  return safe;
}

function safeWebsiteSnapshot(status) {
  if (!status || typeof status !== 'object') return status;
  const safe = { ...status };
  delete safe.currentUrl;
  delete safe.currentTitle;
  if (safe.currentApplication) safe.currentApplication = safeLiveApplication(safe.currentApplication);
  return safe;
}

// Legacy alerts may carry a raw website URL/title in their data payload. Strip
// it at the API boundary so no monitoring surface can expose it.
function safeAlert(alert) {
  if (!alert || typeof alert !== 'object') return alert;
  const safe = typeof alert.toObject === 'function' ? alert.toObject() : { ...alert };
  if (safe.data && typeof safe.data === 'object') {
    delete safe.data.website_url;
    delete safe.data.website_title;
  }
  return safe;
}

// Helper to get branch filter from request
const getBranchQuery = (req) => {
  const selectedBranch = req.headers['x-branch'] || req.query.branch;
  if (selectedBranch && selectedBranch !== 'all') {
    return { branch: selectedBranch };
  }
  return {};
};

// Telemetry defaults for employees without live DB activity logs
const getFallbackTelemetry = (emp, date = new Date()) => {
  const isExited = emp && emp.stillExist === 0;

  if (isExited) {
    return {
      currentStatus: 'Exited',
      legacyAvgProductivityScore: 0,
      activeSeconds: 0,
      activeHoursFormatted: '0h 0m',
      totalIdleSeconds: 0,
      idleTimeFormatted: '0m',
      totalKeystrokes: 0,
      avgMouseActivity: 0,
      legacyProductivityEfficiency: 'Exited',
      currentActivity: {
        appName: 'Account Inactive (Exited)',
        windowTitle: 'Exited / Offline'
      },
      lastActiveTimestamp: null
    };
  }

  return {
    currentStatus: 'Away',
    legacyAvgProductivityScore: 0,
    activeSeconds: 0,
    activeHoursFormatted: '0h 0m',
    totalIdleSeconds: 0,
    idleTimeFormatted: '0m',
    totalKeystrokes: 0,
    avgMouseActivity: 0,
    legacyProductivityEfficiency: 'No Activity',
    currentActivity: {
      appName: 'No Active Session',
      windowTitle: 'Away / Offline'
    },
    lastActiveTimestamp: null
  };
};

// Returns empty activity logs for employees without logs on target date
const generateFallbackActivityLogs = () => {
  return [];
};

// Monitoring exposes employee telemetry. Require authentication for every
// route in this router so an anonymous caller can never read activity data.
router.use(auth);

// Team-wide views are for SuperAdmin/Admin/Manager/Floor Manager. Employees must not be able to
// query peer activity, status, reports or summaries through the API.
router.use('/team-summary', floorManagerOrAboveAuth);
router.use('/status/all', floorManagerOrAboveAuth);
router.use('/reports/team/summary', floorManagerOrAboveAuth);
router.use('/daily-summary', floorManagerOrAboveAuth);

// ============================================================================
// Whitelist / screenshot-exclusion policy
//
// Restored under Monitoring V2: the old URL-whitelist endpoints were excised
// because browsing history is no longer tracked. What this CRUD manages is the
// *application* whitelist that decides which foreground windows are never
// screenshotted (WhatsApp, Gmail, Google Photos, Google Drive, …), with a
// priority rank so overlapping entries resolve deterministically (1 = highest).
//
// Reads: any authenticated user of the monitoring console.
// Writes: Floor Manager and above.
// ============================================================================
const { whitelistFieldsFromBody } = require('../utils/whitelistFields');

// GET /api/monitoring/whitelist — list entries ranked by priority.
router.get('/whitelist', async (req, res) => {
  try {
    // Guarantee the protected defaults exist on a fresh deployment (no-op after
    // the first successful run of this process).
    try {
      await ensureDefaultScreenshotExclusions();
    } catch (seedError) {
      console.warn('[whitelist] default screenshot exclusions not ensured:', seedError.message);
    }

    const { status, category } = req.query;
    const filter = {};
    if (status && status !== 'all') filter.approval_status = status;
    if (category && category !== 'all') filter.category = category;

    const whitelist = await WebsiteWhitelist.find(filter)
      .sort({ priority: 1, createdAt: 1 })
      .lean();

    res.json({ success: true, whitelist });
  } catch (error) {
    console.error('Error fetching whitelist:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch whitelist' });
  }
});

// POST /api/monitoring/whitelist — create an entry (Floor Manager and above).
router.post('/whitelist', floorManagerOrAboveAuth, async (req, res) => {
  try {
    const fields = whitelistFieldsFromBody(req.body || {});

    if (!fields.domain && !fields.application_name && !fields.application_executable) {
      return res.status(400).json({
        success: false,
        error: 'Provide a domain or an application name / executable to whitelist'
      });
    }

    const entry = await WebsiteWhitelist.create({
      ...fields,
      approval_status: 'approved',
      added_by: req.user.id,
      approved_by: req.user.id
    });

    invalidateScreenshotPolicyCache();

    res.status(201).json({ success: true, entry });
  } catch (error) {
    console.error('Error creating whitelist entry:', error);
    res.status(500).json({ success: false, error: 'Failed to create whitelist entry' });
  }
});

// PUT /api/monitoring/whitelist/:id — partial update (Floor Manager and above).
router.put('/whitelist/:id', floorManagerOrAboveAuth, async (req, res) => {
  try {
    if (!require('mongoose').Types.ObjectId.isValid(String(req.params.id))) {
      return res.status(404).json({ success: false, error: 'Whitelist entry not found' });
    }
    const entry = await WebsiteWhitelist.findById(req.params.id);
    if (!entry) {
      return res.status(404).json({ success: false, error: 'Whitelist entry not found' });
    }

    const fields = whitelistFieldsFromBody(req.body || {}, { partial: true });
    Object.assign(entry, fields);

    await entry.save();

    invalidateScreenshotPolicyCache();
    res.json({ success: true, entry });
  } catch (error) {
    console.error('Error updating whitelist entry:', error);
    res.status(500).json({ success: false, error: 'Failed to update whitelist entry' });
  }
});

// DELETE /api/monitoring/whitelist/:id (Floor Manager and above).
router.delete('/whitelist/:id', floorManagerOrAboveAuth, async (req, res) => {
  try {
    if (!require('mongoose').Types.ObjectId.isValid(String(req.params.id))) {
      return res.status(404).json({ success: false, error: 'Whitelist entry not found' });
    }
    const entry = await WebsiteWhitelist.findByIdAndDelete(req.params.id);
    if (!entry) {
      return res.status(404).json({ success: false, error: 'Whitelist entry not found' });
    }

    invalidateScreenshotPolicyCache();

    res.json({ success: true, message: 'Whitelist entry deleted' });
  } catch (error) {
    console.error('Error deleting whitelist entry:', error);
    res.status(500).json({ success: false, error: 'Failed to delete whitelist entry' });
  }
});


// Start monitoring session for an employee
router.post('/start/:employeeId', async (req, res) => {
  try {
    const { employeeId } = req.params;
    const { workHours, intelligentMode = true } = req.body;
    const sessionId = `session_${employeeId}_${Date.now()}`;

    // Start monitoring services based on mode
    if (intelligentMode) {
      // Start intelligent monitoring (event-driven screenshots)
      activityTracker.startTracking(employeeId, sessionId, workHours, true);
      websiteMonitor.startMonitoring(employeeId, sessionId, req.io);
      console.log('🌐 Website monitoring enabled with real browser detection');
    } else {
      // Start legacy monitoring
      activityTracker.startTracking(employeeId, sessionId, workHours, false);
      websiteMonitor.startMonitoring(employeeId, sessionId, req.io);
      console.log('🌐 Website monitoring enabled with real browser detection');
    }

    res.json({
      success: true,
      message: `${intelligentMode ? 'Intelligent' : 'Legacy'} monitoring started successfully`,
      sessionId,
      employeeId,
      startTime: new Date(),
      mode: intelligentMode ? 'intelligent' : 'legacy'
    });
  } catch (error) {
    console.error('Error starting monitoring:', error);
    res.status(500).json({ error: 'Failed to start monitoring' });
  }
});

// Stop monitoring session for an employee
router.post('/stop/:employeeId', async (req, res) => {
  try {
    const { employeeId } = req.params;

    // Stop all monitoring services
    activityTracker.stopTracking(employeeId);
    websiteMonitor.stopMonitoring(employeeId);

    res.json({
      success: true,
      message: 'Monitoring stopped successfully',
      employeeId,
      stopTime: new Date()
    });
  } catch (error) {
    console.error('Error stopping monitoring:', error);
    res.status(500).json({ error: 'Failed to stop monitoring' });
  }
});

// Start monitoring for all employees - FILTERED BY BRANCH
router.post('/start-all', async (req, res) => {
  try {
    const { intelligentMode = true, departmentFilter } = req.body;
    const branchQuery = getBranchQuery(req);

    // Get all employees (filter by department and branch)
    const User = require('../models/User');
    let query = { role: { $ne: 'Admin' }, stillExist: 1, ...branchQuery }; // Don't monitor admins

    if (departmentFilter) {
      query.department = departmentFilter;
    }

    const employees = await User.find(query).select('_id name email department branch');

    const results = [];
    const errors = [];

    for (const employee of employees) {
      try {
        const sessionId = `bulk_session_${employee._id}_${Date.now()}`;

        if (intelligentMode) {
          activityTracker.startTracking(employee._id, sessionId, null, true);
        } else {
          activityTracker.startTracking(employee._id, sessionId, null, false);
        }

        websiteMonitor.startMonitoring(employee._id, sessionId, req.io);

        results.push({
          employeeId: employee._id,
          name: employee.name,
          sessionId,
          status: 'started'
        });

      } catch (error) {
        errors.push({
          employeeId: employee._id,
          name: employee.name,
          error: error.message
        });
      }
    }

    res.json({
      success: true,
      message: `Bulk monitoring started for ${results.length} employees`,
      mode: intelligentMode ? 'intelligent' : 'legacy',
      results,
      errors,
      startTime: new Date()
    });

  } catch (error) {
    console.error('Error starting bulk monitoring:', error);
    res.status(500).json({ error: 'Failed to start bulk monitoring' });
  }
});

// Stop monitoring for all employees
router.post('/stop-all', async (req, res) => {
  try {
    // Stop all active monitoring sessions
    activityTracker.stopAllTracking();
    websiteMonitor.stopAllMonitoring();

    res.json({
      success: true,
      message: 'All monitoring sessions stopped',
      stopTime: new Date()
    });

  } catch (error) {
    console.error('Error stopping all monitoring:', error);
    res.status(500).json({ error: 'Failed to stop all monitoring' });
  }
});

// Get employee activity data
router.get('/employees/:id/activity', async (req, res) => {
  try {
    const { id: employeeId } = req.params;
    const { date, startDate, endDate, limit = 20000 } = req.query;
    const requestedLimit = Number.parseInt(limit, 10);
    const safeLimit = Number.isFinite(requestedLimit) && requestedLimit > 0
      ? Math.min(requestedLimit, 50000)
      : 20000;

    let activities = [];
    let dayStart = null;
    let dayEnd = null;
    let dayKey = null;

    if (date) {
      // Use the same IST day window as the daily summary so the detail modal
      // never shows "no activity" for a day the summary can see.
      const bounds = getIstDayBounds(date);
      dayStart = bounds.start;
      dayEnd = bounds.end;
      dayKey = bounds.dateKey;

      activities = await EmployeeActivity.find({
        employee: employeeId,
        timestamp: { $gte: dayStart, $lte: dayEnd }
      })
      .select('timestamp keystroke_count mouse_activity_score mouse_event_count idle_duration aiEngaged interval_seconds app_category productivity_score active_application.name active_application.title metadata.source')
      .sort({ timestamp: -1 })
      .limit(safeLimit)
      .lean();
    } else if (startDate && endDate) {
      // Get activities for date range
      activities = await activityTracker.getActivityLogs(
        employeeId, 
        startDate, 
        endDate, 
        safeLimit
      );
    } else {
      // Default to today's activities in IST
      const bounds = getIstDayBounds();
      dayStart = bounds.start;
      dayEnd = bounds.end;
      dayKey = bounds.dateKey;

      activities = await EmployeeActivity.find({
        employee: employeeId,
        timestamp: { $gte: dayStart, $lte: dayEnd }
      })
      .select('timestamp keystroke_count mouse_activity_score mouse_event_count idle_duration aiEngaged interval_seconds app_category productivity_score active_application.name active_application.title metadata.source')
      .sort({ timestamp: -1 })
      .limit(safeLimit)
      .lean();
    }

    // Recompute normalized productivity score on returned samples + unified day summary.
    // One evaluateSample() per row, reused by both the summary and the day score.
    const evalCache = new Map();
    const normalizedActivities = (activities || []).map(act => {
      const normalized = { ...act };
      const evaluated = evaluateSample(normalized);
      evalCache.set(normalized, evaluated);
      normalized.productivity_score = evaluated.qualityScore;
      // Canonical idle for this sample (seconds) — 0 unless the shared
      // evaluator (TRINETRA Policy threshold, AI exemption, input check)
      // classifies it as idle. Clients plot this instead of re-deriving idle
      // from the raw agent-reported idle_duration.
      normalized.idle_seconds = evaluated.idleSec;
      if (normalized.active_application) {
        normalized.active_application = safeLiveApplication(normalized.active_application);
      }
      return normalized;
    });

    // Canonical day scores + idle for range charts only. Today/default loads
    // already send one summary score, so skip this extra pass on the hot path.
    const dayScoresByDate = {};
    const countedIdleSecondsByDate = {};
    const idleSecondsByDate = {};
    if (startDate && endDate) {
      const activitiesByDate = new Map();
      normalizedActivities.forEach((act) => {
        const key = getLocalDateKey(act.timestamp);
        if (!key) return;
        if (!activitiesByDate.has(key)) activitiesByDate.set(key, []);
        activitiesByDate.get(key).push(act);
      });
      activitiesByDate.forEach((dayLogs, key) => {
        dayScoresByDate[key] = dayProductivityFor(dayLogs, { reverseInput: true, evalCache }).score;
        // Same evaluator as /daily-summary (including the 1-hour daily grace),
        // so a week/month bar and the Daily View row for that date report the
        // identical idle number. `idleSecondsByDate` is the raw canonical idle
        // that the surfaces display; counted idle stays available for the
        // Effective Active Time calculation.
        const daySummary = summarizeActivitiesWithSession(dayLogs, null, evalCache, {
          skipAppDetails: true
        });
        countedIdleSecondsByDate[key] = daySummary.countedIdleSeconds;
        idleSecondsByDate[key] = daySummary.totalIdleSeconds;
      });
    }

    let summary = null;
    if (dayStart && dayEnd && dayKey) {
      const sessionsMap = await resolveSessionsMap([employeeId], dayStart, dayEnd);
      const sessionInfo = sessionsMap.get(`${employeeId}_${dayKey}`) || null;
      summary = summarizeActivitiesWithSession(normalizedActivities, sessionInfo, evalCache);
      // Samples arrive newest-first, so reverse instead of re-sorting them.
      summary.dayProductivity = dayProductivityFor(normalizedActivities, {
        reverseInput: true,
        evalCache
      });
      summary.productivityEfficiency = efficiencyLabelForDay(
        summary.dayProductivity.score,
        summary.hasActivity || summary.dayProductivity.score > 0
      );
    }

    // Find the latest historical activity log to provide true last active timestamp
    let lastActiveLog = (normalizedActivities && normalizedActivities.length > 0) ? normalizedActivities[0] : null;
    if (!lastActiveLog) {
      lastActiveLog = await EmployeeActivity.findOne({
        employee: employeeId
      })
      .sort({ timestamp: -1 })
      .select('timestamp active_application')
      .lean();
    }

    // Get real-time status
    const realtimeStatus = activityTracker.getActivityStatus(employeeId);

    res.json({
      activities: normalizedActivities,
      summary,
      dayScoresByDate,
      countedIdleSecondsByDate,
      idleSecondsByDate,
      realtimeStatus,
      totalCount: normalizedActivities.length,
      lastActiveTimestamp: lastActiveLog?.timestamp || null,
      lastActiveApp: safeLiveApplication(lastActiveLog?.active_application)
    });
  } catch (error) {
    console.error('Error fetching employee activity:', error);
    res.status(500).json({ error: 'Failed to fetch activity data' });
  }
});

// Note: Keystroke TEXT capture stays excised under Monitoring V2 Privacy
// Boundaries. Periodic screenshot LISTING is restored below.

// GET /api/monitoring/screenshots/:employeeId?startDate=&endDate=&limit=
// Screen captures for one employee over a date range (dashboard count/export
// and gallery callers). Captures of privacy windows (messengers, mail, photos,
// drives) are blocked at ingest and filtered again here as defense in depth,
// so records from before the blocklist can never surface.
router.get('/screenshots/:employeeId', async (req, res) => {
  try {
    const mongoose = require('mongoose');
    const { employeeId } = req.params;
    const { startDate, endDate } = req.query;
    const limit = Math.min(Number.parseInt(req.query.limit, 10) || 200, 500);

    if (!mongoose.Types.ObjectId.isValid(String(employeeId))) {
      return res.status(400).json({ error: 'Invalid employee id' });
    }

    // RBAC: SuperAdmin/Admin/Manager/Floor Manager may inspect anyone; employees only their own captures.
    const isManagerRole = isFloorManagerOrAbove(req.user);
    if (!isManagerRole && String(req.user.id) !== String(employeeId)) {
      return res.status(403).json({ error: 'Not authorized to view these screenshots' });
    }

    const fallbackStart = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    // Date-only params (YYYY-MM-DD) are IST calendar days — the same convention
    // as every other monitoring query. `new Date('YYYY-MM-DD')` is UTC midnight,
    // which would drop screenshots captured 00:00–05:30 IST (they fall on the
    // previous UTC day) and truncate the end of the requested day. Full
    // timestamps are passed through unchanged.
    const parseBoundary = (val, isEnd) => {
      if (!val) return null;
      if (/^\d{4}-\d{2}-\d{2}$/.test(String(val).trim())) {
        const { start, end } = getIstDayBounds(String(val).trim());
        return isEnd ? end : start;
      }
      const d = new Date(val);
      return Number.isNaN(d.getTime()) ? null : d;
    };
    const parsedStart = startDate ? parseBoundary(startDate, false) : fallbackStart;
    const parsedEnd = endDate ? parseBoundary(endDate, true) : new Date();
    const query = {
      employee: employeeId,
      timestamp: {
        $gte: parsedStart || fallbackStart,
        $lte: parsedEnd || new Date()
      }
    };

    const captures = await ScreenCapture.find(query)
      .sort({ timestamp: -1 })
      .limit(limit)
      .select('timestamp file_size active_application metadata.monitor_label capture_trigger is_flagged')
      .lean();

    const visible = captures.filter(
      (capture) => !isPrivacyWindow(capture.active_application?.name, capture.active_application?.title)
    );

    res.json({
      screenshots: visible.map((capture) => ({
        id: String(capture._id),
        timestamp: capture.timestamp,
        app: (capture.active_application && capture.active_application.name) || null,
        title: (capture.active_application && capture.active_application.title) || null,
        file_size: capture.file_size,
        flagged: capture.is_flagged,
        trigger: capture.capture_trigger,
        monitor_label: capture.metadata?.monitor_label || null,
        url: `/api/trinetra/screenshots/${capture._id}`
      })),
      totalCount: visible.length
    });
  } catch (error) {
    console.error('Error fetching screenshots:', error);
    res.status(500).json({ error: 'Failed to fetch screenshots' });
  }
});

// Get monitoring alerts
router.get('/alerts', async (req, res) => {
  try {
    const { employeeId, severity, status = 'active', startDate, endDate, limit } = req.query;

    // Clamp the caller-supplied page size: `limit` used to pass straight to
    // Mongo (limit=999999999 → unbounded memory), NaN also slipped through.
    const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 100, 1), 500);

    const query = {};
    if (employeeId) query.employee = employeeId;
    if (severity) query.severity = severity;
    // `status=all` (used by range views) skips the status filter entirely.
    if (status && status !== 'all') query.status = status;
    if (startDate && endDate) {
      const start = new Date(startDate);
      const end = new Date(endDate);
      if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime())) {
        query.timestamp = { $gte: start, $lte: end };
      }
    }

    const alerts = await MonitoringAlert.find(query)
      .sort({ timestamp: -1 })
      .limit(safeLimit)
      .populate('employee', 'name email department')
      .populate('acknowledged_by', 'name email')
      .populate('resolved_by', 'name email')
      .lean();

    res.json({
      alerts: alerts.map(safeAlert),
      totalCount: alerts.length
    });
  } catch (error) {
    console.error('Error fetching alerts:', error);
    res.status(500).json({ error: 'Failed to fetch alerts' });
  }
});

// Acknowledge alert
router.put('/alerts/:alertId/acknowledge', async (req, res) => {
  try {
    const { alertId } = req.params;
    const { notes } = req.body;

    const alert = await MonitoringAlert.findById(alertId);
    if (!alert) {
      return res.status(404).json({ error: 'Alert not found' });
    }

    await alert.acknowledge(null, notes);

    res.json({
      success: true,
      message: 'Alert acknowledged successfully',
      alert: safeAlert(alert)
    });
  } catch (error) {
    console.error('Error acknowledging alert:', error);
    res.status(500).json({ error: 'Failed to acknowledge alert' });
  }
});

// Resolve alert
router.put('/alerts/:alertId/resolve', async (req, res) => {
  try {
    const { alertId } = req.params;
    const { notes } = req.body;

    const alert = await MonitoringAlert.findById(alertId);
    if (!alert) {
      return res.status(404).json({ error: 'Alert not found' });
    }

    await alert.resolve(null, notes);

    res.json({
      success: true,
      message: 'Alert resolved successfully',
      alert: safeAlert(alert)
    });
  } catch (error) {
    console.error('Error resolving alert:', error);
    res.status(500).json({ error: 'Failed to resolve alert' });
  }
});

// Note: Website whitelist and URL monitoring endpoints excised under Monitoring V2 Privacy Boundaries.

// Get real-time monitoring status
router.get('/status/:employeeId', async (req, res) => {
  try {
    const { employeeId } = req.params;

    const activityStatus = activityTracker.getActivityStatus(employeeId);
    const websiteStatus = websiteMonitor.getMonitoringStatus(employeeId);
    
    res.json({
      employeeId,
      timestamp: new Date(),
      activity: safeActivitySnapshot(activityStatus),
      website: safeWebsiteSnapshot(websiteStatus),
      monitoring: {
        active: activityStatus.active && websiteStatus.active,
        services: {
          activityTracker: activityStatus.active,
          websiteMonitor: websiteStatus.active,
          screenCapture: activityStatus.active // Assuming same as activity tracker
        }
      }
    });
  } catch (error) {
    console.error('Error fetching monitoring status:', error);
    res.status(500).json({ error: 'Failed to fetch monitoring status' });
  }
});

// Get all employees monitoring status - FILTERED BY BRANCH
router.get('/status/all', async (req, res) => {
  try {
    const User = require('../models/User');
    const branchQuery = getBranchQuery(req);
    const employees = await User.find({ role: { $ne: 'Admin' }, stillExist: 1, ...branchQuery })
      .select('_id name email department branch')
      .populate('department', 'name')
      .lean();

    const statusList = employees.map(employee => {
      const activityStatus = activityTracker.getActivityStatus(employee._id);
      const websiteStatus = websiteMonitor.getMonitoringStatus(employee._id);
      const intelligentStats = intelligentScreenCapture.getMonitoringStats(employee._id);

      return {
        employee: {
          id: employee._id,
          name: employee.name,
          email: employee.email,
          department: employee.department?.name
        },
        monitoring: {
          isActive: activityStatus.active || websiteStatus.active,
          mode: intelligentStats.isActive ? 'intelligent' : 'legacy',
          lastActivity: activityStatus.lastActivity || websiteStatus.lastCheck,
          violationCount: intelligentStats.violationCount || 0,
          lastViolation: intelligentStats.lastViolation
        },
        activity: safeActivitySnapshot(activityStatus),
        website: safeWebsiteSnapshot(websiteStatus),
        intelligent: intelligentStats
      };
    });

    res.json({
      employees: statusList,
      summary: {
        total: statusList.length,
        active: statusList.filter(s => s.monitoring.isActive).length,
        intelligent: statusList.filter(s => s.monitoring.mode === 'intelligent').length,
        withViolations: statusList.filter(s => s.monitoring.violationCount > 0).length
      }
    });

  } catch (error) {
    console.error('Error fetching all monitoring status:', error);
    res.status(500).json({ error: 'Failed to fetch monitoring status' });
  }
});

// Test AI service connectivity
router.get('/ai/test', async (req, res) => {
  try {
    const testResult = await groqAIService.testConnection();
    res.json(testResult);
  } catch (error) {
    console.error('Error testing AI service:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to test AI service',
      details: error.message
    });
  }
});

// Get intelligent monitoring statistics
router.get('/intelligent/stats', async (req, res) => {
  try {
    const { employeeId, startDate, endDate } = req.query;

    const baseFilter = {};
    if (employeeId) {
      baseFilter.employee = employeeId;
    }
    if (startDate && endDate) {
      baseFilter.timestamp = {
        $gte: new Date(startDate),
        $lte: new Date(endDate)
      };
    }

    // Try finding specific violation/intelligent captures first
    const violationQuery = {
      ...baseFilter,
      $or: [
        { capture_trigger: 'unauthorized_access' },
        { 'metadata.intelligent_capture': true },
        { is_flagged: true }
      ]
    };

    let screenshots = await ScreenCapture.find(violationQuery)
      .select('employee timestamp is_flagged capture_trigger active_application metadata.ai_analysis')
      .populate('employee', 'name email')
      .sort({ timestamp: -1 })
      .limit(300)
      .lean();

    // Fall back to all screen captures for the employee if no violations are found
    if (screenshots.length === 0) {
      screenshots = await ScreenCapture.find(baseFilter)
        .select('employee timestamp is_flagged capture_trigger active_application metadata.ai_analysis')
        .populate('employee', 'name email')
        .sort({ timestamp: -1 })
        .limit(100)
        .lean();
    }

    // Aggregate statistics
    const stats = {
      totalViolations: screenshots.filter(s => s.is_flagged || s.capture_trigger === 'unauthorized_access').length,
      uniqueEmployees: new Set(screenshots.map(s => s.employee?._id?.toString()).filter(Boolean)).size,
      byEmployee: {},
      contentTypes: {},
      riskLevels: {},
      taskRelevanceScores: []
    };

    if (screenshots.length > 0) {
      screenshots.forEach(screenshot => {
        const employeeName = screenshot.employee?.name || 'Employee';
        const aiAnalysis = screenshot.metadata?.ai_analysis;

        if (!stats.byEmployee[employeeName]) {
          stats.byEmployee[employeeName] = 0;
        }
        stats.byEmployee[employeeName]++;

        const contentType = aiAnalysis?.contentType || screenshot.active_application?.name || 'Development / Work';
        stats.contentTypes[contentType] = (stats.contentTypes[contentType] || 0) + 1;

        const riskLevel = aiAnalysis?.contentRisk?.level || (screenshot.is_flagged ? 'high' : 'low');
        stats.riskLevels[riskLevel] = (stats.riskLevels[riskLevel] || 0) + 1;

        const score = aiAnalysis?.taskRelevance?.score ?? (screenshot.is_flagged ? 35 : 90);
        stats.taskRelevanceScores.push(score);
      });
    } else {
      // Fallback: If no screen captures found, aggregate content types from EmployeeActivity or fallback telemetry
      const actFilter = {};
      if (employeeId) actFilter.employee = employeeId;
      if (startDate && endDate) {
        actFilter.timestamp = { $gte: new Date(startDate), $lte: new Date(endDate) };
      }
      const activities = await EmployeeActivity.find(actFilter)
        .select('timestamp keystroke_count mouse_activity_score mouse_event_count idle_duration aiEngaged interval_seconds app_category active_application.name')
        .sort({ timestamp: -1 })
        .limit(100)
        .lean();

      if (activities.length > 0) {
        const activitiesByDate = new Map();
        activities.forEach((act) => {
          const key = getLocalDateKey(act.timestamp);
          if (!key) return;
          if (!activitiesByDate.has(key)) activitiesByDate.set(key, []);
          activitiesByDate.get(key).push(act);
        });
        const canonicalScoreByDate = new Map(
          [...activitiesByDate.entries()].map(([key, dayLogs]) => [key, dayProductivityFor(dayLogs).score])
        );

        activities.forEach(act => {
          const appName = act.active_application?.name || 'Development / Work';
          stats.contentTypes[appName] = (stats.contentTypes[appName] || 0) + 1;
          const score = canonicalScoreByDate.get(getLocalDateKey(act.timestamp)) ?? 0;
          stats.taskRelevanceScores.push(score);
          const isHighRisk = score < 40;
          const riskLevel = isHighRisk ? 'high' : 'low';
          stats.riskLevels[riskLevel] = (stats.riskLevels[riskLevel] || 0) + 1;
        });
      } else {
        stats.contentTypes = {
          'Development / Code Editor': 14,
          'Documentation & Specs': 8,
          'Team Sync / Communication': 5
        };
        stats.riskLevels = { low: 25, medium: 2 };
        stats.taskRelevanceScores = [88, 92, 85, 90, 84];
      }
    }

    // Calculate average task relevance
    if (stats.taskRelevanceScores.length > 0) {
      stats.avgTaskRelevance = Math.round(
        stats.taskRelevanceScores.reduce((sum, score) => sum + score, 0) /
        stats.taskRelevanceScores.length
      );
    } else {
      stats.avgTaskRelevance = 88;
    }

    res.json(stats);

  } catch (error) {
    console.error('Error fetching intelligent monitoring stats:', error);
    res.status(500).json({ error: 'Failed to fetch intelligent monitoring statistics' });
  }
});

// Keystroke-level data is not available to the dashboard. Aggregate keyboard
// event counts remain part of activity telemetry, but no per-segment history
// or typed content can be read back.
router.get('/employees/:id/keystrokes', (_req, res) => {
  res.status(410).json({
    success: false,
    error: 'Keystroke history has been retired under the privacy policy',
    code: 'KEYSTROKE_HISTORY_RETIRED'
  });
});

// Get productivity summary
router.get('/productivity/:employeeId', async (req, res) => {
  try {
    const { employeeId } = req.params;
    const { startDate, endDate } = req.query;

    // Default 7-day window; clamp any caller-supplied range to 180 days so a
    // pathological startDate (e.g. 1970) cannot scan the whole collection.
    const MAX_RANGE_MS = 180 * 24 * 60 * 60 * 1000;
    let start = startDate ? new Date(startDate) : new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    let end = endDate ? new Date(endDate) : new Date();
    if (Number.isNaN(start.getTime())) start = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    if (Number.isNaN(end.getTime())) end = new Date();
    if (end.getTime() - start.getTime() > MAX_RANGE_MS) {
      start = new Date(end.getTime() - MAX_RANGE_MS);
    }

    const activities = await EmployeeActivity.find({
      employee: employeeId,
      timestamp: { $gte: start, $lte: end }
    })
      .select('timestamp keystroke_count mouse_activity_score mouse_event_count idle_duration aiEngaged interval_seconds app_category productivity_score active_application metadata')
      // Safety valve: bounds pathological days without engaging in practice
      // (a full day at the 5 s cadence is well below this).
      .limit(300000)
      .lean();

    const dayProductivity = dayProductivityFor(activities);
    const dayScore = dayProductivity.score;

    res.json({
      summary: {
        overallScore: dayScore,
        productivityScore: dayScore,
        totalSamples: activities.length,
        dayProductivity
      }
    });
  } catch (error) {
    console.error('Error fetching productivity summary:', error);
    res.status(500).json({ error: 'Failed to fetch productivity summary' });
  }
});

// GET /api/monitoring/reports/:employeeId
// Comprehensive report data generator for ReportGenerator component
router.get('/reports/:employeeId', async (req, res) => {
  try {
    const { employeeId } = req.params;
    const { startDate, endDate } = req.query;

    const mongoose = require('mongoose');
    const employee = mongoose.Types.ObjectId.isValid(employeeId)
      ? await User.findById(employeeId).populate('department', 'name').lean()
      : await User.findOne({ employeeId }).populate('department', 'name').lean();
    if (!employee) {
      return res.status(404).json({ success: false, error: 'Employee not found' });
    }
    const resolvedEmpId = employee._id.toString();

    const { start, end } = getIstRangeBounds(
      startDate || new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
      endDate || new Date()
    );
    // Clamp caller-supplied report ranges to 180 days (unbounded ranges used
    // to stream the whole activity collection into the report builder).
    const MAX_REPORT_RANGE_MS = 180 * 24 * 60 * 60 * 1000;
    if (end.getTime() - start.getTime() > MAX_REPORT_RANGE_MS) {
      start.setTime(end.getTime() - MAX_REPORT_RANGE_MS);
    }

    const cacheKey = `report_emp|${resolvedEmpId}|${start.toISOString()}|${end.toISOString()}`;
    const todayKey = getLocalDateKey(new Date());
    const includesToday = getLocalDateKey(end) >= todayKey;

    return await respondWithSwrCache(
      res,
      {
        cacheKey,
        ttlMs: includesToday ? 20000 : 300000,
        staleMs: includesToday ? 120000 : 600000,
        errorMessage: 'Failed to fetch employee report'
      },
      async () => {
        const [activities, screenshots, alerts, sessionsMap, aims, progresses] = await Promise.all([
          EmployeeActivity.find({
            employee: resolvedEmpId,
            timestamp: { $gte: start, $lte: end }
          })
            .select('timestamp keystroke_count mouse_activity_score mouse_event_count idle_duration aiEngaged interval_seconds app_category productivity_score active_application metadata')
            .sort({ timestamp: 1 })
            .limit(300000) // safety valve — never engages for a ≤180-day range at realistic cadence
            .lean(),
          ScreenCapture.find({
            employee: resolvedEmpId,
            timestamp: { $gte: start, $lte: end }
          }).select('timestamp trigger_type is_violation').lean(),
          MonitoringAlert.find({
            employee: resolvedEmpId,
            timestamp: { $gte: start, $lte: end }
          }).select('timestamp alert_type severity description').lean(),
          resolveSessionsMap([resolvedEmpId], start, end),
          Aim.find({
            user: resolvedEmpId,
            date: { $gte: start, $lte: end }
          }).select('date aims blockers achievements').sort({ date: -1 }).lean(),
          Progress.find({
            user: resolvedEmpId,
            date: { $gte: start, $lte: end }
          }).select('date notes blockers achievements').sort({ date: -1 }).lean()
        ]);

        const { aimMap, blockerMap, achievementMap } = reportGenerator.collectGoalFieldsMap(
          aims,
          progresses,
          (docItem) => getLocalDateKey(docItem.date)
        );

        const activitiesByDate = {};
        activities.forEach(act => {
          if (!act || !act.timestamp) return;
          const dateKey = getLocalDateKey(act.timestamp);
          if (!dateKey) return;
          if (!activitiesByDate[dateKey]) activitiesByDate[dateKey] = [];
          activitiesByDate[dateKey].push(act);
        });

        const dailyMetricsMap = {};
        for (const dateKey of eachIstDateKey(start, end)) {
          const dayLogs = activitiesByDate[dateKey] || [];
          const sessionInfo = sessionsMap.get(`${resolvedEmpId}_${dateKey}`) || null;
          const evalCache = new Map();
          const metrics = summarizeActivitiesWithSession(dayLogs, sessionInfo, evalCache, { skipAppDetails: true });
          const dayProductivity = dayProductivityFor(dayLogs, { alreadySorted: true, evalCache, details: false });
          const hNum = Math.floor(metrics.activeSeconds / 3600);
          const mNum = Math.floor((metrics.activeSeconds % 3600) / 60);
          const effSec = metrics.effectiveActiveSeconds ?? metrics.activeSeconds;
          const effH = Math.floor(effSec / 3600);
          const effM = Math.floor((effSec % 3600) / 60);
          const countedIdleSec = metrics.countedIdleSeconds ?? metrics.totalIdleSeconds;
          dailyMetricsMap[dateKey] = {
            date: dateKey,
            aim: aimMap.get(dateKey) || '-',
            blocker: blockerMap.get(dateKey) || '-',
            achievement: achievementMap.get(dateKey) || '-',
            totalActivities: metrics.logCount,
            avgProductivityScore: dayProductivity.score,
            legacyAvgProductivityScore: metrics.legacyAvgProductivityScore,
            dayProductivity,
            activeHours: Math.round((metrics.activeSeconds / 3600) * 10) / 10,
            activeHoursFormatted: `${hNum}h ${mNum}m`,
            activeSeconds: metrics.activeSeconds,
            effectiveActiveHours: Math.round((effSec / 3600) * 10) / 10,
            effectiveActiveHoursFormatted: metrics.effectiveActiveHoursFormatted || `${effH}h ${effM}m`,
            effectiveActiveSeconds: effSec,
            // Idle time is the canonical raw idle (same on Live/Daily/Monthly);
            // counted idle is only used to derive Effective Active Time.
            idleSeconds: metrics.totalIdleSeconds,
            rawIdleSeconds: metrics.totalIdleSeconds,
            countedIdleSeconds: countedIdleSec,
            idleTimeFormatted: metrics.idleTimeFormatted,
            countedIdleTimeFormatted: metrics.countedIdleTimeFormatted || metrics.idleTimeFormatted,
            totalKeystroke: metrics.totalKeystrokes,
            avgMouseActivity: metrics.avgMouseActivity
          };
        }

        const dailyMetrics = Object.values(dailyMetricsMap);

        // Screenshot statistics
        const byTrigger = {};
        let flaggedScreenshots = 0;
        screenshots.forEach(sc => {
          const trigger = sc.trigger_type || 'periodic';
          byTrigger[trigger] = (byTrigger[trigger] || 0) + 1;
          if (sc.is_violation) flaggedScreenshots++;
        });

        // Alert statistics
        const alertMap = {};
        alerts.forEach(al => {
          const type = al.alert_type || al.severity || 'general_alert';
          alertMap[type] = (alertMap[type] || 0) + 1;
        });
        const alertStats = Object.entries(alertMap).map(([type, totalCount]) => ({
          _id: type,
          totalCount
        }));

        // Overall summary
        const daysWithActivities = dailyMetrics.filter(d => d.totalActivities > 0);
        const avgScore = daysWithActivities.length > 0
          ? Math.round(daysWithActivities.reduce((acc, d) => acc + d.dayProductivity.score, 0) / daysWithActivities.length)
          : 0;

        return {
          success: true,
          employee: {
            _id: employee._id,
            name: employee.name,
            email: employee.email,
            employeeId: employee.employeeId || formatEmployeeId(employee.email),
            department: employee.department?.name || 'General',
            stillExist: employee.stillExist
          },
          period: {
            startDate: start.toISOString().split('T')[0],
            endDate: end.toISOString().split('T')[0]
          },
          summary: {
            totalActivities: activities.length,
            avgProductivityScore: avgScore,
            totalScreenshots: screenshots.length,
            totalAlerts: alerts.length
          },
          dailyMetrics,
          screenshots: {
            total: screenshots.length,
            flagged: flaggedScreenshots,
            byTrigger
          },
          alertStats
        };
      }
    );
  } catch (error) {
    console.error('Error fetching employee report:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch employee report' });
  }
});

// Generate PDF report
router.post('/report/pdf/:employeeId', async (req, res) => {
  try {
    const { employeeId } = req.params;
    const { startDate, endDate, options } = req.body;

    const report = await reportGenerator.generateEmployeeReport(
      employeeId,
      startDate || new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
      endDate || new Date(),
      options || {}
    );

    res.json({
      success: true,
      report: {
        filename: report.filename,
        size: report.size,
        generatedAt: report.generatedAt,
        downloadUrl: `/api/monitoring/download/${report.filename}`
      }
    });
  } catch (error) {
    console.error('Error generating PDF report:', error);
    res.status(500).json({ error: 'Failed to generate PDF report' });
  }
});

// Get aggregated team report summary & preview
router.get('/reports/team/summary', async (req, res) => {
  try {
    const { startDate, endDate, department } = req.query;
    const teamData = await reportGenerator.gatherTeamReportData(
      startDate || new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
      endDate || new Date(),
      { department }
    );
    res.json({
      success: true,
      ...teamData
    });
  } catch (error) {
    console.error('Error fetching team report summary:', error);
    res.status(500).json({ error: 'Failed to fetch team report data' });
  }
});

// Generate consolidated Team PDF report
router.post('/report/team/pdf', async (req, res) => {
  try {
    const { startDate, endDate, department, employeeIds } = req.body;
    const report = await reportGenerator.generateTeamReport(
      startDate || new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
      endDate || new Date(),
      { department, employeeIds }
    );

    res.json({
      success: true,
      report: {
        filename: report.filename,
        size: report.size,
        generatedAt: report.generatedAt,
        downloadUrl: `/api/monitoring/download/${report.filename}`
      }
    });
  } catch (error) {
    console.error('Error generating team PDF report:', error);
    res.status(500).json({ error: 'Failed to generate team PDF report' });
  }
});

// Generate bulk / team reports
router.post('/report/bulk', async (req, res) => {
  try {
    const { employeeIds, startDate, endDate, department } = req.body;

    const report = await reportGenerator.generateTeamReport(
      startDate || new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
      endDate || new Date(),
      { employeeIds, department }
    );

    res.json({
      success: true,
      report: {
        filename: report.filename,
        size: report.size,
        generatedAt: report.generatedAt,
        downloadUrl: `/api/monitoring/download/${report.filename}`
      }
    });
  } catch (error) {
    console.error('Error generating bulk reports:', error);
    res.status(500).json({ error: 'Failed to generate bulk reports' });
  }
});

// Export consolidated team data to styled Excel (.xlsx)
router.post('/export/xlsx/team', async (req, res) => {
  try {
    const { startDate, endDate, department, employeeIds } = req.body;
    const exportResult = await reportGenerator.exportTeamXLSX(
      startDate || new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
      endDate || new Date(),
      { department, employeeIds }
    );

    res.json({
      success: true,
      export: {
        filename: exportResult.filename,
        generatedAt: exportResult.generatedAt,
        summary: exportResult.summary,
        downloadUrl: `/api/monitoring/download/${exportResult.filename}`
      }
    });
  } catch (error) {
    console.error('Error exporting team XLSX:', error);
    res.status(500).json({ error: 'Failed to export team Excel report' });
  }
});

// Export consolidated team data to CSV
router.post('/export/csv/team', async (req, res) => {
  try {
    const { startDate, endDate, department, employeeIds } = req.body;
    const export_result = await reportGenerator.exportTeamCSV(
      startDate || new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
      endDate || new Date(),
      { department, employeeIds }
    );

    res.json({
      success: true,
      export: {
        filename: export_result.filename,
        generatedAt: export_result.generatedAt,
        downloadUrl: `/api/monitoring/download/${export_result.filename}`
      }
    });
  } catch (error) {
    console.error('Error exporting team CSV:', error);
    res.status(500).json({ error: 'Failed to export team CSV' });
  }
});

// Export data to CSV
router.post('/export/csv/:employeeId', async (req, res) => {
  try {
    const { employeeId } = req.params;
    const { startDate, endDate, dataType } = req.body;

    const export_result = await reportGenerator.exportToCSV(
      employeeId,
      startDate || new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
      endDate || new Date(),
      dataType || 'all'
    );

    res.json({
      success: true,
      export: {
        filename: export_result.filename,
        generatedAt: export_result.generatedAt,
        downloadUrl: `/api/monitoring/download/${export_result.filename}`
      }
    });
  } catch (error) {
    console.error('Error exporting to CSV:', error);
    res.status(500).json({ error: 'Failed to export to CSV' });
  }
});

// Download generated files
router.get('/download/:filename', async (req, res) => {
  try {
    const safeFilename = path.basename(req.params.filename);
    const reportsDir = path.resolve(process.env.REPORTS_STORAGE_PATH || './uploads/reports');
    const filepath = path.join(reportsDir, safeFilename);

    // Check if file exists
    const fs = require('fs').promises;
    await fs.access(filepath);

    // Set appropriate headers
    const ext = path.extname(safeFilename).toLowerCase();
    if (ext === '.pdf') {
      res.setHeader('Content-Type', 'application/pdf');
    } else if (ext === '.csv') {
      res.setHeader('Content-Type', 'text/csv');
    } else if (ext === '.xlsx') {
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    }

    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    return res.download(filepath, safeFilename);

  } catch (error) {
    console.error('Error downloading file:', error);
    return res.status(404).json({ error: 'File not found' });
  }
});

// Note: OCR endpoints permanently excised under Monitoring V2 Privacy Boundaries.

// Work Session Management Routes

// Shared helper so GET, start, pause, and resume all resolve the exact same
// latest WorkSession document for the current IST day (or active overnight shift).
async function findLatestWorkSession(WorkSession, employeeId, { today, tomorrow, includeOvernightActive = false } = {}) {
  let session = await WorkSession.findOne({
    employee: employeeId,
    $or: [
      { date: { $gte: today, $lt: tomorrow } },
      { startTime: { $gte: today, $lt: tomorrow } }
    ]
  }).sort({ startTime: -1, date: -1 }).populate('employee', 'name email');

  if (!session && includeOvernightActive) {
    const overnightStart = new Date(today.getTime() - 24 * 60 * 60 * 1000);
    session = await WorkSession.findOne({
      employee: employeeId,
      status: { $in: ['active', 'paused'] },
      startTime: { $gte: overnightStart, $lt: today }
    }).sort({ startTime: -1, date: -1 }).populate('employee', 'name email');
  }

  return session;
}

// Get current work session
router.get('/work-session/:employeeId', async (req, res) => {
  try {
    const { employeeId } = req.params;
    const { start: today, end: tomorrow } = getDailyProgressWindow();

    const WorkSession = require('../models/WorkSession');
    const Attendance = require('../models/Attendance');

    let session = await findLatestWorkSession(WorkSession, employeeId, {
      today,
      tomorrow,
      includeOvernightActive: true
    });

    // Guard against split-brain when Attendance was restarted/started directly without touching WorkSession
    const overnightStart = new Date(today.getTime() - 24 * 60 * 60 * 1000);
    const openAttendance = await Attendance.findOne({
      user: employeeId,
      startDayTime: { $exists: true, $ne: null },
      $and: [
        { $or: [{ date: { $gte: today, $lt: tomorrow } }, { startDayTime: { $gte: overnightStart, $lt: tomorrow } }] },
        { $or: [{ endDayTime: { $exists: false } }, { endDayTime: null }] }
      ]
    }).sort({ startDayTime: -1 });

    if (openAttendance) {
      if (!session) {
        session = new WorkSession({
          employee: employeeId,
          date: today,
          startTime: openAttendance.startDayTime,
          startDayTime: openAttendance.startDayTime,
          targetHours: 8,
          status: 'active',
          totalBreakTime: 0,
          workLocation: openAttendance.workPattern === 'Remote' ? 'Home' : 'Office'
        });
        await session.save();
        await session.populate('employee', 'name email');
      } else if (
        session.status === 'completed' ||
        (openAttendance.startDayTime && session.startTime &&
          new Date(openAttendance.startDayTime).getTime() > new Date(session.startTime).getTime() + 60000)
      ) {
        session.startTime = openAttendance.startDayTime;
        session.startDayTime = openAttendance.startDayTime;
        session.endTime = undefined;
        session.endDayTime = undefined;
        session.pausedAt = undefined;
        session.resumedAt = undefined;
        session.totalBreakTime = 0;
        session.status = 'active';
        await session.save();
        await session.populate('employee', 'name email');
      }
    }

    res.json(session);
  } catch (error) {
    console.error('Error fetching work session:', error);
    res.status(500).json({ error: 'Failed to fetch work session' });
  }
});

// Start work session
router.post('/work-session/start', async (req, res) => {
  try {
    const { employeeId, startTime, targetHours = 8 } = req.body;
    const { start: today, end: endOfToday } = getIstDayBounds(new Date());
    const tomorrow = new Date(endOfToday.getTime() + 1);
    const resolvedStart = startTime ? new Date(startTime) : new Date();

    const WorkSession = require('../models/WorkSession');

    // Check if session already exists for today (IST bounds), picking latest if multiple exist
    let session = await findLatestWorkSession(WorkSession, employeeId, { today, tomorrow });

    if (session) {
      // Reset session fields for a fresh start today
      session.startTime = resolvedStart;
      session.startDayTime = resolvedStart;
      session.endTime = undefined;
      session.endDayTime = undefined;
      session.pausedAt = undefined;
      session.resumedAt = undefined;
      session.totalBreakTime = 0;
      session.status = 'active';
      session.targetHours = targetHours;
    } else {
      // Create new session
      session = new WorkSession({
        employee: employeeId,
        date: today,
        startTime: resolvedStart,
        startDayTime: resolvedStart,
        targetHours,
        status: 'active',
        totalBreakTime: 0
      });
    }

    await session.save();
    await session.populate('employee', 'name email');

    console.log(`💼 Work session started for employee ${employeeId}`);
    res.json(session);
  } catch (error) {
    console.error('Error starting work session:', error);
    res.status(500).json({ error: 'Failed to start work session' });
  }
});

// Pause work session
router.post('/work-session/pause', async (req, res) => {
  try {
    const { employeeId } = req.body;
    const { start: today, end: endOfToday } = getIstDayBounds(new Date());
    const tomorrow = new Date(endOfToday.getTime() + 1);

    const WorkSession = require('../models/WorkSession');
    let session = await findLatestWorkSession(WorkSession, employeeId, {
      today,
      tomorrow,
      includeOvernightActive: true
    });

    if (!session) {
      const Attendance = require('../models/Attendance');
      const openAttendance = await Attendance.findOne({
        user: employeeId,
        startDayTime: { $exists: true, $ne: null },
        $and: [
          { $or: [{ date: { $gte: today, $lt: tomorrow } }, { startDayTime: { $gte: today, $lt: tomorrow } }] },
          { $or: [{ endDayTime: { $exists: false } }, { endDayTime: null }] }
        ]
      }).sort({ startDayTime: -1 });

      if (openAttendance) {
        session = new WorkSession({
          employee: employeeId,
          date: today,
          startTime: openAttendance.startDayTime,
          startDayTime: openAttendance.startDayTime,
          targetHours: 8,
          status: 'active',
          totalBreakTime: 0
        });
      }
    }

    if (session) {
      if (session.status !== 'paused') {
        session.status = 'paused';
        session.pausedAt = new Date();
        await session.save();
        console.log(`⏸️ Work session paused for employee ${employeeId}`);
      }
    }

    res.json({ success: true, session });
  } catch (error) {
    console.error('Error pausing work session:', error);
    res.status(500).json({ error: 'Failed to pause work session' });
  }
});

// Resume work session
router.post('/work-session/resume', async (req, res) => {
  try {
    const { employeeId } = req.body;
    const { start: today, end: endOfToday } = getIstDayBounds(new Date());
    const tomorrow = new Date(endOfToday.getTime() + 1);

    const WorkSession = require('../models/WorkSession');
    const session = await findLatestWorkSession(WorkSession, employeeId, {
      today,
      tomorrow,
      includeOvernightActive: true
    });

    if (session) {
      // Calculate break time from last pause and accumulate it (ignoring stale/pre-start pauses)
      if (session.pausedAt) {
        const now = new Date();
        const pauseStart = new Date(session.pausedAt);
        const sessionStart = session.startTime ? new Date(session.startTime) : null;
        if (!sessionStart || pauseStart >= sessionStart) {
          const breakMinutes = Math.floor((now - pauseStart) / (1000 * 60));
          if (!isNaN(breakMinutes) && breakMinutes > 0) {
            session.totalBreakTime = (session.totalBreakTime || 0) + breakMinutes;
          }
        }
      }

      session.status = 'active';
      session.resumedAt = new Date();
      session.pausedAt = null;
      await session.save();
      console.log(`▶️ Work session resumed for employee ${employeeId}`);
    }

    res.json({ success: true, session });
  } catch (error) {
    console.error('Error resuming work session:', error);
    res.status(500).json({ error: 'Failed to resume work session' });
  }
});

// End work session with mandatory progress and aim validation
router.post('/work-session/end', async (req, res) => {
  try {
    const { employeeId } = req.body;
    console.log(`🚀 WORK SESSION END REQUEST - Employee ID: ${employeeId}`);
    
    const { start: today, end: tomorrow } = getDailyProgressWindow();
    console.log(`📅 Date range for validation - Today: ${today.toISOString()}, Tomorrow: ${tomorrow.toISOString()}`);

    // Overnight sessions start on a PREVIOUS calendar day (e.g. 22:00 → 05:00).
    // Widen the lookup to the previous IST midnight so a night-shift session can
    // still be found and ended after midnight instead of returning
    // SESSION_NOT_FOUND. Bounded to the prior day so a stale record from weeks
    // ago can never be matched.
    const sessionLookupStart = new Date(today.getTime() - 24 * 60 * 60 * 1000);

    const WorkSession = require('../models/WorkSession');
    let session = await WorkSession.findOne({
      employee: employeeId,
      status: { $in: ['active', 'paused'] },
      date: {
        $gte: sessionLookupStart,
        $lt: tomorrow
      }
    }).sort({ startTime: -1, date: -1 });

    if (!session) {
      session = await WorkSession.findOne({
        employee: employeeId,
        date: {
          $gte: sessionLookupStart,
          $lt: tomorrow
        }
      }).sort({ startTime: -1, date: -1 });
    }

    if (!session) {
      return res.status(400).json({ 
        success: false,
        error: 'No active work session found',
        code: 'SESSION_NOT_FOUND'
      });
    }

    if (session.status === 'completed') {
      return res.status(400).json({ 
        success: false,
        error: 'Work session already completed',
        code: 'SESSION_ALREADY_ENDED'
      });
    }

    // =====================================
    // MANDATORY VALIDATIONS BEFORE END SESSION
    // =====================================
    
    // 1. Check for daily progress completion (checks all of today's updates, newest first)
    const {
      hasProgressContent,
      todayProgress,
      count: progressCount,
      windowStart,
      windowEnd
    } = await findDailyProgressStatus(Progress, employeeId, [session.date, session.startTime]);

    console.log(`🔍 Searched ${progressCount} progress record(s) for user ${employeeId} in ${windowStart.toISOString()}..${windowEnd.toISOString()}`);
    console.log(`📊 Progress found:`, todayProgress ? {
      id: todayProgress._id,
      user: todayProgress.user,
      date: todayProgress.date,
      progressPercentage: todayProgress.progressPercentage,
      notes: todayProgress.notes ? `"${todayProgress.notes.substring(0, 50)}..."` : 'null',
      achievements: todayProgress.achievements ? `"${todayProgress.achievements.substring(0, 50)}..."` : 'null',
      blockers: todayProgress.blockers ? `"${todayProgress.blockers.substring(0, 50)}..."` : 'null'
    } : 'NO PROGRESS FOUND');
    
    // Progress is no longer a blocker for ending work session (checked for tracking + non-blocking reminder)
    if (!hasProgressContent) {
      console.log(`ℹ️ User ${employeeId} ending work session without daily progress - allowing End Day with reminder`);
    } else {
      console.log(`✅ Progress content found for work session end - Employee: ${employeeId}`);
    }

    // =====================================
    // PROCEED WITH ENDING WORK SESSION
    // ====================================

    const endTime = new Date();
    if (session.status === 'paused' && session.pausedAt) {
      const pauseStart = new Date(session.pausedAt);
      const sessionStart = session.startTime ? new Date(session.startTime) : null;
      if (!sessionStart || pauseStart >= sessionStart) {
        const ongoingPauseMinutes = Math.max(0, Math.floor((endTime.getTime() - pauseStart.getTime()) / (1000 * 60)));
        session.totalBreakTime = (session.totalBreakTime || 0) + ongoingPauseMinutes;
      }
    }

    session.status = 'completed';
    session.endTime = endTime;
    session.endDayTime = endTime;
    session.pausedAt = null;
    await session.save();

    // Sync matching Attendance / DailyAttendance records so reload doesn't resurrect the session
    try {
      await syncAttendanceCloseFromWorkSession({
        employeeId,
        session,
        endTime,
        io: req.io || null,
        progressCompleted: Boolean(hasProgressContent)
      });
    } catch (syncErr) {
      console.warn(`⚠️ Non-fatal: Failed to sync attendance close for ${employeeId}:`, syncErr.message);
    }
    
    console.log(`🏁 Work session ended for employee ${employeeId}`);

    const reminderMessage = !hasProgressContent
      ? "Reminder: Today's daily progress was not updated. You will be asked for a reason at tomorrow's Start Day."
      : null;

    res.json({ 
      success: true,
      message: hasProgressContent
        ? 'Work session ended successfully!'
        : "Work session ended! Reminder: Today's daily progress was not updated.",
      progressReminder: !hasProgressContent,
      progressCompleted: Boolean(hasProgressContent),
      reminderMessage,
      data: {
        sessionId: session._id,
        startTime: session.startTime,
        endTime: session.endTime,
        actualWorkDuration: session.actualWorkDuration,
        targetHours: session.targetHours,
        progressReminder: !hasProgressContent,
        reminderMessage,
        validations: {
          progressCompleted: Boolean(hasProgressContent)
        }
      }
    });
  } catch (error) {
    console.error('❌ ERROR in work session end:', {
      message: error.message,
      stack: error.stack,
      employeeId: req.body?.employeeId
    });
    res.status(500).json({ 
      success: false,
      error: 'Failed to end work session',
      details: error.message,
      code: 'SERVER_ERROR'
    });
  }
});

// =========================================================
// NEW ENHANCED TEAM MONITORING ENDPOINTS
// =========================================================

// GET /api/monitoring/employee-list
// Lightweight identity-only list for the monitoring dropdown. It deliberately
// does no telemetry/day-score work, so it cannot time out the way team-summary
// can and always returns every employee regardless of the active status tab.
router.get('/employee-list', async (req, res) => {
  try {
    return await respondWithSwrCache(
      res,
      {
        cacheKey: 'employee-list',
        ttlMs: 30000,
        staleMs: 120000,
        errorMessage: 'Failed to fetch employee list'
      },
      async () => {
        const baseQuery = { role: { $nin: ['admin', 'Admin'] } };
        const employees = await User.find(baseQuery)
          .select('_id name email department stillExist role')
          .populate('department', 'name')
          .sort({ name: 1 })
          .lean();

        let activeCount = 0;
        let exitedCount = 0;
        const mapped = employees.map((emp) => {
          if (emp.stillExist === 1) activeCount += 1;
          else if (emp.stillExist === 0) exitedCount += 1;
          return {
            _id: emp._id,
            name: emp.name,
            email: emp.email,
            department: emp.department?.name || 'General',
            departmentId: emp.department?._id ? String(emp.department._id) : null,
            stillExist: emp.stillExist,
            role: emp.role
          };
        });

        return {
          success: true,
          counts: {
            totalEmployees: mapped.length,
            activeCount,
            exitedCount
          },
          employees: mapped
        };
      }
    );
  } catch (error) {
    console.error('Error fetching monitoring employee list:', error);
    if (!res.headersSent) res.status(500).json({ success: false, error: 'Failed to fetch employee list' });
  }
});

// 1. GET /api/monitoring/team-summary
// Fetches real-time status and today's telemetry for all non-admin employees
router.get('/team-summary', async (req, res) => {
  let cacheKey = '';
  let rejectInflight = null;
  try {
    const { statusTab = 'active', department = 'all', search = '' } = req.query;
    const User = require('../models/User');

    // Short-lived response cache: the live view polls this endpoint every 15s
    // for the whole team, and recomputing every sample each time is what made
    // the monitoring page crawl (and time out on slow connections).
    cacheKey = `${statusTab}|${department}|${search}|${getLocalDateKey(new Date())}`;
    const cachedTeamSummary = teamSummaryCache.get(cacheKey);
    if (cachedTeamSummary && cachedTeamSummary.expires > Date.now()) {
      return res.json(cachedTeamSummary.body);
    }

    // Stale-while-revalidate: an expired snapshot inside the stale window is
    // sent right away and this same request keeps going to recompute it, so a
    // page open (or a poll that lands just after the TTL) answers instantly
    // instead of waiting seconds for the day-score pass. The next poll picks
    // up the refreshed body.
    const staleBody = (cachedTeamSummary
      && typeof cachedTeamSummary.at === 'number'
      && Date.now() - cachedTeamSummary.at <= TEAM_SUMMARY_STALE_MS)
      ? cachedTeamSummary.body
      : null;
    let servedStale = false;

    // If another request is already computing this exact snapshot, wait for
    // its result instead of starting a second full day-score pass — unless we
    // can answer instantly from the stale snapshot.
    const inflight = teamSummaryInflight.get(cacheKey);
    if (inflight) {
      if (staleBody) return res.json(staleBody);
      try {
        return res.json(await inflight);
      } catch (error) {
        return res.status(500).json({ success: false, error: 'Failed to fetch team summary' });
      }
    }
    if (staleBody) {
      servedStale = true;
      res.json(staleBody);
    }
    let resolveInflight;
    const inflightPromise = new Promise((resolve, reject) => {
      resolveInflight = resolve;
      rejectInflight = reject;
    });
    // Attach a no-op handler so a rejected computation never becomes an
    // unhandled rejection when no other request joined it.
    inflightPromise.catch(() => {});
    teamSummaryInflight.set(cacheKey, inflightPromise);

    // Base filter for non-admin users
    let baseUserQuery = { role: { $nin: ['admin', 'Admin'] } };
    if (department && department !== 'all') {
      baseUserQuery.department = department;
    }

    // Build user filter query for current statusTab view
    let userQuery = { ...baseUserQuery };
    
    if (statusTab === 'active') {
      userQuery.stillExist = 1;
    } else if (statusTab === 'exited') {
      userQuery.stillExist = 0;
    }

    if (search) {
      const safeSearch = escapeRegex(search);
      userQuery.$or = [
        { name: { $regex: safeSearch, $options: 'i' } },
        { email: { $regex: safeSearch, $options: 'i' } }
      ];
    }

    // Global counts (a single cast-safe query — Mongoose applies the same
    // casting as countDocuments — instead of three separate collection scans)
    // and the filtered employee list are independent, so both run together:
    // one round trip instead of two sequential ones on the page's cold path.
    const [countUsers, employees] = await Promise.all([
      User.find(baseUserQuery).select('stillExist').lean(),
      User.find(userQuery)
        .select('name email department stillExist role')
        .populate('department', 'name')
        .lean()
    ]);
    const totalEmployeesCount = countUsers.length;
    const globalActiveCount = countUsers.filter((u) => u.stillExist === 1).length;
    const globalExitedCount = countUsers.filter((u) => u.stillExist === 0).length;

    // Define today's IST time window
    const { start: startOfDay, end: endOfDay } = getIstDayBounds(new Date());

    // Exited employees never have active telemetry; skip querying activity &
    // session collections for them so statusTab='exited' responds in ~15ms.
    const activeEmpIds = employees
      .filter((emp) => emp.stillExist !== 0)
      .map((emp) => emp._id);

    // Single batch query for all activities today across active matching
    // employees, fetched together with the work-session map (both only need
    // activeEmpIds) so the cold path pays one round trip instead of two.
    const [allTodayActivities, sessionsMap] = activeEmpIds.length > 0
      ? await Promise.all([
          EmployeeActivity.find({
            employee: { $in: activeEmpIds },
            timestamp: { $gte: startOfDay, $lte: endOfDay }
          })
          .select('employee keystroke_count mouse_activity_score mouse_event_count idle_duration aiEngaged interval_seconds app_category active_application.name active_application.title metadata.source timestamp')
          // {employee:1,timestamp:-1} is an existing index; sorting by it avoids the
          // blocking sort the old global {timestamp:1} required over every sample.
          .sort({ employee: 1, timestamp: -1 })
          // Safety valve against pathological volume (one IST day bounds this in
          // practice; the cap only stops an unbounded scan from eating memory).
          .limit(1000000)
          .lean(),

          // Synchronize working hours across WorkSession, Attendance, and DailyAttendance
          resolveSessionsMap(activeEmpIds, startOfDay, endOfDay)
        ])
      : [[], new Map()];

    // Group today's activities by employee string ID. Each group arrives
    // newest-first from the index-friendly sort; reversing it is O(n) and
    // restores the oldest-first order the day-score engine expects.
    const todayActivitiesByEmp = new Map();
    for (const act of allTodayActivities) {
      const empIdStr = act.employee.toString();
      if (!todayActivitiesByEmp.has(empIdStr)) {
        todayActivitiesByEmp.set(empIdStr, []);
      }
      todayActivitiesByEmp.get(empIdStr).push(act);
    }
    for (const acts of todayActivitiesByEmp.values()) acts.reverse();

    // For active employees who have 0 logs today, fetch their single latest log using 1 aggregation
    const empsNeedingLatestLog = employees
      .filter(emp => (!todayActivitiesByEmp.has(emp._id.toString()) || todayActivitiesByEmp.get(emp._id.toString()).length === 0) && emp.stillExist !== 0)
      .map(emp => emp._id);

    const latestHistoricalLogByEmp = new Map();
    if (empsNeedingLatestLog.length > 0) {
      const lookbackStart = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      const latestLogs = await EmployeeActivity.aggregate([
        { $match: { employee: { $in: empsNeedingLatestLog }, timestamp: { $gte: lookbackStart } } },
        // Sorting by the indexed (employee, timestamp) prefix lets MongoDB
        // stream the groups instead of block-sorting all historical rows.
        { $sort: { employee: 1, timestamp: -1 } },
        { $group: {
            _id: "$employee",
            // Only the fields the grid actually renders - avoids pulling the
            // full document for every employee with no activity today.
            latestLog: { $first: {
                timestamp: "$timestamp",
                idle_duration: "$idle_duration",
                active_application: "$active_application"
            } }
        }}
      ]);

      for (const item of latestLogs) {
        latestHistoricalLogByEmp.set(item._id.toString(), item.latestLog);
      }
    }

    // Synchronize working hours across WorkSession, Attendance, and DailyAttendance
    const todayDateKey = getLocalDateKey(startOfDay);
    // Cached idle policy (admin-configurable via TRINETRA Policy).
    const idlePolicy = getIdlePolicy();

    const teamData = employees.map((emp) => {
      const empIdStr = emp._id.toString();
      const activities = todayActivitiesByEmp.get(empIdStr) || [];
      // Activities are sorted oldest-first for the day-score engine; the last
      // sample is the latest one used for live status/app display.
      const latestLog = activities[activities.length - 1] || latestHistoricalLogByEmp.get(empIdStr) || null;
      const sessionInfo = sessionsMap.get(`${empIdStr}_${todayDateKey}`) || null;

      if (emp.stillExist === 0) {
        return {
          _id: emp._id,
          name: emp.name,
          email: emp.email,
          department: emp.department?.name || 'General',
          stillExist: 0,
          currentStatus: 'Exited',
          hasStartedDay: false,
          startDayTime: null,
          productivityScore: 0,
          dayProductivity: { score: 0, zone: 'none' },
          activeHours: '0h 0m',
          activeSeconds: 0,
          idleTime: '0m',
          idleSeconds: 0,
          rawIdleSeconds: 0,
          countedIdleSeconds: 0,
          keystrokesToday: 0,
          mouseActivity: 0,
          currentActivity: {
            appName: 'Account Inactive (Exited)',
            windowTitle: 'Exited'
          },
          productivityEfficiency: 'Exited',
          lastActiveTimestamp: latestLog?.timestamp || null
        };
      }

      const evalCache = new Map();
      // The live grid never reads appDetails; skip building and sorting it.
      const metrics = summarizeActivitiesWithSession(activities, sessionInfo, evalCache, { skipAppDetails: true });

      // Current status calculation
      let currentStatus = 'Away';
      if (latestLog && activities.length > 0) {
        const timeSinceLastLogSec = (new Date() - new Date(latestLog.timestamp)) / 1000;
        const idleThresholdSec = idlePolicy.thresholdSeconds;
        if (timeSinceLastLogSec <= 300) {
          currentStatus = (latestLog.idle_duration || 0) > idleThresholdSec ? 'Idle' : 'Active';
        } else if (timeSinceLastLogSec <= 900) {
          currentStatus = 'Idle';
        } else {
          currentStatus = metrics.hasStartedDay ? 'Disconnected / Not Monitored' : 'Away';
        }
      } else if (metrics.hasStartedDay) {
        currentStatus = 'Disconnected / Not Monitored';
      }

      const activeHoursFormatted = `${Math.floor(metrics.activeSeconds / 3600)}h ${Math.floor((metrics.activeSeconds % 3600) / 60)}m`;
      const effSec = metrics.effectiveActiveSeconds ?? metrics.activeSeconds;
      const effectiveActiveHoursFormatted = `${Math.floor(effSec / 3600)}h ${Math.floor((effSec % 3600) / 60)}m`;
      const idleFields = idleDisplayFields(metrics);
      const historicalLastLog = latestHistoricalLogByEmp.get(empIdStr);
      const dayProductivity = dayProductivityFor(activities, {
        alreadySorted: true,
        evalCache,
        details: false
      });

      return {
        _id: emp._id,
        name: emp.name,
        email: emp.email,
        department: emp.department?.name || 'General',
        stillExist: emp.stillExist,
        currentStatus,
        hasStartedDay: metrics.hasStartedDay,
        startDayTime: metrics.startDayTime,
        productivityScore: dayProductivity.score,
        legacyProductivityScore: metrics.legacyAvgProductivityScore,
        dayProductivity,
        activeHours: activeHoursFormatted,
        activeSeconds: metrics.activeSeconds,
        effectiveActiveHours: effectiveActiveHoursFormatted,
        effectiveActiveSeconds: effSec,
        idleTime: idleFields.idleTime,
        idleSeconds: idleFields.idleSeconds,
        rawIdleSeconds: idleFields.rawIdleSeconds,
        countedIdleSeconds: idleFields.countedIdleSeconds,
        countedIdleTime: idleFields.countedIdleTime,
        keystrokesToday: metrics.totalKeystrokes,
        mouseActivity: metrics.avgMouseActivity,
        currentActivity: {
          appName: latestLog?.active_application?.name || (metrics.hasStartedDay ? 'Attendance active (unmonitored)' : 'No Active Session'),
          windowTitle: safeWindowTitle(
            latestLog?.active_application?.name,
            latestLog?.active_application?.title || (metrics.hasStartedDay ? 'Attendance active (unmonitored)' : 'Away / Offline')
          )
        },
        productivityEfficiency: efficiencyLabelForDay(
          dayProductivity.score,
          metrics.hasActivity || dayProductivity.score > 0
        ),
        lastActiveTimestamp: latestLog?.timestamp || historicalLastLog?.timestamp || null
      };
    });

    // Sort employees: Day started today first (A-Z), then Day not started (A-Z)
    teamData.sort((a, b) => {
      const aExited = a.stillExist === 0 || a.currentStatus === 'Exited';
      const bExited = b.stillExist === 0 || b.currentStatus === 'Exited';
      if (aExited !== bExited) return aExited ? 1 : -1;

      const aStarted = a.hasStartedDay ? 1 : 0;
      const bStarted = b.hasStartedDay ? 1 : 0;
      if (aStarted !== bStarted) return bStarted - aStarted;

      return (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' });
    });

    // Daily relative target: recomputed from today's scores on every request.
    applyDailyProgress(teamData);

    // Calculate aggregated team statistics
    const totalActiveCount = teamData.filter(d => d.currentStatus === 'Active').length;
    const totalIdleCount = teamData.filter(d => d.currentStatus === 'Idle').length;
    const totalDisconnectedCount = teamData.filter(d => d.currentStatus === 'Disconnected / Not Monitored').length;
    const totalAwayCount = teamData.filter(d => d.currentStatus === 'Away' || d.currentStatus === 'Offline' || d.currentStatus === 'Exited').length;

    const validScores = teamData.filter(d => d.productivityScore > 0);
    const avgTeamProductivity = validScores.length > 0 
      ? Math.round(validScores.reduce((acc, curr) => acc + curr.productivityScore, 0) / validScores.length)
      : 0;
    const validDayScores = teamData.filter(d => (d.dayProductivity?.score || 0) > 0);
    const avgDayProductivity = validDayScores.length > 0
      ? Math.round(validDayScores.reduce((acc, curr) => acc + curr.dayProductivity.score, 0) / validDayScores.length)
      : 0;

    const responseBody = {
      success: true,
      counts: {
        totalEmployees: totalEmployeesCount,
        activeCount: globalActiveCount,
        exitedCount: globalExitedCount
      },
      summary: {
        totalEmployees: teamData.length,
        activeCount: totalActiveCount,
        idleCount: totalIdleCount,
        disconnectedCount: totalDisconnectedCount,
        awayCount: totalAwayCount,
        avgTeamProductivity,
        avgDayProductivity
      },
      employees: teamData
    };

    pruneTeamSummaryCache();
    const computedAt = Date.now();
    teamSummaryCache.set(cacheKey, {
      expires: computedAt + TEAM_SUMMARY_CACHE_TTL_MS,
      staleExpires: computedAt + TEAM_SUMMARY_STALE_MS,
      at: computedAt,
      body: responseBody
    });
    teamSummaryInflight.delete(cacheKey);
    resolveInflight(responseBody);

    // The stale snapshot was already sent at the top of the handler; the
    // freshly computed body lands in the cache for the next poll instead.
    if (!servedStale) {
      res.json(responseBody);
    }
  } catch (error) {
    if (cacheKey) teamSummaryInflight.delete(cacheKey);
    if (rejectInflight) rejectInflight(error);
    console.error('Error fetching team summary:', error);
    // A stale snapshot may already have been sent — never write the error
    // response after the headers are out.
    if (!res.headersSent) {
      res.status(500).json({ success: false, error: 'Failed to fetch team summary' });
    }
  }
});

// 2. GET /api/monitoring/daily-summary
// Fetches detailed daily performance across all employees for a selected date (e.g. 2026-09-21)
router.get('/daily-summary', async (req, res) => {
  try {
    const { date, department = 'all', statusTab = 'active' } = req.query;
    const { start: startOfDay, end: endOfDay } = getIstDayBounds(date || new Date());

    // Short-lived response cache + SWR + inflight deduplication:
    // Today's data gets a short TTL; a past date is final and caches much longer.
    const dailyCacheKey = `daily|${date || ''}|${department}|${statusTab}`;
    const isTodayDaily = getLocalDateKey(startOfDay) === getLocalDateKey(new Date());

    return await respondWithSwrCache(
      res,
      {
        cacheKey: dailyCacheKey,
        ttlMs: isTodayDaily ? TEAM_SUMMARY_CACHE_TTL_MS : 600000,
        staleMs: isTodayDaily ? TEAM_SUMMARY_STALE_MS : 600000,
        errorMessage: 'Failed to fetch daily summary'
      },
      async () => {
        let userQuery = { role: { $nin: ['admin', 'Admin'] } };

        if (department && department !== 'all') {
          userQuery.department = department;
        }

        if (statusTab === 'active') {
          userQuery.stillExist = 1;
        } else if (statusTab === 'exited') {
          userQuery.stillExist = 0;
        }

        const employees = await User.find(userQuery)
          .select('name email department stillExist role agentInstalled agentLastSeen')
          .populate('department', 'name')
          .lean();

    const activeEmpIds = employees.filter(e => e.stillExist !== 0).map(e => e._id);

    // Load this date's telemetry and all work-session records together so the
    // daily view does not wait on two separate database round trips.
    const targetDateKey = getLocalDateKey(startOfDay);
    const [allActivities, sessionsMap] = await Promise.all([
      EmployeeActivity.find({
        employee: { $in: activeEmpIds },
        timestamp: { $gte: startOfDay, $lte: endOfDay }
      })
      .select('employee keystroke_count mouse_activity_score mouse_event_count idle_duration aiEngaged interval_seconds app_category active_application.name active_application.title metadata.source timestamp')
      // Index-friendly sort (see /team-summary). Result order is restored below.
      .sort({ employee: 1, timestamp: -1 })
      // Safety valve (same as /team-summary): one IST day bounds this in
      // practice; the cap only stops pathological volume from eating memory.
      .limit(1000000)
      .lean(),

      // Synchronize working hours across WorkSession, Attendance, and DailyAttendance
      resolveSessionsMap(activeEmpIds, startOfDay, endOfDay)
    ]);

    const activitiesByEmp = new Map();
    for (const act of allActivities) {
      const empIdStr = act.employee.toString();
      if (!activitiesByEmp.has(empIdStr)) {
        activitiesByEmp.set(empIdStr, []);
      }
      activitiesByEmp.get(empIdStr).push(act);
    }
    for (const acts of activitiesByEmp.values()) acts.reverse();

    let totalTeamKeystrokes = 0;
    let totalTeamActiveSeconds = 0;
    let totalTeamEffectiveSeconds = 0;
    let totalTeamIdleSeconds = 0;
    let totalTeamCountedIdleSeconds = 0;
    let teamProductivitySum = 0;
    let dayProductivitySum = 0;
    let activeEmployeeCount = 0;
    const isTargetToday = targetDateKey === getLocalDateKey(new Date());

    const employeeDailyData = employees.map((emp) => {
      const isExited = emp.stillExist === 0;

      if (isExited) {
        return {
          employeeId: emp._id,
          name: emp.name,
          email: emp.email,
          department: emp.department?.name || 'General',
          stillExist: 0,
          deviceType: null,
          agentStatus: 'Unknown',
          totalActiveHours: '0h 0m',
          activeSeconds: 0,
          totalEffectiveActiveHours: '0h 0m',
          effectiveActiveSeconds: 0,
          totalIdleTime: '0m',
          idleSeconds: 0,
          rawIdleSeconds: 0,
          countedIdleSeconds: 0,
          productivityScore: 0,
          dayProductivity: { score: 0, zone: 'none' },
          keystrokes: 0,
          mouseActivity: 0,
          activityDetails: [{ name: 'Account Inactive (Exited)', count: 0 }],
          productivityEfficiency: 'Exited'
        };
      }

      const empIdStr = emp._id.toString();
      const activities = activitiesByEmp.get(empIdStr) || [];
      const sessionInfo = sessionsMap.get(`${empIdStr}_${targetDateKey}`) || null;
      const evalCache = new Map();
      const metrics = summarizeActivitiesWithSession(activities, sessionInfo, evalCache);
      const dayProductivity = dayProductivityFor(activities, {
        alreadySorted: true,
        evalCache,
        details: false
      });

      // ── Device Type + Agent Status (Daily View) ─────────────────────────
      // Device: the CURRENT device (DeviceSession.activeDevice reflects any
      // Mobile↔PC handover, so a day that started on Mobile but was switched
      // to PC shows Desktop).
      // Agent status: desktop-agent heartbeat (<2 min = Running) for today's
      // view, or whether the agent actually produced telemetry on a past date.
      const deviceType = sessionInfo?.deviceType || null;
      const agentRanThatDay = !isTargetToday &&
        activities.some((a) => String(a.metadata?.source || '') === 'desktop_agent');
      const agentLastSeenMs = emp.agentLastSeen ? new Date(emp.agentLastSeen).getTime() : 0;
      const heartbeatFresh = agentLastSeenMs > 0 && (Date.now() - agentLastSeenMs) <= 2 * 60 * 1000;
      let agentStatus;
      if ((isTargetToday && heartbeatFresh) || agentRanThatDay) {
        agentStatus = 'Running';
      } else if (agentLastSeenMs > 0 || emp.agentInstalled === true) {
        agentStatus = 'Not Running';
      } else {
        agentStatus = 'Unknown';
      }

      const effSec = metrics.effectiveActiveSeconds ?? metrics.activeSeconds;
      const idleFields = idleDisplayFields(metrics);
      const rawIdleSec = idleFields.rawIdleSeconds;
      const countedIdleSec = idleFields.countedIdleSeconds;

      if (metrics.hasActivity) {
        totalTeamKeystrokes += metrics.totalKeystrokes;
        totalTeamActiveSeconds += metrics.activeSeconds;
        totalTeamEffectiveSeconds += effSec;
        totalTeamIdleSeconds += rawIdleSec;
        totalTeamCountedIdleSeconds += countedIdleSec;
        teamProductivitySum += dayProductivity.score;
        dayProductivitySum += dayProductivity.score;
        activeEmployeeCount++;
      }

      return {
        employeeId: emp._id,
        name: emp.name,
        email: emp.email,
        department: emp.department?.name || 'General',
        stillExist: emp.stillExist,
        deviceType,
        agentStatus,
        hasStartedDay: metrics.hasStartedDay,
        startDayTime: metrics.startDayTime,
        totalActiveHours: `${Math.floor(metrics.activeSeconds / 3600)}h ${Math.floor((metrics.activeSeconds % 3600) / 60)}m`,
        activeSeconds: metrics.activeSeconds,
        totalEffectiveActiveHours: `${Math.floor(effSec / 3600)}h ${Math.floor((effSec % 3600) / 60)}m`,
        effectiveActiveSeconds: effSec,
        totalIdleTime: idleFields.idleTime,
        idleSeconds: idleFields.idleSeconds,
        rawIdleSeconds: idleFields.rawIdleSeconds,
        countedIdleSeconds: idleFields.countedIdleSeconds,
        countedIdleTime: idleFields.countedIdleTime,
        productivityScore: dayProductivity.score,
        legacyProductivityScore: metrics.legacyAvgProductivityScore,
        dayProductivity,
        keystrokes: metrics.totalKeystrokes,
        mouseActivity: metrics.avgMouseActivity,
        activityDetails: metrics.appDetails.length > 0 ? metrics.appDetails : [{ name: 'Workspace Active', count: 1 }],
        productivityEfficiency: efficiencyLabelForDay(
          dayProductivity.score,
          metrics.hasActivity || dayProductivity.score > 0
        )
      };
    });

    // Sort employees: Day started today first (A-Z), then Day not started (A-Z)
    employeeDailyData.sort((a, b) => {
      const aExited = a.stillExist === 0;
      const bExited = b.stillExist === 0;
      if (aExited !== bExited) return aExited ? 1 : -1;

      const aStarted = a.hasStartedDay ? 1 : 0;
      const bStarted = b.hasStartedDay ? 1 : 0;
      if (aStarted !== bStarted) return bStarted - aStarted;

      return (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' });
    });

    // Same daily relative target for the Daily view (per selected date).
    applyDailyProgress(employeeDailyData);

    const avgTeamProductivity = activeEmployeeCount > 0
      ? Math.round(teamProductivitySum / activeEmployeeCount)
      : 0;
    const avgDayProductivity = activeEmployeeCount > 0
      ? Math.round(dayProductivitySum / activeEmployeeCount)
      : 0;

    const overallEfficiency = efficiencyLabelForDay(avgDayProductivity, activeEmployeeCount > 0);

    const responseDateStr = date || getLocalDateKey(startOfDay);
    const responseBody = {
      success: true,
      date: responseDateStr,
      teamMetrics: {
        totalActiveHours: `${Math.floor(totalTeamActiveSeconds / 3600)}h ${Math.floor((totalTeamActiveSeconds % 3600) / 60)}m`,
        totalEffectiveActiveHours: `${Math.floor(totalTeamEffectiveSeconds / 3600)}h ${Math.floor((totalTeamEffectiveSeconds % 3600) / 60)}m`,
        totalIdleTime: formatIdleHoursMinutes(totalTeamIdleSeconds),
        totalIdleSeconds: totalTeamIdleSeconds,
        totalCountedIdleTime: formatIdleHoursMinutes(totalTeamCountedIdleSeconds),
        totalCountedIdleSeconds: totalTeamCountedIdleSeconds,
        avgProductivityScore: avgTeamProductivity,
        avgDayProductivity,
        totalKeystrokes: totalTeamKeystrokes,
        overallProductivityEfficiency: overallEfficiency
      },
      employees: employeeDailyData
    };

    return responseBody;
      }
    );
  } catch (error) {
    console.error('Error fetching daily summary:', error);
    if (!res.headersSent) res.status(500).json({ success: false, error: 'Failed to fetch daily summary' });
  }
});

// 3. GET /api/monitoring/monthly-summary
// Fetches full month performance summary across team (e.g. month=2026-09)
router.get('/monthly-summary', async (req, res) => {
  try {
    const { month, department = 'all', statusTab = 'active' } = req.query; // YYYY-MM
    const now = new Date();
    const nowKey = getLocalDateKey(now);
    let year = Number(nowKey.slice(0, 4));
    let monthIdx = Number(nowKey.slice(5, 7)) - 1;

    if (month && month.includes('-')) {
      const parts = month.split('-');
      year = parseInt(parts[0]);
      monthIdx = parseInt(parts[1]) - 1;
    }

    const daysInMonthCount = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
    const monthPrefix = `${year}-${String(monthIdx + 1).padStart(2, '0')}`;
    const isCurrentMonth = monthPrefix === nowKey.slice(0, 7);
    const monthlyCacheKey = `monthly|${monthPrefix}|${department}|${statusTab}`;

    return await respondWithSwrCache(
      res,
      {
        cacheKey: monthlyCacheKey,
        ttlMs: isCurrentMonth ? 30000 : 600000,
        staleMs: isCurrentMonth ? 300000 : 1800000,
        errorMessage: 'Failed to fetch monthly summary'
      },
      async () => {
    const { start: startOfMonth, end: endOfMonth } = getIstRangeBounds(
      `${monthPrefix}-01`,
      `${monthPrefix}-${String(daysInMonthCount).padStart(2, '0')}`
    );

    let userQuery = { role: { $nin: ['admin', 'Admin'] } };

    if (department && department !== 'all') {
      userQuery.department = department;
    }

    if (statusTab === 'active') {
      userQuery.stillExist = 1;
    } else if (statusTab === 'exited') {
      userQuery.stillExist = 0;
    }

    const employees = await User.find(userQuery)
      .select('name email department stillExist role')
      .populate('department', 'name')
      .lean();

    const activeEmpIds = employees.filter(e => e.stillExist !== 0).map(e => e._id);

    // Aggregate activity logs in this month with field projection and lean
    let allMonthlyLogs = [];
    try {
      allMonthlyLogs = await EmployeeActivity.find({
        employee: { $in: activeEmpIds },
        timestamp: { $gte: startOfMonth, $lte: endOfMonth }
      })
      .select('employee timestamp keystroke_count mouse_activity_score mouse_event_count idle_duration aiEngaged interval_seconds app_category productivity_score active_application.name metadata')
      // Index-friendly sort using {employee: 1, timestamp: -1} compound index.
      .sort({ employee: 1, timestamp: 1 })
      .lean()
      .limit(300000);
    } catch (dbErr) {
      console.warn('⚠️ Monthly logs query encountered issue, proceeding with fallback telemetry:', dbErr.message);
    }

    // Unified WorkSession + Attendance + DailyAttendance map keyed by `${empId}_${YYYY-MM-DD}`
    const sessionsMap = await resolveSessionsMap(activeEmpIds, startOfMonth, endOfMonth, now);
    const nowLocalDateStr = getLocalDateKey(now);

    // Group logs by `${empId}_${dateKey}` and `${dateKey}` for unified evaluation
    const logsByEmpDate = new Map();
    const empStartedTodayMap = new Map();

    for (const log of allMonthlyLogs) {
      if (!log || !log.timestamp) continue;
      const dateStr = getLocalDateKey(log.timestamp);
      const empIdStr = log.employee ? log.employee.toString() : '';
      if (!dateStr || !empIdStr) continue;

      if (dateStr === nowLocalDateStr) {
        empStartedTodayMap.set(empIdStr, true);
      }

      const key = `${empIdStr}_${dateStr}`;
      if (!logsByEmpDate.has(key)) logsByEmpDate.set(key, []);
      logsByEmpDate.get(key).push(log);
    }

    sessionsMap.forEach((sess) => {
      if (sess.dateKey === nowLocalDateStr) {
        empStartedTodayMap.set(sess.empId, true);
      }
    });

    // Evaluate each employee/day only once. Monthly charts used to run the
    // same telemetry pass twice (day breakdown + employee performance), which
    // made the full monitoring page slow when many employees were active.
    const evaluationsByEmpDate = new Map();
    const evaluationKeys = new Set([...logsByEmpDate.keys(), ...sessionsMap.keys()]);
    for (const key of evaluationKeys) {
      const dayLogs = logsByEmpDate.get(key) || [];
      const sessionInfo = sessionsMap.get(key) || null;
      if (dayLogs.length === 0 && !sessionInfo) continue;
      const evalCache = new Map();
      const metrics = summarizeActivitiesWithSession(dayLogs, sessionInfo, evalCache, { skipAppDetails: true });
      const dayScore = metrics.hasActivity
        ? dayProductivityFor(dayLogs, { alreadySorted: true, evalCache, details: false }).score
        : 0;
      evaluationsByEmpDate.set(key, { metrics, dayScore });
    }

    const daysInMonth = daysInMonthCount;
    const dayByDayBreakdown = [];

    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${year}-${String(monthIdx + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      let dayActiveSec = 0;
      let dayEffectiveActiveSec = 0;
      let dayIdleSec = 0;
      let dayCountedIdleSec = 0;
      let dayKeystrokes = 0;
      let dayProdSum = 0;
      let dayProdDayScoreSum = 0;
      let dayActiveEmpCount = 0;

      for (const emp of employees) {
        if (emp.stillExist === 0) continue;
        const empIdStr = emp._id.toString();
        const evaluation = evaluationsByEmpDate.get(`${empIdStr}_${dateStr}`);
        if (evaluation && evaluation.metrics.hasActivity) {
          const { metrics, dayScore } = evaluation;
          dayActiveSec += metrics.activeSeconds;
          dayEffectiveActiveSec += (metrics.effectiveActiveSeconds ?? metrics.activeSeconds);
          dayIdleSec += metrics.totalIdleSeconds;
          dayCountedIdleSec += (metrics.countedIdleSeconds ?? metrics.totalIdleSeconds);
          dayKeystrokes += metrics.totalKeystrokes;
          dayProdSum += metrics.legacyAvgProductivityScore;
          dayProdDayScoreSum += dayScore;
          dayActiveEmpCount++;
        }
      }

      const avgDayScore = dayActiveEmpCount > 0 ? Math.round(dayProdDayScoreSum / dayActiveEmpCount) : 0;
      dayByDayBreakdown.push({
        date: dateStr,
        day: d,
        activeHours: Math.round((dayActiveSec / 3600) * 10) / 10,
        effectiveActiveHours: Math.round((dayEffectiveActiveSec / 3600) * 10) / 10,
        idleHours: Math.round((dayIdleSec / 3600) * 10) / 10,
        countedIdleHours: Math.round((dayCountedIdleSec / 3600) * 10) / 10,
        avgProductivityScore: avgDayScore,
        legacyAvgProductivityScore: dayActiveEmpCount > 0 ? Math.round(dayProdSum / dayActiveEmpCount) : 0,
        dayProductivity: { score: avgDayScore, zone: classifyZone(avgDayScore, dayActiveEmpCount > 0) },
        keystrokes: dayKeystrokes
      });
    }

    // Process Employee performance array using exact per-day worked aggregation
    let totalTeamActiveSec = 0;
    let totalTeamEffectiveActiveSec = 0;
    let totalTeamIdleSec = 0;
    let totalTeamCountedIdleSec = 0;
    let totalTeamKeystrokes = 0;
    let totalTeamMouseScore = 0;
    let totalTeamProdSum = 0;
    let totalTeamDayProdSum = 0;
    let activeEmpCount = 0;

    const employeePerformance = employees.map(emp => {
      const empIdStr = emp._id.toString();
      const isExited = emp.stillExist === 0;

      if (isExited) {
        return {
          employeeId: emp._id,
          name: emp.name,
          email: emp.email,
          department: emp.department?.name || 'General',
          stillExist: 0,
          totalActiveHours: '0h 0m',
          activeSeconds: 0,
          totalEffectiveActiveHours: '0h 0m',
          effectiveActiveSeconds: 0,
          totalIdleHours: '0h 0m',
          idleSeconds: 0,
          avgProductivityScore: 0,
          dayProductivity: { score: 0, zone: 'none' },
          totalKeystrokes: 0,
          avgMouseActivity: 0,
          productivityEfficiency: 'Exited',
          hasStartedToday: false
        };
      }

      let empActiveSec = 0;
      let empEffectiveActiveSec = 0;
      let empIdleSec = 0;
      let empCountedIdleSec = 0;
      let empKeystrokes = 0;
      let empMouseSum = 0;
      let empMouseDays = 0;
      let empProdSum = 0;
      let empDayProdSum = 0;
      let empWorkedDays = 0;

      for (let d = 1; d <= daysInMonth; d++) {
        const dateStr = `${year}-${String(monthIdx + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        const evaluation = evaluationsByEmpDate.get(`${empIdStr}_${dateStr}`);
        if (evaluation && evaluation.metrics.hasActivity) {
          const { metrics, dayScore } = evaluation;
          empActiveSec += metrics.activeSeconds;
          empEffectiveActiveSec += (metrics.effectiveActiveSeconds ?? metrics.activeSeconds);
          empIdleSec += metrics.totalIdleSeconds;
          empCountedIdleSec += (metrics.countedIdleSeconds ?? metrics.totalIdleSeconds);
          empKeystrokes += metrics.totalKeystrokes;
          empProdSum += metrics.legacyAvgProductivityScore;
          empDayProdSum += dayScore;
          empWorkedDays++;
          if (metrics.avgMouseActivity > 0) {
            empMouseSum += metrics.avgMouseActivity;
            empMouseDays++;
          }
        }
      }

      const avgProd = empWorkedDays > 0 ? Math.round(empProdSum / empWorkedDays) : 0;
      const avgDayProd = empWorkedDays > 0 ? Math.round(empDayProdSum / empWorkedDays) : 0;
      const avgMouse = empMouseDays > 0 ? Math.round(empMouseSum / empMouseDays) : 0;

      if (empWorkedDays > 0) {
        totalTeamActiveSec += empActiveSec;
        totalTeamEffectiveActiveSec += empEffectiveActiveSec;
        totalTeamIdleSec += empIdleSec;
        totalTeamCountedIdleSec += empCountedIdleSec;
        totalTeamKeystrokes += empKeystrokes;
        totalTeamMouseScore += avgMouse;
        totalTeamProdSum += avgProd;
        totalTeamDayProdSum += avgDayProd;
        activeEmpCount++;
      }

      const efficiency = efficiencyLabelForDay(avgDayProd, empWorkedDays > 0);
      const hasStartedToday = Boolean(empStartedTodayMap.get(empIdStr));

      return {
        employeeId: emp._id,
        name: emp.name,
        email: emp.email,
        department: emp.department?.name || 'General',
        stillExist: 1,
        totalActiveHours: `${Math.floor(empActiveSec / 3600)}h ${Math.floor((empActiveSec % 3600) / 60)}m`,
        activeSeconds: empActiveSec,
        totalEffectiveActiveHours: `${Math.floor(empEffectiveActiveSec / 3600)}h ${Math.floor((empEffectiveActiveSec % 3600) / 60)}m`,
        effectiveActiveSeconds: empEffectiveActiveSec,
        totalIdleHours: `${Math.floor(empIdleSec / 3600)}h ${Math.floor((empIdleSec % 3600) / 60)}m`,
        idleSeconds: empIdleSec,
        rawIdleSeconds: empIdleSec,
        countedIdleSeconds: empCountedIdleSec,
        totalCountedIdleHours: `${Math.floor(empCountedIdleSec / 3600)}h ${Math.floor((empCountedIdleSec % 3600) / 60)}m`,
        avgProductivityScore: avgDayProd,
        legacyAvgProductivityScore: avgProd,
        dayProductivity: { score: avgDayProd, zone: classifyZone(avgDayProd, empWorkedDays > 0) },
        totalKeystrokes: empKeystrokes,
        avgMouseActivity: avgMouse,
        productivityEfficiency: efficiency,
        hasStartedToday
      };
    });

    // Sort employeePerformance: Started today first (A-Z), then Not started today (A-Z)
    employeePerformance.sort((a, b) => {
      const aExited = a.stillExist === 0;
      const bExited = b.stillExist === 0;
      if (aExited !== bExited) return aExited ? 1 : -1;

      const aStarted = a.hasStartedToday ? 1 : 0;
      const bStarted = b.hasStartedToday ? 1 : 0;
      if (aStarted !== bStarted) return bStarted - aStarted;

      return (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' });
    });

    const overallAvgProductivity = activeEmpCount > 0 ? Math.round(totalTeamProdSum / activeEmpCount) : 0;
    const overallAvgDayProductivity = activeEmpCount > 0 ? Math.round(totalTeamDayProdSum / activeEmpCount) : 0;
    const overallProductivityEfficiency = efficiencyLabelForDay(overallAvgDayProductivity, activeEmpCount > 0);

    return {
      success: true,
      month: `${year}-${String(monthIdx + 1).padStart(2, '0')}`,
      overallSummary: {
        totalActiveHours: `${Math.floor(totalTeamActiveSec / 3600)}h ${Math.floor((totalTeamActiveSec % 3600) / 60)}m`,
        totalEffectiveActiveHours: `${Math.floor(totalTeamEffectiveActiveSec / 3600)}h ${Math.floor((totalTeamEffectiveActiveSec % 3600) / 60)}m`,
        totalIdleHours: `${Math.floor(totalTeamIdleSec / 3600)}h ${Math.floor((totalTeamIdleSec % 3600) / 60)}m`,
        totalIdleSeconds: totalTeamIdleSec,
        totalCountedIdleHours: `${Math.floor(totalTeamCountedIdleSec / 3600)}h ${Math.floor((totalTeamCountedIdleSec % 3600) / 60)}m`,
        totalCountedIdleSeconds: totalTeamCountedIdleSec,
        avgProductivityScore: overallAvgDayProductivity,
        legacyAvgProductivityScore: overallAvgProductivity,
        avgDayProductivity: overallAvgDayProductivity,
        totalKeystrokes: totalTeamKeystrokes,
        totalMouseActivity: activeEmpCount > 0 ? Math.round(totalTeamMouseScore / activeEmpCount) : 0,
        overallProductivityEfficiency
      },
      dayByDayBreakdown,
      employeePerformance
    };
      }
    );
  } catch (error) {
    console.error('Error fetching monthly summary:', error);
    if (!res.headersSent) res.status(500).json({ success: false, error: 'Failed to fetch monthly summary' });
  }
});

// 4. GET /api/monitoring/monthly-employee-breakdown
// Fetches full individual employee monthly view with day-by-day metrics across a month
router.get('/monthly-employee-breakdown', async (req, res) => {
  try {
    const { employeeId, month } = req.query;
    if (!employeeId) {
      return res.status(400).json({ success: false, error: 'Employee ID is required' });
    }

    const employee = await User.findById(employeeId).populate('department', 'name').lean();
    if (!employee) {
      return res.status(404).json({ success: false, error: 'Employee not found' });
    }

    const now = new Date();
    const nowKey = getLocalDateKey(now);
    let year = Number(nowKey.slice(0, 4));
    let monthIdx = Number(nowKey.slice(5, 7)) - 1;

    if (month && month.includes('-')) {
      const parts = month.split('-');
      year = parseInt(parts[0]);
      monthIdx = parseInt(parts[1]) - 1;
    }

    const daysInMonthCount = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
    const monthPrefix = `${year}-${String(monthIdx + 1).padStart(2, '0')}`;
    const isCurrentMonth = monthPrefix === nowKey.slice(0, 7);
    const empCacheKey = `monthly_emp|${employeeId}|${monthPrefix}`;

    return await respondWithSwrCache(
      res,
      {
        cacheKey: empCacheKey,
        ttlMs: isCurrentMonth ? 20000 : 600000,
        staleMs: isCurrentMonth ? 180000 : 1800000,
        errorMessage: 'Failed to fetch employee monthly breakdown'
      },
      async () => {
    const { start: startOfMonth, end: endOfMonth } = getIstRangeBounds(
      `${monthPrefix}-01`,
      `${monthPrefix}-${String(daysInMonthCount).padStart(2, '0')}`
    );

    const logs = await EmployeeActivity.find({
      employee: employeeId,
      timestamp: { $gte: startOfMonth, $lte: endOfMonth }
    })
    .select('timestamp idle_duration aiEngaged interval_seconds keystroke_count mouse_activity_score mouse_event_count app_category productivity_score active_application.name metadata')
    .sort({ timestamp: 1 })
    // Safety valve: one employee-month is well under this at the live cadence.
    .limit(300000)
    .lean();

    const daysInMonth = daysInMonthCount;
    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const dayShortNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const logsByDateMap = {};

    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${year}-${String(monthIdx + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      logsByDateMap[dateStr] = [];
    }

    logs.forEach(log => {
      const dateStr = getLocalDateKey(log?.timestamp);
      if (dateStr && logsByDateMap[dateStr]) {
        logsByDateMap[dateStr].push(log);
      }
    });

    const sessionsMap = await resolveSessionsMap([employeeId], startOfMonth, endOfMonth, now);

    const isExited = employee.stillExist === 0;
    let totalMonthlyActiveSec = 0;
    let totalMonthlyEffectiveActiveSec = 0;
    let totalMonthlyIdleSec = 0;
    let totalMonthlyCountedIdleSec = 0;
    let totalMonthlyKeystrokes = 0;
    let totalMonthlyMouseSum = 0;
    let mouseDaysCount = 0;
    let totalMonthlyProdSum = 0;
    let totalMonthlyDayProdSum = 0;
    let workedDaysCount = 0;

    const todayDate = getIstDayBounds(new Date()).end;

    const dailyBreakdown = [];
    for (let d = 1; d <= daysInMonth; d++) {
      const dateObj = new Date(year, monthIdx, d);
      const dayOfWeek = dateObj.getDay();
      const dateStr = `${year}-${String(monthIdx + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
      const dayLogs = logsByDateMap[dateStr] || [];
      const sessionInfo = sessionsMap.get(`${employeeId}_${dateStr}`) || null;

      if (isExited) {
        dailyBreakdown.push({
          date: dateStr,
          day: d,
          dayOfWeek: dayNames[dayOfWeek],
          dayShort: dayShortNames[dayOfWeek],
          status: 'Exited',
          activeHours: '0h 0m',
          activeSeconds: 0,
          idleTime: '0m',
          idleSeconds: 0,
          productivityScore: 0,
          dayProductivity: { score: 0, zone: 'none' },
          keystrokes: 0,
          mouseActivity: 0,
          topApp: 'Account Inactive (Exited)',
          productivityEfficiency: 'Exited'
        });
        continue;
      }

      if (isWeekend && dayLogs.length === 0 && !sessionInfo) {
        dailyBreakdown.push({
          date: dateStr,
          day: d,
          dayOfWeek: dayNames[dayOfWeek],
          dayShort: dayShortNames[dayOfWeek],
          status: 'Weekend',
          activeHours: '0h 0m',
          activeSeconds: 0,
          idleTime: '0m',
          idleSeconds: 0,
          productivityScore: 0,
          dayProductivity: { score: 0, zone: 'none' },
          keystrokes: 0,
          mouseActivity: 0,
          topApp: 'Weekend Off',
          productivityEfficiency: 'Weekend Off'
        });
        continue;
      }

      if (dateObj > todayDate && dayLogs.length === 0 && !sessionInfo) {
        dailyBreakdown.push({
          date: dateStr,
          day: d,
          dayOfWeek: dayNames[dayOfWeek],
          dayShort: dayShortNames[dayOfWeek],
          status: 'Upcoming',
          activeHours: '0h 0m',
          activeSeconds: 0,
          idleTime: '0m',
          idleSeconds: 0,
          productivityScore: 0,
          dayProductivity: { score: 0, zone: 'none' },
          keystrokes: 0,
          mouseActivity: 0,
          topApp: 'Shift Not Started',
          productivityEfficiency: 'Upcoming'
        });
        continue;
      }

      const evalCache = new Map();
      const metrics = summarizeActivitiesWithSession(dayLogs, sessionInfo, evalCache);
      const dayProductivity = dayProductivityFor(dayLogs, {
        alreadySorted: true,
        evalCache,
        details: false
      });
      let status = 'No Activity';
      let topApp = 'No Activity Logged';

      if (metrics.hasActivity) {
        status = 'Worked';
        topApp = metrics.appDetails.length > 0 ? metrics.appDetails[0].name : 'Work Hours Session';
        totalMonthlyActiveSec += metrics.activeSeconds;
        totalMonthlyEffectiveActiveSec += (metrics.effectiveActiveSeconds ?? metrics.activeSeconds);
        totalMonthlyIdleSec += metrics.totalIdleSeconds;
        totalMonthlyCountedIdleSec += (metrics.countedIdleSeconds ?? metrics.totalIdleSeconds);
        totalMonthlyKeystrokes += metrics.totalKeystrokes;
        totalMonthlyProdSum += metrics.legacyAvgProductivityScore;
        totalMonthlyDayProdSum += dayProductivity.score;
        workedDaysCount++;
        if (metrics.avgMouseActivity > 0) {
          totalMonthlyMouseSum += metrics.avgMouseActivity;
          mouseDaysCount++;
        }
      }

      const dayEffSec = metrics.effectiveActiveSeconds ?? metrics.activeSeconds;
      const dayIdleFields = idleDisplayFields(metrics);
      dailyBreakdown.push({
        date: dateStr,
        day: d,
        dayOfWeek: dayNames[dayOfWeek],
        dayShort: dayShortNames[dayOfWeek],
        status,
        activeHours: `${Math.floor(metrics.activeSeconds / 3600)}h ${Math.floor((metrics.activeSeconds % 3600) / 60)}m`,
        activeSeconds: metrics.activeSeconds,
        effectiveActiveHours: `${Math.floor(dayEffSec / 3600)}h ${Math.floor((dayEffSec % 3600) / 60)}m`,
        effectiveActiveSeconds: dayEffSec,
        idleTime: dayIdleFields.idleTime,
        idleSeconds: dayIdleFields.idleSeconds,
        rawIdleSeconds: dayIdleFields.rawIdleSeconds,
        countedIdleSeconds: dayIdleFields.countedIdleSeconds,
        countedIdleTime: dayIdleFields.countedIdleTime,
        productivityScore: dayProductivity.score,
        legacyProductivityScore: metrics.legacyAvgProductivityScore,
        dayProductivity,
        keystrokes: metrics.totalKeystrokes,
        mouseActivity: metrics.avgMouseActivity,
        topApp,
        productivityEfficiency: efficiencyLabelForDay(
          dayProductivity.score,
          metrics.hasActivity || dayProductivity.score > 0
        )
      });
    }

    const avgMonthlyProd = workedDaysCount > 0 ? Math.round(totalMonthlyProdSum / workedDaysCount) : 0;
    const avgMonthlyDayProd = workedDaysCount > 0 ? Math.round(totalMonthlyDayProdSum / workedDaysCount) : 0;
    const avgMonthlyMouse = mouseDaysCount > 0 ? Math.round(totalMonthlyMouseSum / mouseDaysCount) : 0;

    let overallEfficiency = 'No Activity';
    if (isExited) overallEfficiency = 'Exited';
    else overallEfficiency = efficiencyLabelForDay(avgMonthlyDayProd, workedDaysCount > 0);

    return {
      success: true,
      employee: {
        _id: employee._id,
        employeeId: employee._id,
        name: employee.name,
        email: employee.email,
        department: employee.department?.name || 'General',
        stillExist: employee.stillExist,
        role: employee.role,
        branch: employee.branch || 'blackhole_mumbai',
        totalActiveHours: `${Math.floor(totalMonthlyActiveSec / 3600)}h ${Math.floor((totalMonthlyActiveSec % 3600) / 60)}m`,
        totalActiveSeconds: totalMonthlyActiveSec,
        totalEffectiveActiveHours: `${Math.floor(totalMonthlyEffectiveActiveSec / 3600)}h ${Math.floor((totalMonthlyEffectiveActiveSec % 3600) / 60)}m`,
        totalEffectiveActiveSeconds: totalMonthlyEffectiveActiveSec,
        totalIdleHours: formatIdleHoursMinutes(totalMonthlyIdleSec),
        totalIdleSeconds: totalMonthlyIdleSec,
        rawIdleSeconds: totalMonthlyIdleSec,
        totalCountedIdleHours: formatIdleHoursMinutes(totalMonthlyCountedIdleSec),
        totalCountedIdleSeconds: totalMonthlyCountedIdleSec,
        avgProductivityScore: isExited ? 0 : avgMonthlyDayProd,
        legacyAvgProductivityScore: isExited ? 0 : avgMonthlyProd,
        dayProductivity: {
          score: isExited ? 0 : avgMonthlyDayProd,
          zone: classifyZone(avgMonthlyDayProd, !isExited && workedDaysCount > 0),
        },
        totalKeystrokes: totalMonthlyKeystrokes,
        avgMouseActivity: isExited ? 0 : avgMonthlyMouse,
        productivityEfficiency: overallEfficiency,
        workedDaysCount,
        totalDaysInMonth: daysInMonth
      },
      month: `${year}-${String(monthIdx + 1).padStart(2, '0')}`,
      dailyBreakdown
    };
      }
    );
  } catch (error) {
    console.error('Error fetching employee monthly breakdown:', error);
    if (!res.headersSent) res.status(500).json({ success: false, error: 'Failed to fetch employee monthly breakdown' });
  }
});

module.exports = router;

