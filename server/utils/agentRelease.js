/**
 * Agent release / version policy helpers.
 *
 * Single source of truth for:
 *  - which installer artifact is served (newest Setup X.Y.Z.exe),
 *  - what the latest approved version is (derived from that artifact),
 *  - what the minimum supported version is (AgentReleasePolicy doc),
 *  - whether a given installed version must / may update.
 *
 * Used by the installer routes, the agent heartbeat (update notifications)
 * and the ingest gates that refuse monitoring from outdated agents.
 */

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const AgentReleasePolicy = require('../models/AgentReleasePolicy');

// Documented fallback only: resolveInstallerPath() globs the newest
// "Setup X.Y.Z.exe" on disk, and getInstallerMeta() reports that artifact's
// version. Kept in sync with employee-agent/package.json.
const INSTALLER_FILE_NAME = 'Employee Activity Agent Setup 1.3.3.exe';

// Version embedded in an artifact name: "Employee Activity Agent Setup 1.2.3.exe"
// -> "1.2.3". The served artifact is the source of truth for the advertised
// version so the web UI can never offer an update we cannot actually deliver
// (e.g. package.json ahead of the newest exe in dist).
function versionFromFileName(name) {
  const match = /Setup\s+(\d+(?:\.\d+)*(?:[-+][\w.-]+)?)\.exe$/i.exec(name || '');
  return match ? match[1] : null;
}

// Numeric segment comparison (1.10.0 > 1.9.0), non-numeric segments compared
// lexically. Returns 0 when equal or unparsable.
function compareVersions(a, b) {
  const pa = String(a || '').split('.');
  const pb = String(b || '').split('.');
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const na = parseInt(pa[i], 10);
    const nb = parseInt(pb[i], 10);
    if (Number.isNaN(na) || Number.isNaN(nb)) {
      const sa = pa[i] || '';
      const sb = pb[i] || '';
      if (sa !== sb) return sa < sb ? -1 : 1;
    } else if (na !== nb) {
      return na < nb ? -1 : 1;
    }
  }
  return 0;
}

// Real agent version, read from employee-agent/package.json (cached on first
// read). Falls back to '1.2.1' only if the file is unreadable (e.g. the
// server Docker image ships just server/, so the repo path may not exist there).
let agentVersionCache = null;
function getAgentVersion() {
  if (agentVersionCache) return agentVersionCache;
  try {
    const pkgPath = path.resolve(__dirname, '../../employee-agent/package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    if (pkg && pkg.version) agentVersionCache = String(pkg.version);
  } catch (e) {
    // Leave the cache unset so a later read can succeed (e.g. volume mounted).
  }
  return agentVersionCache || '1.2.1';
}

// Local-dev default: the electron-builder output inside the repo.
// (employee-agent/dist is gitignored and NOT part of the Docker build context
//  — server/Dockerfile builds with context `server/` — so production must point
//  AGENT_INSTALLER_PATH at a bind-mounted copy of the exe. See
//  docker-compose.production.template.yml → backend.volumes.)
const DEFAULT_INSTALLER_PATH = path.resolve(__dirname, '../../employee-agent/dist', INSTALLER_FILE_NAME);

// Newest versioned Setup exe inside a directory (null when none exist).
function newestInstallerIn(dir) {
  try {
    const candidates = fs.readdirSync(dir)
      .map((name) => ({ name, full: path.join(dir, name), version: versionFromFileName(name) }))
      .filter((candidate) => candidate.version);
    if (candidates.length) {
      candidates.sort((a, b) => compareVersions(b.version, a.version) || b.name.localeCompare(a.name));
      return candidates[0].full;
    }
  } catch {
    // Directory may not ship with the server image; caller falls back.
  }
  return null;
}

/**
 * Resolve the installer file location.
 * Priority:
 *   1. AGENT_INSTALLER_PATH pointing at an existing file (legacy behaviour),
 *   2. AGENT_INSTALLER_PATH pointing at a directory (or a stale file path —
 *      its parent directory is scanned, so a version bump never breaks
 *      downloads while the compose file still names the old file),
 *   3. newest versioned Setup exe in employee-agent/dist,
 *   4. repo-relative fallback used for local-dev diagnostics.
 */
function resolveInstallerPath() {
  const fromEnv = (process.env.AGENT_INSTALLER_PATH || '').trim();
  if (fromEnv) {
    const resolved = path.isAbsolute(fromEnv) ? fromEnv : path.resolve(process.cwd(), fromEnv);
    try {
      const stats = fs.statSync(resolved);
      if (stats.isFile()) return resolved;
      if (stats.isDirectory()) {
        return newestInstallerIn(resolved) || resolved;
      }
    } catch {
      // Not present: scan the parent directory for a newer versioned exe so a
      // stale filename in AGENT_INSTALLER_PATH cannot 404 the download.
      const found = newestInstallerIn(path.dirname(resolved));
      if (found) return found;
    }
    return resolved;
  }
  const found = newestInstallerIn(path.dirname(DEFAULT_INSTALLER_PATH));
  return found || DEFAULT_INSTALLER_PATH;
}

// The exe is ~77 MB; hashing it on every /info poll would waste seconds of CPU
// per request. Cache the metadata keyed by resolved path + size + mtime.
const metaCache = new Map();

function getInstallerMeta() {
  const installerPath = resolveInstallerPath();
  try {
    const stats = fs.statSync(installerPath);
    if (!stats.isFile()) {
      return { available: false, version: getAgentVersion(), platform: 'win32-x64', installerPath };
    }
    const cacheKey = `${stats.size}:${stats.mtimeMs}`;
    const cached = metaCache.get(installerPath);
    if (cached && cached.key === cacheKey) {
      return { ...cached.meta, installerPath };
    }
    const sha256 = crypto.createHash('sha256')
      .update(fs.readFileSync(installerPath))
      .digest('hex')
      .toUpperCase();
    const fileName = path.basename(installerPath);
    const meta = {
      available: true,
      fileName,
      format: 'exe',
      fileSize: stats.size,
      sizeBytes: stats.size,
      sha256,
      version: versionFromFileName(fileName) || getAgentVersion(),
      platform: 'win32-x64',
      lastModified: stats.mtime.toISOString(),
      supportsSilentInstall: true,
    };
    metaCache.set(installerPath, { key: cacheKey, meta });
    return { ...meta, installerPath };
  } catch {
    return { available: false, version: getAgentVersion(), platform: 'win32-x64', installerPath };
  }
}

// ── Release policy (minimum supported version) ─────────────────────────────
// Cached for 30 s so the 30 s agent heartbeats do not turn into one policy
// query per agent per tick. updateReleasePolicy() invalidates the cache.
let policyCache = null;
let policyCacheAt = 0;
let policyInFlight = null;

async function getReleasePolicy() {
  const now = Date.now();
  if (policyCache && now - policyCacheAt < 30_000) return policyCache;
  if (policyInFlight) return policyInFlight;
  // Fail fast while the DB is not connected (unit tests mount the route
  // without a database): a buffering findOne would stall the request for
  // bufferTimeoutMS before erroring. Defaults == schema defaults, so the
  // first seconds after boot report the same policy the DB would return.
  const mongoose = require('mongoose');
  if (mongoose.connection.readyState !== 1) {
    policyCache = policyCache || { minimum_supported_version: '1.2.1', release_notes: '' };
    policyCacheAt = now;
    return policyCache;
  }
  policyInFlight = AgentReleasePolicy.getPolicy()
    .then((policy) => {
      policyCache = policy;
      policyCacheAt = Date.now();
      return policy;
    })
    .catch((error) => {
      console.warn('[agent-release] policy read failed:', error.message);
      // Keep the last known-good policy (or schema defaults on first failure).
      policyCache = policyCache || { minimum_supported_version: '1.2.1', release_notes: '' };
      policyCacheAt = Date.now();
      return policyCache;
    })
    .finally(() => {
      policyInFlight = null;
    });
  return policyInFlight;
}

function invalidateReleasePolicy() {
  policyCache = null;
  policyCacheAt = 0;
}

/**
 * Evaluate an installed version against the server's release policy.
 * Never trusts the client: the comparison always runs against the server's
 * own latest artifact + minimum supported version.
 *
 * @param {string|null} installedVersion version reported by the agent
 * @returns {Promise<object>} release decision payload
 */
async function evaluateAgentVersion(installedVersion) {
  const [meta, policy] = await Promise.all([getInstallerMeta(), getReleasePolicy()]);
  const latest = meta.version || getAgentVersion();
  const minimum = policy.minimum_supported_version || '1.2.1';
  const installed = installedVersion ? String(installedVersion) : null;

  const updateRequired = installed ? compareVersions(installed, minimum) < 0 : false;
  const updateAvailable = installed ? compareVersions(installed, latest) < 0 : false;

  return {
    installed_version: installed,
    latest_version: latest,
    minimum_supported_version: minimum,
    update_available: updateAvailable,
    update_required: updateRequired,
    installer_available: meta.available === true,
    file_name: meta.fileName || null,
    size_bytes: meta.sizeBytes || null,
    sha256: meta.sha256 || null,
    download_url: '/api/agent/installer/download',
    platform: meta.platform || 'win32-x64',
    release_notes: policy.release_notes || ''
  };
}

module.exports = {
  INSTALLER_FILE_NAME,
  versionFromFileName,
  compareVersions,
  getAgentVersion,
  resolveInstallerPath,
  getInstallerMeta,
  getReleasePolicy,
  invalidateReleasePolicy,
  evaluateAgentVersion,
};
