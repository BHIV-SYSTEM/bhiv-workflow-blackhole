// Login regression tests: legacy accounts must be able to sign in even when
// the stored email differs in casing / surrounding whitespace, bcrypt (2a/2b/2y)
// and plaintext passwords both work, empty passwords are rejected, and
// deactivated accounts stay blocked.
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-auth-login';

jest.mock('../models/User', () => ({ findOne: jest.fn() }));
jest.mock('../services/karmaClient', () => ({
  signalUserLogin: jest.fn().mockResolvedValue(undefined),
  signalUserLogout: jest.fn().mockResolvedValue(undefined),
  signalSessionResume: jest.fn().mockResolvedValue(undefined),
  signalTaskCreated: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../services/ems_signals', () => ({
  initializeEmployee: jest.fn(),
  stopTracking: jest.fn(),
}));

const express = require('express');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const authRoutes = require('../routes/auth');

const app = express();
app.use(express.json());
app.use('/api/auth', authRoutes);

const makeUser = (overrides = {}) => ({
  _id: '65f000000000000000000001',
  name: 'Legacy Student',
  email: 'student@bhiv.com',
  password: 'secret123',
  role: 'User',
  department: 'dept1',
  stillExist: 1,
  ...overrides,
});

// Simulate Mongo matching the stored record against the regex query the route
// builds, so the test covers the case/whitespace tolerant lookup end-to-end.
function mockStoredUser(stored) {
  User.findOne.mockImplementation(async (query) => {
    if (!stored) return null;
    const rx = query?.email?.$regex;
    if (!rx) return null;
    return rx.test(stored.email) ? stored : null;
  });
}

describe('POST /api/auth/login', () => {
  beforeEach(() => {
    User.findOne.mockReset();
  });

  it('logs in a bcrypt account when email has different casing and whitespace', async () => {
    const hash = await bcrypt.hash('secret123', 4);
    mockStoredUser(makeUser({ email: '  Legacy.Student@BHIV.com ', password: hash }));

    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: '  legacy.student@bhiv.com  ', password: 'secret123' });

    expect(res.status).toBe(200);
    expect(res.body.token).toBeTruthy();
    expect(res.body.user.email).toBe('  Legacy.Student@BHIV.com ');
    expect(User.findOne).toHaveBeenCalledWith({
      email: { $regex: expect.any(RegExp) },
    });
  });

  it('accepts a plaintext legacy password', async () => {
    mockStoredUser(makeUser({ email: 'student@bhiv.com', password: 'plain-password' }));

    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'STUDENT@BHIV.COM', password: 'plain-password' });

    expect(res.status).toBe(200);
    expect(res.body.token).toBeTruthy();
  });

  it('treats the email as a literal (escapes regex specials)', async () => {
    mockStoredUser(makeUser({ email: 'student+test@bhiv.com', password: 'secret123' }));

    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'student+test@bhiv.com', password: 'secret123' });

    expect(res.status).toBe(200);
    const rx = User.findOne.mock.calls[0][0].email.$regex;
    expect(rx.test('studentXXXXtest@bhiv.com')).toBe(false);
  });

  it('rejects an empty password without querying the database', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'student@bhiv.com', password: '' });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Invalid credentials');
    expect(User.findOne).not.toHaveBeenCalled();
  });

  it('rejects a wrong bcrypt password and a missing stored password', async () => {
    const hash = await bcrypt.hash('correct-password', 4);
    mockStoredUser(makeUser({ password: hash }));
    const wrong = await request(app)
      .post('/api/auth/login')
      .send({ email: 'student@bhiv.com', password: 'wrong-password' });
    expect(wrong.status).toBe(400);

    mockStoredUser(makeUser({ password: '' }));
    const emptyStored = await request(app)
      .post('/api/auth/login')
      .send({ email: 'student@bhiv.com', password: 'anything' });
    expect(emptyStored.status).toBe(400);
  });

  it('blocks deactivated accounts (numeric or string zero)', async () => {
    mockStoredUser(makeUser({ stillExist: 0 }));
    const numeric = await request(app)
      .post('/api/auth/login')
      .send({ email: 'student@bhiv.com', password: 'secret123' });
    expect(numeric.status).toBe(403);
    expect(numeric.body.code).toBe('ACCOUNT_DEACTIVATED');

    mockStoredUser(makeUser({ stillExist: '0' }));
    const stringy = await request(app)
      .post('/api/auth/login')
      .send({ email: 'student@bhiv.com', password: 'secret123' });
    expect(stringy.status).toBe(403);
    expect(stringy.body.code).toBe('ACCOUNT_DEACTIVATED');
  });

  it('returns 400 for unknown emails', async () => {
    mockStoredUser(null);
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'nobody@bhiv.com', password: 'secret123' });
    expect(res.status).toBe(400);
  });
});
