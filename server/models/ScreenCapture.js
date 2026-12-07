/**
 * ScreenCapture.js
 * Screenshot records for TRINETRA periodic/violation captures
 * (routes/trinetra.js) plus the legacy monitoring capture services.
 *
 * Several writers persist fields beyond the core columns below
 * (metadata.trinetra_mode, active_application, capture_trigger, OCR and
 * Cloudinary enrichment, …). The schema must not strip them: strict mode
 * previously removed every undeclared path on save, so ingest reported
 * stored:true while metadata.trinetra_mode — the gallery's `type=periodic`
 * filter — never made it to the database and the admin panel showed nothing.
 */

const mongoose = require('mongoose');

const screenCaptureSchema = new mongoose.Schema({
  employee: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true
  },
  timestamp: {
    type: Date,
    default: Date.now
  },
  file_path: {
    type: String,
    default: ''
  },
  file_size: {
    type: Number,
    default: 0
  },
  file_hash: {
    type: String,
    default: ''
  },
  is_flagged: {
    type: Boolean,
    default: false
  }
}, {
  timestamps: true,
  collection: 'screen_captures',
  // Persist every path the writers set (TRINETRA ingest metadata, OCR
  // enrichment $sets, Cloudinary migration, intelligent-capture flags).
  strict: false
});

screenCaptureSchema.index({ employee: 1, timestamp: -1 });

module.exports = mongoose.model('ScreenCapture', screenCaptureSchema);
