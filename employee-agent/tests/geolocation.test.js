const { test } = require('node:test');
const assert = require('node:assert/strict');
const geolocation = require('../src/utils/geolocation');

test('never sends a city-level/IP fallback to the attendance API', () => {
  assert.equal(typeof geolocation.resolveLocation, 'function');
  assert.equal(geolocation.getIpLocation, undefined);
  assert.equal(geolocation.buildFallbackAddress, undefined);
});

test('office classification requires a Windows Location fix', () => {
  assert.equal(geolocation.isNearOffice(19.1589, 72.838645), true);
  assert.equal(geolocation.isNearOffice(28.6139, 77.209), false);
});

test('reports a Windows Location failure instead of pretending the location is valid', async () => {
  const location = await geolocation.resolveLocation();
  assert.equal(location, null);
  assert.match(geolocation.getLocationFailure(), /Windows Location/i);
});
