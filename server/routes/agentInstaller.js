const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const INSTALLER_FILE_NAME = 'Employee Activity Agent Setup 1.2.1.exe';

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
// read). Falls back to '1.2.0' only if the file is unreadable (e.g. the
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

/**
 * Resolve the installer file location.
 * Priority: AGENT_INSTALLER_PATH env (absolute, or relative to the server's
 * working directory) → newest versioned Setup exe in employee-agent/dist →
 * repo-relative fallback used for local-dev diagnostics.
 */
function resolveInstallerPath() {
  const fromEnv = (process.env.AGENT_INSTALLER_PATH || '').trim();
  if (fromEnv) {
    return path.isAbsolute(fromEnv) ? fromEnv : path.resolve(process.cwd(), fromEnv);
  }
  try {
    const distDir = path.dirname(DEFAULT_INSTALLER_PATH);
    const candidates = fs.readdirSync(distDir)
      .map((name) => ({ name, full: path.join(distDir, name), version: versionFromFileName(name) }))
      .filter((candidate) => candidate.version);
    if (candidates.length) {
      candidates.sort((a, b) => compareVersions(b.version, a.version) || b.name.localeCompare(a.name));
      return candidates[0].full;
    }
  } catch {
    // dist folder may not ship with the server image; fall through to the
    // documented default so the 404 diagnostics remain useful.
  }
  return DEFAULT_INSTALLER_PATH;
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

router.get('/info', (req, res) => {
  const meta = getInstallerMeta();
  const fileName = meta.fileName || INSTALLER_FILE_NAME;
  return res.status(200).json({ success: true, ...meta, downloadUrl: '/api/agent/installer/download', instructions: [`Download and run "${fileName}".`, 'Follow the installer prompts; the agent starts automatically in the system tray.', 'Log in with your Niyantran account inside the agent to begin monitoring.'] });
});

router.get('/download', (req, res) => {
  const installerPath = resolveInstallerPath();
  if (!fs.existsSync(installerPath)) {
    // Ops-visible diagnostics: the 404 body tells us exactly which path was
    // checked and whether AGENT_INSTALLER_PATH was set in the container.
    console.warn(`[agent-installer] Installer NOT FOUND at "${installerPath}" (AGENT_INSTALLER_PATH=${process.env.AGENT_INSTALLER_PATH || 'unset'})`);
    return res.status(404).json({
      error: 'Agent installer package not found on server',
      code: 'INSTALLER_NOT_FOUND',
      installerPath,
    });
  }
  const filename = path.basename(installerPath);
  res.setHeader('Content-Type', 'application/vnd.microsoft.portable-executable');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  return res.sendFile(installerPath, (err) => {
    if (err && !res.headersSent) {
      console.error(`[agent-installer] Failed to stream "${installerPath}": ${err.message}`);
      res.status(404).json({
        error: 'Agent installer package not found on server',
        code: 'INSTALLER_NOT_FOUND',
        installerPath,
      });
    }
  });
});

module.exports = router;
