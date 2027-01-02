/**
 * Real geolocation for the desktop agent.
 *
 * The agent only accepts a fix from the Windows Location API. IP geolocation
 * is deliberately not used: its city-level coordinates can be several
 * kilometres off, are rejected by the backend's Start Day accuracy gate,
 * and would misreport where an employee worked from.
 *
 * Results are cached so start-day/end-day never block for long.
 */
const { execFile } = require('child_process');
const axios = require('axios');

// Windows exposes the location service through the lfsvc service. When it is
// disabled, Geolocator faults with "The service cannot be started"; return
// that diagnostic instead of falling back to an approximate network position.
const WINDOWS_GEO_PS = `
$ErrorActionPreference = 'SilentlyContinue'
$service = Get-Service -Name 'lfsvc' -ErrorAction SilentlyContinue
if (-not $service) { Write-Output 'ERR=Windows Location service is missing'; exit 1 }
if ($service.StartType -eq 'Disabled') { Write-Output 'ERR=Windows Location service is disabled'; exit 1 }
if ($service.Status -ne 'Running' -and $service.Status -ne 'StopPending') {
  Start-Service -Name 'lfsvc' -ErrorAction SilentlyContinue
}
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Devices.Geolocation.Geolocator,Windows.Devices.Geolocation,ContentType=WindowsRuntime]
  $null = [Windows.Devices.Geolocation.Geoposition,Windows.Devices.Geolocation,ContentType=WindowsRuntime]

  $m = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'
  } | Select-Object -First 1
  if (-not $m) { Write-Output 'ERR=Windows Location API is unavailable'; exit 1 }

  $locator = New-Object Windows.Devices.Geolocation.Geolocator
  $locator.DesiredAccuracyInMeters = 50
  $op = $locator.GetGeopositionAsync()
  $gm = $m.MakeGenericMethod([Windows.Devices.Geolocation.Geoposition])
  $task = $gm.Invoke($null, @($op))
  if (-not $task.Wait([TimeSpan]::FromSeconds(8))) { Write-Output 'ERR=Windows Location request timed out'; exit 1 }
  if ($task.IsFaulted) {
    Write-Output 'ERR=Windows Location is unavailable. Turn it on in Settings > Privacy & security > Location.'
    exit 1
  }

  $p = $task.Result
  'LAT=' + $p.Coordinate.Point.Position.Latitude
  'LON=' + $p.Coordinate.Point.Position.Longitude
  'ACC=' + [Math]::Round($p.Coordinate.Accuracy, 1)
} catch {
  Write-Output 'ERR=Windows Location is unavailable. Turn it on in Settings > Privacy & security > Location.'
  exit 1
}
`;

const CACHE_TTL_MS = 5 * 60 * 1000;
const GEO_TIMEOUT_MS = 12000;

let cached = null;
let cachedAt = 0;
let inflight = null;
let lastFailure = null;
let rendererLocationProvider = null;

function setRendererLocationProvider(provider) {
  rendererLocationProvider = typeof provider === 'function' ? provider : null;
}

function defaultLocationFailureMessage() {
  if (process.platform === 'darwin') {
    return 'Turn on macOS Location Services: System Settings > Privacy & Security > Location Services, then retry.';
  }
  if (process.platform === 'linux') {
    return 'OS geolocation is unavailable on this Linux machine. Allow Location access or connect to the office network, then retry.';
  }
  return 'Turn on Windows Location: Settings > Privacy & security > Location, then retry.';
}

function parseWindowsOutput(stdout) {
  const out = {};
  String(stdout || '')
    .split(/\r?\n/)
    .forEach((line) => {
      const idx = line.indexOf('=');
      if (idx === -1) return;
      const key = line.slice(0, idx).trim();
      const val = line.slice(idx + 1).trim();
      if (key === 'LAT' || key === 'LON' || key === 'ACC') out[key] = parseFloat(val);
      if (key === 'ERR') out.ERR = val;
    });
  if (
    Number.isFinite(out.LAT) &&
    Number.isFinite(out.LON) &&
    Math.abs(out.LAT) <= 90 &&
    Math.abs(out.LON) <= 180
  ) {
    return {
      latitude: out.LAT,
      longitude: out.LON,
      accuracy: Number.isFinite(out.ACC) ? out.ACC : 50,
      source: 'windows',
    };
  }
  return null;
}

function getWindowsLocation() {
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', WINDOWS_GEO_PS],
      { timeout: GEO_TIMEOUT_MS, windowsHide: true, maxBuffer: 64 * 1024 },
      (err, stdout) => {
        if (err) {
          lastFailure = 'The Windows Location request could not run. Try again, then turn on Windows Location if it remains unavailable.';
          return resolve(null);
        }
        const parsed = parseWindowsOutput(stdout);
        if (parsed && parsed.ERR) {
          lastFailure = parsed.ERR;
          return resolve(null);
        }
        resolve(parsed);
      }
    );
  });
}

async function reverseGeocode(latitude, longitude) {
  try {
    const res = await axios.get('https://nominatim.openstreetmap.org/reverse', {
      params: { format: 'jsonv2', lat: latitude, lon: longitude, zoom: 18 },
      timeout: 8000,
      headers: { 'User-Agent': 'NiyantranDesktopAgent/1.0' },
    });
    const display = res.data && res.data.display_name;
    return display ? String(display) : null;
  } catch (_) {
    return null;
  }
}

function getLocationFailure() {
  return lastFailure || defaultLocationFailureMessage();
}

async function resolveNonWindowsLocation() {
  if (!rendererLocationProvider) {
    lastFailure = defaultLocationFailureMessage();
    return null;
  }
  try {
    const loc = await rendererLocationProvider();
    if (!loc || !Number.isFinite(loc.latitude) || !Number.isFinite(loc.longitude)) {
      lastFailure = (loc && loc.error) || defaultLocationFailureMessage();
      return null;
    }
    return {
      latitude: loc.latitude,
      longitude: loc.longitude,
      accuracy: Number.isFinite(loc.accuracy) ? loc.accuracy : 100,
      source: loc.source || (process.platform === 'darwin' ? 'macos' : 'linux'),
    };
  } catch (err) {
    lastFailure = (err && err.message) || defaultLocationFailureMessage();
    return null;
  }
}

async function resolveLocation({ allowCache = true } = {}) {
  const now = Date.now();
  if (allowCache && cached && now - cachedAt < CACHE_TTL_MS) return cached;
  if (inflight) return inflight;
  lastFailure = null;

  inflight = (async () => {
    const loc = process.platform === 'win32'
      ? await getWindowsLocation()
      : await resolveNonWindowsLocation();
    // A permission denial, disabled location service, or imprecise
    // fix is reported to the caller. Never substitute a network guess.
    if (!loc) return null;
    if (!Number.isFinite(loc.accuracy) || loc.accuracy > 1000) {
      lastFailure = `Location service returned an imprecise fix (${Math.round(loc.accuracy)} m).`;
      return null;
    }

    // The agent never has a meaningful street address from the OS Location API,
    // so always ask for a human readable address. Server also reverse geocodes
    // generic addresses, but we resolve it here so the payload is self-describing.
    const address = await reverseGeocode(loc.latitude, loc.longitude);

    const result = {
      latitude: loc.latitude,
      longitude: loc.longitude,
      accuracy: loc.accuracy,
      // Empty address makes the server reverse geocode the coordinates.
      address: address || '',
      source: loc.source,
    };
    cached = result;
    cachedAt = Date.now();
    return result;
  })();

  try {
    return await inflight;
  } finally {
    inflight = null;
  }
}

const OFFICE_LAT = parseFloat(process.env.OFFICE_LAT) || 19.1589;
const OFFICE_LNG = parseFloat(process.env.OFFICE_LNG) || 72.838645;
const OFFICE_RADIUS = parseInt(process.env.OFFICE_RADIUS, 10) || 2000;

function isNearOffice(latitude, longitude) {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return false;
  const toRad = (v) => (v * Math.PI) / 180;
  const dLat = toRad(latitude - OFFICE_LAT);
  const dLng = toRad(longitude - OFFICE_LNG);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(OFFICE_LAT)) * Math.cos(toRad(latitude)) * Math.sin(dLng / 2) ** 2;
  const distanceM = 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return distanceM <= OFFICE_RADIUS;
}

module.exports = {
  resolveLocation,
  getLocationFailure,
  setRendererLocationProvider,
  isNearOffice,
  OFFICE_LAT,
  OFFICE_LNG,
  OFFICE_RADIUS
};
