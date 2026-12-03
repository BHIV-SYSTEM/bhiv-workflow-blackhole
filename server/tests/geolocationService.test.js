const geolocationService = require('../services/geolocationService');

const now = Date.parse('2026-12-03T08:00:00.000Z');

const readingAtDistance = (distance, accuracy = 0) => ({
  latitude: geolocationService.officeCoordinates.latitude +
    (distance / 6371000) * (180 / Math.PI),
  longitude: geolocationService.officeCoordinates.longitude,
  accuracy,
  timestamp: now
});

describe('attendance geofence classification', () => {
  test('uses the authoritative office configuration', () => {
    expect(geolocationService.officeCoordinates).toEqual({
      latitude: 19.158751,
      longitude: 72.838696
    });
    expect(geolocationService.officeRadius).toBe(1500);
    expect(geolocationService.classifyLocation({
      ...geolocationService.officeCoordinates,
      accuracy: 0,
      timestamp: now
    }, { now }).classification).toBe('Office');
  });

  test.each([500, 1000, 1499, 1500])('classifies a reliable %i metre reading as Office', (distance) => {
    const result = geolocationService.classifyLocation(readingAtDistance(distance), { now });
    expect(result.classification).toBe('Office');
    expect(result.verificationStatus).toBe('Verified');
  });

  test('classifies a reliable reading outside the radius as Remote', () => {
    const result = geolocationService.classifyLocation(readingAtDistance(1501), { now });
    expect(result.classification).toBe('Remote');
    expect(result.verificationStatus).toBe('Verified');
  });

  test('holds readings whose reported accuracy overlaps the geofence boundary', () => {
    const result = geolocationService.classifyLocation(readingAtDistance(1499, 2), { now });
    expect(result.classification).toBe('Pending');
    expect(result.reason).toBe('GEOFENCE_BOUNDARY_UNCERTAIN');
  });

  test.each([
    [null, 'LOCATION_UNAVAILABLE'],
    [{ latitude: 91, longitude: 0, accuracy: 5, timestamp: now }, 'INVALID_COORDINATES'],
    [{ ...readingAtDistance(500), timestamp: now - 121000 }, 'STALE_LOCATION'],
    [{ ...readingAtDistance(500), accuracy: 101 }, 'INSUFFICIENT_ACCURACY']
  ])('marks unusable reading as pending: %s', (reading, reason) => {
    const result = geolocationService.classifyLocation(reading, { now });
    expect(result.classification).toBe('Pending');
    expect(result.reason).toBe(reason);
  });
});
