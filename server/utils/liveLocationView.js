// Single source of truth for how an attendance record's location and work mode
// are presented. The Live Location tab, the Live Attendance tab and the
// attendance dashboard all build their rows through this module so the same
// employee shows the same place, the same label and the same work mode
// everywhere.
const geolocationService = require('../services/geolocationService');

// Literal placeholders written when no real address was captured. They carry
// no information and must never be shown as a location.
const PLACEHOLDER_ADDRESSES = new Set([
  'Location verification pending',
  'Remote location'
]);

const isLoopbackIp = (ip) => ip === '127.0.0.1' || ip === '::1' || ip === 'localhost';

// Mirrors the office-network helpers in routes/attendance.js so read-time
// resolution applies exactly the same rule as the Start Day gate.
const hasOfficeNetworkConfiguration = () => Boolean(String(process.env.OFFICE_IPS || '').trim());
const isOfficeIp = (ip) => {
  if (!ip || isLoopbackIp(ip)) return false;
  const configuredIps = String(process.env.OFFICE_IPS || '')
    .split(',')
    .map((value) => value.trim().replace(/^::ffff:/, ''))
    .filter(Boolean);
  return configuredIps.includes(String(ip).replace(/^::ffff:/, ''));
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
  MAX_START_ACCURACY_METERS,
  normalisePoint,
  pointLabel,
  usableAddress,
  isOfficeIp,
  hasOfficeNetworkConfiguration,
  isLoopbackIp
};
