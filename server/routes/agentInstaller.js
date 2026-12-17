const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const auth = require('../middleware/auth');
const { floorManagerOrAboveAuth } = require('../middleware/adminAuth');
const {
  INSTALLER_FILE_NAME,
  resolveInstallerPath,
  getInstallerMeta,
  getAgentVersion,
  getReleasePolicy,
  invalidateReleasePolicy,
  evaluateAgentVersion,
} = require('../utils/agentRelease');

// GET /api/agent/installer/info — artifact metadata + release policy.
// The newest Setup X.Y.Z.exe on disk is the source of truth for the latest
// version; minimum_supported_version comes from the AgentReleasePolicy doc.
router.get('/info', async (req, res) => {
  try {
    const meta = getInstallerMeta();
    const policy = await getReleasePolicy();
    const fileName = meta.fileName || INSTALLER_FILE_NAME;
    return res.status(200).json({
      success: true,
      ...meta,
      // Release policy so the website's Download/Update buttons and the
      // in-agent updater can decide against the server's rules, not guesses.
      minimum_supported_version: policy.minimum_supported_version,
      release_notes: policy.release_notes || '',
      downloadUrl: '/api/agent/installer/download',
      instructions: [`Download and run "${fileName}".`, 'Follow the installer prompts; the agent starts automatically in the system tray.', 'Log in with your Niyantran account inside the agent to begin monitoring.']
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
    const release = await evaluateAgentVersion(installed);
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
// Re-exported for tests and internal callers that previously required these
// helpers from the route module.
module.exports.getAgentVersion = getAgentVersion;
module.exports.getInstallerMeta = getInstallerMeta;
