/**
 * Cross-checks the client salary maths against the server's.
 *
 * The two live in different module systems (ESM in client/, CommonJS in
 * server/) so they are duplicated rather than shared. This test imports both
 * and fails if they ever disagree, which is what keeps the number shown in the
 * Salary Management table identical to the number that gets saved and paid.
 *
 * Run with: npm run test:salary   (from client/)
 */
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');
const require = createRequire(path.join(repoRoot, 'server', 'package.json'));

let passed = 0;
let failed = 0;

const check = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    passed += 1;
    console.log(`ok - ${label}`);
  } else {
    failed += 1;
    console.log(`FAIL - ${label}\n       client: ${a}\n       server: ${e}`);
  }
};

const approx = (label, actual, expected, tolerance = 0.01) => {
  const diff = Math.abs(Number(actual) - Number(expected));
  if (Number.isFinite(diff) && diff <= tolerance) {
    passed += 1;
    console.log(`ok - ${label}`);
  } else {
    failed += 1;
    console.log(`FAIL - ${label} (client=${actual}, server=${expected})`);
  }
};

// --- load both implementations ---------------------------------------------
const server = require(path.join(repoRoot, 'server', 'utils', 'salaryHours.js'));
const client = await import(pathToFileURL(path.join(repoRoot, 'client', 'src', 'lib', 'salaryMath.js')).href);

// --- constants --------------------------------------------------------------
check('MAX_REGULAR_HOURS_PER_DAY matches', client.MAX_REGULAR_HOURS_PER_DAY, server.MAX_REGULAR_HOURS_PER_DAY);
check('OVERTIME_MULTIPLIER matches', client.OVERTIME_MULTIPLIER, server.OVERTIME_MULTIPLIER);

// --- splitHours -------------------------------------------------------------
const splitCases = [0, 0.5, 4, 7.99, 8, 8.01, 8.5, 10, 12, 16.25, 24, 48, -3, 'abc', null, undefined, NaN];
for (const value of splitCases) {
  check(`splitHours(${String(value)}) matches`, client.splitHours(value), server.splitHours(value));
}

// --- priceHours -------------------------------------------------------------
const rateCases = [1, 12.5, 25, 100, 0.01];
const splitCasesForPrice = [
  { regularHours: 0, overtimeHours: 0 },
  { regularHours: 8, overtimeHours: 0 },
  { regularHours: 8, overtimeHours: 4 },
  { regularHours: 5.5, overtimeHours: 2.25 },
  { regularHours: 40, overtimeHours: 12.5 }
];
for (const rate of rateCases) {
  for (const split of splitCasesForPrice) {
    check(
      `priceHours(${split.regularHours}h + ${split.overtimeHours}h OT @ ${rate}) matches`,
      client.priceHours(split, rate),
      server.priceHours(split, rate)
    );
  }
}

// --- priceEmployeeRange vs the server's /calculate formula ------------------
// Replicates server/routes/newSalaryManagement.js POST /calculate:
//   gross         = raw worked hours (never rewritten)
//   actual        = gross − idle beyond the daily 1-hour grace
//   regularHours  = split(actual).regular + holidayHours   (split is per-day
//                   on the server; the payload's split already carries it)
//   overtimeHours = split(actual).overtime
//   totalHours    = actual + holidayHours
//   salary        = priceHours(regular, overtime, rate)
const serverPriceRange = (hours, holidayHours, perHourRate, idleMinutes = 0) => {
  const gross = Number(hours?.cumulativeHours) || 0;
  const grace = server.applyIdleGrace(gross, idleMinutes);
  const actual = grace.actualHours;
  const workedRegular = Number(hours?.regularHours);
  const workedOvertime = Number(hours?.overtimeHours);
  const split = Number.isFinite(workedRegular) && Number.isFinite(workedOvertime)
    ? { regularHours: workedRegular, overtimeHours: workedOvertime, totalHours: actual }
    : server.splitHours(actual);

  const holidays = Math.max(0, Number(holidayHours) || 0);
  const regularHours = split.regularHours + holidays;
  const overtimeHours = split.overtimeHours;
  const priced = server.priceHours({ regularHours, overtimeHours }, perHourRate);

  return {
    totalCumulativeHours: Math.round((split.totalHours + holidays) * 100) / 100,
    regularHours: Math.round(regularHours * 100) / 100,
    overtimeHours: Math.round(overtimeHours * 100) / 100,
    ...priced
  };
};

const rangeCases = [
  // [hours, holidayHours, rate]
  [{ cumulativeHours: 0, regularHours: 0, overtimeHours: 0 }, 0, 25],
  [{ cumulativeHours: 40, regularHours: 40, overtimeHours: 0 }, 0, 25],
  [{ cumulativeHours: 52, regularHours: 40, overtimeHours: 12 }, 0, 25],
  [{ cumulativeHours: 40, regularHours: 40, overtimeHours: 0 }, 8, 100],
  [{ cumulativeHours: 52.5, regularHours: 40, overtimeHours: 12.5 }, 16, 75.5],
  // legacy payload carrying only the total — must still apply the 8h rule
  [{ cumulativeHours: 52 }, 0, 25],
  [{ cumulativeHours: 52 }, 8, 25],
  [{}, 8, 30]
];

for (const [hours, holidayHours, rate] of rangeCases) {
  const label = `range hours=${JSON.stringify(hours)} holidays=${holidayHours} @ ${rate}`;
  const c = client.priceEmployeeRange(hours, holidayHours, rate);
  const s = serverPriceRange(hours, holidayHours, rate);
  check(`${label} -> total`, c.totalCumulativeHours, s.totalCumulativeHours);
  check(`${label} -> regular`, c.regularHours, s.regularHours);
  check(`${label} -> overtime`, c.overtimeHours, s.overtimeHours);
  approx(`${label} -> salary`, c.totalEarnings, s.totalEarnings);
  approx(`${label} -> regular earnings`, c.regularEarnings, s.regularEarnings);
  approx(`${label} -> overtime earnings`, c.overtimeEarnings, s.overtimeEarnings);
}

// --- behaviour guard: overtime really is premium ----------------------------
const ot = client.priceEmployeeRange({ cumulativeHours: 10, regularHours: 8, overtimeHours: 2 }, 0, 100);
check('10h = 8 regular + 2 OT @100/hr pays 1100 (8*100 + 2*150)', ot.totalEarnings, 1100);
check('the OT portion alone is 300 (2 * 150)', ot.overtimeEarnings, 300);
check('the regular portion alone is 800 (8 * 100)', ot.regularEarnings, 800);
check('overtime rate is 1.5x', ot.overtimeRate, 150);

const flat = client.priceEmployeeRange({ cumulativeHours: 10, regularHours: 10, overtimeHours: 0 }, 0, 100);
check('10h flat at 100/hr pays 1000 (no OT split)', flat.totalEarnings, 1000);

// Holidays are regular time, never overtime.
const withHoliday = client.priceEmployeeRange({ cumulativeHours: 8, regularHours: 8, overtimeHours: 0 }, 8, 100);
check('8h worked + 8h holiday pays 1600', withHoliday.totalEarnings, 1600);
check('holiday hours land in regular, not OT', withHoliday.regularHours, 16);

// Client preview must not blow up on a blank rate (the server rejects it).
const blankRate = client.priceEmployeeRange({ cumulativeHours: 40, regularHours: 40, overtimeHours: 0 }, 0, 0);
check('blank rate previews as 0 instead of throwing', blankRate.totalEarnings, 0);

// --- idle grace: the first idle hour of a day is free -----------------------
check('IDLE_GRACE_MINUTES matches', client.IDLE_GRACE_MINUTES, server.IDLE_GRACE_MINUTES);

const idleCases = [
  // [workedHours, idleMinutes]
  [0, 0], [8, 0], [8, 30], [8, 59.9], [8, 60], [8, 61], [8, 90],
  [8, 120], [8, 480], [4, 300], [0, 90], [-5, 90], [8, -30],
  ['abc', null], [null, undefined], [NaN, NaN]
];
for (const [worked, idle] of idleCases) {
  check(
    `applyIdleGrace(${String(worked)}h, ${String(idle)}min) matches`,
    client.applyIdleGrace(worked, idle),
    server.applyIdleGrace(worked, idle)
  );
}

// Behaviour guards — the rule the salary and the report must both obey:
check('30 min idle costs nothing', server.applyIdleGrace(8, 30).idleDeductionHours, 0);
check('exactly 60 min idle costs nothing', server.applyIdleGrace(8, 60).idleDeductionHours, 0);
check('90 min idle deducts only the 30 min excess', server.applyIdleGrace(8, 90).idleDeductionHours, 0.5);
check('90 min idle leaves 7.5 payable hours', server.applyIdleGrace(8, 90).actualHours, 7.5);
check('idle longer than the day never goes below 0', server.applyIdleGrace(4, 300).actualHours, 0);
check('missing monitoring data deducts nothing', server.applyIdleGrace(8, undefined).idleDeductionHours, 0);
check('grace minutes are always 60', server.applyIdleGrace(8, 90).graceMinutes, 60);

// --- applyIdleToDays: raw hours untouched, payable tracked separately -------
const dayList = [
  { date: '2026-12-01', hours: 8, idleMinutes: 20 },
  { date: '2026-12-02', hours: 9, idleMinutes: 95 },
  { date: '2026-12-03', hours: 6, idleMinutes: undefined },
  { date: '2026-12-04', hours: 7.5, idleMinutes: 240 }
];
check(
  'applyIdleToDays matches across the whole list',
  client.applyIdleToDays(dayList),
  server.applyIdleToDays(dayList)
);
const applied = server.applyIdleToDays(dayList);
check('raw day hours are never rewritten', applied.map((d) => d.hours), [8, 9, 6, 7.5]);
check(
  'payable per day = worked − idle excess',
  applied.map((d) => d.actualHours),
  [8, 8.42, 6, 4.5]
);
check(
  'cumulativeActualHours runs across days',
  applied.map((d) => d.cumulativeActualHours),
  [8, 16.42, 22.42, 26.92]
);
check('total deduction equals the sum of the day deductions', applied.reduce((s, d) => s + d.idleDeductionHours, 0), 3.58);

// --- priceEmployeeRange prices the PAYABLE hours, not the gross -------------
const idlePriced = client.priceEmployeeRange(
  { cumulativeHours: 40, actualHours: 38, regularHours: 38, overtimeHours: 0 },
  0,
  100
);
const idlePricedServer = serverPriceRange(
  { cumulativeHours: 40, actualHours: 38, regularHours: 38, overtimeHours: 0 },
  0,
  100,
  180 // 3h idle → 2h beyond the free hour → 38h payable
);
check('payable pricing -> salary matches the server', idlePriced.totalEarnings, idlePricedServer.totalEarnings);
check('38 payable hours at 100/hr pays 3800, not 4000', idlePriced.totalEarnings, 3800);

const idleOt = client.priceEmployeeRange(
  { cumulativeHours: 46, actualHours: 44, regularHours: 40, overtimeHours: 4 },
  0,
  100
);
check('payable OT split priced at 1.5x', idleOt.totalEarnings, 4600);
check('payable total hours exclude the idle deduction', idleOt.totalCumulativeHours, 44);

// --- presentSalaryRecord: the one presentation every salary surface reads ---
// Hours, Calculation, Confirm, History and their exports all receive records
// through it, so a row can never show different figures in two places.
const stored = server.presentSalaryRecord({
  workingHours: 38,
  grossWorkingHours: 40,
  idleDeductionHours: 2,
  holidayHours: 8,
  totalCumulativeHours: 46,
  regularHours: 40,
  overtimeHours: 6,
  perHourRate: 100,
  overtimeRate: 150,
  regularEarnings: 4000,
  overtimeEarnings: 900,
  calculatedSalary: 4900
});
check('presented payable hours', stored.workingHours, 38);
check('presented actual-hours alias', stored.actualWorkingHours, 38);
check('presented gross hours', stored.grossWorkingHours, 40);
check('presented idle deduction', stored.idleDeductionHours, 2);
check('presented regular hours', stored.regularHours, 40);
check('presented overtime hours', stored.overtimeHours, 6);
check('presented regular earnings', stored.regularEarnings, 4000);
check('presented overtime earnings', stored.overtimeEarnings, 900);
check('presented overtime rate', stored.overtimeRate, 150);
check('regular + OT = total hours', stored.regularHours + stored.overtimeHours, stored.totalCumulativeHours);
check(
  'presenting twice changes nothing (no drift between reads)',
  server.presentSalaryRecord(stored),
  stored
);

// A row saved before the split existed: "Regular 000" next to a real salary.
const legacy = server.presentSalaryRecord({
  workingHours: 0,
  holidayHours: 8,
  totalCumulativeHours: 48,
  regularHours: 0,
  overtimeHours: 0,
  perHourRate: 100,
  calculatedSalary: 4800
});
check('legacy row recovers payable hours', legacy.workingHours, 40);
check('legacy row recovers regular hours (incl. holidays)', legacy.regularHours, 48);
check('legacy row keeps overtime at 0', legacy.overtimeHours, 0);
check('legacy row recovers regular earnings', legacy.regularEarnings, 4800);
check('legacy row overtime rate is 1.5x', legacy.overtimeRate, 150);
check(
  'legacy split re-prices to exactly the stored salary',
  Math.round((legacy.regularHours * 100 + legacy.overtimeHours * 150) * 100) / 100,
  4800
);

// A legacy row that really did work overtime.
const legacyOt = server.presentSalaryRecord({
  workingHours: 44,
  holidayHours: 0,
  totalCumulativeHours: 44,
  regularHours: 0,
  overtimeHours: 0,
  perHourRate: 100,
  calculatedSalary: 5200
});
check('legacy OT row recovers 16 OT hours', legacyOt.overtimeHours, 16);
check('legacy OT row recovers 28 regular hours', legacyOt.regularHours, 28);
check(
  'legacy OT row re-prices to exactly the stored salary',
  Math.round((legacyOt.regularHours * 100 + legacyOt.overtimeHours * 150) * 100) / 100,
  5200
);

// Holidays only — nothing worked, so overtime is impossible.
const holidayOnly = server.presentSalaryRecord({
  workingHours: 0,
  holidayHours: 8,
  totalCumulativeHours: 8,
  regularHours: 0,
  overtimeHours: 0,
  perHourRate: 100,
  calculatedSalary: 800
});
check('holiday-only row prices holidays as regular', holidayOnly.regularHours, 8);
check('holiday-only row has no overtime', holidayOnly.overtimeHours, 0);

// A row with nothing stored must present as zeroes, never NaN.
const empty = server.presentSalaryRecord({
  workingHours: 0,
  holidayHours: 0,
  totalCumulativeHours: 0,
  regularHours: 0,
  overtimeHours: 0,
  perHourRate: 0,
  calculatedSalary: 0
});
check('empty row presents payable hours', empty.workingHours, 0);
check('empty row presents regular hours', empty.regularHours, 0);
check('empty row presents overtime hours', empty.overtimeHours, 0);
check('empty row presents idle deduction', empty.idleDeductionHours, 0);
check('presenting null is safe', server.presentSalaryRecord(null), null);

// Presentation never mutates the record it was handed.
const source = { workingHours: 0, totalCumulativeHours: 48, holidayHours: 8, perHourRate: 100, calculatedSalary: 4800 };
server.presentSalaryRecord(source);
check('the source record is never mutated', source.workingHours, 0);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
