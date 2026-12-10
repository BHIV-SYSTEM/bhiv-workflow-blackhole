/**
 * Shared salary-hours helpers.
 *
 * Single source of truth for how worked hours are split into regular vs
 * overtime and how they are priced, so the Salary Management page and the
 * Enhanced Salary Dashboard cannot drift apart.
 *
 * The constants and the pricing formula come straight from
 * `services/workingHoursCalculator.js` — the engine the enhanced dashboard
 * already uses — rather than being restated here.
 */
const workingHoursCalculator = require('../services/workingHoursCalculator');

const MAX_REGULAR_HOURS_PER_DAY = workingHoursCalculator.MAX_REGULAR_HOURS_PER_DAY; // 8
const OVERTIME_MULTIPLIER = workingHoursCalculator.OVERTIME_MULTIPLIER;             // 1.5

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * Split a raw hours total into regular and overtime using the workflow's
 * own 8-hour rule. Mirrors DailyAttendance's pre-save hook so a salary
 * calculation always agrees with what the attendance record stored.
 *
 * @param {number} totalHours
 * @returns {{totalHours:number, regularHours:number, overtimeHours:number}}
 */
const splitHours = (totalHours) => {
  const total = Number.isFinite(Number(totalHours)) ? Math.max(0, Number(totalHours)) : 0;
  return {
    totalHours: round2(total),
    regularHours: round2(Math.min(total, MAX_REGULAR_HOURS_PER_DAY)),
    overtimeHours: round2(Math.max(0, total - MAX_REGULAR_HOURS_PER_DAY))
  };
};

/**
 * Price a regular/overtime split. Delegates to the enhanced dashboard's
 * calculator so both pages produce identical figures.
 *
 * @param {{regularHours:number, overtimeHours:number}} split
 * @param {number} perHourRate
 * @returns {{hourlyRate:number, overtimeRate:number, regularEarnings:number,
 *            overtimeEarnings:number, totalEarnings:number}}
 */
const priceHours = (split, perHourRate) => {
  const rate = Number(perHourRate);
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new Error('Per hour rate must be greater than 0');
  }
  const priced = workingHoursCalculator.calculateSalary(
    Number(split.regularHours) || 0,
    Number(split.overtimeHours) || 0,
    null,
    null,
    rate
  );
  return {
    hourlyRate: priced.hourlyRate,
    overtimeRate: priced.overtimeRate,
    regularEarnings: priced.regularEarnings,
    overtimeEarnings: priced.overtimeEarnings,
    totalEarnings: priced.totalEarnings
  };
};

/**
 * Hours for a single DailyAttendance record.
 *
 * Prefers the persisted `totalHoursWorked` because that value already has the
 * workflow's rules applied to it (biometric priority, break deduction and the
 * WFH 8-hour cap). Only falls back to raw clock times when it is absent, for
 * records written before those rules existed.
 *
 * @param {object} record - a DailyAttendance document (lean or hydrated)
 * @returns {{totalHours:number, regularHours:number, overtimeHours:number, source:string}}
 */
const hoursFromRecord = (record) => {
  if (!record) {
    return { ...splitHours(0), source: 'none' };
  }

  const stored = Number(record.totalHoursWorked);
  if (Number.isFinite(stored) && stored > 0) {
    return { ...splitHours(stored), source: 'stored' };
  }

  // Fallback: same source priority as the DailyAttendance pre-save hook —
  // biometric beats start/end day, and breaks come off the raw span.
  let start = null;
  let end = null;
  if (record.biometricTimeIn && record.biometricTimeOut) {
    start = new Date(record.biometricTimeIn);
    end = new Date(record.biometricTimeOut);
  } else if (record.startDayTime && record.endDayTime) {
    start = new Date(record.startDayTime);
    end = new Date(record.endDayTime);
  }

  if (!start || !end || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return { ...splitHours(0), source: 'none' };
  }

  const breakMinutes = Number(record.breakTime) || 0;
  const rawHours = Math.max(0, (end.getTime() - start.getTime()) / (1000 * 60 * 60) - breakMinutes / 60);
  return { ...splitHours(rawHours), source: 'times' };
};

/**
 * Aggregate an array of DailyAttendance records into per-user hour totals,
 * counting each calendar date once per user (a user can have more than one
 * record for a day).
 *
 * Both `/hours/all` (the figure shown in the UI) and `/calculate` (the figure
 * that gets paid) run through this, so the preview and the saved record can
 * never disagree.
 *
 * @param {Array} records - lean DailyAttendance documents
 * @returns {Map<string, {totalHours:number, regularHours:number,
 *                        overtimeHours:number, totalDays:number}>}
 */
const aggregateDailyAttendance = (records) => {
  const byUser = new Map();
  const seenDates = new Map();

  (records || []).forEach((record) => {
    if (!record || !record.user) return;
    const userId = String(record.user);
    if (!record.date) return;

    const d = new Date(record.date);
    if (Number.isNaN(d.getTime())) return;
    const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

    if (!seenDates.has(userId)) seenDates.set(userId, new Set());
    const seen = seenDates.get(userId);
    if (seen.has(dateStr)) return;

    const hours = hoursFromRecord(record);
    if (hours.totalHours <= 0) return;

    seen.add(dateStr);
    const agg = byUser.get(userId) || { totalHours: 0, regularHours: 0, overtimeHours: 0, totalDays: 0 };
    agg.totalHours += hours.totalHours;
    agg.regularHours += hours.regularHours;
    agg.overtimeHours += hours.overtimeHours;
    agg.totalDays += 1;
    byUser.set(userId, agg);
  });

  return byUser;
};

module.exports = {
  MAX_REGULAR_HOURS_PER_DAY,
  OVERTIME_MULTIPLIER,
  splitHours,
  priceHours,
  hoursFromRecord,
  aggregateDailyAttendance
};
