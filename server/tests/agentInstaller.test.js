// The installer route now also carries auth middleware (release-policy
// endpoint), so the secret must exist before the module is required — the
// same convention every other route test uses.
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-agent-installer';

const express = require('express');
const request = require('supertest');
const fs = require('fs');
const path = require('path');
const agentInstallerRoutes = require('../routes/agentInstaller');

const app = express();
app.use('/api/agent/installer', agentInstallerRoutes);

/**
 * The newest versioned artifact actually present in employee-agent/dist.
 * The served artifact is the source of truth for the advertised version, so
 * the expectation is derived from disk instead of a hard-coded literal that
 * goes stale with every agent release (1.2.1 → 1.3.0 → …).
 */
function newestDistArtifact() {
  const distDir = path.resolve(__dirname, '../../employee-agent/dist');
  try {
    const artifacts = fs.readdirSync(distDir)
      .map((name) => {
        const match = /Setup\s+(\d+(?:\.\d+)*)\.exe$/i.exec(name);
        return match ? { name, version: match[1] } : null;
      })
      .filter(Boolean);
    if (artifacts.length === 0) return null;
    const cmp = (a, b) => {
      const pa = a.split('.');
      const pb = b.split('.');
      for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
        const na = parseInt(pa[i] || '0', 10);
        const nb = parseInt(pb[i] || '0', 10);
        if (na !== nb) return na - nb;
      }
      return 0;
    };
    artifacts.sort((x, y) => cmp(y.version, x.version));
    return artifacts[0];
  } catch {
    return null;
  }
}

describe('V1 agent installer', () => {
  it('advertises the newest versioned artifact on disk', async () => {
    const expected = newestDistArtifact();
    const res = await request(app).get('/api/agent/installer/info').expect(200);

    if (!expected) {
      // No artifact built in this environment — info must say so honestly
      // instead of advertising a file that cannot be downloaded.
      expect(res.body.available).toBe(false);
      return;
    }

    expect(res.body.available).toBe(true);
    expect(res.body.version).toBe(expected.version);
    expect(res.body.fileName).toBe(expected.name);
    expect(res.body.sha256).toMatch(/^[0-9a-f]{64}$/i);
    expect(res.body.fileSize).toBeGreaterThan(0);
    expect(res.body.downloadUrl).toBe('/api/agent/installer/download');
  });

  it('publishes the release policy alongside artifact metadata', async () => {
    const res = await request(app).get('/api/agent/installer/info').expect(200);
    expect(typeof res.body.minimum_supported_version).toBe('string');
    expect(res.body.minimum_supported_version).toMatch(/^\d+(\.\d+)*$/);
    expect(res.body.availablePlatforms).toBeDefined();
  });

  it('parses versions for Windows (.exe), macOS (.dmg), and Linux (.AppImage/.deb) artifacts', () => {
    const { versionFromFileName, normalizePlatform } = require('../utils/agentRelease');
    expect(normalizePlatform('mac')).toBe('darwin');
    expect(normalizePlatform('darwin')).toBe('darwin');
    expect(normalizePlatform('linux')).toBe('linux');
    expect(normalizePlatform(undefined)).toBe('win32');

    expect(versionFromFileName('Employee Activity Agent Setup 1.3.5.exe', 'win32')).toBe('1.3.5');
    expect(versionFromFileName('Employee Activity Agent-1.3.5-universal.dmg', 'darwin')).toBe('1.3.5');
    expect(versionFromFileName('Employee Activity Agent-1.3.5.AppImage', 'linux', 'appimage')).toBe('1.3.5');
    expect(versionFromFileName('employee-activity-agent_1.3.5_amd64.deb', 'linux', 'deb')).toBe('1.3.5');
    expect(versionFromFileName('Employee Activity Agent-1.3.5-universal.dmg', 'win32')).toBeNull();
  });
});
