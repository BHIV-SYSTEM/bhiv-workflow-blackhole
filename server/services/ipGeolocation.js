/**
 * Server-side IP → locality lookup.
 *
 * Used for exactly ONE purpose: proving that a workday is Remote. A network
 * address that resolves far outside the office geofence conclusively excludes
 * the office, so an employee on a PC with no GPS hardware can start a Work
 * From Home day without a device fix.
 *
 * It can never prove Office: a city-level centroid (typically 5–50 km of
 * error) is never precise enough for that, and the Start Day office path
 * still requires the office network address or a GPS-grade fix.
 *
 * Results are cached per address because the upstream free service is rate
 * limited (45 requests/minute).
 */
const REMOTE_TTL_MS = 10 * 60 * 1000;
const LOOKUP_TIMEOUT_MS = 4000;

const cache = new Map(); // ip -> { value, expiresAt }

const isLoopbackIp = (ip) => ip === '127.0.0.1' || ip === '::1' || ip === 'localhost';

// Private / link-local addresses are not routable on the public internet, so
// they can never be looked up — and must never be treated as an attestation.
const isPrivateIp = (ip) => {
  const value = String(ip || '').replace(/^::ffff:/, '');
  if (value.startsWith('10.')) return true;
  if (value.startsWith('192.168.')) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(value)) return true;
  if (value.startsWith('169.254.')) return true;
  if (value === '::1' || value === 'localhost') return true;
  return false;
};

/**
 * Returns { city, region, country, latitude, longitude, locality } for a
 * public address, or null when the address is local, private, unresolvable
 * or the lookup service is unavailable. Never throws.
 */
async function lookupIpLocality(ipAddress) {
  const ip = String(ipAddress || '').replace(/^::ffff:/, '').trim();
  if (!ip || isLoopbackIp(ip) || isPrivateIp(ip)) return null;

  const now = Date.now();
  const hit = cache.get(ip);
  if (hit && hit.expiresAt > now) return hit.value;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), LOOKUP_TIMEOUT_MS);
    const response = await fetch(
      `http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,message,city,regionName,country,lat,lon`,
      { signal: controller.signal }
    );
    clearTimeout(timer);

    if (!response.ok) return null;
    const data = await response.json();
    if (!data || data.status !== 'success') return null;

    const latitude = Number(data.lat);
    const longitude = Number(data.lon);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;

    const parts = [data.city, data.regionName, data.country].filter(Boolean);
    const value = {
      city: data.city || null,
      region: data.regionName || null,
      country: data.country || null,
      latitude,
      longitude,
      locality: parts.join(', ') || null
    };
    cache.set(ip, { value, expiresAt: Date.now() + REMOTE_TTL_MS });
    return value;
  } catch (error) {
    console.warn('⚠️ IP locality lookup unavailable:', error.message);
    return null;
  }
}

module.exports = { lookupIpLocality, isPrivateIp, isLoopbackIp };
