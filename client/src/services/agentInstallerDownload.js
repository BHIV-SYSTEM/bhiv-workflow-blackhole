import { API_URL, getAuthToken } from '@/lib/api';

// Fallback only when /agent/installer/info is unreachable — the server's
// fileName/version from that endpoint is always preferred.
const DEFAULT_FILE_NAME = 'Employee Activity Agent Setup 1.3.5.exe';

function authHeaders(token) {
  return token ? { 'x-auth-token': token, Authorization: `Bearer ${token}` } : {};
}

/**
 * GET /agent/installer/info — latest installer metadata from the server:
 * fileName, fileSize, sha256, version, available.
 * Works with or without a token (the route is unauthenticated).
 */
export async function fetchInstallerInfo() {
  const res = await fetch(`${API_URL}/agent/installer/info`, {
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
    throw new Error(`Failed to download agent installer: ${errorDetail}`);
  }
  return res.json().catch(() => null);
}

/**
 * Start a direct native browser download of the desktop-agent installer so
 * Chrome/Edge immediately shows its native Download Manager with progress bar,
 * instead of buffering ~78 MB silently in JS memory before saving.
 *
 * Still performs the fast /agent/installer/info preflight first so a missing
 * installer surfaces a clear UI error instead of downloading a JSON 404.
 *
 * Returns { fileName, size, version, url, started }.
 */
export async function downloadAgentInstaller() {
  const token = getAuthToken();
  if (!token) {
    throw new Error('Authentication required: Please log in to your Niyantran account before downloading the desktop agent.');
  }

  const info = await fetchInstallerInfo();
  if (info && info.available === false) {
    throw new Error('Agent installer package is not available on the server.');
  }

  const fileName = (info && info.fileName) || DEFAULT_FILE_NAME;
  const fileSize = typeof info?.fileSize === 'number' ? info.fileSize : 0;
  const version = info?.version || null;
  const downloadEndpoint = `${API_URL}/agent/installer/download`;

  const a = document.createElement('a');
  a.style.display = 'none';
  a.href = downloadEndpoint;
  a.setAttribute('download', fileName);
  document.body.appendChild(a);
  a.click();
  a.remove();

  return { fileName, size: fileSize, version, url: downloadEndpoint, verified: false, started: true };
}

export function openInstaller(url) {
  if (url) window.open(url, '_blank');
}
