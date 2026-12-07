/**
 * One-off backfill: captures stored while ScreenCapture used the strict
 * "excised" schema lost every undeclared field — including
 * metadata.trinetra_mode, which GET /api/trinetra/screenshots?type=periodic
 * filters on. Ingest still returned stored:true, so the admin gallery showed
 * "No snapshots" for captures that exist.
 *
 * Only TRINETRA periodic files are backfilled. They are identified by the
 * ingest's filename pattern (`trinetra_<epoch>_<hex>.jpg` — see
 * routes/trinetra.js), so violation evidence (`violation_*.jpg`) and legacy
 * captures (`screen_*.jpg`) are never touched and never enter the periodic
 * retention scope.
 *
 * Usage: node scripts/backfillTrinetraMetadata.js [--dry-run]
 */

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const mongoose = require('mongoose');
const ScreenCapture = require('../models/ScreenCapture');

const DRY_RUN = process.argv.includes('--dry-run');

(async () => {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('MONGODB_URI is not set');
    process.exit(1);
  }
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });

  const filter = {
    $or: [
      { metadata: { $exists: false } },
      { 'metadata.trinetra_mode': { $exists: false } }
    ],
    file_path: { $regex: 'trinetra_[0-9]+_[0-9a-f]+\\.jpg$', $options: 'i' }
  };

  const total = await ScreenCapture.countDocuments(filter);
  console.log(`TRINETRA periodic captures missing metadata.trinetra_mode: ${total}`);
  if (total === 0) {
    await mongoose.disconnect();
    process.exit(0);
  }

  if (DRY_RUN) {
    const sample = await ScreenCapture.find(filter).select('file_path timestamp').limit(5).lean();
    sample.forEach((s) => console.log('  would backfill:', s.file_path));
    await mongoose.disconnect();
    process.exit(0);
  }

  const res = await ScreenCapture.updateMany(filter, {
    $set: {
      'metadata.trinetra_mode': 'periodic',
      'metadata.backfilled_from_strict_schema': true
    }
  });
  console.log(`Backfilled ${res.modifiedCount} capture(s).`);
  await mongoose.disconnect();
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
