/**
 * READ-ONLY audit: has the synthetic seed script ever written into this
 * database?
 *
 * `seed-attendance-data.js` fabricates 30 days of attendance for 10 users and
 * is recognisable by its hard-coded signature:
 *   - startDayLocation.address = 'Blackhole Infiverse, Goregaon West, Mumbai'
 *   - dailyWage 258 with earnedAmount derived from it
 *   - approvalStatus 'Auto-Approved'
 *   - Aim completionComment 'Delivered on time.' / 'Excellent progress made.'
 *
 * This script only COUNTS and SAMPLES. It never deletes or modifies anything.
 *
 *   node scripts/check-seeded-attendance.js
 */
require('dotenv').config();
const mongoose = require('mongoose');

const SEED_ADDRESS = 'Blackhole Infiverse, Goregaon West, Mumbai';
const SEED_DAILY_WAGE = 258;

const describeRecord = (record) => ({
  id: String(record._id),
  date: record.date ? new Date(record.date).toISOString().slice(0, 10) : null,
  hours: record.totalHoursWorked,
  dailyWage: record.dailyWage,
  approvalStatus: record.approvalStatus,
  address: record.startDayLocation && record.startDayLocation.address,
  workLocationType: record.workLocationType,
  source: record.source
});

async function main() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('❌ MONGODB_URI is not set — refusing to run.');
    process.exit(1);
  }

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
  console.log('✅ Connected (read-only audit)');

  const DailyAttendance = require('../models/DailyAttendance');
  const Aim = require('../models/Aim');
  const attendance = DailyAttendance;
  const aims = Aim;

  const total = await attendance.countDocuments();
  console.log(`\nDailyAttendance records in this database: ${total}`);

  const byAddress = await attendance.countDocuments({
    'startDayLocation.address': SEED_ADDRESS
  });
  const byWage = await attendance.countDocuments({ dailyWage: SEED_DAILY_WAGE });
  const byApproval = await attendance.countDocuments({ approvalStatus: 'Auto-Approved' });
  const bySeedCombo = await attendance.countDocuments({
    'startDayLocation.address': SEED_ADDRESS,
    dailyWage: SEED_DAILY_WAGE
  });

  console.log(`  matching seed address          : ${byAddress}`);
  console.log(`  matching seed dailyWage (258)  : ${byWage}`);
  console.log(`  matching Auto-Approved         : ${byApproval}`);
  console.log(`  matching BOTH seed markers     : ${bySeedCombo}`);

  if (bySeedCombo > 0) {
    const samples = await attendance
      .find({ 'startDayLocation.address': SEED_ADDRESS, dailyWage: SEED_DAILY_WAGE })
      .limit(5)
      .toArray();
    console.log('\n⚠️  Sample synthetic records (NOT deleted — review manually):');
    samples.forEach((record) => console.log('   ', JSON.stringify(describeRecord(record))));
  }

  const seededAims = await aims.countDocuments({
    $or: [
      { completionComment: 'Delivered on time.' },
      { completionComment: 'Excellent progress made.' }
    ]
  });
  console.log(`\nAim records with the seed comment signature: ${seededAims}`);

  // Sanity: does anything in the salary path carry a device/network source?
  const withSource = await attendance.countDocuments({ 'startDayLocation.source': { $exists: true } });
  console.log(`Records carrying a location source label (device/office_network/ip_network): ${withSource}`);

  const dates = await DailyAttendance.aggregate([
    { $group: { _id: null, min: { $min: '$date' }, max: { $max: '$date' } } }
  ]);
  if (dates[0]) {
    console.log(
      `Date range covered: ${new Date(dates[0].min).toISOString().slice(0, 10)} → ${new Date(dates[0].max).toISOString().slice(0, 10)}`
    );
  }

  await mongoose.disconnect();
  console.log('\n✅ Audit complete. Nothing was modified.');
}

main().catch((error) => {
  console.error('❌ Audit failed:', error.message);
  process.exit(1);
});
