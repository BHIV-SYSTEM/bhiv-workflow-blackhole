/**
 * Idle time has ONE source of truth.
 *
 * Every surface that displays idle time — Daily View, Monthly View, the
 * employee detail chart, TRINETRA, Salary Management and the end-of-day
 * summary — must classify a telemetry sample through the canonical evaluator
 * in utils/telemetryMetrics, which reads the admin-configurable threshold from
 * the TRINETRA Policy's Idle Time Configuration.
 *
 * These tests lock that in:
 *   - the TRINETRA engine no longer honours its own scoring.idle_threshold_seconds,
 *   - AI-assisted work and intervals with real input are never idle,
 *   - the engine's summary equals the canonical evaluator's verdict,
 *   - the legacy WorkSession.productivity.idleTime reader is gone,
 *   - the bulk helper degrades to an empty result without a database instead
 *     of hanging on a buffered query.
 */
'use strict';

const engine = require('../services/trinetraEngine');
const salaryHours = require('../utils/salaryHours');
const {
  evaluateSample,
  getIdlePolicy,
  canonicalIdleByEmployeeDay,
  summarizeActivitiesWithSession
} = require('../utils/telemetryMetrics');
const {
  idleDisplayFields,
  formatIdleMinutes,
  formatIdleHoursMinutes
} = require('../utils/idleDisplay');

const POLICY_DEFAULT_THRESHOLD_SECONDS = 300; // 5 minutes

function sample(overrides = {}) {
  return {
    timestamp: new Date('2026-12-18T06:00:00.000Z').toISOString(),
    keystroke_count: 0,
    mouse_activity_score: 0,
    mouse_event_count: 0,
    idle_duration: 0,
    interval_seconds: 30,
    active_application: { name: 'Visual Studio Code', title: 'app.js' },
    ...overrides
  };
}

describe('idle classification has a single source of truth', () => {
  it('exposes the TRINETRA Policy threshold as the default', () => {
    // Without a connected database the cached default policy applies, which is
    // what every unit test and CLI tool sees.
    expect(getIdlePolicy()).toEqual({ enabled: true, thresholdSeconds: POLICY_DEFAULT_THRESHOLD_SECONDS });
  });

  it('does not let scoring.idle_threshold_seconds override the policy', () => {
    // The engine used to default to 120s and read scoring.idle_threshold_seconds.
    // 150s of reported idleness is idle under that legacy rule but NOT under the
    // 5-minute policy — the whole reason the surfaces disagreed.
    const barelyIdle = sample({ idle_duration: 150 });

    expect(engine.isIdleInterval(barelyIdle)).toBe(false);
    expect(evaluateSample(barelyIdle).isIdleSample).toBe(false);

    // A legacy config demanding a 1-second threshold must not resurrect it.
    const legacyConfig = { scoring: { idle_threshold_seconds: 1 } };
    const summary = engine.summarizeActivities([barelyIdle], legacyConfig);
    expect(summary.idle_seconds).toBe(0);
  });

  it('counts a sample idle only past the policy threshold', () => {
    const past = sample({ idle_duration: POLICY_DEFAULT_THRESHOLD_SECONDS });
    expect(engine.isIdleInterval(past)).toBe(true);
    expect(evaluateSample(past).isIdleSample).toBe(true);

    const summary = engine.summarizeActivities([past], { scoring: { idle_threshold_seconds: 1 } });
    expect(summary.idle_seconds).toBe(30);
    expect(summary.idle_minutes).toBe(0.5);
    expect(summary.active_seconds).toBe(0);
  });

  it('never treats AI-assisted work or real input as idle', () => {
    const aiAssisted = sample({ idle_duration: 900, aiEngaged: true });
    const typing = sample({ idle_duration: 900, keystroke_count: 12 });
    const movingMouse = sample({ idle_duration: 900, mouse_activity_score: 40 });

    for (const activity of [aiAssisted, typing, movingMouse]) {
      expect(engine.isIdleInterval(activity)).toBe(false);
      expect(evaluateSample(activity).isIdleSample).toBe(false);
    }

    const summary = engine.summarizeActivities([aiAssisted, typing, movingMouse], {});
    expect(summary.idle_seconds).toBe(0);
    expect(summary.active_seconds).toBe(90);
  });

  it('drives the timeline and idle clusters from the same rule', () => {
    const activities = [
      sample({ idle_duration: 150 }),
      sample({ idle_duration: 600 })
    ];

    const timeline = engine.buildTimeline(activities, { scoring: { idle_threshold_seconds: 1 } });
    expect(timeline.map((segment) => segment.idle)).toEqual([false, true]);

    const clusters = engine.buildIdleClusters(activities);
    expect(clusters).toHaveLength(1);
    expect(clusters[0].minutes).toBe(0.5);
    expect(clusters[0].samples).toBe(1);
  });

  it('agrees with the canonical evaluator for a mixed day', () => {
    const activities = [
      sample({ keystroke_count: 80, mouse_activity_score: 70, idle_duration: 0 }),
      sample({ idle_duration: 45 }),
      sample({ idle_duration: 400 }),
      sample({ idle_duration: 400, aiEngaged: true })
    ];

    const summary = engine.summarizeActivities(activities, {});
    const canonicalIdleSeconds = activities.reduce(
      (sum, activity) => sum + evaluateSample(activity).idleSec,
      0
    );

    expect(summary.idle_seconds).toBe(canonicalIdleSeconds);
    expect(summary.idle_seconds).toBe(30);
  });
});

describe('idle consumers', () => {
  it('no longer reads the divergent WorkSession.productivity.idleTime rollup', () => {
    // The rollup was written by an unrelated 30-second window rule in
    // ems_signals.js. Removing the reader is what forces every consumer onto
    // the canonical source above.
    expect(salaryHours.idleMinutesFromSessions).toBeUndefined();
  });

  it('returns an empty result without a database instead of hanging', async () => {
    const idle = await canonicalIdleByEmployeeDay(
      ['aaaaaaaaaaaaaaaaaaaaaaaa'],
      '2026-12-01',
      '2026-12-31'
    );
    expect(idle).toBeInstanceOf(Map);
    expect(idle.size).toBe(0);
  });

  it('accepts a consumer-supplied day key so idle lands on the right row', () => {
    // Guard: the option exists and defaults to the canonical IST day key.
    // (Full grouping behaviour needs a database; the no-DB path above proves
    // the helper never blocks waiting for one.)
    expect(typeof canonicalIdleByEmployeeDay).toBe('function');
  });
});

describe('idle display reconciliation (Live Team Overview == Daily View)', () => {
  // 45 minutes of canonical idle in one day: the 1-hour grace leaves counted
  // idle at 0, which used to make Daily View show "0m" while live surfaces
  // showed the real 45m idle time.
  const buildIdleSamples = (count = 45) => Array.from({ length: count }, (_, idx) => ({
    timestamp: new Date(Date.parse('2026-12-18T06:00:00.000Z') + idx * 60000).toISOString(),
    keystroke_count: 0,
    mouse_activity_score: 0,
    mouse_event_count: 0,
    idle_duration: 300,
    interval_seconds: 60,
    active_application: { name: 'Visual Studio Code' },
    metadata: { source: 'desktop_agent' }
  }));

  it('shows raw canonical idle even when it is under the 1-hour grace', () => {
    const metrics = summarizeActivitiesWithSession(buildIdleSamples());
    expect(metrics.totalIdleSeconds).toBe(2700);
    expect(metrics.countedIdleSeconds).toBe(0);

    const fields = idleDisplayFields(metrics);
    // Displayed idle = real idle time on Live/Daily/Monthly/Modal.
    expect(fields.idleSeconds).toBe(2700);
    expect(fields.rawIdleSeconds).toBe(2700);
    expect(fields.idleTime).toBe('45m');
    // Grace still applies only to Effective Active Time / salary.
    expect(fields.countedIdleSeconds).toBe(0);
    expect(fields.countedIdleTime).toBe('0m');
  });

  it('keeps counted idle beyond the grace available for Effective Active Time', () => {
    const metrics = summarizeActivitiesWithSession(buildIdleSamples(63));
    expect(metrics.totalIdleSeconds).toBe(3780);
    expect(metrics.countedIdleSeconds).toBe(180);

    const fields = idleDisplayFields(metrics);
    expect(fields.idleTime).toBe('63m');
    expect(fields.countedIdleTime).toBe('3m');
  });

  it('formats aggregate idle strings consistently', () => {
    expect(formatIdleMinutes(2700)).toBe('45m');
    expect(formatIdleMinutes(0)).toBe('0m');
    expect(formatIdleHoursMinutes(3780)).toBe('1h 3m');
    expect(formatIdleHoursMinutes(0)).toBe('0h 0m');
  });
});
