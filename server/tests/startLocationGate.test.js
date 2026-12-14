const request = require('supertest');
const express = require('express');

const employeeId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const mockAttendanceFindOne = jest.fn();

jest.mock('../middleware/auth', () => (req, res, next) => {
  req.user = { id: employeeId };
  next();
});
// Routes destructure named gates (floorManagerOrAboveAuth, ...) off this
// module — the mock must expose them or the router cannot mount.
jest.mock('../middleware/adminAuth', () => {
  const pass = (req, res, next) => next();
  return Object.assign(pass, {
    managerOrAboveAuth: pass,
    superAdminAuth: pass,
    adminOnlyAuth: pass,
    floorManagerOrAboveAuth: pass
  });
});
jest.mock('../models/Attendance', () => ({ findOne: mockAttendanceFindOne }));
jest.mock('../models/DailyAttendance', () => ({ findOne: jest.fn() }));
jest.mock('../models/DeviceSession', () => ({ findOneAndUpdate: jest.fn() }));
jest.mock('../models/User', () => ({
  findById: jest.fn(() => ({
    select: () => ({ lean: async () => ({ role: 'User', isActive: true, stillExist: 1 }) })
  }))
}));
jest.mock('../models/UserTag', () => ({}));
jest.mock('../models/WorkSession', () => ({
  findOne: jest.fn(),
  findOneAndUpdate: jest.fn(),
  updateOne: jest.fn()
}));
jest.mock('../models/Aim', () => ({ findOne: jest.fn(), updateOne: jest.fn() }));
jest.mock('../models/Progress', () => ({}));
jest.mock('../services/karmaClient', () => ({
  signalNormalActivity: jest.fn(),
  signalLateCheckin: jest.fn(),
  signalExcessiveIdle: jest.fn()
}));
jest.mock('../utils/reverseGeocode', () => ({ reverseGeocode: jest.fn() }));

const router = require('../routes/attendance');
const app = express();
app.use(express.json());
app.use('/api/attendance', router);

const goodLocation = {
  latitude: 19.158751,
  longitude: 72.838696,
  accuracy: 0,
  timestamp: new Date().toISOString()
};

beforeEach(() => {
  mockAttendanceFindOne.mockResolvedValue(null);
});

describe('Start Day exact-location gate', () => {
  test('applies the same gate to the legacy start route', async () => {
    const response = await request(app)
      .post('/api/attendance/start')
      .send({ ...goodLocation, accuracy: 5000 })
      .expect(400);

    expect(response.body.code).toBe('LOCATION_ACCURACY_INSUFFICIENT');
    expect(mockAttendanceFindOne).not.toHaveBeenCalled();
  });

  test('rejects city-level/IP-grade coordinates before recording attendance', async () => {
    const response = await request(app)
      .post(`/api/attendance/start-day/${employeeId}`)
      .send({ ...goodLocation, accuracy: 5000 })
      .expect(400);

    expect(response.body).toMatchObject({
      code: 'LOCATION_ACCURACY_INSUFFICIENT',
      error: expect.stringContaining('precise location')
    });
    expect(mockAttendanceFindOne).not.toHaveBeenCalled();
  });

  test('rejects a missing location before recording attendance', async () => {
    const response = await request(app)
      .post(`/api/attendance/start-day/${employeeId}`)
      .send({})
      .expect(400);

    expect(response.body.code).toBe('LOCATION_PERMISSION_REQUIRED');
    expect(mockAttendanceFindOne).not.toHaveBeenCalled();
  });

  test('lets a GPS-grade reading through to the desktop-agent check', async () => {
    const response = await request(app)
      .post(`/api/attendance/start-day/${employeeId}`)
      .send(goodLocation)
      .expect(400);

    expect(response.body.code).toBe('AGENT_REQUIRED');
    expect(mockAttendanceFindOne).not.toHaveBeenCalled();
  });
});
