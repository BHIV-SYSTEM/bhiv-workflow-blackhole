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
//   regularHours  = workedRegular + holidayHours
//   overtimeHours = workedOvertime
//   totalHours    = workedTotal + holidayHours
//   salary        = priceHours(regular, overtime, rate)
const serverPriceRange = (hours, holidayHours, perHourRate) => {
  const workedTotal = Number(hours?.cumulativeHours) || 0;
  const workedRegular = Number(hours?.regularHours);
  const workedOvertime = Number(hours?.overtimeHours);
  const split = Number.isFinite(workedRegular) && Number.isFinite(workedOvertime)
    ? { regularHours: workedRegular, overtimeHours: workedOvertime, totalHours: workedTotal }
    : server.splitHours(workedTotal);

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

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
