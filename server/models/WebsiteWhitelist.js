/**
 * WebsiteWhitelist.js
 *
 * Application / website whitelist that drives the monitoring screenshot policy.
 *
 * History: the URL & browser-history half of this collection was DEPRECATED &
 * EXCISED under Niyantran Employee Monitoring V2 Privacy Boundaries — browsing
 * history is still not tracked (see the static `isWhitelisted` below, which
 * deliberately reports "allowed" for every URL).
 *
 * What remains live — and is extended here — is the *application* side:
 * "this foreground application must never be screenshotted". Entries carry a
 * screenshot policy and a priority rank so an administrator can order them:
 * priority 1 is evaluated first and wins when several entries match the same
 * window (web tab or desktop app).
 *
 * Enforced by:
 *   - server/utils/screenshotPolicy.js        (ranked match + cache + defaults)
 *   - server/routes/trinetra.js               (agent upload hard-stop)
 *   - GET /api/trinetra/agent/config          (patterns handed to the desktop agent)
 * Administered through /api/monitoring/whitelist (WhitelistManager UI).
 */

const mongoose = require('mongoose');

const SCREENSHOT_POLICIES = Object.freeze(['never', 'auto', 'always']);

const websiteWhitelistSchema = new mongoose.Schema({
  // Website/domain hint. Optional: an entry may be application-only.
  domain: {
    type: String,
    trim: true,
    lowercase: true,
    default: ''
  },
  // Foreground application name as reported by the agent ("WhatsApp",
  // "Google Photos", "Gmail"). Matched case-insensitively as a substring of
  // "<activeApp> <windowTitle>", so it covers both the desktop app and the
  // browser tab of the same service.
  application_name: {
    type: String,
    trim: true,
    default: ''
  },
  // Executable name ("WhatsApp.exe", "GoogleDriveFS.exe"). The extension is
  // ignored during matching.
  application_executable: {
    type: String,
    trim: true,
    default: ''
  },
  category: {
    type: String,
    default: 'general'
  },
  description: {
    type: String,
    default: ''
  },
  trust_level: {
    type: String,
    enum: ['high', 'medium', 'low'],
    default: 'medium'
  },
  // 'never'  -> window is never captured (web or desktop)
  // 'auto'   -> default behaviour (AI/heuristic decides)
  // 'always' -> window is always eligible for capture
  screenshot_policy: {
    type: String,
    enum: SCREENSHOT_POLICIES,
    default: 'auto'
  },
  // Rank used when several entries match one window: lowest number wins.
  priority: {
    type: Number,
    default: 100,
    min: 1
  },
  is_active: {
    type: Boolean,
    default: true
  },
  approval_status: {
    type: String,
    enum: ['pending', 'approved', 'rejected'],
    default: 'approved'
  },
  intelligent_monitoring: {
    enabled: { type: Boolean, default: true },
    screenshotOnViolation: { type: Boolean, default: false },
    maxScreenshotsPerSession: { type: Number, default: 0 },
    aiAnalysisEnabled: { type: Boolean, default: false }
  },
  time_restrictions: {
    allowedHours: {
      start: { type: String, default: '' },
      end: { type: String, default: '' }
    },
    allowedDays: { type: [String], default: [] },
    timezone: { type: String, default: 'UTC' }
  },
  usage_limits: {
    maxDailyMinutes: { type: Number, default: null },
    maxSessionMinutes: { type: Number, default: null },
    warningThresholdMinutes: { type: Number, default: null }
  },
  usage_stats: {
    total_visits: { type: Number, default: 0 },
    last_accessed: { type: Date, default: null }
  },
  added_by: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  approved_by: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  }
}, {
  timestamps: true,
  collection: 'website_whitelists'
});

// The list is read in priority order for every capture decision.
websiteWhitelistSchema.index({ priority: 1 });
websiteWhitelistSchema.index({ screenshot_policy: 1, is_active: 1 });

/**
 * URL / browser-history check — permanently retired under V2 privacy
 * boundaries. Kept as a read-safe stub so legacy callers keep working and so
 * no code path can reintroduce browsing tracking.
 */
websiteWhitelistSchema.statics.isWhitelisted = async function() {
  // Under V2 privacy boundaries, browsing history and URLs are not monitored.
  return {
    allowed: true,
    reason: 'URL and browser history monitoring permanently eradicated under V2 privacy boundaries'
  };
};

websiteWhitelistSchema.statics.SCREENSHOT_POLICIES = SCREENSHOT_POLICIES;

module.exports = mongoose.models.WebsiteWhitelist || mongoose.model('WebsiteWhitelist', websiteWhitelistSchema);
