'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');

const uploads = [];
const getSourcesCalls = [];
let screenSources = [];
let windowSources = [];
let currentApp = 'Desktop';
let currentTitle = '';
let openWindowTitles = [];

const electronMock = {
  desktopCapturer: {
    getSources: async (options = {}) => {
      const types = options.types || [];
      getSourcesCalls.push(types);
      return types.includes('window') ? windowSources : screenSources;
    }
  },
  powerMonitor: {
    getSystemIdleTime: () => 0
  }
};

const watcherMock = {
  getCurrentApp: () => currentApp,
  getCurrentTitle: () => currentTitle,
  getOpenWindowTitles: () => openWindowTitles
};

const originalLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  if (request === 'electron') return electronMock;
  if (/activeAppWatcher$/.test(request)) return watcherMock;
  return originalLoad.apply(this, arguments);
};
const ScreenshotEngine = require('../src/managers/screenshotEngine');
Module._load = originalLoad;

function makeImage(width = 800, height = 600) {
  return {
    isEmpty: () => false,
    getSize: () => ({ width, height }),
    resize: ({ width: w, height: h }) => makeImage(w || width, h || height),
    toBitmap: () => Buffer.alloc(9 * 8 * 4, 0x40),
    toJPEG: () => Buffer.from('fake-jpeg')
  };
}

function resetFixtures() {
  uploads.length = 0;
  getSourcesCalls.length = 0;
  screenSources = [
    { id: 'screen:0', name: 'Screen 1', thumbnail: makeImage(1280, 800) }
  ];
  windowSources = [];
  currentApp = 'Notepad';
  currentTitle = 'Untitled - Notepad';
  openWindowTitles = [];
}

function makeEngine(policyOverrides = {}) {
  const apiService = {
    uploadScreenshot: async (payload) => {
      uploads.push(payload);
      return { success: true, stored: true };
    }
  };
  const engine = new ScreenshotEngine(apiService);
  engine.isRunning = true;
  engine.attendanceId = 'attendance-1';
  engine.policy = {
    ...engine.policy,
    ...policyOverrides
  };
  return engine;
}

test('skips capture when WhatsApp Web is the foreground window', async () => {
  resetFixtures();
  currentApp = 'Google Chrome';
  currentTitle = 'WhatsApp Web - Google Chrome';
  const engine = makeEngine();

  const result = await engine.captureOnce('scheduled');

  assert.equal(result.captured, false);
  assert.equal(result.reason, 'privacy_blocked');
  assert.equal(uploads.length, 0);
  assert.equal(getSourcesCalls.length, 0);
});

test('still captures when WhatsApp is only open in the background', async () => {
  resetFixtures();
  // Old regression: any blocked title anywhere (open windows / desktopCapturer
  // window list) skipped the whole screen capture.
  openWindowTitles = ['WhatsApp', 'Untitled - Notepad'];
  windowSources = [
    { id: 'window:1', name: 'WhatsApp', thumbnail: makeImage() },
    { id: 'window:2', name: 'Untitled - Notepad', thumbnail: makeImage() }
  ];
  const engine = makeEngine();

  const result = await engine.captureOnce('scheduled');

  assert.equal(result.captured, true);
  assert.equal(result.reason, null);
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].activeApp, 'Notepad');
  // Only the screen source is requested; no whole-capture window preflight.
  assert.deepEqual(getSourcesCalls, [['screen']]);
});

test('per-window capture omits blocked windows but keeps safe ones', async () => {
  resetFixtures();
  openWindowTitles = ['WhatsApp', 'Untitled - Notepad'];
  windowSources = [
    { id: 'window:1', name: 'WhatsApp', thumbnail: makeImage() },
    { id: 'window:2', name: 'Untitled - Notepad', thumbnail: makeImage() }
  ];
  const engine = makeEngine({ capture_windows: true });

  const result = await engine.captureOnce('scheduled');

  assert.equal(result.captured, true);
  const uploadedTitles = uploads.map((upload) => upload.windowTitle);
  assert.equal(uploads.length, 2);
  assert.ok(uploadedTitles.includes('Untitled - Notepad'));
  assert.ok(!uploadedTitles.some((title) => /whatsapp/i.test(title || '')));
});

test('background WhatsApp does not block other screens even if window enumeration fails', async () => {
  resetFixtures();
  const apiService = {
    uploadScreenshot: async (payload) => {
      uploads.push(payload);
      return { success: true, stored: true };
    }
  };
  const engine = new ScreenshotEngine(apiService);
  engine.isRunning = true;
  engine.attendanceId = 'attendance-1';
  engine.policy = { ...engine.policy, blocked_title_patterns: ['WhatsApp'] };
  electronMock.desktopCapturer.getSources = async (options = {}) => {
    getSourcesCalls.push(options.types || []);
    if ((options.types || []).includes('window')) {
      throw new Error('window enumeration unavailable');
    }
    return screenSources;
  };

  try {
    const result = await engine.captureOnce('scheduled');
    assert.equal(result.captured, true);
    assert.equal(uploads.length, 1);
  } finally {
    electronMock.desktopCapturer.getSources = async (options = {}) => {
      const types = options.types || [];
      getSourcesCalls.push(types);
      return types.includes('window') ? windowSources : screenSources;
    };
  }
});
