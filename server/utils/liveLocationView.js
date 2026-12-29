// Single source of truth for how an attendance record's location and work mode
// are presented. The Live Location tab, the Live Attendance tab and the
// attendance dashboard all build their rows through this module so the same
// employee shows the same place, the same label and the same work mode
// everywhere.
const geolocationService = require('../services/geolocationService');
const { lookupIpLocality } = require('../services/ipGeolocation');

// Literal placeholders written when no real address was captured. They carry
// no information and must never be shown as a location.
const PLACEHOLDER_ADDRESSES = new Set([
  'Location verification pending',
  'Remote location'
]);

const normalizeIp = (raw) => {
  if (!raw) return '';
  let value = String(raw).split(',')[0].trim();
  // Strip surrounding quotes if present in env or headers
  value = value.replace(/^["']+|["']+$/g, '').trim();
  // Strip IPv6 brackets with optional port: [::1]:8080 -> ::1
  if (value.startsWith('[')) {
    const close = value.indexOf(']');
    if (close !== -1) value = value.slice(1, close);
  }
  // Strip IPv4-mapped IPv6 prefix
  value = value.replace(/^::ffff:/i, '');
  // Strip IPv4 :port suffix (e.g. 171.76.239.69:54321)
  if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(value)) {
    value = value.split(':')[0];
  }
  return value.trim();
};

const isLoopbackIp = (ip) => {
  const normalized = normalizeIp(ip);
  return normalized === '127.0.0.1' || normalized === '::1' || normalized === 'localhost';
};

// Mirrors the office-network helpers across attendance and geolocation routes
// so Start Day, live views, and /office-network always agree on the client IP.
const hasOfficeNetworkConfiguration = () => Boolean(String(process.env.OFFICE_IPS || '').trim());
const getConfiguredOfficeIps = () => String(process.env.OFFICE_IPS || '')
  .split(',')
  .map((value) => normalizeIp(value))
  .filter(Boolean);

const isOfficeIp = (ip) => {
  const normalized = normalizeIp(ip);
  if (!normalized || isLoopbackIp(normalized)) return false;
  return getConfiguredOfficeIps().includes(normalized);
};

const isPrivateIp = (ip) => {
  const v = normalizeIp(ip);
  if (!v) return false;
  if (/^10\./.test(v)) return true;
  if (/^192\.168\./.test(v)) return true;
  if (/^169\.254\./.test(v)) return true;
  const m172 = /^172\.(\d{1,3})\./.exec(v);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  if (/^(fc|fd)/i.test(v)) return true;
  return false;
};

const extractClientIp = (req) => {
  if (!req) return '';
  const trustProxy = Boolean(req.app?.get('trust proxy'));
  const headers = req.headers || {};
  const rawSources = trustProxy
    ? [
        headers['cf-connecting-ip'],
        headers['true-client-ip'],
        headers['x-real-ip'],
        headers['x-forwarded-for'],
        req.ip,
        req.socket?.remoteAddress
      ]
    : [req.ip, req.socket?.remoteAddress];

  // Expand comma-separated proxy chains (e.g. "171.76.239.69, 172.18.0.1")
  const allIps = [];
  for (const source of rawSources) {
    if (!source) continue;
    for (const part of String(source).split(',')) {
      const normalized = normalizeIp(part);
      if (normalized) allIps.push(normalized);
    }
  }

  // Prefer the first real public IP so internal Docker/LB hops (172.18.x, 10.x)
  // in X-Real-IP or X-Forwarded-For never mask the employee's office Wi-Fi IP.
  for (const ip of allIps) {
    if (!isLoopbackIp(ip) && !isPrivateIp(ip)) return ip;
  }
  return allIps[0] || '';
};

const hasCoords = (point) =>
  Boolean(point) &&
  point.latitude !== null && point.latitude !== undefined && point.latitude !== '' &&
  point.longitude !== null && point.longitude !== undefined && point.longitude !== '' &&
  Number.isFinite(Number(point.latitude)) && Number.isFinite(Number(point.longitude));

const normalisePoint = (value) => {
  if (!hasCoords(value)) return null;
  const latitude = Number(value.latitude);
  const longitude = Number(value.longitude);
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
  return {
    latitude,
    longitude,
    accuracy: value.accuracy === null || value.accuracy === undefined || value.accuracy === ''
      ? null
      : (Number.isFinite(Number(value.accuracy)) ? Number(value.accuracy) : null),
    address: typeof value.address === 'string' && value.address.trim() ? value.address.trim() : null,
    timestamp: value.timestamp || null
  };
};

const usableAddress = (value) =>
  typeof value === 'string' && value.trim() && !PLACEHOLDER_ADDRESSES.has(value.trim())
    ? value.trim()
    : null;

const pointLabel = (point) => {
  if (!point) return null;
  if (hasCoords(point)) {
    return usableAddress(point.address) || `${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}`;
  }
  return usableAddress(point.address);
};

const mapsUrl = (point) =>
  hasCoords(point) ? `https://www.google.com/maps?q=${point.latitude},${point.longitude}` : null;

// Work mode must never surface as "Pending" in a live view. Resolve it from
// the strongest evidence available: the stored start-day coordinates against
// the office geofence first, then the office network the record was created
// from, and finally Remote (a day without any fix was not started from the
// office network). "Home" is the stored WFH spelling and maps to Remote;
// "Hybrid" carries no single location, so it is resolved like an unknown.
const resolveWorkLocationType = (record) => {
  const stored = record?.workLocationType;
  let resolved = stored;
  if (!stored || stored === 'Pending' || stored === 'Hybrid') {
    resolved = null;
    const point = normalisePoint(record?.startDayLocation);
    if (point) {
      // Freshness is irrelevant here: this asks where the START point sat
      // relative to the office, not whether it is live right now.
      const verdict = geolocationService.classifyLocation({
        latitude: point.latitude,
        longitude: point.longitude,
        accuracy: Number.isFinite(point.accuracy) ? point.accuracy : 0,
        timestamp: Date.now()
      });
      if (verdict.classification === 'Office' || verdict.classification === 'Remote') {
        resolved = verdict.classification;
      } else {
        // Classification was inconclusive (typically a low-accuracy fix).
        // Fall back to plain distance: far from the office is Remote, near it
        // is Office. Accuracy cannot flip a 700 km gap, so this stays honest.
        const distance = geolocationService.calculateDistance(
          geolocationService.officeCoordinates.latitude,
          geolocationService.officeCoordinates.longitude,
          point.latitude,
          point.longitude
        );
        if (Number.isFinite(distance)) {
          resolved = distance > geolocationService.officeRadius ? 'Remote' : 'Office';
        }
      }
    }
    if (!resolved) {
      const ip = record?.deviceInfo?.ipAddress || null;
      resolved = ip && hasOfficeNetworkConfiguration() && isOfficeIp(ip) ? 'Office' : 'Remote';
    }
  }
  if (resolved === 'Home') return 'Remote';
  return resolved;
};

// Write-time twin of resolveWorkLocationType for the start-day routes: a
// Pending classification (no usable fix) still records a concrete work mode.
// The verification status fields keep telling the truth about the reading.
const resolvePendingWorkMode = (classification, observedIp) => {
  if (classification !== 'Pending') return classification;
  if (observedIp && hasOfficeNetworkConfiguration() && isOfficeIp(observedIp)) return 'Office';
  return 'Remote';
};

// ---------------------------------------------------------------------------
// Exact-location gate for the Start Day routes. A day may only start from a
// real device fix: coordinates must be present and in range, and accuracy
// must be GPS-grade. The old IP geolocation fallbacks reported ~5 km fixes
// (accuracy 5000), which is refused here with a specific code so the UI can
// ask the employee to enable precise browser or Windows Location instead of
// recording a wrong place.
// ---------------------------------------------------------------------------
const MAX_START_ACCURACY_METERS = 1000;

const startLocationRejection = (reading) => {
  const latitude = reading ? Number(reading.latitude) : NaN;
  const longitude = reading ? Number(reading.longitude) : NaN;
  const coordinatesUsable = Boolean(reading) &&
    reading.latitude !== null && reading.latitude !== undefined && reading.latitude !== '' &&
    reading.longitude !== null && reading.longitude !== undefined && reading.longitude !== '' &&
    Number.isFinite(latitude) && Number.isFinite(longitude) &&
    latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180;
  if (!coordinatesUsable) {
    return {
      code: 'LOCATION_PERMISSION_REQUIRED',
      error: 'Location permission is required to start your day. Turn on precise location in your browser, or enable Windows Location for the desktop agent, then retry.'
    };
  }
  const accuracy = reading.accuracy === null || reading.accuracy === undefined || reading.accuracy === ''
    ? NaN
    : Number(reading.accuracy);
  if (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > MAX_START_ACCURACY_METERS) {
    return {
      code: 'LOCATION_ACCURACY_INSUFFICIENT',
      error: 'Your device shared only an imprecise location. Turn on precise location in your browser, or fix Windows Location, then retry.'
    };
  }
  return null;
};

// ---------------------------------------------------------------------------
// Tier 1 — office network attestation.
//
// Many office PCs have no GPS chip at all, so they can never produce the
// GPS-grade fix the gate above demands. For those machines the strongest
// available evidence is not a coordinate, it is network presence: the request
// arrived from a configured office network address, which means the machine is
// on the office LAN. That is exact (it identifies the building) and it cannot
// be reproduced from home, whereas GPS can be fabricated by a mock-location
// app.
//
// When the office network is confirmed, the office coordinates are emitted as
// the start-day reading with accuracy 10 m and source "office_network". The
// reading is honest: we know where the office is and we know this connection
// comes from its network.
//
// Off the office network NOTHING changes — the exact device-fix gate applies
// exactly as before, so remote/WFH days still require a real fix.
// ---------------------------------------------------------------------------
const OFFICE_NETWORK_ACCURACY_METERS = 10;

// How far outside the office an IP locality must sit before it is treated as
// conclusively Remote rather than ambiguous. IP lookups are typically accurate
// to 5–50 km, so the margin keeps a city centroid from ever landing inside the
// 1.5 km geofence by chance.
const REMOTE_ATTESTATION_MARGIN_METERS = 50000;

const officeNetworkReading = (ipAddress) => {
  if (!hasOfficeNetworkConfiguration() || isLoopbackIp(ipAddress) || !isOfficeIp(ipAddress)) {
    return null;
  }
  return {
    latitude: geolocationService.officeCoordinates.latitude,
    longitude: geolocationService.officeCoordinates.longitude,
    accuracy: OFFICE_NETWORK_ACCURACY_METERS,
    timestamp: new Date().toISOString(),
    source: 'office_network'
  };
};

// ---------------------------------------------------------------------------
// Resolve the start-day reading for any of the start routes.
//
// 1. A real device fix is used as-is (any network).
// 2. No fix + the office network observes this address → office attestation.
// 3. No fix + the client allowed a network attestation and the address
//    resolves far from the office → Remote attestation, so a WFH employee on
//    a PC without GPS starts the day instead of hitting a location error.
//    Ambiguous addresses (same city as the office) are accepted too, but only
//    as Pending — they are never Office and are flagged for review.
// 4. Otherwise the exact device-fix rejection is returned, unchanged.
// ---------------------------------------------------------------------------
const resolveStartReading = async (reading, ipAddress, options = {}) => {
  const normalizedIp = normalizeIp(ipAddress);
  const office = officeNetworkReading(normalizedIp);
  const rejection = startLocationRejection(reading);
  if (!rejection) {
    // A client may only label a fix as office-network derived when the
    // office network actually observes this connection; otherwise the claim
    // is treated as absent so the normal gate decides.
    if (reading && reading.source === 'office_network' && !office) {
      return {
        reading,
        rejection: {
          code: 'OFFICE_NETWORK_REQUIRED',
          error: 'Office network verification failed. Connect to the office network, or allow precise location and retry.'
        },
        attested: false,
        source: null
      };
    }
    // If the request genuinely arrived from a configured OFFICE_IPS address,
    // a drifted browser/Wi-Fi fix inside the building must NOT force the
    // employee into Work From Home. Keep accurate Office GPS fixes as-is;
    // attest non-Office/drifted readings with the verified office network.
    if (office) {
      const verdict = geolocationService.classifyLocation(reading);
      if (verdict.classification !== 'Office') {
        return { reading: office, rejection: null, attested: true, source: 'office_network' };
      }
    }
    return { reading, rejection: null, attested: false, source: reading?.source || 'device' };
  }

  if (office) {
    return { reading: office, rejection: null, attested: true, source: 'office_network' };
  }

  if (options.allowNetworkAttestation !== true || isLoopbackIp(normalizedIp)) {
    return { reading, rejection, attested: false, source: null };
  }

  // Remote attestation: prove the day is NOT in the office.
  let locality = null;
  try {
    locality = await lookupIpLocality(normalizedIp);
  } catch (error) {
    console.warn('⚠️ Network location attestation skipped:', error.message);
  }
  if (!locality) {
    return { reading, rejection, attested: false, source: null };
  }

  const distance = geolocationService.calculateDistance(
    geolocationService.officeCoordinates.latitude,
    geolocationService.officeCoordinates.longitude,
    locality.latitude,
    locality.longitude
  );
  const conclusivelyRemote = Number.isFinite(distance) &&
    distance > geolocationService.officeRadius + REMOTE_ATTESTATION_MARGIN_METERS;

  return {
    // The original (unusable) reading is returned unchanged: an approximate
    // network position is never stored as a device fix.
    reading,
    rejection: null,
    attested: true,
    source: 'ip_network',
    attestation: {
      kind: 'ip_network',
      classification: conclusivelyRemote ? 'Remote' : 'Pending',
      distance: Number.isFinite(distance) ? distance : null,
      locality: locality.locality || null,
      address: locality.locality ? `${locality.locality} (network location)` : 'Network location'
    }
  };
};

// Apply a network attestation on top of the classification the device fix
// would have produced. Without a usable fix classifyLocation() can only say
// Pending; an office-network attestation guarantees Verified Office, while a
// remote IP attestation may only upgrade to Remote/Pending (never Office).
const applyStartAttestation = (locationResult, resolvedStart) => {
  if (resolvedStart?.source === 'office_network') {
    return {
      ...locationResult,
      classification: 'Office',
      verificationStatus: 'Verified',
      reason: 'OFFICE_NETWORK_VERIFIED',
      distance: 0,
      officeName: geolocationService.officeName
    };
  }
  const attestation = resolvedStart?.attestation;
  if (!attestation) return locationResult;
  const remote = attestation.classification === 'Remote';
  return {
    ...locationResult,
    classification: remote ? 'Remote' : 'Pending',
    verificationStatus: remote ? 'Verified' : 'Pending',
    reason: remote
      ? `NETWORK_LOCATION_FAR_FROM_OFFICE${attestation.distance ? ` (${Math.round(attestation.distance)} m)` : ''}`
      : 'NETWORK_LOCATION_NEAR_OFFICE',
    distance: Number.isFinite(attestation.distance) ? attestation.distance : locationResult.distance,
    officeName: null
  };
};

// Build the shared location view for one attendance record. Evidence order:
// live location history -> start-day fix -> legacy field -> address-only ->
// "Location not shared". There is deliberately NO approximate (IP-based)
// fallback: an imprecise guess is worse than honestly showing nothing.
const buildAttendanceLocationView = async (record) => {
  const view = {
    currentLocation: null,
    currentLocationLabel: 'Location not shared',
    currentLocationUrl: null,
    locationSource: null,
    distanceFromOffice: null,
    startDayLabel: 'Not shared',
    endDayLabel: null
  };
  if (!record) return view;

  const historyEntry = record.locationHistory && record.locationHistory.length
    ? record.locationHistory[record.locationHistory.length - 1]
    : null;
  const historyPoint = normalisePoint(historyEntry);
  const startPoint = normalisePoint(record.startDayLocation);
  const legacyPoint = normalisePoint(record.location);

  let point = historyPoint || startPoint || legacyPoint;
  let source = point ? 'gps' : null;

  if (point) {
    view.currentLocation = point;
    view.currentLocationLabel = pointLabel(point);
    view.currentLocationUrl = mapsUrl(point);
    view.locationSource = source;
    view.distanceFromOffice = geolocationService.calculateDistance(
      geolocationService.officeCoordinates.latitude,
      geolocationService.officeCoordinates.longitude,
      point.latitude,
      point.longitude
    );
  } else {
    const addressOnly = usableAddress(record.startDayLocation && record.startDayLocation.address)
      || usableAddress(record.location && record.location.address);
    if (addressOnly) {
      view.currentLocationLabel = addressOnly;
      view.locationSource = 'address';
    }
  }

  // Where the day started: the Start Day fix, else the address captured with
  // it, else nothing ("Not shared"). No approximate network guess goes here.
  view.startDayLabel = pointLabel(startPoint)
    || usableAddress(record.startDayLocation && record.startDayLocation.address)
    || (view.locationSource === 'address' ? view.currentLocationLabel : 'Not shared');

  // Where the day ended: only meaningful once the day has actually ended.
  if (record.endDayTime) {
    const endPoint = normalisePoint(record.endDayLocation);
    view.endDayLabel = pointLabel(endPoint)
      || usableAddress(record.endDayLocation && record.endDayLocation.displayLocation)
      || usableAddress(record.endDayLocation && record.endDayLocation.address)
      || 'Not shared';
  }

  return view;
};

module.exports = {
  buildAttendanceLocationView,
  resolveWorkLocationType,
  resolvePendingWorkMode,
  startLocationRejection,
  resolveStartReading,
  applyStartAttestation,
  officeNetworkReading,
  MAX_START_ACCURACY_METERS,
  OFFICE_NETWORK_ACCURACY_METERS,
  REMOTE_ATTESTATION_MARGIN_METERS,
  normalisePoint,
  pointLabel,
  usableAddress,
  normalizeIp,
  extractClientIp,
  isOfficeIp,
  hasOfficeNetworkConfiguration,
  isLoopbackIp
};
