/**
 * Shared idle-display fields for monitoring payloads.
 *
 * Every monitoring surface (Live Team Overview, Daily View, Monthly View,
 * Employee Detail modal, Activity chart, Reports) displays the SAME canonical
 * idle time: the raw idle duration classified by `evaluateSample()` in
 * utils/telemetryMetrics. The 1-hour daily grace only affects Effective Active
 * Time (and salary deductions), never the displayed Idle Time — otherwise a
 * normal day with < 1h of idle shows "0m" in Daily View while the live views
 * show the real idle duration.
 */

const toSeconds = (value) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

const rawIdleSecondsOf = (metrics) => toSeconds(
  metrics?.totalIdleSeconds ?? metrics?.rawIdleSeconds ?? metrics?.idleSeconds
);

const countedIdleSecondsOf = (metrics) => {
  if (metrics && metrics.countedIdleSeconds !== undefined && metrics.countedIdleSeconds !== null) {
    return toSeconds(metrics.countedIdleSeconds);
  }
  return rawIdleSecondsOf(metrics);
};

const formatIdleMinutes = (seconds) => `${Math.floor(toSeconds(seconds) / 60)}m`;

const formatIdleHoursMinutes = (seconds) => {
  const sec = toSeconds(seconds);
  return `${Math.floor(sec / 3600)}h ${Math.floor((sec % 3600) / 60)}m`;
};

/**
 * Canonical display fields for one employee/day:
 *   idleSeconds / rawIdleSeconds / idleTime  -> raw canonical idle (displayed)
 *   countedIdleSeconds / countedIdleTime     -> idle after the 1h daily grace
 *                                               (used for Effective Active Time)
 */
const idleDisplayFields = (metrics) => {
  const rawIdleSeconds = rawIdleSecondsOf(metrics);
  const countedIdleSeconds = countedIdleSecondsOf(metrics);
  return {
    idleSeconds: rawIdleSeconds,
    rawIdleSeconds,
    countedIdleSeconds,
    idleTime: formatIdleMinutes(rawIdleSeconds),
    countedIdleTime: formatIdleMinutes(countedIdleSeconds)
  };
};

module.exports = {
  rawIdleSecondsOf,
  countedIdleSecondsOf,
  formatIdleMinutes,
  formatIdleHoursMinutes,
  idleDisplayFields
};
