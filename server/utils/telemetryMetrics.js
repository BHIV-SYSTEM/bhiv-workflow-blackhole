/**
 * Unified Employee Activity Telemetry & Work-Session Metrics Helper
 *
 * Ensures every Employee Monitoring endpoint (Live Team Overview, Daily View,
 * Monthly View, Employee Detail Modal, Reports, and Daily Summary) computes the
 * exact same Active Hours, Idle Time, Keystrokes, Mouse Activity, Productivity
 * Score, and Efficiency Tier from one shared source of truth.
 */

const mongoose = require('mongoose');
const WorkSession = require('../models/WorkSession');
const Attendance = require('../models/Attendance');
const DailyAttendance = require('../models/DailyAttendance');
const DeviceSession = require('../models/DeviceSession');
const TrinetraConfig = require('../models/TrinetraConfig');

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
// Upper bound applied to an OPEN record that began on a previous calendar day
// (overnight or a stale un-ended row). Live same-day sessions still end at
// `now`; this only stops a stuck record from inflating without limit. 18h
// matches the overnight cutoff used elsewhere (attendanceStatus/deviceSession).
const MAX_OPEN_SESSION_MS = 18 * 60 * 60 * 1000;
const IDLE_GRACE_SECONDS = 3600; // 1 hour daily grace allowance before idle counts

// ── Idle Time Configuration (admin-configurable via the TRINETRA Policy) ──
// evaluateSample() runs inside hot aggregation loops, so the policy is read
// through a small in-process cache refreshed at most once a minute (and
// immediately whenever an admin saves the config).
const DEFAULT_IDLE_POLICY = { enabled: true, thresholdSeconds: 300 };
let _idlePolicy = { ...DEFAULT_IDLE_POLICY };
let _idlePolicyLoadedAt = 0;
let _idlePolicyInFlight = null;

function getIdlePolicy() {
  const now = Date.now();
  if (now - _idlePolicyLoadedAt < 60_000) return _idlePolicy;
  if (_idlePolicyInFlight) return _idlePolicy;
  // Skip while the DB is not connected (unit tests, CLI tools): the default
  // 5-minute policy keeps behaving exactly like the old hardcoded value.
  if (!TrinetraConfig.db || TrinetraConfig.db.readyState !== 1) {
    _idlePolicyLoadedAt = now;
    return _idlePolicy;
  }
  _idlePolicyInFlight = TrinetraConfig.getSettings()
    .then((settings) => {
      const idle = settings.idle || {};
      _idlePolicy = {
        enabled: idle.enabled !== false,
        thresholdSeconds: Math.max(
          30,
          Math.round((Number(idle.threshold_minutes) || 5) * 60)
        )
      };
      _idlePolicyLoadedAt = Date.now();
    })
    .catch(() => {
      // Keep the last known-good policy; retry on the next TTL window.
      _idlePolicyLoadedAt = Date.now();
    })
    .finally(() => {
      _idlePolicyInFlight = null;
    });
  return _idlePolicy;
}

// Bounded per-employee-day cache for canonicalIdleByEmployeeDay.
// Historical days (before today IST) are immutable and cached longer;
// today refreshes frequently. Cleared immediately on invalidateIdlePolicy().
const IDLE_DAY_CACHE_PAST_TTL_MS = 30 * 60 * 1000;
const IDLE_DAY_CACHE_TODAY_TTL_MS = 30 * 1000;
const IDLE_DAY_CACHE_MAX_ENTRIES = 10000;
const _idleDayCache = new Map();
const _idleWarmInFlight = new Set();
let _idlePolicyVersion = 0;

function invalidateIdlePolicy() {
  _idlePolicyLoadedAt = 0;
  _idlePolicyVersion += 1;
  _idleDayCache.clear();
}

function buildIdlePolicySig(dateKeyFn) {
  const keyFnId = typeof dateKeyFn === 'function' ? (dateKeyFn.name || 'custom') : 'ist';
  const idlePolicy = getIdlePolicy();
  return `${_idlePolicyVersion}:${idlePolicy.enabled ? 1 : 0}:${idlePolicy.thresholdSeconds}:${keyFnId}`;
}

/**
 * Synchronous, zero-DB lookup of cached canonical idle/active metrics.
 * Returns { map, allCached, missingIds } so callers like GET /hours/all can
 * respond in <200ms without ever blocking on raw EmployeeActivity scans.
 */
function getCachedIdleByEmployeeDay(employeeIds, start, end, options = {}) {
  const map = new Map();
  const missingIds = [];
  const ids = Array.isArray(employeeIds) ? employeeIds : [employeeIds];
  const uniqueIds = [];
  const seen = new Set();
  for (const id of ids) {
    if (!id) continue;
    const key = String(id);
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueIds.push(id);
  }
  if (uniqueIds.length === 0) {
    return { map, allCached: true, missingIds };
  }

  const { start: from, end: to } = getIstRangeBounds(start, end);
  const policySig = buildIdlePolicySig(options.dateKeyFn);
  const expectedDayKeys = eachIstDateKey(from, to);
  if (expectedDayKeys.length === 0 || expectedDayKeys.length > 62) {
    return { map, allCached: false, missingIds: uniqueIds };
  }

  const nowMs = Date.now();
  for (const id of uniqueIds) {
    const empKey = String(id);
    let empComplete = true;
    for (const dk of expectedDayKeys) {
      const entry = _idleDayCache.get(`${empKey}|${dk}|${policySig}`);
      if (!entry || nowMs >= entry.expiresAt) {
        empComplete = false;
      } else if (entry.value) {
        map.set(`${empKey}|${dk}`, entry.value);
      }
    }
    if (!empComplete) missingIds.push(id);
  }

  return { map, allCached: missingIds.length === 0, missingIds };
}

/**
 * Fire-and-forget cache warmer for canonicalIdleByEmployeeDay.
 * Deduplicated per range+policy so concurrent tab loads never stampede MongoDB.
 */
function warmCanonicalIdleByEmployeeDay(employeeIds, start, end, options = {}) {
  if (!Array.isArray(employeeIds) || employeeIds.length === 0) return false;
  const { start: from, end: to } = getIstRangeBounds(start, end);
  const policySig = buildIdlePolicySig(options.dateKeyFn);
  const toWarm = [];
  for (const id of employeeIds) {
    const empKey = String(id);
    const flightKey = `${empKey}|${from.getTime()}|${to.getTime()}|${policySig}`;
    if (_idleWarmInFlight.has(flightKey)) continue;
    _idleWarmInFlight.add(flightKey);
    toWarm.push({ id, flightKey });
  }
  if (toWarm.length === 0) return false;

  canonicalIdleByEmployeeDay(toWarm.map((x) => x.id), from, to, {
    ...options,
    concurrency: 4
  })
    .then(() => {
      if (typeof options.onComplete === 'function') {
        try { options.onComplete(); } catch { /* ignore */ }
      }
    })
    .catch((err) => {
      console.warn('⚠️ Background idle cache warm failed:', err.message);
    })
    .finally(() => {
      for (const item of toWarm) _idleWarmInFlight.delete(item.flightKey);
    });
  return true;
}

/**
 * Format any Date / ISO value as YYYY-MM-DD in IST (UTC+05:30),
 * so UTC containers and IST local machines always agree on day keys.
 */
function getLocalDateKey(dateVal) {
  if (!dateVal) return null;
  if (typeof dateVal === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateVal.trim())) {
    return dateVal.trim();
  }
  const d = dateVal instanceof Date ? dateVal : new Date(dateVal);
  if (Number.isNaN(d.getTime())) return null;
  const ist = new Date(d.getTime() + IST_OFFSET_MS);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const day = String(ist.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Return exact UTC [start, end] bounds covering an IST calendar day (00:00:00.000 - 23:59:59.999 IST).
 */
function getIstDayBounds(dateInput = new Date()) {
  let y, m, d;
  if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput.trim())) {
    [y, m, d] = dateInput.trim().split('-').map(Number);
  } else {
    const parsed = dateInput ? new Date(dateInput) : new Date();
    const valid = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
    const ist = new Date(valid.getTime() + IST_OFFSET_MS);
    y = ist.getUTCFullYear();
    m = ist.getUTCMonth() + 1;
    d = ist.getUTCDate();
  }
  const startMs = Date.UTC(y, m - 1, d, 0, 0, 0, 0) - IST_OFFSET_MS;
  return {
    start: new Date(startMs),
    end: new Date(startMs + DAY_MS - 1),
    dateKey: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  };
}

function getIstRangeBounds(startInput, endInput) {
  const { start } = getIstDayBounds(startInput || new Date());
  const { end } = getIstDayBounds(endInput || startInput || new Date());
  return { start, end };
}

function eachIstDateKey(startInput, endInput) {
  const { start, end } = getIstRangeBounds(startInput, endInput);
  const keys = [];
  for (let ms = start.getTime(); ms <= end.getTime(); ms += DAY_MS) {
    const key = getLocalDateKey(new Date(ms));
    if (key) keys.push(key);
  }
  return keys;
}

function parseLocalDateParam(dateStr) {
  return getIstDayBounds(dateStr || new Date()).start;
}

function formatDurationHM(seconds) {
  if (!seconds || seconds <= 0) return '0h 0m';
  const totalMins = Math.round(seconds / 60);
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return `${h}h ${m}m`;
}

// Legacy per-sample quality label only. Canonical day efficiency labels come
// from efficiencyLabelForDay() in utils/dayProductivity.js.
function getEfficiencyLabel(score, hasActivity = true) {
  if (!hasActivity) return 'No Activity';
  if (score >= 50) return 'High Efficiency';
  if (score >= 30) return 'Moderate Efficiency';
  return 'Low Efficiency';
}

function normalizeIntervalSeconds(act) {
  const raw = Number(act?.interval_seconds);
  if (Number.isFinite(raw) && raw >= 1 && raw <= 120) {
    return raw;
  }
  return 30;
}

function normalizeRawIdleSeconds(act) {
  let raw = Number(act?.idle_duration || 0);
  if (!Number.isFinite(raw) || raw < 0) return 0;
  if (raw > 10000) raw = Math.round(raw / 1000);
  return raw;
}

/**
 * The desktop agent flags ticks where an AI assistant (ChatGPT, Claude,
 * Cursor, OpenCode, Copilot, ...) is in use. Watching a tool work is real
 * engagement even without mouse/keyboard input, so it must not be treated as
 * idle. Legacy rows simply omit the flag -> false.
 */
function normalizeAiEngaged(value) {
  if (value === true) return true;
  if (value === false || value === null || value === undefined) return false;
  if (typeof value === 'number') return value > 0;
  if (typeof value === 'string') return /^(true|1|yes)$/i.test(value.trim());
  return Boolean(value);
}

/**
 * Compute per-sample active/idle seconds and normalized productivity score (0-100)
 * scaled by the sample's actual interval_seconds (5s agent cadence vs 30s legacy).
 * Uses graded pause credit (<30s, <120s, <300s) instead of a 30s 0-score cliff.
 */
function evaluateSample(act) {
  const sampleSec = normalizeIntervalSeconds(act);
  const keys = Number(act?.keystroke_count || 0);
  const mouseScore = Number(act?.mouse_activity_score || 0);
  const mouseEvents = Number(act?.mouse_event_count || 0);
  const rawIdle = normalizeRawIdleSeconds(act);
  const aiEngaged = normalizeAiEngaged(act?.aiEngaged);
  const hasInput = keys > 0 || mouseScore > 0 || mouseEvents > 0;
  const appName = act?.active_application?.name;
  const source = String(act?.metadata?.source || '').toLowerCase();
  const isBrowserSource = source === 'browser';
  const isBrowserPortalTitle = typeof appName === 'string' && /infiverse\s*-?\s*ai workflow/i.test(appName);
  const isBgBrowserPoll = !hasInput && (isBrowserSource || isBrowserPortalTitle || (sampleSec >= 25 && (!appName || appName === 'Unknown' || appName === 'null')));
  const isDesktopSample = !isBrowserSource && !isBrowserPortalTitle && (sampleSec <= 15 || (Boolean(appName) && appName !== 'Other' && appName !== 'Unknown' && appName !== 'null'));

  // An interval is truly idle only when there is no input AND the system has
  // been inactive for at least the configured idle threshold (default 5
  // minutes, admin-configurable through the TRINETRA Policy's Idle Time
  // Configuration), unless the agent flagged AI-assistant work: watching an
  // AI tool run is engagement. Reading/thinking/call pauses under the
  // threshold receive graded focus credit instead of 0. When idle detection
  // is disabled by the admin, no sample is ever classified as idle.
  const idlePolicy = getIdlePolicy();
  const isIdleSample = idlePolicy.enabled && !aiEngaged && !hasInput && rawIdle >= idlePolicy.thresholdSeconds;
  const idleSec = isIdleSample ? sampleSec : 0;
  const activeSec = Math.max(0, sampleSec - idleSec);

  let qualityScore = 0;
  if (!isIdleSample) {
    const isDistraction = String(act?.app_category || '').toUpperCase() === 'DISTRACTION';

    if (aiEngaged && !hasInput) {
      // No keystrokes are expected while the assistant works on screen.
      qualityScore = isDistraction ? 20 : 70;
    } else if (hasInput) {
      const baseCredit = isDistraction ? 20 : 75;
      const keyCadencePerMin = (keys / sampleSec) * 60;
      const keyBonus = Math.min(1, keyCadencePerMin / 30) * 15;

      const effectiveMouseScore = mouseScore > 0
        ? Math.min(100, mouseScore)
        : (mouseEvents > 0 ? Math.min(100, Math.round((((mouseEvents / sampleSec) * 60) / 120) * 100)) : 0);
      const mouseBonus = (effectiveMouseScore / 100) * 10;

      qualityScore = Math.min(100, Math.round(baseCredit + (isDistraction ? keyBonus * 0.3 : keyBonus + mouseBonus)));
    } else if (rawIdle < 30) {
      qualityScore = isDistraction ? 15 : 70;
    } else if (rawIdle < 120) {
      qualityScore = isDistraction ? 10 : 58;
    } else {
      qualityScore = isDistraction ? 5 : 40;
    }
  }

  return {
    sampleSec,
    idleSec,
    activeSec,
    keys,
    mouseScore,
    mouseEvents,
    qualityScore,
    hasInput,
    aiEngaged,
    isIdleSample,
    isBgBrowserPoll,
    isDesktopSample
  };
}

/**
 * Merge overlapping [startMs, endMs] intervals and return total covered seconds.
 * Prevents duplicate/concurrent telemetry streams from double- or triple-counting idle time.
 */
function computeMergedIntervalSeconds(intervals = []) {
  if (!Array.isArray(intervals) || intervals.length === 0) return 0;
  const sorted = [...intervals].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let totalMs = 0;
  let [curStart, curEnd] = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    const [nextStart, nextEnd] = sorted[i];
    if (nextStart <= curEnd) {
      if (nextEnd > curEnd) curEnd = nextEnd;
    } else {
      totalMs += Math.max(0, curEnd - curStart);
      curStart = nextStart;
      curEnd = nextEnd;
    }
  }
  totalMs += Math.max(0, curEnd - curStart);
  return Math.round(totalMs / 1000);
}

/**
 * Aggregate a list of EmployeeActivity docs alongside authoritative Attendance/WorkSession seconds.
 */
function summarizeActivitiesWithSession(activities = [], sessionInfo = null, evalCache = null, options = {}) {
  const logs = Array.isArray(activities) ? activities : [];
  // The live team grid never reads appDetails; skipping it avoids building and
  // sorting an app-usage map for every employee on every poll.
  const skipAppDetails = Boolean(options && options.skipAppDetails);
  // Shared with the day-score engine: one evaluateSample() per telemetry row.
  const evaluate = (act) => {
    if (!evalCache) return evaluateSample(act);
    let ev = evalCache.get(act);
    if (!ev) {
      ev = evaluateSample(act);
      evalCache.set(act, ev);
    }
    return ev;
  };
  let totalKeystrokes = 0;
  let totalMouseScore = 0;
  let activeMouseSamples = 0;
  let totalTelemetrySec = 0;
  let weightedScoreSum = 0;
  let nonBgTelemetrySec = 0;
  let nonBgWeightedSum = 0;
  let desktopSampleCount = 0;
  let activeInputSampleCount = 0;
  const allIdleIntervals = [];
  const nonBgIdleIntervals = [];
  let allIdleUntimedSec = 0;
  let nonBgIdleUntimedSec = 0;
  const appUsageMap = {};

  for (const act of logs) {
    const ev = evaluate(act);
    totalKeystrokes += ev.keys;
    totalMouseScore += ev.mouseScore;
    if (ev.mouseScore > 0) {
      activeMouseSamples++;
    }
    totalTelemetrySec += ev.sampleSec;
    weightedScoreSum += ev.qualityScore * ev.sampleSec;

    if (ev.idleSec > 0) {
      const endMs = act?.timestamp ? new Date(act.timestamp).getTime() : NaN;
      if (Number.isFinite(endMs)) {
        const span = [endMs - (ev.idleSec * 1000), endMs];
        allIdleIntervals.push(span);
        if (!ev.isBgBrowserPoll) {
          nonBgIdleIntervals.push(span);
        }
      } else {
        allIdleUntimedSec += ev.idleSec;
        if (!ev.isBgBrowserPoll) {
          nonBgIdleUntimedSec += ev.idleSec;
        }
      }
    }

    if (ev.isDesktopSample) {
      desktopSampleCount++;
    }
    if (ev.hasInput || ev.aiEngaged) {
      activeInputSampleCount++;
    }
    if (!ev.isBgBrowserPoll) {
      nonBgTelemetrySec += ev.sampleSec;
      nonBgWeightedSum += ev.qualityScore * ev.sampleSec;
    }

    if (!skipAppDetails) {
      const appName = act?.active_application?.name || 'Other';
      appUsageMap[appName] = (appUsageMap[appName] || 0) + ev.sampleSec;
    }
  }

  // When Desktop Agent is active, exclude 0-input background browser polls from both productivity and idle time
  const useNonBg = desktopSampleCount > 0 && nonBgTelemetrySec > 0;
  const totalIdleSeconds = useNonBg
    ? (computeMergedIntervalSeconds(nonBgIdleIntervals) + nonBgIdleUntimedSec)
    : (computeMergedIntervalSeconds(allIdleIntervals) + allIdleUntimedSec);

  const effectiveTelemetrySec = useNonBg ? nonBgTelemetrySec : totalTelemetrySec;
  const telemetryActiveSeconds = Math.max(0, effectiveTelemetrySec - totalIdleSeconds);
  const sessionSec = Number(sessionInfo?.sessionSeconds || 0);

  // ── Agent-presence gate ────────────────────────────────────────────────
  // Active hours accrue when the desktop monitoring agent produced samples,
  // when the day was started from a mobile device, OR when verified active
  // user input (keystrokes/mouse/AI engagement) was recorded (e.g., browser
  // feed on macOS/Linux). Empty 0-input browser polls and bare session
  // wall-time alone still cannot create phantom active hours.
  const isMobileDay = String(sessionInfo?.deviceType || '').toLowerCase() === 'mobile';
  const agentVerified = isMobileDay || desktopSampleCount > 0 || activeInputSampleCount > 0;

  const rawActiveSeconds = sessionSec > 0 ? sessionSec : telemetryActiveSeconds;
  const activeSeconds = agentVerified ? rawActiveSeconds : 0;

  const hasTelemetry = logs.length > 0;
  const hasSession = sessionSec > 0 || Boolean(sessionInfo?.startTime);
  const hasActivity = hasTelemetry || hasSession;

  let avgProductivityScore = 0;
  if (hasTelemetry && totalTelemetrySec > 0) {
    const denom = useNonBg ? nonBgTelemetrySec : totalTelemetrySec;
    const numer = useNonBg ? nonBgWeightedSum : weightedScoreSum;
    avgProductivityScore = Math.min(100, Math.round(numer / denom));
  } else if (sessionSec > 0) {
    avgProductivityScore = 0;
  }

  const avgMouseActivity = activeMouseSamples > 0
    ? Math.round(totalMouseScore / activeMouseSamples)
    : 0;

  // Explicit legacy names: these are per-sample quality metrics, never the
  // canonical day progress returned by computeDayProductivity().
  const legacyProductivityEfficiency = getEfficiencyLabel(avgProductivityScore, hasActivity);

  const appDetails = skipAppDetails ? [] : Object.entries(appUsageMap)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([name, seconds]) => ({ name, count: Math.max(1, Math.round(seconds / 60)) || 1 }));

  const activeHours = `${Math.floor(activeSeconds / 3600)}h ${Math.floor((activeSeconds % 3600) / 60)}m`;
  const idleTime = `${Math.floor(totalIdleSeconds / 60)}m`;
  const idleTimeFormatted = formatDurationHM(totalIdleSeconds);

  // Daily 1-hour idle grace allowance: only idle time beyond 1h counts;
  // Effective Active Time = Total Active Hour - Counted Idle Time.
  const countedIdleSeconds = Math.max(0, totalIdleSeconds - IDLE_GRACE_SECONDS);
  const countedIdleTime = `${Math.floor(countedIdleSeconds / 60)}m`;
  const countedIdleTimeFormatted = formatDurationHM(countedIdleSeconds);
  const effectiveActiveSeconds = !agentVerified
    ? 0
    : (sessionSec > 0
      ? Math.max(0, sessionSec - countedIdleSeconds)
      : activeSeconds);
  const effectiveActiveHours = formatDurationHM(effectiveActiveSeconds);

  return {
    logCount: logs.length,
    totalKeystrokes,
    avgMouseActivity,
    mouseActivity: avgMouseActivity,
    totalIdleSeconds,
    rawIdleSeconds: totalIdleSeconds,
    idleTime,
    idleTimeFormatted,
    countedIdleSeconds,
    countedIdleTime,
    countedIdleTimeFormatted,
    activeSeconds,
    activeHours,
    effectiveActiveSeconds,
    effectiveActiveHours,
    effectiveActiveHoursFormatted: effectiveActiveHours,
    telemetryActiveSeconds,
    sessionSeconds: sessionSec,
    legacyAvgProductivityScore: avgProductivityScore,
    legacyProductivityScore: avgProductivityScore,
    legacyProductivityEfficiency,
    hasActivity,
    hasStartedDay: Boolean(hasSession || hasTelemetry || activeSeconds > 0),
    startDayTime: sessionInfo?.startTime || null,
    appDetails
  };
}

/**
 * Compute authoritative working seconds for a WorkSession or Attendance/DailyAttendance record.
 */
function computeRecordSessionSeconds(rec, isWorkSession, now = new Date(), dayKey = null) {
  if (!rec) return { seconds: 0, startTime: null, startMs: null, endMs: null };
  const todayKey = getLocalDateKey(now);
  const isToday = !dayKey || dayKey === todayKey;

  if (isWorkSession) {
    if (!rec.startTime) return { seconds: 0, startTime: null, startMs: null, endMs: null };
    const startMs = new Date(rec.startTime).getTime();
    if (Number.isNaN(startMs)) return { seconds: 0, startTime: null, startMs: null, endMs: null };

    const completed = rec.status === 'completed' && rec.endTime;
    // Open session: end at `now` when it is the current day (live) or when it
    // began on a previous day and is still running (overnight 22:00→05:00) —
    // NOT a fixed start+8h, which over-counted. Bound stale records to 18h.
    const endMs = completed
      ? new Date(rec.endTime).getTime()
      : (isToday ? now.getTime() : Math.min(now.getTime(), startMs + MAX_OPEN_SESSION_MS));
    const totalMinutes = Math.max(0, Math.floor((endMs - startMs) / 60000));
    let breakMinutes = Number(rec.totalBreakTime || 0);
    if (rec.status === 'paused' && rec.pausedAt) {
      breakMinutes += Math.max(0, Math.floor((now.getTime() - new Date(rec.pausedAt).getTime()) / 60000));
    }
    const activeSec = Math.max(0, totalMinutes - breakMinutes) * 60;
    return { seconds: activeSec, startTime: rec.startTime, startMs, endMs };
  }

  // Attendance / DailyAttendance
  if (rec.startDayTime) {
    const startMs = new Date(rec.startDayTime).getTime();
    if (Number.isNaN(startMs)) return { seconds: 0, startTime: null, startMs: null, endMs: null };

    const hasEnd = Boolean(rec.endDayTime);
    const endMs = hasEnd
      ? new Date(rec.endDayTime).getTime()
      : (isToday ? now.getTime() : Math.min(now.getTime(), startMs + MAX_OPEN_SESSION_MS));
    const maxSec = Math.max(0, Math.floor((endMs - startMs) / 1000));

    let sec = maxSec;
    const loggedHours = Number(rec.totalHoursWorked || rec.hoursWorked || 0);
    if (hasEnd && loggedHours > 0) {
      sec = Math.min(maxSec, Math.round(loggedHours * 3600));
    }
    const breakMinutes = Number(rec.breakTime || 0);
    sec = Math.max(0, sec - (hasEnd ? 0 : breakMinutes * 60));
    return { seconds: sec, startTime: rec.startDayTime, startMs, endMs };
  }

  const fallbackHours = Number(rec.totalHoursWorked || rec.hoursWorked || 0);
  if (fallbackHours > 0) {
    return { seconds: Math.round(fallbackHours * 3600), startTime: null, startMs: null, endMs: null };
  }
  return { seconds: 0, startTime: null, startMs: null, endMs: null };
}

/**
 * Split a session's total active seconds across every IST calendar day its
 * [startMs, endMs] wall-clock range overlaps, dividing exactly at midnight.
 * A 22:00→05:00 session yields ~2h on day 1 and ~5h on day 2, and the parts
 * always sum back to the total (rounding remainder goes to the last segment)
 * so no hour is lost or double-counted across the two dates. Single-day
 * sessions return one segment holding the whole total (unchanged behaviour).
 */
function splitSecondsAcrossIstDays(startMs, endMs, totalSeconds) {
  const total = Math.max(0, Math.round(totalSeconds || 0));
  if (!Number.isFinite(startMs)) return [];
  if (!Number.isFinite(endMs) || endMs <= startMs || total === 0) {
    const key = getLocalDateKey(new Date(startMs));
    return key ? [{ dateKey: key, seconds: total }] : [];
  }

  const segments = [];
  let cursor = startMs;
  let guard = 0;
  while (cursor < endMs && guard < 64) {
    guard += 1;
    const { start: dayStart, dateKey } = getIstDayBounds(new Date(cursor));
    const dayEndMs = dayStart.getTime() + DAY_MS;
    const segEnd = Math.min(endMs, dayEndMs);
    const overlap = segEnd - cursor;
    if (overlap > 0) segments.push({ dateKey, overlap });
    cursor = Math.max(segEnd, cursor + 1);
  }

  if (segments.length === 0) {
    const key = getLocalDateKey(new Date(startMs));
    return key ? [{ dateKey: key, seconds: total }] : [];
  }

  const totalOverlap = segments.reduce((sum, s) => sum + s.overlap, 0);
  let allocated = 0;
  return segments.map((seg, i) => {
    let secs;
    if (i === segments.length - 1) {
      secs = total - allocated;
    } else {
      secs = Math.round(total * (seg.overlap / totalOverlap));
      allocated += secs;
    }
    return { dateKey: seg.dateKey, seconds: Math.max(0, secs) };
  });
}

/**
 * Batch-resolve authoritative workday session seconds by `${empId}_${dateKey}`.
 * Matches WorkHoursManager precedence: active/latest WorkSession -> Attendance -> DailyAttendance.
 */
async function resolveSessionsMap(empIds, startDate, endDate, now = new Date()) {
  if (!Array.isArray(empIds) || empIds.length === 0) {
    return new Map();
  }

  const [workSessions, attendances, dailyAttendances, deviceSessions] = await Promise.all([
    WorkSession.find({
      employee: { $in: empIds },
      $or: [
        { date: { $gte: startDate, $lte: endDate } },
        { startTime: { $gte: startDate, $lte: endDate } },
        // Overnight session that began BEFORE the range but still overlaps it
        // (e.g. a 22:00→05:00 session when querying only day 2). Stale open
        // rows are harmless: they are bounded to 18h and then dropped by the
        // range guard in applySpanning().
        {
          startTime: { $lt: startDate },
          $or: [
            { endTime: { $gte: startDate } },
            { endTime: null },
            { status: { $in: ['active', 'paused'] } }
          ]
        }
      ]
    })
      // Only fields used by getLocalDateKey()/computeRecordSessionSeconds()
      // plus the sort keys. These attendance documents also carry locations,
      // photos and metadata that the monitoring endpoints never read.
      .select('employee date startTime status endTime totalBreakTime pausedAt updatedAt')
      .sort({ updatedAt: -1, startTime: -1 }).lean(),

    Attendance.find({
      user: { $in: empIds },
      $or: [
        { date: { $gte: startDate, $lte: endDate } },
        { startDayTime: { $gte: startDate, $lte: endDate } },
        // Overnight attendance row starting before the range but ending in it.
        {
          startDayTime: { $lt: startDate },
          $or: [{ endDayTime: { $gte: startDate } }, { endDayTime: null }]
        }
      ]
    })
      .select('user date startDayTime endDayTime totalHoursWorked hoursWorked breakTime createdAt deviceInfo.deviceType')
      .sort({ startDayTime: -1, createdAt: -1 }).lean(),

    DailyAttendance.find({
      user: { $in: empIds },
      $or: [
        { date: { $gte: startDate, $lte: endDate } },
        { startDayTime: { $gte: startDate, $lte: endDate } },
        // Overnight DailyAttendance row starting before the range but ending in it.
        {
          startDayTime: { $lt: startDate },
          $or: [{ endDayTime: { $gte: startDate } }, { endDayTime: null }]
        }
      ]
    })
      .select('user date startDayTime endDayTime totalHoursWorked hoursWorked breakTime createdAt deviceInfo.deviceType')
      .sort({ startDayTime: -1, createdAt: -1 }).lean(),

    // Current-device ownership per employee-day. Include the previous IST day
    // so an overnight shift starting before midnight (e.g. 23:00 -> 03:00)
    // retains its Mobile/Desktop ownership on day 2.
    DeviceSession.find({
      user: { $in: empIds },
      date: {
        $gte: startDate ? new Date(new Date(startDate).getTime() - DAY_MS) : startDate,
        $lte: endDate
      }
    })
      .select('user date activeDevice.deviceType history')
      .lean()
  ]);

  const sessionsMap = new Map();
  // Device type per employee-day (from Attendance/DailyAttendance start-day
  // records). Used for the Daily View's Device column and to decide whether
  // browser telemetry is the day's monitoring channel (mobile) or the desktop
  // agent must be present.
  const deviceByDay = new Map();
  const noteDeviceKey = (empId, dKey, rec) => {
    if (!empId || !dKey) return;
    const raw = String(rec?.deviceInfo?.deviceType || '').trim();
    if (!raw) return;
    const mapKey = `${empId}_${dKey}`;
    const normalized = raw.toLowerCase() === 'mobile' ? 'Mobile' : 'Desktop';
    // The start-day record is the fallback; the DeviceSession current-device
    // pass below overrides it for switched days.
    if (normalized === 'Mobile' || !deviceByDay.has(mapKey)) {
      deviceByDay.set(mapKey, normalized);
    }
  };

  const applyRecord = (empId, dKey, computed, priority) => {
    if (!empId || !dKey) return;
    const mapKey = `${empId}_${dKey}`;
    const existing = sessionsMap.get(mapKey);
    // Keep highest-priority record (WorkSession=3, Attendance=2, DailyAttendance=1)
    // and only override same priority if it wasn't populated yet.
    if (!existing || priority > existing.priority) {
      sessionsMap.set(mapKey, {
        sessionSeconds: computed.seconds,
        startTime: computed.startTime,
        dateKey: dKey,
        empId: String(empId),
        priority
      });
    }
  };

  /**
   * Apply one record's seconds to every IST day it spans (split at midnight)
   * so an overnight session is reported on BOTH calendar days without loss or
   * duplication. Returns the day keys touched (for device propagation). A
   * record with no splittable timestamp falls back to its own date field.
   *
   * Segments falling OUTSIDE [startDate, endDate] are dropped: the queries
   * above also fetch overnight records that merely overlap the range, and a
   * caller asking for day 2 must not receive a stray day-1 (or day-3) key.
   */
  const rangeStartMs = startDate ? new Date(startDate).getTime() : Number.NEGATIVE_INFINITY;
  const rangeEndMs = endDate ? new Date(endDate).getTime() : Number.POSITIVE_INFINITY;
  const dayIntersectsRange = (dateKey) => {
    const dayStartMs = Date.parse(`${dateKey}T00:00:00+05:30`); // IST midnight
    if (Number.isNaN(dayStartMs)) return true;
    return dayStartMs < rangeEndMs && dayStartMs + DAY_MS > rangeStartMs;
  };

  const applySpanning = (empId, computed, priority, fallbackRawDate) => {
    if (!empId || !computed) return [];
    if (computed.startMs != null) {
      const segments = splitSecondsAcrossIstDays(computed.startMs, computed.endMs, computed.seconds)
        .filter((seg) => dayIntersectsRange(seg.dateKey));
      for (const seg of segments) {
        applyRecord(empId, seg.dateKey, { seconds: seg.seconds, startTime: computed.startTime }, priority);
      }
      return segments.map((s) => s.dateKey);
    }
    const dKey = getLocalDateKey(fallbackRawDate);
    if (dKey && dayIntersectsRange(dKey)) {
      applyRecord(empId, dKey, { seconds: computed.seconds, startTime: computed.startTime }, priority);
      return [dKey];
    }
    return [];
  };

  // DailyAttendance (priority 1) → Attendance (2) → WorkSession (3): later,
  // higher-priority sources override per day via applyRecord's priority guard.
  for (const da of dailyAttendances) {
    const empId = da.user ? String(da.user) : null;
    const computed = computeRecordSessionSeconds(da, false, now, getLocalDateKey(da.date || da.startDayTime));
    const dayKeys = applySpanning(empId, computed, 1, da.date || da.startDayTime);
    for (const k of dayKeys) noteDeviceKey(empId, k, da);
  }

  for (const att of attendances) {
    const empId = att.user ? String(att.user) : null;
    const computed = computeRecordSessionSeconds(att, false, now, getLocalDateKey(att.date || att.startDayTime));
    const dayKeys = applySpanning(empId, computed, 2, att.date || att.startDayTime);
    for (const k of dayKeys) noteDeviceKey(empId, k, att);
  }

  for (const ws of workSessions) {
    const empId = ws.employee ? String(ws.employee) : null;
    const computed = computeRecordSessionSeconds(ws, true, now, getLocalDateKey(ws.date || ws.startTime));
    applySpanning(empId, computed, 3, ws.date || ws.startTime);
  }

  // Propagate the device type onto the resolved session entry (a WorkSession
  // may win on priority while the device info lives on Attendance).
  for (const [mapKey, deviceType] of deviceByDay) {
    const entry = sessionsMap.get(mapKey);
    if (entry) entry.deviceType = deviceType;
  }

  // Feature: the Daily View's Device column shows the CURRENT device, not the
  // one the day started on. An employee who began on Mobile and later switched
  // to PC must read "Desktop" (and vice versa). DeviceSession tracks the live
  // switch state (activeDevice while the workday is open; the last history
  // `to` after the day closes), so it overrides the start-day fallback above.
  const deviceStatesByEmp = new Map(); // empId -> [{ dKey, deviceType }]
  for (const ds of deviceSessions || []) {
    const empId = ds.user ? String(ds.user) : null;
    if (!empId) continue;
    let raw = String(ds.activeDevice?.deviceType || '').trim();
    if (!raw && Array.isArray(ds.history) && ds.history.length > 0) {
      raw = String(ds.history[ds.history.length - 1]?.to || '').trim();
    }
    if (!raw) continue;
    const deviceType = raw.toLowerCase() === 'mobile' ? 'Mobile' : 'Desktop';
    const dKey = getLocalDateKey(ds.date);
    if (!dKey) continue;
    let list = deviceStatesByEmp.get(empId);
    if (!list) {
      list = [];
      deviceStatesByEmp.set(empId, list);
    }
    list.push({ dKey, deviceType });
  }
  for (const entry of sessionsMap.values()) {
    if (!entry.empId || !entry.dateKey) continue;
    const list = deviceStatesByEmp.get(entry.empId);
    if (!list || list.length === 0) continue;
    // The device in effect for an entry's day is the latest DeviceSession
    // state belonging to this shift's start date..entry date range (never
    // leaking a closed previous day's Mobile state onto an unrelated today).
    const sessionStartKey = entry.startTime ? getLocalDateKey(entry.startTime) : entry.dateKey;
    const minAllowedKey = sessionStartKey && sessionStartKey < entry.dateKey ? sessionStartKey : entry.dateKey;
    let best = null;
    for (const st of list) {
      if (st.dKey >= minAllowedKey && st.dKey <= entry.dateKey && (!best || st.dKey > best.dKey)) best = st;
    }
    if (best) entry.deviceType = best.deviceType;
  }

  return sessionsMap;
}

/**
 * Canonical idle/active seconds for a set of employees over a date range,
 * grouped by employee + IST day.
 *
 * This is THE single source of truth for every surface that cannot afford to
 * re-read telemetry on every monitoring poll — the salary calculation, the
 * salary list and the end-of-day summary all call it instead of reading the
 * legacy `WorkSession.productivity.idleTime` rollup (which was written by a
 * completely separate 30-second window rule and therefore disagreed with the
 * monitoring page).
 *
 * It runs the exact same evaluateSample() → summarizeActivitiesWithSession()
 * pipeline as /team-summary, /daily-summary and /monthly-summary, so the
 * TRINETRA Policy idle threshold, the AI-assisted-work exemption, the
 * background-browser exclusion and the 1-hour daily grace all apply here too.
 *
 * One employee is streamed at a time and flushed one IST day at a time, so
 * memory stays bounded by a single employee-day regardless of the range.
 *
 * @param {Array<string>} employeeIds
 * @param {Date|string} start inclusive range start (IST day when a YYYY-MM-DD)
 * @param {Date|string} end   inclusive range end
 * @param {object} [options]
 * @param {(date:Date)=>string|null} [options.dateKeyFn]
 *   Groups samples into days. Defaults to the canonical IST day key used by
 *   every monitoring view. Consumers whose day rows are keyed by the server's
 *   local date (the salary and attendance modules) pass their own key function
 *   so an employee's idle always lands on the SAME day row as their hours —
 *   the evaluation itself stays canonical either way.
 * @returns {Promise<Map<string, {idleSeconds:number, countedIdleSeconds:number, activeSeconds:number}>>}
 *   keyed `${employeeId}|YYYY-MM-DD`
 */
async function canonicalIdleByEmployeeDay(employeeIds, start, end, options = {}) {
  const result = new Map();
  const toDateKey = typeof options.dateKeyFn === 'function' ? options.dateKeyFn : getLocalDateKey;
  const ids = Array.isArray(employeeIds) ? employeeIds : [employeeIds];
  const uniqueIds = [];
  const seen = new Set();
  for (const id of ids) {
    if (!id) continue;
    const key = String(id);
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueIds.push(id);
  }
  if (uniqueIds.length === 0) return result;

  const EmployeeActivity = require('../models/EmployeeActivity');
  // No DB (unit tests, CLI tools): return an empty map instead of letting a
  // buffered query wait for the 10s driver timeout.
  if (!EmployeeActivity.db || EmployeeActivity.db.readyState !== 1) return result;
  const { start: from, end: to } = getIstRangeBounds(start, end);
  const concurrency = Math.max(1, Math.min(8, Number(options.concurrency) || 6));
  const docLimit = Math.max(1, Number(options.limit) || 1000000);
  const useCache = options.useCache !== false;
  const targetDaysByEmployee = options.targetDaysByEmployee instanceof Map ? options.targetDaysByEmployee : null;
  const isDefaultIstFn = !options.dateKeyFn || options.dateKeyFn === getLocalDateKey;
  const fixedTimezone = typeof options.timezone === 'string' && options.timezone
    ? options.timezone
    : (isDefaultIstFn ? '+05:30' : null);

  const idlePolicy = getIdlePolicy();
  const policySig = buildIdlePolicySig(options.dateKeyFn);
  const todayKey = toDateKey(new Date()) || getLocalDateKey(new Date());
  const nowMs = Date.now();
  const expectedDayKeys = eachIstDateKey(from, to);

  // Fast path: reuse cached per-employee-day metrics so repeat loads return in <1ms.
  const uncachedIds = [];
  if (useCache && expectedDayKeys.length > 0 && expectedDayKeys.length <= 62) {
    for (const id of uniqueIds) {
      const empKey = String(id);
      const targetDays = targetDaysByEmployee ? targetDaysByEmployee.get(empKey) : null;
      const daysToCheck = targetDays && targetDays.size > 0 ? Array.from(targetDays) : expectedDayKeys;
      let allCached = daysToCheck.length > 0;
      for (const dk of daysToCheck) {
        const cKey = `${empKey}|${dk}|${policySig}`;
        const entry = _idleDayCache.get(cKey);
        if (!entry || nowMs >= entry.expiresAt) {
          allCached = false;
          break;
        }
      }
      if (allCached) {
        for (const dk of daysToCheck) {
          const cKey = `${empKey}|${dk}|${policySig}`;
          const entry = _idleDayCache.get(cKey);
          if (entry && entry.value) {
            result.set(`${empKey}|${dk}`, entry.value);
          }
        }
      } else {
        uncachedIds.push(id);
      }
    }
  } else {
    uncachedIds.push(...uniqueIds);
  }

  if (uncachedIds.length === 0) return result;

  // Session wall-time feeds activeSeconds, exactly as the monitoring views do.
  let sessionsMap = new Map();
  try {
    sessionsMap = await resolveSessionsMap(uncachedIds, from, to, new Date());
  } catch (err) {
    console.warn('⚠️ canonicalIdleByEmployeeDay: sessions unavailable:', err.message);
  }

  const writeCache = (empKey, dk, value) => {
    if (!useCache) return;
    if (_idleDayCache.size >= IDLE_DAY_CACHE_MAX_ENTRIES) {
      const oldestKey = _idleDayCache.keys().next().value;
      if (oldestKey !== undefined) _idleDayCache.delete(oldestKey);
    }
    const ttl = dk < todayKey ? IDLE_DAY_CACHE_PAST_TTL_MS : IDLE_DAY_CACHE_TODAY_TTL_MS;
    _idleDayCache.set(`${empKey}|${dk}|${policySig}`, {
      value,
      expiresAt: Date.now() + ttl
    });
  };

  // Fast-path: MongoDB aggregation computes desktopSampleCount, totalTelemetrySec,
  // and nonBgTelemetrySec on the DB server and returns only candidate idle samples.
  const canUseAggregate =
    Boolean(fixedTimezone) &&
    typeof EmployeeActivity.aggregate === 'function' &&
    docLimit >= 1000000;

  if (canUseAggregate) {
    const objectIds = uncachedIds
      .map((id) => (mongoose.Types.ObjectId.isValid(id) ? new mongoose.Types.ObjectId(String(id)) : null))
      .filter(Boolean);

    if (objectIds.length === uncachedIds.length) {
      try {
        const sampleSecExpr = {
          $cond: [
            {
              $and: [
                { $isNumber: '$interval_seconds' },
                { $gte: ['$interval_seconds', 1] },
                { $lte: ['$interval_seconds', 120] }
              ]
            },
            '$interval_seconds',
            30
          ]
        };
        const hasInputExpr = {
          $or: [
            { $gt: [{ $ifNull: ['$keystroke_count', 0] }, 0] },
            { $gt: [{ $ifNull: ['$mouse_activity_score', 0] }, 0] },
            { $gt: [{ $ifNull: ['$mouse_event_count', 0] }, 0] }
          ]
        };
        const appNameExpr = {
          $convert: {
            input: '$active_application.name',
            to: 'string',
            onError: '',
            onNull: ''
          }
        };
        const sourceLowerExpr = {
          $toLower: {
            $convert: {
              input: '$metadata.source',
              to: 'string',
              onError: '',
              onNull: ''
            }
          }
        };
        const isBrowserSourceExpr = { $eq: [sourceLowerExpr, 'browser'] };
        const isBrowserPortalTitleExpr = {
          $regexMatch: {
            input: appNameExpr,
            regex: 'infiverse\\s*-?\\s*ai workflow',
            options: 'i'
          }
        };
        const isBgBrowserPollExpr = {
          $and: [
            { $not: [hasInputExpr] },
            {
              $or: [
                isBrowserSourceExpr,
                isBrowserPortalTitleExpr,
                {
                  $and: [
                    { $gte: [sampleSecExpr, 25] },
                    { $in: [appNameExpr, ['', 'Unknown', 'null']] }
                  ]
                }
              ]
            }
          ]
        };
        const isDesktopSampleExpr = {
          $and: [
            { $not: [isBrowserSourceExpr] },
            { $not: [isBrowserPortalTitleExpr] },
            {
              $or: [
                { $lte: [sampleSecExpr, 15] },
                { $not: [{ $in: [appNameExpr, ['', 'Other', 'Unknown', 'null']] }] }
              ]
            }
          ]
        };
        const aiEngagedExpr = {
          $in: [{ $ifNull: ['$aiEngaged', false] }, [true, 1, 'true', '1', 'yes']]
        };
        const isCandidateIdleExpr = idlePolicy.enabled
          ? {
              $and: [
                { $not: [hasInputExpr] },
                { $gte: [{ $ifNull: ['$idle_duration', 0] }, idlePolicy.thresholdSeconds] }
              ]
            }
          : false;

        // Batch employee ObjectIds in chunks of 10 to keep BSON response well below 16MB
        const chunkSize = 10;
        const chunks = [];
        for (let i = 0; i < objectIds.length; i += chunkSize) {
          chunks.push(objectIds.slice(i, i + chunkSize));
        }

        const aggregatedGroups = [];
        await Promise.all(
          chunks.map(async (chunkIds) => {
            const rows = await EmployeeActivity.aggregate([
              {
                $match: {
                  employee: { $in: chunkIds },
                  timestamp: { $gte: from, $lte: to }
                }
              },
              {
                $group: {
                  _id: {
                    employee: '$employee',
                    dayKey: {
                      $dateToString: {
                        format: '%Y-%m-%d',
                        date: '$timestamp',
                        timezone: fixedTimezone
                      }
                    }
                  },
                  desktopSampleCount: {
                    $sum: { $cond: [isDesktopSampleExpr, 1, 0] }
                  },
                  activeInputSampleCount: {
                    $sum: { $cond: [{ $or: [hasInputExpr, aiEngagedExpr] }, 1, 0] }
                  },
                  totalTelemetrySec: { $sum: sampleSecExpr },
                  nonBgTelemetrySec: {
                    $sum: { $cond: [isBgBrowserPollExpr, 0, sampleSecExpr] }
                  },
                  idleCandidates: {
                    $push: {
                      $cond: [
                        isCandidateIdleExpr,
                        {
                          timestamp: '$timestamp',
                          interval_seconds: '$interval_seconds',
                          idle_duration: '$idle_duration',
                          aiEngaged: '$aiEngaged',
                          keystroke_count: '$keystroke_count',
                          mouse_activity_score: '$mouse_activity_score',
                          mouse_event_count: '$mouse_event_count',
                          active_application: { name: '$active_application.name' },
                          metadata: { source: '$metadata.source' }
                        },
                        '$$REMOVE'
                      ]
                    }
                  }
                }
              }
            ]);
            aggregatedGroups.push(...rows);
          })
        );

        const seenByEmp = new Map();
        for (const row of aggregatedGroups) {
          const empKey = String(row._id.employee);
          const dayKey = row._id.dayKey;
          if (!dayKey) continue;
          if (!seenByEmp.has(empKey)) seenByEmp.set(empKey, new Set());
          seenByEmp.get(empKey).add(dayKey);
          if (targetDaysByEmployee) {
            const targetDays = targetDaysByEmployee.get(empKey);
            if (!targetDays || !targetDays.has(dayKey)) continue;
          }
          if (result.has(`${empKey}|${dayKey}`)) continue;

          const desktopSampleCount = Number(row.desktopSampleCount || 0);
          const activeInputSampleCount = Number(row.activeInputSampleCount || 0);
          const totalTelemetrySec = Number(row.totalTelemetrySec || 0);
          const nonBgTelemetrySec = Number(row.nonBgTelemetrySec || 0);
          const useNonBg = desktopSampleCount > 0 && nonBgTelemetrySec > 0;

          const allIdleIntervals = [];
          const nonBgIdleIntervals = [];
          let allIdleUntimedSec = 0;
          let nonBgIdleUntimedSec = 0;

          for (const cand of row.idleCandidates || []) {
            const ev = evaluateSample(cand);
            if (ev.idleSec > 0) {
              const endMs = cand?.timestamp ? new Date(cand.timestamp).getTime() : NaN;
              if (Number.isFinite(endMs)) {
                const span = [endMs - (ev.idleSec * 1000), endMs];
                allIdleIntervals.push(span);
                if (!ev.isBgBrowserPoll) nonBgIdleIntervals.push(span);
              } else {
                allIdleUntimedSec += ev.idleSec;
                if (!ev.isBgBrowserPoll) nonBgIdleUntimedSec += ev.idleSec;
              }
            }
          }

          const totalIdleSeconds = useNonBg
            ? (computeMergedIntervalSeconds(nonBgIdleIntervals) + nonBgIdleUntimedSec)
            : (computeMergedIntervalSeconds(allIdleIntervals) + allIdleUntimedSec);

          const effectiveTelemetrySec = useNonBg ? nonBgTelemetrySec : totalTelemetrySec;
          const telemetryActiveSeconds = Math.max(0, effectiveTelemetrySec - totalIdleSeconds);
          const sessionInfo = sessionsMap.get(`${empKey}_${dayKey}`) || null;
          const sessionSec = Number(sessionInfo?.sessionSeconds || 0);
          const isMobileDay = String(sessionInfo?.deviceType || '').toLowerCase() === 'mobile';
          const agentVerified = isMobileDay || desktopSampleCount > 0 || activeInputSampleCount > 0;
          const rawActiveSeconds = sessionSec > 0 ? sessionSec : telemetryActiveSeconds;
          const activeSeconds = agentVerified ? rawActiveSeconds : 0;
          const countedIdleSeconds = Math.max(0, totalIdleSeconds - IDLE_GRACE_SECONDS);

          const value = {
            idleSeconds: totalIdleSeconds,
            countedIdleSeconds,
            activeSeconds
          };
          result.set(`${empKey}|${dayKey}`, value);
          writeCache(empKey, dayKey, value);
        }

        // Cache days with zero telemetry too so empty ranges never re-scan Mongo.
        if (useCache && expectedDayKeys.length > 0 && expectedDayKeys.length <= 62) {
          for (const id of uncachedIds) {
            const empKey = String(id);
            const seenSet = seenByEmp.get(empKey);
            for (const dk of expectedDayKeys) {
              if (!seenSet || !seenSet.has(dk)) {
                writeCache(empKey, dk, null);
              }
            }
          }
        }

        return result;
      } catch (aggErr) {
        console.warn('⚠️ canonicalIdleByEmployeeDay aggregate fallback to cursor:', aggErr.message);
      }
    }
  }
  let nextIndex = 0;
  const runEmployee = async (employeeId) => {
    const empKey = String(employeeId);
    const targetDays = targetDaysByEmployee ? targetDaysByEmployee.get(empKey) : null;
    let dayKey = null;
    let bucket = [];
    const seenDays = new Set();

    const flush = () => {
      if (!dayKey || bucket.length === 0) return;
      if (targetDays && !targetDays.has(dayKey)) {
        bucket = [];
        return;
      }
      const mapKey = `${empKey}|${dayKey}`;
      if (!result.has(mapKey)) {
        const sessionInfo = sessionsMap.get(`${empKey}_${dayKey}`) || null;
        const metrics = summarizeActivitiesWithSession(bucket, sessionInfo, null, {
          skipAppDetails: true
        });
        const value = {
          idleSeconds: metrics.totalIdleSeconds,
          countedIdleSeconds: metrics.countedIdleSeconds,
          activeSeconds: metrics.activeSeconds
        };
        result.set(mapKey, value);
        seenDays.add(dayKey);
        writeCache(empKey, dayKey, value);
      }
      bucket = [];
    };

    try {
      // Sort newest-first so every sample of one IST day arrives contiguously
      // and can be evaluated as a group (the same shape /daily-summary uses).
      const cursor = EmployeeActivity.find({
        employee: employeeId,
        timestamp: { $gte: from, $lte: to }
      })
        .select(
          'employee timestamp keystroke_count mouse_activity_score mouse_event_count ' +
          'idle_duration aiEngaged interval_seconds ' +
          'active_application.name metadata.source'
        )
        .sort({ timestamp: -1 })
        .limit(docLimit)
        .lean()
        .cursor();

      for await (const doc of cursor) {
        const key = toDateKey(doc.timestamp);
        if (!key) continue;
        if (key !== dayKey) {
          flush();
          dayKey = key;
        }
        bucket.push(doc);
      }
      flush();

      // Cache days with zero telemetry too so empty ranges never re-scan Mongo.
      if (useCache && expectedDayKeys.length > 0 && expectedDayKeys.length <= 62) {
        for (const dk of expectedDayKeys) {
          if (!seenDays.has(dk)) {
            writeCache(empKey, dk, null);
          }
        }
      }
    } catch (err) {
      console.warn(`⚠️ canonicalIdleByEmployeeDay failed for ${empKey}:`, err.message);
    }
  };

  const worker = async () => {
    for (;;) {
      const index = nextIndex++;
      if (index >= uncachedIds.length) return;
      await runEmployee(uncachedIds[index]);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(concurrency, uncachedIds.length) }, () => worker())
  );

  return result;
}

module.exports = {
  IST_OFFSET_MS,
  getLocalDateKey,
  getIstDayBounds,
  getIstRangeBounds,
  eachIstDateKey,
  parseLocalDateParam,
  formatDurationHM,
  getEfficiencyLabel,
  normalizeIntervalSeconds,
  normalizeRawIdleSeconds,
  normalizeAiEngaged,
  evaluateSample,
  summarizeActivitiesWithSession,
  canonicalIdleByEmployeeDay,
  getCachedIdleByEmployeeDay,
  warmCanonicalIdleByEmployeeDay,
  resolveSessionsMap,
  splitSecondsAcrossIstDays,
  getIdlePolicy,
  invalidateIdlePolicy
};

