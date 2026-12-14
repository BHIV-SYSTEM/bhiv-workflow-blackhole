/**
 * whitelistFields.js
 *
 * Normalizes an admin payload into the WebsiteWhitelist schema fields.
 *
 * The admin UI (WhitelistManager.jsx) speaks camelCase — `applicationName`,
 * `trustLevel`, `screenshotPolicy`, `intelligentMonitoring` — while the model
 * and the enforcement queries speak snake_case — `application_name`,
 * `trust_level`, `screenshot_policy`. This module accepts either dialect so
 * neither side can silently drop a field.
 *
 * Used by POST/PUT /api/monitoring/whitelist (server/routes/monitoring.js).
 */

const SCREENSHOT_POLICIES = Object.freeze(['never', 'auto', 'always']);
const TRUST_LEVELS = Object.freeze(['high', 'medium', 'low']);

const normalizeDomain = (value) =>
  String(value || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/+$/, '');

const pickScreenshotPolicy = (body = {}) => {
  const raw = body.screenshot_policy || body.screenshotPolicy || 'auto';
  return SCREENSHOT_POLICIES.includes(raw) ? raw : 'auto';
};

const pickPriority = (body = {}) => {
  const raw = Number(body.priority);
  // An empty/cleared input arrives as 0 or NaN — never treat that as "rank 1"
  // (highest); fall back to the schema default instead.
  if (!Number.isFinite(raw) || raw <= 0) return null;
  return Math.min(9999, Math.max(1, Math.round(raw)));
};

const asBool = (value, fallback) => (typeof value === 'boolean' ? value : fallback);

const asNumberOrNull = (value) =>
  value === '' || value === null || value === undefined ? null : Number(value) || null;

/**
 * Build the fields to write for one whitelist entry.
 *
 * @param {object} body  raw request body (either dialect)
 * @param {{partial?: boolean}} options
 *   partial=true  -> only keys actually present on `body` are produced
 *                    (PUT semantics: untouched fields keep their value)
 *   partial=false -> a complete field set with defaults (POST semantics)
 * @returns {object} mongoose-ready fields
 */
function whitelistFieldsFromBody(body = {}, { partial = false } = {}) {
  const has = (...keys) => keys.some((key) => Object.prototype.hasOwnProperty.call(body, key));
  const fields = {};

  if (!partial || has('domain')) fields.domain = normalizeDomain(body.domain);

  if (!partial || has('application_name', 'applicationName')) {
    fields.application_name = String(body.application_name || body.applicationName || '').trim();
  }
  if (!partial || has('application_executable', 'applicationExecutable')) {
    fields.application_executable = String(body.application_executable || body.applicationExecutable || '').trim();
  }
  if (!partial || has('category')) fields.category = String(body.category || 'general').trim();
  if (!partial || has('description')) fields.description = String(body.description || '').trim();

  if (!partial || has('trust_level', 'trustLevel')) {
    const trust = body.trust_level || body.trustLevel;
    fields.trust_level = TRUST_LEVELS.includes(trust) ? trust : 'medium';
  }

  if (!partial || has('screenshot_policy', 'screenshotPolicy')) {
    fields.screenshot_policy = pickScreenshotPolicy(body);
  }
  if (has('priority')) {
    const priority = pickPriority(body);
    if (priority !== null) fields.priority = priority;
  }

  if (!partial || has('is_active', 'isActive')) {
    fields.is_active = asBool(body.is_active !== undefined ? body.is_active : body.isActive, true);
  }

  if (!partial || has('intelligent_monitoring', 'intelligentMonitoring')) {
    const source = body.intelligent_monitoring || body.intelligentMonitoring || {};
    fields.intelligent_monitoring = {
      enabled: asBool(source.enabled, true),
      screenshotOnViolation: asBool(source.screenshotOnViolation, false),
      maxScreenshotsPerSession: Number(source.maxScreenshotsPerSession) || 0,
      aiAnalysisEnabled: asBool(source.aiAnalysisEnabled, false)
    };
  }

  if (!partial || has('time_restrictions', 'timeRestrictions')) {
    const source = body.time_restrictions || body.timeRestrictions || {};
    fields.time_restrictions = {
      allowedHours: {
        start: (source.allowedHours && source.allowedHours.start) || '',
        end: (source.allowedHours && source.allowedHours.end) || ''
      },
      allowedDays: Array.isArray(source.allowedDays) ? source.allowedDays : [],
      timezone: source.timezone || 'UTC'
    };
  }

  if (!partial || has('usage_limits', 'usageLimits')) {
    const source = body.usage_limits || body.usageLimits || {};
    fields.usage_limits = {
      maxDailyMinutes: asNumberOrNull(source.maxDailyMinutes),
      maxSessionMinutes: asNumberOrNull(source.maxSessionMinutes),
      warningThresholdMinutes: asNumberOrNull(source.warningThresholdMinutes)
    };
  }

  return fields;
}

module.exports = {
  SCREENSHOT_POLICIES,
  TRUST_LEVELS,
  normalizeDomain,
  pickScreenshotPolicy,
  pickPriority,
  asBool,
  asNumberOrNull,
  whitelistFieldsFromBody
};
