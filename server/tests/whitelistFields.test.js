/**
 * Whitelist payload normalization — the camelCase (admin UI) ↔ snake_case
 * (mongoose model) bridge for /api/monitoring/whitelist.
 *
 * A silently dropped field here would look like "the toggle did nothing", so
 * both dialects and the partial-update (PUT) semantics are locked down.
 */

const {
  SCREENSHOT_POLICIES,
  normalizeDomain,
  pickScreenshotPolicy,
  pickPriority,
  whitelistFieldsFromBody
} = require('../utils/whitelistFields');

describe('normalizeDomain', () => {
  it('strips protocol, www and trailing slashes, lowercases', () => {
    expect(normalizeDomain('https://www.Web.Whatsapp.com/')).toBe('web.whatsapp.com');
    expect(normalizeDomain('  Gmail.com  ')).toBe('gmail.com');
    expect(normalizeDomain('drive.google.com/folder/x')).toBe('drive.google.com/folder/x');
  });

  it('tolerates null/undefined', () => {
    expect(normalizeDomain(null)).toBe('');
    expect(normalizeDomain(undefined)).toBe('');
  });
});

describe('pickScreenshotPolicy', () => {
  it('accepts both dialects', () => {
    expect(pickScreenshotPolicy({ screenshot_policy: 'never' })).toBe('never');
    expect(pickScreenshotPolicy({ screenshotPolicy: 'always' })).toBe('always');
  });

  it('falls back to auto for unknown or missing values', () => {
    expect(pickScreenshotPolicy({})).toBe('auto');
    expect(pickScreenshotPolicy({ screenshotPolicy: 'sometimes' })).toBe('auto');
    expect(pickScreenshotPolicy({ screenshot_policy: 42 })).toBe('auto');
  });

  it('only ever yields a policy the schema enumerates', () => {
    ['never', 'auto', 'always', 'bogus', ''].forEach((value) => {
      expect(SCREENSHOT_POLICIES).toContain(pickScreenshotPolicy({ screenshotPolicy: value }));
    });
  });
});

describe('pickPriority', () => {
  it('keeps a valid rank', () => {
    expect(pickPriority({ priority: 1 })).toBe(1);
    expect(pickPriority({ priority: '7' })).toBe(7);
    expect(pickPriority({ priority: 100 })).toBe(100);
  });

  it('clamps into 1..9999', () => {
    expect(pickPriority({ priority: 0.4 })).toBe(1);
    expect(pickPriority({ priority: 99999 })).toBe(9999);
    expect(pickPriority({ priority: 2.6 })).toBe(3);
  });

  it('never turns a cleared/invalid field into rank 1 (the highest rank)', () => {
    expect(pickPriority({ priority: '' })).toBeNull();
    expect(pickPriority({ priority: 0 })).toBeNull();
    expect(pickPriority({ priority: -5 })).toBeNull();
    expect(pickPriority({ priority: NaN })).toBeNull();
    expect(pickPriority({})).toBeNull();
  });
});

describe('whitelistFieldsFromBody — POST (full)', () => {
  it('maps the camelCase admin payload onto the snake_case schema', () => {
    const fields = whitelistFieldsFromBody({
      domain: 'https://www.web.whatsapp.com/',
      applicationName: 'WhatsApp',
      applicationExecutable: 'WhatsApp.exe',
      category: 'communication',
      description: 'Personal messenger',
      trustLevel: 'low',
      screenshotPolicy: 'never',
      priority: 1,
      intelligentMonitoring: { enabled: true, aiAnalysisEnabled: false }
    });

    expect(fields).toMatchObject({
      domain: 'web.whatsapp.com',
      application_name: 'WhatsApp',
      application_executable: 'WhatsApp.exe',
      category: 'communication',
      description: 'Personal messenger',
      trust_level: 'low',
      screenshot_policy: 'never',
      priority: 1,
      is_active: true
    });
    expect(fields.intelligent_monitoring.aiAnalysisEnabled).toBe(false);
  });

  it('accepts the snake_case dialect too', () => {
    const fields = whitelistFieldsFromBody({
      domain: 'mail.google.com',
      application_name: 'Gmail',
      screenshot_policy: 'never',
      priority: 2,
      trust_level: 'low'
    });

    expect(fields.application_name).toBe('Gmail');
    expect(fields.screenshot_policy).toBe('never');
    expect(fields.priority).toBe(2);
    expect(fields.trust_level).toBe('low');
  });

  it('applies safe defaults for a minimal payload', () => {
    const fields = whitelistFieldsFromBody({ applicationName: 'Google Photos' });

    expect(fields).toMatchObject({
      domain: '',
      application_name: 'Google Photos',
      screenshot_policy: 'auto',
      trust_level: 'medium',
      category: 'general',
      is_active: true
    });
    expect(fields.priority).toBeUndefined();
  });

  it('rejects an unknown policy by coercing to auto', () => {
    expect(whitelistFieldsFromBody({ applicationName: 'x', screenshotPolicy: 'nope' }).screenshot_policy)
      .toBe('auto');
  });
});

describe('whitelistFieldsFromBody — PUT (partial)', () => {
  it('only produces keys actually present on the body', () => {
    const fields = whitelistFieldsFromBody({ screenshotPolicy: 'never' }, { partial: true });

    expect(fields).toEqual({ screenshot_policy: 'never' });
    expect(fields).not.toHaveProperty('domain');
    expect(fields).not.toHaveProperty('application_name');
    expect(fields).not.toHaveProperty('priority');
  });

  it('leaves priority untouched when the field is absent or cleared', () => {
    expect(whitelistFieldsFromBody({ description: 'x' }, { partial: true })).not.toHaveProperty('priority');
    expect(whitelistFieldsFromBody({ priority: '' }, { partial: true })).not.toHaveProperty('priority');
    expect(whitelistFieldsFromBody({ priority: 3 }, { partial: true })).toEqual({ priority: 3 });
  });

  it('normalizes a domain even on partial update', () => {
    expect(whitelistFieldsFromBody({ domain: 'HTTPS://WWW.Drive.google.com/' }, { partial: true }))
      .toEqual({ domain: 'drive.google.com' });
  });

  it('round-trips a camelCase payload through full then partial', () => {
    const full = whitelistFieldsFromBody({
      applicationName: 'Google Drive',
      screenshotPolicy: 'never',
      priority: 4
    });
    const partial = whitelistFieldsFromBody({ screenshotPolicy: 'auto' }, { partial: true });

    expect(full.screenshot_policy).toBe('never');
    expect(full.priority).toBe(4);
    expect(partial).toEqual({ screenshot_policy: 'auto' });
  });
});
