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

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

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
 * @param {{cumulativeHours?:number, regularHours?:number, overtimeHours?:number}} hours
 * @param {number} holidayHours
 * @param {number} perHourRate
 */
export const priceEmployeeRange = (hours, holidayHours, perHourRate) => {
  const workedTotal = Number(hours?.cumulativeHours) || 0;
  const workedRegular = Number(hours?.regularHours);
  const workedOvertime = Number(hours?.overtimeHours);

  // Older payloads may only carry the total; derive the split from it so the
  // preview still applies the 8h rule instead of reverting to a flat rate.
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
