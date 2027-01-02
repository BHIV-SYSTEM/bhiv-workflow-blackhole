const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const auth = require('../middleware/auth');
const { floorManagerOrAboveAuth } = require('../middleware/adminAuth');
const {
  INSTALLER_FILE_NAME,
  normalizePlatform,
  resolveInstallerPath,
  getInstallerMeta,
  getAvailablePlatforms,
  getAgentVersion,
  getReleasePolicy,
  invalidateReleasePolicy,
  evaluateAgentVersion,
} = require('../utils/agentRelease');

function buildPlatformInstructions(platform, fileName) {
  if (platform === 'darwin') {
    return [
      `Download and open "${fileName}".`,
      'Drag Employee Activity Agent into your Applications folder and launch it.',
      'Grant Accessibility, Input Monitoring, Screen Recording, and Location permissions when prompted, then sign in.'
    ];
  }
  if (platform === 'linux') {
    return fileName.toLowerCase().endsWith('.deb')
      ? [
          `Download "${fileName}" and install it (e.g. sudo apt install ./${fileName}).`,
          'Launch Employee Activity Agent from your applications menu (X11 session recommended).',
          'Log in with your Niyantran account inside the agent to begin monitoring.'
        ]
      : [
          `Download "${fileName}", make it executable (chmod +x "${fileName}"), and run it.`,
          'Launch Employee Activity Agent (X11 session recommended for activity tracking).',
          'Log in with your Niyantran account inside the agent to begin monitoring.'
        ];
  }
  return [
    `Download and run "${fileName}".`,
    'Follow the installer prompts; the agent starts automatically in the system tray.',
    'Log in with your Niyantran account inside the agent to begin monitoring.'
  ];
}

function contentTypeForFile(filename) {
  const lower = String(filename || '').toLowerCase();
  if (lower.endsWith('.dmg')) return 'application/x-apple-diskimage';
  if (lower.endsWith('.deb')) return 'application/vnd.debian.binary-package';
  if (lower.endsWith('.appimage')) return 'application/octet-stream';
  return 'application/vnd.microsoft.portable-executable';
}

// GET /api/agent/installer/info — artifact metadata + release policy.
// Accepts optional ?platform=win32|darwin|linux and ?format=appimage|deb.
router.get('/info', async (req, res) => {
  try {
    const platform = normalizePlatform(req.query.platform);
    const format = req.query.format ? String(req.query.format) : null;
    const meta = getInstallerMeta(platform, format);
    const availablePlatforms = getAvailablePlatforms();
    const policy = await getReleasePolicy();
    const fileName = meta.fileName || INSTALLER_FILE_NAME;
    const params = new URLSearchParams();
    if (req.query.platform) params.set('platform', platform);
    if (format) params.set('format', format);
    const qs = params.toString();
    return res.status(200).json({
      success: true,
      ...meta,
      availablePlatforms,
      minimum_supported_version: policy.minimum_supported_version,
      release_notes: policy.release_notes || '',
      downloadUrl: `/api/agent/installer/download${qs ? `?${qs}` : ''}`,
      instructions: buildPlatformInstructions(platform, fileName)
    });
  } catch (error) {
    console.error('[agent-installer] info failed:', error);
    return res.status(500).json({ success: false, error: 'Failed to read installer info' });
  }
});

// GET /api/agent/installer/version?installed=1.2.0 — full release decision
// (latest vs minimum vs installed). Authenticated: used by the agent and the
// logged-in web app.
router.get('/version', auth, async (req, res) => {
  try {
    const installed = req.query.installed
      || (req.user && req.user.agentVersion)
      || null;
    const platform = normalizePlatform(req.query.platform);
    const release = await evaluateAgentVersion(installed, platform);
    return res.status(200).json({ success: true, release });
  } catch (error) {
    console.error('[agent-installer] version check failed:', error);
    return res.status(500).json({ success: false, error: 'Failed to evaluate agent version' });
  }
});

// PUT /api/agent/installer/policy — Admin/Manager only: set the minimum
// supported version and release notes. Invalidates the policy cache so the
// next heartbeat enforces the new floor.
router.put('/policy', auth, floorManagerOrAboveAuth, async (req, res) => {
  try {
    const AgentReleasePolicy = require('../models/AgentReleasePolicy');
    const policy = await AgentReleasePolicy.updatePolicy(req.body || {}, req.user.id);
    invalidateReleasePolicy();
    return res.status(200).json({ success: true, policy });
  } catch (error) {
    console.error('[agent-installer] policy update failed:', error);
    return res.status(400).json({ success: false, error: error.message || 'Failed to update release policy' });
  }
});

router.get('/download', (req, res) => {
  const platform = normalizePlatform(req.query.platform);
  const format = req.query.format ? String(req.query.format) : null;
  const installerPath = resolveInstallerPath(platform, format);
  if (!fs.existsSync(installerPath)) {
    // Ops-visible diagnostics: the 404 body tells us exactly which path was
    // checked and whether AGENT_INSTALLER_PATH was set in the container.
    console.warn(`[agent-installer] Installer NOT FOUND for ${platform} at "${installerPath}" (AGENT_INSTALLER_PATH=${process.env.AGENT_INSTALLER_PATH || 'unset'})`);
    return res.status(404).json({
      error: `Agent installer package for ${platform} not found on server`,
      code: 'INSTALLER_NOT_FOUND',
      platform,
      installerPath,
    });
  }
  const filename = path.basename(installerPath);
  res.setHeader('Content-Type', contentTypeForFile(filename));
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
// Re-exported for tests and internal callers that previously required these
// helpers from the route module.
module.exports.getAgentVersion = getAgentVersion;
module.exports.getInstallerMeta = getInstallerMeta;
