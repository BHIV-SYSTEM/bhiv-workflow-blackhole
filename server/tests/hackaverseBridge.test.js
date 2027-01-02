process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-hackaverse-bridge';

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const axios = require('axios');

const User = require('../models/User');
const hackaverseRouter = require('../routes/hackaverseProjects');

const adminToken = jwt.sign(
  { user: { id: 'admin1', role: 'Admin' }, id: 'admin1', role: 'Admin' },
  process.env.JWT_SECRET
);

const app = express();
app.use(express.json());
app.use('/api/hackaverse', hackaverseRouter);

describe('HackaVerse Niyantran bridge (/api/hackaverse)', () => {
  const origBaseUrl = process.env.HACKAVERSE_BASE_URL;
  const origApiKey = process.env.HACKAVERSE_API_KEY;

  beforeEach(() => {
    jest.spyOn(User, 'findById').mockReturnValue({
      select: () => ({
        lean: async () => ({ _id: 'admin1', role: 'Admin', isActive: true, stillExist: 1 })
      })
    });
  });

  afterEach(() => {
    if (origBaseUrl === undefined) delete process.env.HACKAVERSE_BASE_URL;
    else process.env.HACKAVERSE_BASE_URL = origBaseUrl;
    if (origApiKey === undefined) delete process.env.HACKAVERSE_API_KEY;
    else process.env.HACKAVERSE_API_KEY = origApiKey;
    jest.restoreAllMocks();
  });

  it('returns 503 for /products when HACKAVERSE_BASE_URL is missing', async () => {
    delete process.env.HACKAVERSE_BASE_URL;
    delete process.env.HACKAVERSE_API_KEY;

    const res = await request(app)
      .get('/api/hackaverse/products')
      .set('x-auth-token', adminToken)
      .expect(503);

    expect(res.body.success).toBe(false);
    expect(res.body.error).toMatch(/HACKAVERSE_BASE_URL/);
  });

  it('fetches public /api/products from HackaVerse without requiring HACKAVERSE_API_KEY', async () => {
    process.env.HACKAVERSE_BASE_URL = 'https://hackaverse.blackholeinfiverse.com';
    delete process.env.HACKAVERSE_API_KEY;

    const sampleProducts = [
      { key: 'niyantran', name: 'Niyantran', product_owner: 'Nupur', build_owner: null, status: 'active' },
      { key: 'parikshak', name: 'Parikshak', product_owner: 'Nupur', build_owner: null, status: 'active' }
    ];
    const getSpy = jest.spyOn(axios, 'get').mockResolvedValueOnce({
      data: { success: true, data: sampleProducts }
    });

    const res = await request(app)
      .get('/api/hackaverse/products')
      .set('x-auth-token', adminToken)
      .expect(200);

    expect(res.body.success).toBe(true);
    expect(res.body.source).toBe('hackaverse');
    expect(res.body.data).toHaveLength(2);
    expect(res.body.data[0].product_owner).toBe('Nupur');
    expect(getSpy).toHaveBeenCalledWith(
      'https://hackaverse.blackholeinfiverse.com/api/products',
      expect.objectContaining({ timeout: 10000 })
    );
  });

  it('reports products_reachable in /status even when HACKAVERSE_API_KEY is unset', async () => {
    process.env.HACKAVERSE_BASE_URL = 'https://hackaverse.blackholeinfiverse.com';
    delete process.env.HACKAVERSE_API_KEY;

    jest.spyOn(axios, 'get').mockResolvedValueOnce({
      data: { success: true, data: [{ key: 'setu' }, { key: 'niyantran' }] }
    });

    const res = await request(app)
      .get('/api/hackaverse/status')
      .set('x-auth-token', adminToken)
      .expect(200);

    expect(res.body.success).toBe(true);
    expect(res.body.data.products_configured).toBe(true);
    expect(res.body.data.products_reachable).toBe(true);
    expect(res.body.data.product_count).toBe(2);
    expect(res.body.data.configured).toBe(false);
  });
});

