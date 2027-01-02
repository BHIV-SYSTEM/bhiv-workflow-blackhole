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

test('reports an OS Location failure instead of pretending the location is valid', async () => {
  const location = await geolocation.resolveLocation();
  if (location === null) {
    // Location unavailable on this machine: a specific, actionable
    // reason must be reported — never a fabricated/approximate fix.
    const expectedPattern =
      process.platform === 'darwin'
        ? /macOS Location Services|imprecise fix/i
        : process.platform === 'linux'
          ? /Linux|geolocation|imprecise fix/i
          : /Windows Location|imprecise fix/i;
    assert.match(geolocation.getLocationFailure(), expectedPattern);
    return;
  }
  // Windows Location IS available: the fix must be a precise, in-range
  // reading (the server refuses anything above 1000 m accuracy).
  assert.ok(Number.isFinite(location.latitude) && location.latitude >= -90 && location.latitude <= 90);
  assert.ok(Number.isFinite(location.longitude) && location.longitude >= -180 && location.longitude <= 180);
  assert.ok(Number.isFinite(location.accuracy) && location.accuracy > 0 && location.accuracy <= 1000);
  assert.equal(location.source, 'windows');
});
