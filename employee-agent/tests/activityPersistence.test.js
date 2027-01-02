const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');

// Headless Linux CI runners have no X11 DISPLAY, so loading native uiohook-napi
// prints "Couldn't find per display information" and aborts the test process.
const electronStub = {
  powerMonitor: { getSystemIdleTime: () => 0 }
};
const uiohookStub = {
  uIOhook: {
    on() {},
    off() {},
    start() {},
    stop() {}
  }
};
const activeAppWatcherStub = {
  getCurrentApp: () => 'Desktop',
  getCurrentTitle: () => ''
};

const originalLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  if (request === 'electron') return electronStub;
  if (request === 'uiohook-napi') return uiohookStub;
  if (/activeAppWatcher$/.test(request)) return activeAppWatcherStub;
  return originalLoad.apply(this, arguments);
};
const ActivityTracker = require('../src/managers/activityTracker');
Module._load = originalLoad;

function createMemoryStore(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    get: (key) => data.get(key),
    set: (key, val) => data.set(key, val),
    delete: (key) => data.delete(key)
  };
}

function createApiStub(userId = 'user-123') {
  return {
    getUserIdFromToken: () => userId,
    fetchAgentConfig: async () => null
  };
}

test('persists sessionTotals across ActivityTracker restart for same user & date', () => {
  const store = createMemoryStore();
  const tracker1 = new ActivityTracker(createApiStub('user-1'), { store });
  const todayKey = tracker1.getTodayKey();

  tracker1.isTracking = true;
  tracker1.attendanceId = 'att-1';
  tracker1.sessionDateKey = todayKey;
  tracker1.stats.mouseEvents = 5;
  tracker1.stats.keyboardEvents = 3;
  tracker1.sessionTotals = { mouseEvents: 14960, keyboardEvents: 3559 };
  tracker1.persistSessionTotals({ immediate: true });

  // Simulate process restart with a fresh ActivityTracker instance
  const tracker2 = new ActivityTracker(createApiStub('user-1'), { store });
  const restored = tracker2.loadPersistedTotals('att-1', todayKey);

  assert.deepEqual(restored, { mouseEvents: 14960, keyboardEvents: 3559 });
});

test('ignores persisted totals from a previous date or different user', () => {
  const store = createMemoryStore({
    activitySessionTotals: {
      userId: 'user-1',
      attendanceId: 'att-1',
      dateKey: '2026-01-01',
      mouseEvents: 999,
      keyboardEvents: 500
    }
  });

  const trackerSameUserNewDay = new ActivityTracker(createApiStub('user-1'), { store });
  assert.equal(trackerSameUserNewDay.loadPersistedTotals('att-2', trackerSameUserNewDay.getTodayKey()), null);

  const storeSameDay = createMemoryStore();
  const trackerToday = new ActivityTracker(createApiStub('user-1'), { store: storeSameDay });
  storeSameDay.set('activitySessionTotals', {
    userId: 'user-1',
    attendanceId: 'att-1',
    dateKey: trackerToday.getTodayKey(),
    mouseEvents: 400,
    keyboardEvents: 200
  });

  const otherUserTracker = new ActivityTracker(createApiStub('user-2'), { store: storeSameDay });
  assert.equal(otherUserTracker.loadPersistedTotals('att-9', otherUserTracker.getTodayKey()), null);
});

test('reconcileTodayTotals restores backend totals after reinstall without altering 5s delta stats', () => {
  const emptyStoreAfterReinstall = createMemoryStore();
  const tracker = new ActivityTracker(createApiStub('user-1'), { store: emptyStoreAfterReinstall });
  const todayKey = tracker.getTodayKey();

  tracker.isTracking = true;
  tracker.attendanceId = 'att-1';
  tracker.sessionDateKey = todayKey;

  // User clicked twice before backend daily-summary response arrived
  tracker.handleMouseClick({});
  tracker.handleKeyDown({});
  assert.equal(tracker.stats.mouseEvents, 1);
  assert.equal(tracker.stats.keyboardEvents, 1);

  const reconciled = tracker.reconcileTodayTotals({
    mouseEvents: 14960,
    keyboardEvents: 3559,
    dateKey: todayKey,
    attendanceId: 'att-1'
  });

  // UI totals restore from backend DB, while 5s delta stats stay strictly 1 & 1 (no double-count)
  assert.deepEqual(reconciled, { mouseEvents: 14960, keyboardEvents: 3559 });
  assert.equal(tracker.stats.mouseEvents, 1);
  assert.equal(tracker.stats.keyboardEvents, 1);
  assert.deepEqual(
    {
      mouseEvents: emptyStoreAfterReinstall.get('activitySessionTotals').mouseEvents,
      keyboardEvents: emptyStoreAfterReinstall.get('activitySessionTotals').keyboardEvents
    },
    { mouseEvents: 14960, keyboardEvents: 3559 }
  );
});

