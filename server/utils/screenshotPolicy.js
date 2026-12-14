/**
 * screenshotPolicy.js
 *
 * Ranked "never capture this application" policy for Niyantran screenshots.
 *
 * Administrators rank entries in the whitelist (priority 1 = highest). When a
 * screenshot arrives from the desktop agent, the foreground window
 * (`activeApp` + `windowTitle`) is matched against every active entry whose
 * screenshot_policy is 'never', in priority order — the first match wins, so
 * the highest-ranked entry always decides.
 *
 * Matching is a plain case-insensitive substring test (never a regex built
 * from user input), and each entry contributes several needles:
 *   - application name        "WhatsApp"      -> web tab + desktop app
 *   - executable (extension stripped) "whatsapp"
 *   - domain                  "web.whatsapp.com"
 * so a single row covers both the web version and the desktop application.
 *
 * Used by:
 *   - server/routes/trinetra.js  (upload hard-stop + patterns for the agent)
 *   - server/routes/monitoring.js (CRUD invalidates the cache)
 */

const WebsiteWhitelist = require('../models/WebsiteWhitelist');

/** How long the ranked rules stay cached (writes invalidate immediately). */
const CACHE_TTL_MS = 30 * 1000;
/** Needles shorter than this would match unrelated windows. */
const MIN_NEEDLE_LENGTH = 3;
const DEFAULT_PRIORITY = 1000;

let cache = { loadedAt: 0, rules: [] };
let defaultsEnsured = false;

/**
 * Protected defaults — applied automatically on startup and on the first
 * whitelist read of a fresh deployment. They are inserted with $setOnInsert,
 * so anything an administrator later changes (or deletes) is never overwritten
 * while the process runs.
 */
const DEFAULT_SCREENSHOT_EXCLUSIONS = Object.freeze([
  {
    application_name: 'WhatsApp',
    application_executable: 'WhatsApp.exe',
    domain: 'web.whatsapp.com',
    category: 'communication',
    trust_level: 'low',
    priority: 1,
    description: 'Personal messenger — never captured, web version or desktop app.'
  },
  {
    application_name: 'Gmail',
    application_executable: 'Gmail.exe',
    domain: 'mail.google.com',
    category: 'communication',
    trust_level: 'low',
    priority: 2,
    description: 'Personal mail — never captured, web version or desktop app.'
  },
  {
    application_name: 'Google Photos',
    application_executable: 'Google Photos.exe',
    domain: 'photos.google.com',
    category: 'other',
    trust_level: 'low',
    priority: 3,
    description: 'Personal photo library — never captured, web version or desktop app.'
  },
  {
    application_name: 'Google Drive',
    application_executable: 'GoogleDriveFS.exe',
    domain: 'drive.google.com',
    category: 'cloud_services',
    trust_level: 'low',
    priority: 4,
    description: 'Personal cloud storage — never captured, web version or desktop app.'
  }
]);

/** Lowercase, deduped match needles for one whitelist entry. */
function buildNeedles(entry) {
  const needles = [];
  const push = (value) => {
    const needle = String(value || '').trim().toLowerCase();
    if (needle.length >= MIN_NEEDLE_LENGTH && !needles.includes(needle)) {
      needles.push(needle);
    }
  };

  push(entry && entry.application_name);

  const executable = String((entry && entry.application_executable) || '').trim().toLowerCase();
  push(executable);
  // "WhatsApp.exe" / "GoogleDriveFS.app" also match on the bare name.
  push(executable.replace(/\.(exe|app|bat|cmd|lnk)$/i, ''));

  const domain = String((entry && entry.domain) || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/+$/, '');
  push(domain);
  // "https://web.whatsapp.com/inbox" also matches on the bare host.
  push(domain.split('/')[0]);

  return needles;
}

/**
 * Pure ranked match: returns the first (highest priority) rule whose needles
 * appear in the window, or null. `rules` must already be sorted by priority.
 */
function matchScreenshotRule(rules, activeApp, windowTitle) {
  if (!Array.isArray(rules) || rules.length === 0) return null;
  const haystack = `${String(activeApp || '')} ${String(windowTitle || '')}`.toLowerCase();
  for (const rule of rules) {
    if (rule.needles.some((needle) => haystack.includes(needle))) {
      return rule;
    }
  }
  return null;
}

/** Ranked, cached list of active 'never capture' rules (lowest priority first). */
async function loadScreenshotExclusionRules({ force = false } = {}) {
  const now = Date.now();
  if (!force && cache.loadedAt && now - cache.loadedAt < CACHE_TTL_MS) {
    return cache.rules;
  }

  try {
    const docs = await WebsiteWhitelist.find({
      screenshot_policy: 'never',
      is_active: true,
      approval_status: 'approved'
    })
      .select('application_name application_executable domain priority screenshot_policy')
      .lean();

    const rules = docs
      .map((doc) => ({
        id: String(doc._id),
        label: doc.application_name || doc.application_executable || doc.domain || 'entry',
        priority: Number.isFinite(Number(doc.priority)) ? Number(doc.priority) : DEFAULT_PRIORITY,
        needles: buildNeedles(doc)
      }))
      .filter((rule) => rule.needles.length > 0)
      .sort((a, b) => a.priority - b.priority);

    cache = { loadedAt: now, rules };
    return rules;
  } catch (error) {
    console.error('[screenshotPolicy] failed to load exclusion rules:', error.message);
    // Fail closed: with no readable rule list we must not assume a window is
    // safe to capture. A stale cache (if any) is still better than none.
    if (cache.rules.length > 0) return cache.rules;
    throw error;
  }
}

/**
 * Decide whether this window may be captured.
 * Returns { blocked, rule?, reason } — `rule` names the winning entry.
 */
async function checkScreenshotPolicy(activeApp, windowTitle) {
  try {
    const rules = await loadScreenshotExclusionRules();
    const rule = matchScreenshotRule(rules, activeApp, windowTitle);
    if (rule) {
      return { blocked: true, rule, reason: 'whitelist_blocked' };
    }
    return { blocked: false, reason: 'not_whitelisted' };
  } catch (error) {
    // Fail closed — better to drop one capture than to store a protected window.
    return { blocked: true, rule: null, reason: 'whitelist_unavailable' };
  }
}

/** Needles the desktop agent should refuse to photograph (merged into its policy). */
async function screenshotExclusionPatterns() {
  try {
    const rules = await loadScreenshotExclusionRules();
    return rules.reduce((patterns, rule) => {
      rule.needles.forEach((needle) => {
        if (!patterns.includes(needle)) patterns.push(needle);
      });
      return patterns;
    }, []);
  } catch (error) {
    console.error('[screenshotPolicy] exclusion patterns unavailable:', error.message);
    return [];
  }
}

/** Drop the cache so the next decision re-reads the whitelist. */
function invalidateScreenshotPolicyCache() {
  cache = { loadedAt: 0, rules: [] };
}

/**
 * Insert the protected defaults once per process. $setOnInsert guarantees an
 * administrator's edits (policy, rank, or outright deletion until restart) are
 * never overwritten. Returns how many entries were created.
 */
async function ensureDefaultScreenshotExclusions() {
  if (defaultsEnsured) return 0;
  let created = 0;

  for (const def of DEFAULT_SCREENSHOT_EXCLUSIONS) {
    const result = await WebsiteWhitelist.updateOne(
      { application_name: def.application_name },
      {
        $setOnInsert: {
          domain: def.domain,
          application_name: def.application_name,
          application_executable: def.application_executable,
          category: def.category,
          description: def.description,
          trust_level: def.trust_level,
          screenshot_policy: 'never',
          priority: def.priority,
          is_active: true,
          approval_status: 'approved'
        }
      },
      { upsert: true }
    );
    if (result && result.upsertedCount) created += result.upsertedCount;
  }

  defaultsEnsured = true;
  invalidateScreenshotPolicyCache();
  return created;
}

module.exports = {
  DEFAULT_SCREENSHOT_EXCLUSIONS,
  buildNeedles,
  matchScreenshotRule,
  loadScreenshotExclusionRules,
  checkScreenshotPolicy,
  screenshotExclusionPatterns,
  invalidateScreenshotPolicyCache,
  ensureDefaultScreenshotExclusions
};
