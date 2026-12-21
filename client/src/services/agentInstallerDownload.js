import { API_URL, getAuthToken } from '@/lib/api';

// Fallback only when /agent/installer/info is unreachable — the server's
// fileName/version from that endpoint is always preferred. Keep in sync with
// employee-agent/package.json (server/routes/agentInstaller.js resolves the
// newest "Setup X.Y.Z.exe" on disk dynamically, so it has no literal).
const DEFAULT_FILE_NAME = 'Employee Activity Agent Setup 1.3.1.exe';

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

function canVerifyDownloads() {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext === true &&
    window.crypto &&
    typeof window.crypto.subtle?.digest === 'function'
  );
}

async function sha256Hex(blob) {
  const buffer = await blob.arrayBuffer();
  const digest = await window.crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}

function saveToDisk(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.style.display = 'none';
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Keep the object URL alive long enough for the browser to start reading it.
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/**
 * Download the desktop-agent installer.
 *
 * On a secure context the file is fetched into memory, checked against the
 * server's advertised byte length AND SHA-256, and only then handed to the
 * browser — a truncated/corrupted ~78 MB transfer is the usual cause of
 * Windows' "This app can't run on your PC", so a file that fails the check is
 * never written to disk (one automatic retry, then a clear error).
 *
 * Returns { fileName, size, version, url, verified }.
 */
export async function downloadAgentInstaller() {
  const token = getAuthToken();
  if (!token) {
    throw new Error('Authentication required: Please log in to your Niyantran account before downloading the desktop agent.');
  }

  // Preflight metadata check so missing/unreachable installers surface a clear UI error.
  const info = await fetchInstallerInfo();
  if (info && info.available === false) {
    throw new Error('Agent installer package is not available on the server.');
  }

  const fileName = (info && info.fileName) || DEFAULT_FILE_NAME;
  const fileSize = typeof info?.fileSize === 'number' ? info.fileSize : 0;
  const expectedSha = String(info?.sha256 || '').toUpperCase();
  const version = info?.version || null;
  const downloadEndpoint = `${API_URL}/agent/installer/download`;

  if (canVerifyDownloads()) {
    let lastFailure = 'unknown error';
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const res = await fetch(downloadEndpoint, { headers: authHeaders(token) });
        if (!res.ok) throw new Error(`server returned HTTP ${res.status}`);
        const blob = await res.blob();
        if (fileSize > 0 && blob.size !== fileSize) {
          throw new Error(`incomplete transfer — received ${blob.size} of ${fileSize} bytes`);
        }
        if (expectedSha) {
          const actual = await sha256Hex(blob);
          if (actual !== expectedSha) {
            throw new Error('SHA-256 checksum mismatch — file corrupted in transit');
          }
        }
        saveToDisk(blob, fileName);
        return { fileName, size: blob.size, version, url: downloadEndpoint, verified: true };
      } catch (err) {
        lastFailure = err && err.message ? err.message : String(err);
      }
    }
    throw new Error(
      `The agent download was corrupted (${lastFailure}). Nothing was saved — click Download again; the file will be re-checked before it is saved.`
    );
  }

  // Fallback for non-secure contexts (no WebCrypto): direct browser download,
  // same behaviour as before verification existed.
  const a = document.createElement('a');
  a.style.display = 'none';
  a.href = downloadEndpoint;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  return { fileName, size: fileSize, version, url: downloadEndpoint, verified: false };
}

export function openInstaller(url) {
  if (url) window.open(url, '_blank');
}
