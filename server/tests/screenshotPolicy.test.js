/**
 * Screenshot exclusion policy — ranked "never capture this application" rules.
 *
 * Covers the pure matching engine (buildNeedles / matchScreenshotRule) and the
 * protected defaults that must exist for WhatsApp, Gmail, Google Photos and
 * Google Drive, in both their web and desktop forms.
 */

const {
  DEFAULT_SCREENSHOT_EXCLUSIONS,
  buildNeedles,
  matchScreenshotRule
} = require('../utils/screenshotPolicy');

/** Rules built from the seeded defaults, exactly as the runtime does. */
function defaultRules() {
  return DEFAULT_SCREENSHOT_EXCLUSIONS.map((entry) => ({
    id: entry.application_name,
    label: entry.application_name,
    priority: entry.priority,
    needles: buildNeedles(entry)
  })).sort((a, b) => a.priority - b.priority);
}

describe('protected default exclusions', () => {
  it('covers WhatsApp, Gmail, Google Photos and Google Drive', () => {
    const names = DEFAULT_SCREENSHOT_EXCLUSIONS.map((e) => e.application_name);
    expect(names).toEqual(
      expect.arrayContaining(['WhatsApp', 'Gmail', 'Google Photos', 'Google Drive'])
    );
    expect(DEFAULT_SCREENSHOT_EXCLUSIONS).toHaveLength(4);
  });

  it('every default is a never-capture entry with a unique ascending priority', () => {
    const priorities = DEFAULT_SCREENSHOT_EXCLUSIONS.map((e) => e.priority);
    expect(new Set(priorities).size).toBe(priorities.length);
    expect([...priorities].sort((a, b) => a - b)).toEqual(priorities);
    priorities.forEach((p) => expect(p).toBeGreaterThanOrEqual(1));
  });

  it('carries both a web domain and a desktop executable for each family', () => {
    DEFAULT_SCREENSHOT_EXCLUSIONS.forEach((entry) => {
      expect(entry.domain).toBeTruthy();
      expect(entry.application_executable).toBeTruthy();
      expect(entry.application_name).toBeTruthy();
    });
  });
});

describe('buildNeedles', () => {
  it('lowercases and dedupes name, executable (with and without extension) and domain', () => {
    const needles = buildNeedles({
      application_name: 'WhatsApp',
      application_executable: 'WhatsApp.exe',
      domain: 'https://www.web.whatsapp.com/'
    });

    expect(needles).toEqual(
      expect.arrayContaining(['whatsapp', 'whatsapp.exe', 'web.whatsapp.com'])
    );
    expect(new Set(needles).size).toBe(needles.length);
    expect(needles.every((n) => n === n.toLowerCase())).toBe(true);
  });

  it('drops needles too short to be meaningful and tolerates missing fields', () => {
    expect(buildNeedles({ application_name: 'ab', domain: '' })).toEqual([]);
    expect(buildNeedles(null)).toEqual([]);
    expect(buildNeedles({})).toEqual([]);
  });
});

describe('matchScreenshotRule', () => {
  const rules = defaultRules();

  it('blocks each protected family in its desktop form', () => {
    expect(matchScreenshotRule(rules, 'WhatsApp', '')).not.toBeNull();
    expect(matchScreenshotRule(rules, 'Gmail', '')).not.toBeNull();
    expect(matchScreenshotRule(rules, 'Google Photos', '')).not.toBeNull();
    expect(matchScreenshotRule(rules, 'Google Drive', '')).not.toBeNull();
    expect(matchScreenshotRule(rules, 'GoogleDriveFS.exe', 'My Drive - Google Drive')).not.toBeNull();
  });

  it('blocks each protected family in its browser-tab form', () => {
    expect(matchScreenshotRule(rules, 'chrome', 'WhatsApp - Google Chrome')).not.toBeNull();
    expect(matchScreenshotRule(rules, 'chrome', 'Inbox (2) - Gmail - Google Chrome')).not.toBeNull();
    expect(matchScreenshotRule(rules, 'chrome', 'Google Photos - Google Chrome')).not.toBeNull();
    expect(matchScreenshotRule(rules, 'chrome', 'My Drive - Google Drive - Google Chrome')).not.toBeNull();
    expect(matchScreenshotRule(rules, 'msedge', 'mail.google.com/mail/u/0/#inbox')).not.toBeNull();
  });

  it('does not block ordinary work windows', () => {
    expect(matchScreenshotRule(rules, 'Code', 'salaryHours.js - bhiv-workflow')).toBeNull();
    expect(matchScreenshotRule(rules, 'chrome', 'Jira - Board - Google Chrome')).toBeNull();
    expect(matchScreenshotRule(rules, 'Slack', 'workflow-general')).toBeNull();
    expect(matchScreenshotRule(rules, '', '')).toBeNull();
  });

  it('does not over-match on lookalike words (Photoshop, driver)', () => {
    expect(matchScreenshotRule(rules, 'Photoshop', 'hero-banner.psd')).toBeNull();
    expect(matchScreenshotRule(rules, 'Device Manager', 'Realtek driver')).toBeNull();
  });

  it('returns the lowest-priority-number rule when several match', () => {
    const overlapping = [
      { id: 'b', label: 'generic', priority: 50, needles: ['chrome'] },
      { id: 'a', label: 'whatsapp', priority: 1, needles: ['whatsapp'] }
    ].sort((x, y) => x.priority - y.priority);

    const winner = matchScreenshotRule(overlapping, 'chrome', 'WhatsApp - Google Chrome');
    expect(winner.id).toBe('a');
  });

  it('is safe against empty or malformed inputs', () => {
    expect(matchScreenshotRule([], 'WhatsApp', 'x')).toBeNull();
    expect(matchScreenshotRule(null, 'WhatsApp', 'x')).toBeNull();
    expect(matchScreenshotRule(rules, null, undefined)).toBeNull();
  });
});
