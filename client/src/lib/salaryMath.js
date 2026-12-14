/**
 * Client-side salary maths.
 *
 * Mirrors `server/utils/salaryHours.js` exactly. The server is authoritative —
 * it is what gets saved and paid — but the table needs to show a figure as the
 * admin types each rate, and that figure must not disagree with the server.
 *
 * `client/scripts/test-salary-math.mjs` imports BOTH this module and the
 * server module and asserts they return identical results, so the two copies
 * cannot silently drift apart.
 */

// Kept in sync with server/services/workingHoursCalculator.js
export const MAX_REGULAR_HOURS_PER_DAY = 8;
export const OVERTIME_MULTIPLIER = 1.5;

// Kept in sync with server/utils/salaryHours.js IDLE_GRACE_MINUTES and
// server/utils/telemetryMetrics.js IDLE_GRACE_SECONDS: the first idle hour
// of a day is free, only the excess reduces payable hours.
export const IDLE_GRACE_MINUTES = 60;

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * Apply the daily idle concession to one day's worked hours — mirror of
 * `applyIdleGrace` in server/utils/salaryHours.js.
 *
 *   payable = worked − max(0, idle − 60) / 60   (never below 0)
 */
export const applyIdleGrace = (workedHours, idleMinutes) => {
  const worked = Number.isFinite(Number(workedHours)) ? Math.max(0, Number(workedHours)) : 0;
  const idle = Number.isFinite(Number(idleMinutes)) ? Math.max(0, Number(idleMinutes)) : 0;
  const graceMinutes = IDLE_GRACE_MINUTES;
  const countedIdleMinutes = round2(Math.max(0, idle - graceMinutes));
  const idleDeductionHours = round2(countedIdleMinutes / 60);
  const actualHours = round2(Math.max(0, worked - idleDeductionHours));
  return { actualHours, graceMinutes, countedIdleMinutes, idleDeductionHours };
};

/**
 * Apply the idle concession across a chronologically ordered list of days —
 * mirror of `applyIdleToDays` in server/utils/salaryHours.js. Raw `hours`
 * are never modified; each day gains the concession fields plus a running
 * `cumulativeActualHours`.
 */
export const applyIdleToDays = (days) => {
  let cumulativeActualHours = 0;
  return (days || []).map((day) => {
    const grace = applyIdleGrace(day.hours, day.idleMinutes);
    cumulativeActualHours = round2(cumulativeActualHours + grace.actualHours);
    return { ...day, ...grace, cumulativeActualHours };
  });
};

/**
 * Split a raw hours total into regular and overtime using the workflow's
 * 8-hour rule.
 */
export const splitHours = (totalHours) => {
  const total = Number.isFinite(Number(totalHours)) ? Math.max(0, Number(totalHours)) : 0;
  return {
    totalHours: round2(total),
    regularHours: round2(Math.min(total, MAX_REGULAR_HOURS_PER_DAY)),
    overtimeHours: round2(Math.max(0, total - MAX_REGULAR_HOURS_PER_DAY))
  };
};

/**
 * Price a regular/overtime split: regular hours at the rate, overtime at 1.5x.
 */
export const priceHours = ({ regularHours, overtimeHours }, perHourRate) => {
  const rate = Number(perHourRate);
  if (!Number.isFinite(rate) || rate <= 0) {
    return {
      hourlyRate: 0,
      overtimeRate: 0,
      regularEarnings: 0,
      overtimeEarnings: 0,
      totalEarnings: 0
    };
  }
  const reg = Math.max(0, Number(regularHours) || 0);
  const ot = Math.max(0, Number(overtimeHours) || 0);
  const regularEarnings = reg * rate;
  const overtimeEarnings = ot * rate * OVERTIME_MULTIPLIER;
  return {
    hourlyRate: round2(rate),
    overtimeRate: round2(rate * OVERTIME_MULTIPLIER),
    regularEarnings: round2(regularEarnings),
    overtimeEarnings: round2(overtimeEarnings),
    totalEarnings: round2(regularEarnings + overtimeEarnings)
  };
};

/**
 * Price one employee for the selected range.
 *
 * Holidays are non-working days, so they are added to regular hours only —
 * the overtime split applies to hours actually worked.
 *
 * When the payload carries `actualHours` (payable hours after the daily
 * 1-hour idle concession), that is what gets priced — exactly like the
 * server's /calculate — and the split is derived from it. The gross
 * `cumulativeHours` remains the worked total for display.
 *
 * @param {{cumulativeHours?:number, actualHours?:number, regularHours?:number,
 *          overtimeHours?:number}} hours
 * @param {number} holidayHours
 * @param {number} perHourRate
 */
export const priceEmployeeRange = (hours, holidayHours, perHourRate) => {
  const grossTotal = Number(hours?.cumulativeHours) || 0;
  const actualTotal = Number(hours?.actualHours);
  const hasActual = Number.isFinite(actualTotal);
  const workedTotal = hasActual ? actualTotal : grossTotal;
  const workedRegular = Number(hours?.regularHours);
  const workedOvertime = Number(hours?.overtimeHours);

  // Prefer the split the server already computed (it is payable-based: the
  // per-day 8h rule applied to actualHours, summed) so the preview matches
  // /calculate exactly. Payloads without a split derive it from the payable
  // total — never from the gross — so the 8h rule still applies.
  const split = Number.isFinite(workedRegular) && Number.isFinite(workedOvertime)
    ? { regularHours: workedRegular, overtimeHours: workedOvertime, totalHours: workedTotal }
    : splitHours(workedTotal);

  const holidays = Math.max(0, Number(holidayHours) || 0);
  const regularHours = split.regularHours + holidays;
  const overtimeHours = split.overtimeHours;

  const priced = priceHours({ regularHours, overtimeHours }, perHourRate);
  return {
    totalCumulativeHours: round2(split.totalHours + holidays),
    regularHours: round2(regularHours),
    overtimeHours: round2(overtimeHours),
    ...priced
  };
};
