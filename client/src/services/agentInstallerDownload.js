import { API_URL, getAuthToken } from '@/lib/api';

// Fallback only when /agent/installer/info is unreachable — the server's
// fileName/version from that endpoint is always preferred.
const DEFAULT_FILE_NAMES = {
  win32: 'Employee Activity Agent Setup 1.3.5.exe',
  darwin: 'Employee Activity Agent-1.3.5-universal.dmg',
  linux: 'Employee Activity Agent-1.3.5.AppImage',
};

function authHeaders(token) {
  return token ? { 'x-auth-token': token, Authorization: `Bearer ${token}` } : {};
}

export function detectClientPlatform() {
  if (typeof navigator === 'undefined') return 'win32';
  const ua = (navigator.userAgent || navigator.platform || '').toLowerCase();
  if (ua.includes('mac') || ua.includes('darwin')) return 'darwin';
  if (ua.includes('linux') && !ua.includes('android')) return 'linux';
  return 'win32';
}

function normalizeDownloadTarget(targetOrPlatform, explicitFormat = null) {
  const val = String(targetOrPlatform || '').trim().toLowerCase();
  if (val === 'dmg' || val === 'darwin' || val === 'mac' || val === 'macos') {
    return { platform: 'darwin', format: 'dmg' };
  }
  if (val === 'deb') return { platform: 'linux', format: 'deb' };
  if (val === 'appimage') return { platform: 'linux', format: 'appimage' };
  if (val === 'linux') {
    return { platform: 'linux', format: explicitFormat || 'appimage' };
  }
  if (val === 'exe' || val === 'win32' || val === 'win' || val === 'windows') {
    return { platform: 'win32', format: 'exe' };
  }
  const detected = detectClientPlatform();
  return {
    platform: detected,
    format: explicitFormat || (detected === 'darwin' ? 'dmg' : detected === 'linux' ? 'appimage' : 'exe'),
  };
}

export const PLATFORM_DOWNLOAD_OPTIONS = [
  { id: 'win32', platform: 'win32', format: 'exe', osName: 'Windows', extLabel: '.exe', label: 'Windows (.exe)' },
  { id: 'darwin', platform: 'darwin', format: 'dmg', osName: 'macOS', extLabel: '.dmg', label: 'macOS (.dmg)' },
  { id: 'linux-appimage', platform: 'linux', format: 'appimage', osName: 'Linux', extLabel: '.AppImage', label: 'Linux (.AppImage)' },
  { id: 'linux-deb', platform: 'linux', format: 'deb', osName: 'Linux', extLabel: '.deb', label: 'Linux (.deb)' },
];

export function getPlatformDownloadTarget(targetOrPlatform = null, explicitFormat = null) {
  const { platform, format } = normalizeDownloadTarget(targetOrPlatform, explicitFormat);
  return (
    PLATFORM_DOWNLOAD_OPTIONS.find((opt) => opt.platform === platform && opt.format === format) ||
    PLATFORM_DOWNLOAD_OPTIONS.find((opt) => opt.platform === platform) ||
    PLATFORM_DOWNLOAD_OPTIONS[0]
  );
}

/**
 * GET /agent/installer/info — latest installer metadata from the server:
 * fileName, fileSize, sha256, version, available, availablePlatforms.
 * Works with or without a token (the route is unauthenticated).
 */
export async function fetchInstallerInfo(targetOrPlatform = null, explicitFormat = null) {
  const { platform, format } = normalizeDownloadTarget(targetOrPlatform, explicitFormat);
  const params = new URLSearchParams({ platform });
  if (platform === 'linux' && format) params.set('format', format);

  const res = await fetch(`${API_URL}/agent/installer/info?${params.toString()}`, {
    method: 'GET',
    headers: authHeaders(getAuthToken()),
  });
  if (!res.ok) {
    let errorDetail = `HTTP ${res.status}`;
    try {
      const errJson = await res.json();
      errorDetail = errJson.error || errJson.message || errorDetail;
    } catch {
      // Non-JSON error response; fall back to HTTP status.
    }
    throw new Error(`Failed to fetch installer info: ${errorDetail}`);
  }
  return res.json().catch(() => null);
}

/**
 * Start a direct native browser download of the desktop-agent installer so
 * Chrome/Edge/Safari immediately shows its native Download Manager with
 * progress bar, instead of buffering ~78 MB silently in JS memory before saving.
 *
 * Returns { fileName, size, version, platform, format, url, started }.
 */
export async function downloadAgentInstaller(targetOrPlatform = null, explicitFormat = null) {
  const token = getAuthToken();
  if (!token) {
    throw new Error('Authentication required: Please log in to your Niyantran account before downloading the desktop agent.');
  }

  const { platform, format } = normalizeDownloadTarget(targetOrPlatform, explicitFormat);
  const info = await fetchInstallerInfo(platform, format);
  if (info && info.available === false) {
    const label = platform === 'darwin' ? 'macOS' : platform === 'linux' ? `Linux (${format})` : 'Windows';
    throw new Error(`The ${label} installer package is not uploaded on the server yet.`);
  }

  const fileName = (info && info.fileName) || DEFAULT_FILE_NAMES[platform] || DEFAULT_FILE_NAMES.win32;
  const fileSize = typeof info?.fileSize === 'number' ? info.fileSize : 0;
  const version = info?.version || null;
  const params = new URLSearchParams({ platform });
  if (platform === 'linux' && format) params.set('format', format);
  const downloadEndpoint = `${API_URL}/agent/installer/download?${params.toString()}`;

  const a = document.createElement('a');
  a.style.display = 'none';
  a.href = downloadEndpoint;
  a.setAttribute('download', fileName);
  document.body.appendChild(a);
  a.click();
  a.remove();

  return { fileName, size: fileSize, version, platform, format, url: downloadEndpoint, verified: false, started: true };
}

export function openInstaller(url) {
  if (url) window.open(url, '_blank');
}
