/**
 * Focused tests for the canonical day-progress formula.
 *
 * Locks in the employee-confirmed behaviour:
 *   - every day starts at 0 with a neutral zone,
 *   - idle time deducts ~1% of the current score per hour (never a cliff),
 *   - the whole-day steadiness factor costs at most 25%,
 *   - zones stay red < 70 / yellow 70-79 / green >= 80,
 *   - AI-assistant work counts as engagement, not idle.
 */
'use strict';

const {
  classifyZone,
  dayCoverageFactor,
  applyDayRecurrence,
  computeDayProductivity
} = require('../utils/dayProductivity');

const DAY_START = Date.UTC(2026, 10, 28, 5, 0, 0);

function sample(offsetSec, overrides = {}) {
  return {
    timestamp: new Date(DAY_START + offsetSec * 1000).toISOString(),
    keystroke_count: 0,
    mouse_activity_score: 0,
    mouse_event_count: 0,
    idle_duration: 0,
    interval_seconds: 5,
    active_application: { name: 'Visual Studio Code', title: 'app.js' },
    ...overrides
  };
}

describe('day progress formula', () => {
  it('starts every day at zero in the neutral zone', () => {
    const result = computeDayProductivity([]);
    expect(result.score).toBe(0);
    expect(result.zone).toBe('none');
  });

  it('keeps the confirmed zone thresholds and uses neutral before activity', () => {
    expect(classifyZone(69, true)).toBe('red');
    expect(classifyZone(70, true)).toBe('yellow');
    expect(classifyZone(79, true)).toBe('yellow');
    expect(classifyZone(80, true)).toBe('green');
    expect(classifyZone(50, false)).toBe('none');
  });

  it('loses about 1% of the current score per idle hour instead of a cliff', () => {
    let score = 44;
    for (let i = 0; i < 30; i += 1) {
      score = applyDayRecurrence(score, 0, 120); // 30 x 120s = 1 hour idle
    }
    expect(score).toBeGreaterThan(43);
    expect(score).toBeLessThanOrEqual(44);
  });

  it('still rises quickly while working', () => {
    let score = 0;
    for (let i = 0; i < 12; i += 1) score = applyDayRecurrence(score, 100, 5);
    expect(score).toBeGreaterThan(35);
  });

  it('caps the whole-day steadiness penalty at 25%', () => {
    expect(dayCoverageFactor(100, 10000)).toBe(0.75);
    expect(dayCoverageFactor(0, 10000)).toBe(0.75);
    expect(dayCoverageFactor(90, 100)).toBe(1);
  });

  it('counts AI-assistant work as engagement even without keys or mouse', () => {
    const aiSamples = Array.from({ length: 60 }, (_, i) => sample(i * 5, {
      idle_duration: 600,
      aiEngaged: true,
      active_application: { name: 'ChatGPT', title: 'Assistant' }
    }));
    const result = computeDayProductivity(aiSamples);
    expect(result.engagedSeconds).toBe(300);
    expect(result.zone).not.toBe('none');
    expect(result.score).toBeGreaterThan(40);

    const idleSamples = aiSamples.map((entry) => ({ ...entry, aiEngaged: false }));
    const idleResult = computeDayProductivity(idleSamples);
    expect(idleResult.engagedSeconds).toBe(0);
    expect(idleResult.score).toBe(0);
    expect(idleResult.zone).toBe('none');
  });
});
