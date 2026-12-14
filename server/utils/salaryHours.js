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

// The first hour of idle time in a day is free — breakfast, a short rest, a
// coffee. Only idle minutes BEYOND this daily grace reduce payable hours:
//   payable = worked − max(0, idle − 60) / 60
// Mirrors IDLE_GRACE_SECONDS in utils/telemetryMetrics.js exactly, so the
// monitoring report's Actual Working Hours and the salary figure can never
// disagree. A day is never driven below 0, and a day with no monitoring
// data is never deducted at all.
const IDLE_GRACE_MINUTES = 60;

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

// Local YYYY-MM-DD key for a date, matching how attendance records are
// grouped everywhere else in this module.
const dateKey = (date) => {
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * Apply the daily idle concession to one day's worked hours.
 *
 * @param {number} workedHours - hours actually worked (gross, pre-concession)
 * @param {number} idleMinutes - idle minutes recorded for that day
 * @returns {{actualHours:number, graceMinutes:number, countedIdleMinutes:number,
 *            idleDeductionHours:number}}
 *   actualHours        - payable hours: worked minus the counted idle excess
 *   graceMinutes       - the free idle allowance (always 60)
 *   countedIdleMinutes - idle minutes beyond the grace (0 when idle ≤ 1h)
 *   idleDeductionHours - countedIdleMinutes / 60
 */
const applyIdleGrace = (workedHours, idleMinutes) => {
  const worked = Number.isFinite(Number(workedHours)) ? Math.max(0, Number(workedHours)) : 0;
  const idle = Number.isFinite(Number(idleMinutes)) ? Math.max(0, Number(idleMinutes)) : 0;
  const graceMinutes = IDLE_GRACE_MINUTES;
  const countedIdleMinutes = round2(Math.max(0, idle - graceMinutes));
  const idleDeductionHours = round2(countedIdleMinutes / 60);
  const actualHours = round2(Math.max(0, worked - idleDeductionHours));
  return { actualHours, graceMinutes, countedIdleMinutes, idleDeductionHours };
};

/**
 * Apply the idle concession across a chronologically ordered list of days.
 * Raw `hours` are never modified; each day gains `actualHours`,
 * `graceMinutes`, `countedIdleMinutes`, `idleDeductionHours` and a running
 * `cumulativeActualHours` alongside the untouched `cumulativeHours`.
 *
 * @param {Array<{hours:number, idleMinutes?:number}>} days
 * @returns {Array} days with the concession fields added
 */
const applyIdleToDays = (days) => {
  let cumulativeActualHours = 0;
  return (days || []).map((day) => {
    const grace = applyIdleGrace(day.hours, day.idleMinutes);
    cumulativeActualHours = round2(cumulativeActualHours + grace.actualHours);
    return { ...day, ...grace, cumulativeActualHours };
  });
};

/**
 * Build a `${employee}|YYYY-MM-DD` → idle-minutes map from lean WorkSession
 * documents (the monitoring system's per-day idle record). Sessions without
 * monitoring data simply contribute nothing, so absence of data can never
 * become a deduction.
 *
 * @param {Array} sessions - lean WorkSession documents
 * @returns {Map<string, number>}
 */
const idleMinutesFromSessions = (sessions) => {
  const byKey = new Map();
  (sessions || []).forEach((session) => {
    if (!session || !session.employee || !session.date) return;
    const key = dateKey(session.date);
    if (!key) return;
    const idle = Number(session.productivity?.idleTime) || 0;
    const mapKey = `${session.employee}|${key}`;
    byKey.set(mapKey, (byKey.get(mapKey) || 0) + idle);
  });
  return byKey;
};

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
 * `totalHours` stays the gross figure the employee worked. The payable
 * figure is `actualHours`: each day's hours minus the idle time beyond the
 * daily 1-hour grace (when `idleByKey` provides it). The regular/overtime
 * split is taken from the payable hours, because that is what gets priced.
 *
 * @param {Array} records - lean DailyAttendance documents
 * @param {Map<string, number>} [idleByKey] - `${userId}|YYYY-MM-DD` → idle minutes
 * @returns {Map<string, {totalHours:number, actualHours:number,
 *                        idleDeductionHours:number, regularHours:number,
 *                        overtimeHours:number, totalDays:number}>}
 */
const aggregateDailyAttendance = (records, idleByKey) => {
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
    const idleMinutes = idleByKey ? Number(idleByKey.get(`${userId}|${dateStr}`)) || 0 : 0;
    const grace = applyIdleGrace(hours.totalHours, idleMinutes);
    const payableSplit = splitHours(grace.actualHours);

    const agg = byUser.get(userId) || {
      totalHours: 0,
      actualHours: 0,
      idleDeductionHours: 0,
      regularHours: 0,
      overtimeHours: 0,
      totalDays: 0
    };
    agg.totalHours += hours.totalHours;
    agg.actualHours += grace.actualHours;
    agg.idleDeductionHours += grace.idleDeductionHours;
    agg.regularHours += payableSplit.regularHours;
    agg.overtimeHours += payableSplit.overtimeHours;
    agg.totalDays += 1;
    byUser.set(userId, agg);
  });

  return byUser;
};

/**
 * Recover the regular/overtime split for a salary record saved before the
 * split existed (those rows show "Regular 000" while the salary is correct).
 *
 * Solves the pricing equation the calculator itself uses:
 *   salary = (regularWorked + holidays) × rate + overtime × rate × 1.5
 *   with   regularWorked + overtime = workedHours
 * ⇒ overtime = 2 × (salary − rate × (worked + holidays)) / rate
 *
 * The result is clamped to the physically possible range [0, worked] and is
 * derived at read time only — nothing is ever written back to the record.
 *
 * @param {object} record - a NewSalaryRecord (plain or lean)
 * @param {number} [workedHours] - payable hours to solve for; defaults to
 *   `record.workingHours`. Callers that already recovered a legacy record's
 *   working hours (see presentSalaryRecord) pass them explicitly.
 * @returns {{regularHours:number, overtimeHours:number,
 *            regularEarnings:number, overtimeEarnings:number}|null}
 *   null when the record cannot be solved (no rate, no salary, no hours).
 */
const deriveRegularOvertimeSplit = (record, workedHours) => {
  if (!record) return null;
  const rate = Number(record.perHourRate);
  const salary = Number(record.calculatedSalary);
  const worked = Number(
    workedHours !== undefined && workedHours !== null ? workedHours : record.workingHours
  );
  const holidays = Number(record.holidayHours) || 0;
  if (!Number.isFinite(rate) || rate <= 0) return null;
  if (!Number.isFinite(salary) || salary <= 0) return null;
  if (!Number.isFinite(worked) || worked < 0) return null;

  // Nothing worked — overtime is physically impossible, so the whole salary
  // is holiday time priced as regular. (A row that only has holidays writes a
  // non-zero regularHours itself and never reaches this branch.)
  if (worked <= 0) {
    if (holidays <= 0) return null;
    return {
      regularHours: round2(holidays),
      overtimeHours: 0,
      regularEarnings: round2(holidays * rate),
      overtimeEarnings: 0
    };
  }

  const overtime = Math.min(worked, Math.max(0, (2 * (salary - rate * (worked + holidays))) / rate));
  const regularWorked = Math.max(0, worked - overtime);
  const regularHours = regularWorked + holidays;
  return {
    regularHours: round2(regularHours),
    overtimeHours: round2(overtime),
    regularEarnings: round2(regularHours * rate),
    overtimeEarnings: round2(overtime * rate * OVERTIME_MULTIPLIER)
  };
};

/**
 * Read-time presentation of a NewSalaryRecord for every Salary Management
 * surface — Hours, Calculation, Confirm, History and their exports all read
 * through this one function, so the same record can never show different
 * figures in two places.
 *
 * It resolves:
 *   - `workingHours`     payable hours (after the daily 1-hour idle grace)
 *   - `grossWorkingHours` the untouched total, recovered when missing
 *   - `idleDeductionHours` gross − working
 *   - `regularHours` / `overtimeHours` (+ their earnings), recovered by
 *     solving the pricing equation when a row predates the split
 *   - `actualWorkingHours` alias of `workingHours`
 *
 * Nothing is ever written back — old rows keep exactly what they stored, and
 * the presentation only fills in what they never had.
 *
 * @param {object} record - a NewSalaryRecord document or lean object
 * @returns {object} the record with presentation fields resolved
 */
const presentSalaryRecord = (record) => {
  if (!record) return record;
  const plain = typeof record.toObject === 'function'
    ? record.toObject({ virtuals: false })
    : { ...record };

  const holidayHours = round2(plain.holidayHours);
  const totalCumulativeHours = round2(plain.totalCumulativeHours);

  // 1) Payable hours. A row saved before the payable/gross split existed
  //    carries the schema default 0 while totalCumulativeHours (= working +
  //    holiday) still holds the truth. Recover it, otherwise the table shows
  //    "Actual 0.00" next to a non-zero "Total".
  let workingHours = round2(plain.workingHours);
  if (workingHours <= 0 && totalCumulativeHours > holidayHours) {
    workingHours = round2(totalCumulativeHours - holidayHours);
  }

  // 2) Idle concession — recover whichever of gross/idle the row is missing.
  const storedGross = round2(plain.grossWorkingHours);
  let idleDeductionHours = round2(plain.idleDeductionHours);
  if (idleDeductionHours <= 0 && storedGross > workingHours) {
    idleDeductionHours = round2(storedGross - workingHours);
  }
  let grossWorkingHours = storedGross > 0 ? storedGross : round2(workingHours + idleDeductionHours);
  if (grossWorkingHours < workingHours) grossWorkingHours = workingHours;
  if (idleDeductionHours <= 0) idleDeductionHours = round2(grossWorkingHours - workingHours);

  // 3) Regular / overtime split.
  const storedRegular = round2(plain.regularHours);
  const storedOvertime = round2(plain.overtimeHours);
  let regularHours = storedRegular;
  let overtimeHours = storedOvertime;
  let regularEarnings = round2(plain.regularEarnings);
  let overtimeEarnings = round2(plain.overtimeEarnings);

  // "Regular 000" guard: a row with a real salary but no split was written
  // before the split existed. Recover it from the equation, using the
  // working hours recovered above so a legacy row can still be solved.
  if (storedRegular <= 0 && storedOvertime <= 0) {
    const derived = deriveRegularOvertimeSplit(
      { ...plain, workingHours, holidayHours, totalCumulativeHours },
      workingHours
    );
    if (derived) {
      regularHours = derived.regularHours;
      overtimeHours = derived.overtimeHours;
      regularEarnings = derived.regularEarnings;
      overtimeEarnings = derived.overtimeEarnings;
    }
  }

  // 4) Earnings must always be the split × rate. Filled only when the row
  //    never stored them, so a stored figure is never silently replaced.
  const rate = Number(plain.perHourRate);
  if (
    rate > 0 &&
    regularEarnings <= 0 &&
    overtimeEarnings <= 0 &&
    (regularHours > 0 || overtimeHours > 0)
  ) {
    regularEarnings = round2(regularHours * rate);
    overtimeEarnings = round2(overtimeHours * rate * OVERTIME_MULTIPLIER);
  }
  const overtimeRate = round2(plain.overtimeRate) > 0
    ? round2(plain.overtimeRate)
    : (rate > 0 ? round2(rate * OVERTIME_MULTIPLIER) : 0);

  return {
    ...plain,
    holidayHours,
    totalCumulativeHours,
    workingHours,
    grossWorkingHours,
    idleDeductionHours,
    actualWorkingHours: workingHours,
    regularHours: round2(regularHours),
    overtimeHours: round2(overtimeHours),
    regularEarnings: round2(regularEarnings),
    overtimeEarnings: round2(overtimeEarnings),
    overtimeRate
  };
};

module.exports = {
  MAX_REGULAR_HOURS_PER_DAY,
  OVERTIME_MULTIPLIER,
  IDLE_GRACE_MINUTES,
  splitHours,
  priceHours,
  hoursFromRecord,
  applyIdleGrace,
  applyIdleToDays,
  idleMinutesFromSessions,
  dateKey,
  aggregateDailyAttendance,
  deriveRegularOvertimeSplit,
  presentSalaryRecord
};
