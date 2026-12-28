'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const ApiService = require('../src/services/apiService');
const AttendanceStatusPoller = require('../src/managers/attendancePoller');

function startServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        const result = handler(req, body ? JSON.parse(body) : {});
        res.writeHead(result.status || 200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result.body || {}));
      });
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise((done) => server.close(done))
      });
    });
  });
}

function createService(candidates) {
  const service = new ApiService();
  service.loginCandidates = candidates.slice();
  service.setBaseUrl(candidates[0]);
  service.loginCandidates = candidates.slice();
  service.baseURL = candidates[0];
  service.client.defaults.baseURL = candidates[0];
  return service;
}

test('verifySession probes other known backends and switches off a dead saved backend', async () => {
  const good = await startServer((req) => {
    if (req.url === '/api/auth/me' && req.headers['x-auth-token'] === 'token-123') {
      return { body: { _id: 'user-1', email: 'employee@bhiv.com' } };
    }
    return { status: 401, body: { error: 'Token is not valid' } };
  });
  try {
    // Allocate and immediately close a port so nothing is listening there.
    const dead = await startServer(() => ({ body: {} }));
    const deadUrl = dead.url;
    await dead.close();

    const service = createService([deadUrl, good.url]);
    service.setAuthToken('token-123');
    service.loginCandidates = [deadUrl, good.url];

    const session = await service.verifySession({ timeout: 1500 });

    assert.equal(session.valid, true);
    assert.equal(session.user._id, 'user-1');
    assert.equal(session.switched, true);
    assert.equal(service.getBaseUrl(), good.url);
  } finally {
    await good.close();
  }
});

test('verifySession reports an auth rejection when a reachable backend rejects the token', async () => {
  const backend = await startServer(() => ({ status: 401, body: { error: 'Token is not valid' } }));
  try {
    const service = createService([backend.url]);
    service.setAuthToken('expired-token');

    const session = await service.verifySession({ timeout: 1500 });

    assert.equal(session.valid, false);
    assert.equal(session.network, undefined);
    assert.equal(session.status, 401);
  } finally {
    await backend.close();
  }
});

test('verifySession reports a network outage when no backend is reachable', async () => {
  const probe = await startServer(() => ({ body: {} }));
  const deadUrl = probe.url;
  await probe.close();

  const service = createService([deadUrl]);
  service.setAuthToken('token-123');

  const session = await service.verifySession({ timeout: 1000 });

  assert.equal(session.valid, false);
  assert.equal(session.network, true);
});

test('login probes candidates and remembers the backend that accepts the credentials', async () => {
  const rejecting = await startServer((req, body) => ({
    status: 401,
    body: { error: 'Invalid credentials' }
  }));
  const accepting = await startServer((req, body) => {
    assert.equal(req.url, '/api/auth/login');
    assert.equal(body.email, 'student@bhiv.com');
    return { body: { token: 'fresh-token', user: { id: 'user-2', email: body.email } } };
  });
  try {
    const service = createService([rejecting.url, accepting.url]);

    const result = await service.login({
      email: '  Student@BHIV.com ',
      password: 'secret'
    });

    assert.equal(result.success, true);
    assert.equal(result.token, 'fresh-token');
    assert.equal(service.getBaseUrl(), accepting.url);
  } finally {
    await rejecting.close();
    await accepting.close();
  }
});

test('attendance poller recovers a stale backend and emits session-invalid on definitive rejection', async () => {
  const api = {
    checkAttendanceStatusCalls: 0,
    checkAttendanceStatus: async () => {
      api.checkAttendanceStatusCalls += 1;
      return { error: true, errorMessage: 'Request failed with status code 503' };
    },
    verifySession: async () => ({ valid: true, switched: true }),
    getBaseUrl: () => 'https://niyantran.blackholeinfiverse.com'
  };

  const poller = new AttendanceStatusPoller(api, { recoveryIntervalMs: 5000 });
  poller.recoveryIntervalMs = 0;
  const recovered = [];
  poller.on('backend-recovered', (payload) => recovered.push(payload));

  await poller.poll();

  assert.equal(api.checkAttendanceStatusCalls, 1);
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].baseUrl, 'https://niyantran.blackholeinfiverse.com');

  const apiInvalid = {
    checkAttendanceStatus: async () => ({ error: true, errorMessage: '401 unauthorized' }),
    verifySession: async () => ({ valid: false, status: 401, error: 'Token is not valid' }),
    getBaseUrl: () => 'https://niyantran.blackholeinfiverse.com'
  };
  const poller2 = new AttendanceStatusPoller(apiInvalid);
  poller2.recoveryIntervalMs = 0;
  const invalidEvents = [];
  poller2.on('session-invalid', (payload) => invalidEvents.push(payload));

  await poller2.poll();
  await poller2.poll(); // duplicate rejection must not spam main with re-logins
  assert.equal(invalidEvents.length, 1);
  assert.equal(invalidEvents[0].status, 401);
});
