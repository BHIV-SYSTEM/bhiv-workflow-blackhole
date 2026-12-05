/**
 * Shared red / yellow / green presentation for the day score.
 * Display-only helper: no calculation rules or coaching text are rendered.
 */

import { isPrivacyWindow } from './privacyPatterns';

export const DAY_ZONE_STYLES = {
  green: {
    zone: 'green',
    label: 'Green',
    dot: 'bg-emerald-500',
    stroke: '#10b981',
    text: 'text-emerald-600 dark:text-emerald-400',
    bar: '[&>div]:bg-emerald-500',
    badge: 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
  },
  yellow: {
    zone: 'yellow',
    label: 'Yellow',
    dot: 'bg-amber-500',
    stroke: '#f59e0b',
    text: 'text-amber-600 dark:text-amber-400',
    bar: '[&>div]:bg-amber-500',
    badge: 'border border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400',
  },
  red: {
    zone: 'red',
    label: 'Red',
    dot: 'bg-rose-500',
    stroke: '#ef4444',
    text: 'text-rose-600 dark:text-rose-400',
    bar: '[&>div]:bg-rose-500',
    badge: 'border border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400',
  },
  // A new day has no activity yet: neutral grey, never an alarming red.
  none: {
    zone: 'none',
    label: 'No Activity',
    dot: 'bg-slate-400',
    stroke: '#94a3b8',
    text: 'text-slate-400 dark:text-slate-500',
    bar: '[&>div]:bg-slate-400',
    badge: 'border border-slate-400/30 bg-slate-400/10 text-slate-400',
  },
};

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** YYYY-MM-DD in IST, matching the server's day key. */
export function getIstDateKey(date = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(date);
  } catch (e) {
    return new Date(date).toISOString().slice(0, 10);
  }
}

/** Hour of day (0-23) in IST so charts match backend dayProductivity.hourly buckets. */
export function getIstHour(timestamp) {
  const ms = new Date(timestamp).getTime();
  if (!Number.isFinite(ms)) return 0;
  return new Date(ms + IST_OFFSET_MS).getUTCHours();
}

/** Zone for a numeric score, honouring the server's neutral `none` zone. */
export function dayZone(score, serverZone) {
  if (serverZone === 'none') return 'none';
  const value = Number(score) || 0;
  if (value >= 80) return 'green';
  if (value >= 70) return 'yellow';
  return 'red';
}

/** Zone styles for a numeric score. */
export function dayZoneStyle(score, serverZone) {
  return DAY_ZONE_STYLES[dayZone(score, serverZone)] || DAY_ZONE_STYLES.none;
}

/** Efficiency is the day-score colour, written as a label. */
export function dayEfficiencyLabel(score, serverZone) {
  const zone = dayZone(score, serverZone);
  if (zone === 'none') return 'No Activity';
  if (zone === 'green') return 'High Efficiency';
  if (zone === 'yellow') return 'Moderate Efficiency';
  return 'Low Efficiency';
}

/**
 * Activity label for monitoring surfaces: the window title is shown in full
 * — including a browser's active tab (e.g. "Video Name - YouTube - Google
 * Chrome") so the Live Team Overview reports what people are actually doing.
 * Privacy windows (messengers, mail, photos, drives) are redacted to
 * "<App> — Private"; raw URLs are never accepted or returned here.
 */
export function displayWindowTitle(appName, windowTitle) {
  const name = String(appName || '').trim();
  const title = String(windowTitle || '').trim();
  if (isPrivacyWindow(name, title)) return name ? `${name} — Private` : 'Private';
  if (!title) return name || 'No active session log';
  // Idempotent: the server may already return an "App — Title" string.
  if (name && (title === name || title.startsWith(`${name} — `))) return title;
  return [name, title].join(' — ');
}

/**
 * Read the canonical day score from a payload. Legacy averages are never used
 * as a display fallback — a missing score is shown as 0, not random data.
 */
export function dayScore(source) {
  const value = source?.dayProductivity?.score;
  if (value === undefined || value === null || Number.isNaN(Number(value))) return 0;
  return Number(value);
}

/** Zone styles for a progress payload (employee / team summary row). */
export function dayScoreStyle(source) {
  return dayZoneStyle(dayScore(source), source?.dayProductivity?.zone || source?.zone);
}

/**
 * The one progress number shown everywhere: the canonical server day score.
 * The old relative `dayProgress` (team min-max) is deliberately ignored — it
 * showed 0 for the least active person even when they had worked all day.
 * Legacy averages are never a fallback; a missing score is shown as 0.
 */
export function workProgress(source) {
  return dayScore(source);
}

/**
 * Zone styles for the progress bar. Uses the server zone when present,
 * otherwise the standard thresholds on the canonical score.
 */
export function workProgressStyle(source) {
  return dayZoneStyle(
    workProgress(source),
    source?.dayProductivity?.zone || source?.zone
  );
}
