const express = require('express');
const request = require('supertest');
const agentInstallerRoutes = require('../routes/agentInstaller');

const app = express();
app.use('/api/agent/installer', agentInstallerRoutes);

describe('V1 agent installer', () => {
  it('advertises the committed 1.1.0 artifact', async () => {
    const res = await request(app).get('/api/agent/installer/info').expect(200);

    expect(res.body.available).toBe(true);
    expect(res.body.version).toBe('1.1.0');
    expect(res.body.fileName).toBe('Employee Activity Agent Setup 1.1.0.exe');
    expect(res.body.downloadUrl).toBe('/api/agent/installer/download');
  });
});
