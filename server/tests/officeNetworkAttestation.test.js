/**
 * Start Day attestations (Tier 1 + Remote attestation).
 *
 * - Office network attestation: a PC with no GPS hardware starts an Office day
 *   because the request arrived from a configured office network address.
 * - Remote attestation: a WFH PC with no GPS hardware starts a Work From Home
 *   day when the client allows it and the address resolves outside the office
 *   geofence. It can never produce an Office classification.
 * - Everywhere else the exact device-fix gate behaves exactly as before.
 */
jest.mock('../services/ipGeolocation', () => ({
  lookupIpLocality: jest.fn(),
}));

const { lookupIpLocality } = require('../services/ipGeolocation');
const {
  resolveStartReading,
  applyStartAttestation,
  officeNetworkReading,
  startLocationRejection,
  resolvePendingWorkMode,
  extractClientIp,
  isOfficeIp,
  OFFICE_NETWORK_ACCURACY_METERS,
  REMOTE_ATTESTATION_MARGIN_METERS,
} = require('../utils/liveLocationView');

const OFFICE_IP = '171.76.239.69';
const HOME_IP = '103.21.58.7';

const missingFix = {};
const coarseFix = {
  latitude: 19.158751,
  longitude: 72.838696,
  accuracy: 5000,
  timestamp: new Date().toISOString(),
};
const gpsFix = {
  latitude: 19.158751,
  longitude: 72.838696,
  accuracy: 12,
  timestamp: new Date().toISOString(),
};

const PUNE = { city: 'Pune', regionName: 'Maharashtra', country: 'India', lat: 18.5204, lon: 73.8567 };
const GOREGAON = { city: 'Mumbai', regionName: 'Maharashtra', country: 'India', lat: 19.165492, lon: 72.83534 };

const asLocality = (raw) => ({
  city: raw.city,
  region: raw.regionName,
  country: raw.country,
  latitude: raw.lat,
  longitude: raw.lon,
  locality: `${raw.city}, ${raw.regionName}, ${raw.country}`,
});

describe('office network attestation (Tier 1)', () => {
  const originalOfficeIps = process.env.OFFICE_IPS;

  beforeAll(() => {
    process.env.OFFICE_IPS = OFFICE_IP;
    lookupIpLocality.mockResolvedValue(null);
  });

  afterAll(() => {
    if (originalOfficeIps === undefined) delete process.env.OFFICE_IPS;
    else process.env.OFFICE_IPS = originalOfficeIps;
  });

  test('a no-GPS PC on the office network gets an attested office reading', async () => {
    const result = await resolveStartReading(missingFix, OFFICE_IP);

    expect(result.rejection).toBeNull();
    expect(result.attested).toBe(true);
    expect(result.source).toBe('office_network');
    expect(result.reading.source).toBe('office_network');
    expect(result.reading.accuracy).toBeLessThanOrEqual(OFFICE_NETWORK_ACCURACY_METERS);
    // The attested reading itself passes the exact gate.
    expect(startLocationRejection(result.reading)).toBeNull();
  });

  test('a coarse (IP-grade) fix on the office network is still attested', async () => {
    const result = await resolveStartReading(coarseFix, OFFICE_IP);

    expect(result.rejection).toBeNull();
    expect(result.attested).toBe(true);
    expect(result.reading.accuracy).toBe(OFFICE_NETWORK_ACCURACY_METERS);
  });

  test('a real GPS fix is used as-is on any network', async () => {
    const result = await resolveStartReading(gpsFix, HOME_IP);

    expect(result.rejection).toBeNull();
    expect(result.attested).toBe(false);
    expect(result.reading).toBe(gpsFix);
    expect(result.source).toBe('device');
  });

  test('a client cannot claim an office-network fix without the office address', async () => {
    const spoofed = { ...gpsFix, source: 'office_network' };
    const result = await resolveStartReading(spoofed, HOME_IP);

    expect(result.rejection.code).toBe('OFFICE_NETWORK_REQUIRED');
  });

  test('an office-network claim backed by the office address is accepted', async () => {
    const spoofed = { ...gpsFix, source: 'office_network' };
    const result = await resolveStartReading(spoofed, OFFICE_IP);

    expect(result.rejection).toBeNull();
    expect(result.reading).toEqual(spoofed);
  });

  test('attestation is inert until OFFICE_IPS is configured', async () => {
    delete process.env.OFFICE_IPS;
    try {
      expect(officeNetworkReading(OFFICE_IP)).toBeNull();
      const result = await resolveStartReading(missingFix, OFFICE_IP);
      expect(result.attested).toBe(false);
      expect(result.rejection.code).toBe('LOCATION_PERMISSION_REQUIRED');
    } finally {
      process.env.OFFICE_IPS = OFFICE_IP;
    }
  });
});

describe('remote (no-GPS WFH) attestation', () => {
  const originalOfficeIps = process.env.OFFICE_IPS;

  beforeAll(() => {
    process.env.OFFICE_IPS = OFFICE_IP;
  });

  beforeEach(() => {
    lookupIpLocality.mockReset();
    lookupIpLocality.mockResolvedValue(null);
  });

  afterAll(() => {
    if (originalOfficeIps === undefined) delete process.env.OFFICE_IPS;
    else process.env.OFFICE_IPS = originalOfficeIps;
  });

  const startWithoutGps = (options = {}) =>
    resolveStartReading(missingFix, HOME_IP, { allowNetworkAttestation: true, ...options });

  test('an address far from the office starts the day as verified Remote', async () => {
    lookupIpLocality.mockResolvedValue(asLocality(PUNE));

    const result = await startWithoutGps();

    expect(result.rejection).toBeNull();
    expect(result.attested).toBe(true);
    expect(result.source).toBe('ip_network');
    expect(result.attestation.classification).toBe('Remote');

    const classified = applyStartAttestation({ classification: 'Pending', verificationStatus: 'Pending' }, result);
    expect(classified.classification).toBe('Remote');
    expect(classified.verificationStatus).toBe('Verified');
    expect(classified.officeName).toBeNull();
    // Never Office, whatever the classification input was.
    expect(resolvePendingWorkMode(classified.classification, HOME_IP)).toBe('Remote');
  });

  test('the approximate position is never returned as a device fix', async () => {
    lookupIpLocality.mockResolvedValue(asLocality(PUNE));

    const result = await startWithoutGps();

    // The original unusable reading is handed back untouched: no coordinates
    // from the IP lookup are ever stored as if the device had produced them.
    expect(result.reading).toBe(missingFix);
    expect(startLocationRejection(result.reading)).not.toBeNull();
    expect(result.attestation.address).toContain('network location');
  });

  test('an address in the same city as the office is accepted but stays Pending', async () => {
    lookupIpLocality.mockResolvedValue(asLocality(GOREGAON));

    const result = await startWithoutGps();

    expect(result.rejection).toBeNull();
    expect(result.attested).toBe(true);
    expect(result.attestation.classification).toBe('Pending');

    const classified = applyStartAttestation({ classification: 'Pending', verificationStatus: 'Pending' }, result);
    expect(classified.classification).toBe('Pending');
    expect(classified.verificationStatus).toBe('Pending');
    // Still never Office — an ambiguous centroid cannot verify presence.
    expect(resolvePendingWorkMode(classified.classification, HOME_IP)).toBe('Remote');
  });

  test('the attestation only applies when the client explicitly allows it', async () => {
    lookupIpLocality.mockResolvedValue(asLocality(PUNE));

    const result = await resolveStartReading(missingFix, HOME_IP, { allowNetworkAttestation: false });

    expect(result.attested).toBe(false);
    expect(result.rejection.code).toBe('LOCATION_PERMISSION_REQUIRED');
    expect(lookupIpLocality).not.toHaveBeenCalled();
  });

  test('a coarse fix is refused without the flag and attested with it', async () => {
    const refused = await resolveStartReading(coarseFix, HOME_IP, { allowNetworkAttestation: false });
    expect(refused.attested).toBe(false);
    expect(refused.rejection.code).toBe('LOCATION_ACCURACY_INSUFFICIENT');

    lookupIpLocality.mockResolvedValue(asLocality(PUNE));
    const attested = await resolveStartReading(coarseFix, HOME_IP, { allowNetworkAttestation: true });
    expect(attested.rejection).toBeNull();
    expect(attested.source).toBe('ip_network');
  });

  test('falls back to the exact gate when the lookup service is unavailable', async () => {
    lookupIpLocality.mockResolvedValue(null);

    const result = await startWithoutGps();

    expect(result.attested).toBe(false);
    expect(result.rejection.code).toBe('LOCATION_PERMISSION_REQUIRED');
  });

  test('falls back to the exact gate when the lookup throws', async () => {
    lookupIpLocality.mockRejectedValue(new Error('network down'));

    const result = await startWithoutGps();

    expect(result.attested).toBe(false);
    expect(result.rejection.code).toBe('LOCATION_PERMISSION_REQUIRED');
  });

  test('loopback is never attested', async () => {
    const result = await resolveStartReading(missingFix, '127.0.0.1', { allowNetworkAttestation: true });

    expect(result.attested).toBe(false);
    expect(result.rejection.code).toBe('LOCATION_PERMISSION_REQUIRED');
    expect(lookupIpLocality).not.toHaveBeenCalled();
  });

  test('the remote margin keeps the office geofence out of reach', () => {
    expect(REMOTE_ATTESTATION_MARGIN_METERS).toBeGreaterThanOrEqual(50000);
  });
});

describe('office IP matching overrides drifted GPS and handles proxy headers', () => {
  const originalOfficeIps = process.env.OFFICE_IPS;

  beforeAll(() => {
    process.env.OFFICE_IPS = `"${OFFICE_IP}", 103.50.10.20`;
    lookupIpLocality.mockResolvedValue(null);
  });

  afterAll(() => {
    if (originalOfficeIps === undefined) delete process.env.OFFICE_IPS;
    else process.env.OFFICE_IPS = originalOfficeIps;
  });

  test('a drifted Wi-Fi/GPS fix on the office Wi-Fi IP still starts as Verified Office', async () => {
    const driftedFix = {
      latitude: 18.5204,
      longitude: 73.8567,
      accuracy: 250,
      timestamp: new Date().toISOString(),
    };
    const result = await resolveStartReading(driftedFix, OFFICE_IP);

    expect(result.rejection).toBeNull();
    expect(result.attested).toBe(true);
    expect(result.source).toBe('office_network');

    const classified = applyStartAttestation({ classification: 'Remote', verificationStatus: 'Verified' }, result);
    expect(classified.classification).toBe('Office');
    expect(classified.verificationStatus).toBe('Verified');
    expect(classified.reason).toBe('OFFICE_NETWORK_VERIFIED');
  });

  test('an accurate GPS fix already inside the office on the office IP is preserved as device', async () => {
    const result = await resolveStartReading(gpsFix, OFFICE_IP);

    expect(result.rejection).toBeNull();
    expect(result.attested).toBe(false);
    expect(result.source).toBe('device');
    expect(result.reading).toBe(gpsFix);
  });

  test('isOfficeIp normalizes quotes, whitespace, IPv4-mapped IPv6, and ports', () => {
    expect(isOfficeIp(`::ffff:${OFFICE_IP}`)).toBe(true);
    expect(isOfficeIp(`${OFFICE_IP}:54321`)).toBe(true);
    expect(isOfficeIp(` ${OFFICE_IP} `)).toBe(true);
    expect(isOfficeIp('103.50.10.20')).toBe(true);
    expect(isOfficeIp(HOME_IP)).toBe(false);
  });

  test('extractClientIp reads proxy headers in priority order', () => {
    const trustApp = { get: (k) => (k === 'trust proxy' ? 1 : undefined) };
    expect(extractClientIp({ app: trustApp, headers: { 'cf-connecting-ip': OFFICE_IP } })).toBe(OFFICE_IP);
    expect(extractClientIp({ app: trustApp, headers: { 'x-real-ip': `::ffff:${OFFICE_IP}` } })).toBe(OFFICE_IP);
    expect(extractClientIp({ app: trustApp, headers: { 'x-forwarded-for': `${OFFICE_IP}, 10.0.0.1` } })).toBe(OFFICE_IP);
    expect(extractClientIp({ app: trustApp, headers: { 'x-real-ip': '172.18.0.1', 'x-forwarded-for': `10.0.0.5, ${OFFICE_IP}` } })).toBe(OFFICE_IP);
    expect(extractClientIp({ app: { get: () => false }, headers: { 'cf-connecting-ip': OFFICE_IP }, ip: HOME_IP })).toBe(HOME_IP);
  });
});
