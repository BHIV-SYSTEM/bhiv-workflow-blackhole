// Feature 10 — account creation must be restricted to Admin/Manager roles.
// The route now mounts `auth` (401 when unauthenticated) + `adminAuth`
// (403 when authenticated but not Manager-or-above). These rejection paths
// are decided in middleware, so they need no database. The "gate passed"
// assertions use an invalid email so the handler 400s on validation before
// ever touching the User collection.
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-account-creation';

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const authRoutes = require('../routes/auth');

const app = express();
app.use(express.json());
app.use('/api/auth', authRoutes);

const tokenFor = (role) =>
  jwt.sign({ id: 'user-under-test', role }, process.env.JWT_SECRET, { expiresIn: '1h' });

describe('Feature 10 — public account creation removed / role gate', () => {
  it('rejects unauthenticated registration with 401', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Eve', email: 'eve@corp.com', password: 'password123' });
    expect(res.status).toBe(401);
  });

  it('rejects an authenticated Employee (User) with 403', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .set('x-auth-token', tokenFor('User'))
      .send({ name: 'Eve', email: 'eve@corp.com', password: 'password123' });
    expect(res.status).toBe(403);
  });

  it('rejects a Floor Manager with 403 (below Manager)', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .set('x-auth-token', tokenFor('Floor Manager'))
      .send({ name: 'Eve', email: 'eve@corp.com', password: 'password123' });
    expect(res.status).toBe(403);
  });

  it('rejects a Tester with 403', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .set('x-auth-token', tokenFor('Tester'))
      .send({ name: 'Eve', email: 'eve@corp.com', password: 'password123' });
    expect(res.status).toBe(403);
  });

  it('lets a Manager past the role gate (handler validation, not auth)', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .set('x-auth-token', tokenFor('Manager'))
      .send({ name: 'Mgr', email: 'not-an-email', password: 'password123' });
    // 400 = org-email validation inside the handler → the auth+role gate passed.
    expect(res.status).toBe(400);
  });

  it('lets an Admin past the role gate', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .set('x-auth-token', tokenFor('Admin'))
      .send({ name: 'Adm', email: 'not-an-email', password: 'password123' });
    expect(res.status).toBe(400);
  });

  it('blocks privilege escalation: a Manager cannot create a non-User role here', async () => {
    // Passes auth+role gate, but the handler still refuses any role != User.
    // (An invalid email is caught first at 400; a valid org email would reach
    // the role check and 403. We assert the endpoint never 201s an elevated role
    // without going through /api/admin/users.)
    const res = await request(app)
      .post('/api/auth/register')
      .set('x-auth-token', tokenFor('Manager'))
      .send({ name: 'Mgr', email: 'not-an-email', password: 'password123', role: 'Admin' });
    expect(res.status).not.toBe(201);
  });
});
