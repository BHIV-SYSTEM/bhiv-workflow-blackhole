const request = require('supertest');
const express = require('express');

const mockEmployeeId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const mockAdminId = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const recordId = 'cccccccccccccccccccccccc';
const office = { latitude: 19.158751, longitude: 72.838696 };
let attendanceRecord;

const mockAttendanceFindOne = jest.fn();
const mockAttendanceFindOneAndUpdate = jest.fn();
const mockAttendanceFindById = jest.fn();
const mockDailyAttendanceFindOne = jest.fn();
const mockWorkSessionFindOne = jest.fn();
const mockWorkSessionUpdateOne = jest.fn();
const mockUserFindById = jest.fn();
const mockReverseGeocode = jest.fn();

jest.mock('../middleware/auth', () => (req, res, next) => {
  const isAdmin = req.get('x-test-role') === 'Admin';
  req.user = { id: isAdmin ? mockAdminId : mockEmployeeId, role: isAdmin ? 'Admin' : 'Employee' };
  next();
});
// The route files destructure named gates (e.g. floorManagerOrAboveAuth) off
// this module, so the mock must carry those properties or Express receives
// `undefined` as a middleware and the router fails to mount.
jest.mock('../middleware/adminAuth', () => {
  const adminGate = (req, res, next) => (
    req.user?.role === 'Admin' ? next() : res.status(403).json({ error: 'Admin access required' })
  );
  return Object.assign(adminGate, {
    managerOrAboveAuth: adminGate,
    superAdminAuth: adminGate,
    adminOnlyAuth: adminGate,
    floorManagerOrAboveAuth: adminGate
  });
});
jest.mock('../models/Attendance', () => ({
  findOne: mockAttendanceFindOne,
  findOneAndUpdate: mockAttendanceFindOneAndUpdate,
  findById: mockAttendanceFindById
}));
jest.mock('../models/DailyAttendance', () => ({ findOne: mockDailyAttendanceFindOne }));
jest.mock('../models/DeviceSession', () => ({ findOneAndUpdate: jest.fn() }));
jest.mock('../models/User', () => ({ findById: mockUserFindById }));
jest.mock('../models/UserTag', () => ({}));
jest.mock('../models/WorkSession', () => ({
  findOne: mockWorkSessionFindOne,
  updateOne: mockWorkSessionUpdateOne
}));
jest.mock('../models/Aim', () => ({ findOne: jest.fn(), updateOne: jest.fn() }));
jest.mock('../models/Progress', () => ({}));
jest.mock('../utils/reverseGeocode', () => ({ reverseGeocode: mockReverseGeocode }));
jest.mock('../utils/progressValidation', () => ({
  findDailyProgressStatus: jest.fn().mockResolvedValue({
    hasProgressContent: true,
    todayProgress: null
  }),
  validateAndRecordMissedProgressReason: jest.fn(),
  checkPreviousDayMissingProgress: jest.fn(),
  checkTodayAimStatus: jest.fn()
}));
jest.mock('../services/karmaClient', () => ({
  signalNormalActivity: jest.fn().mockResolvedValue(undefined),
  signalLateCheckin: jest.fn(),
  signalExcessiveIdle: jest.fn()
}));

const attendanceRouter = require('../routes/attendance');
const app = express();
app.use(express.json());
app.use('/api/attendance', attendanceRouter);

function makeQuery(value) {
  const query = {
    sort: () => query,
    select: () => Promise.resolve(value),
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject)
  };
  return query;
}

function makeRecord(overrides = {}) {
  return {
    _id: recordId,
    user: mockEmployeeId,
    date: new Date(),
    startDayTime: new Date(Date.now() - 8 * 60 * 60 * 1000),
    startDayLocation: {
      ...office,
      address: 'Original Start Day location',
      timestamp: new Date(Date.now() - 8 * 60 * 60 * 1000)
    },
    workLocationType: 'Office',
    locationVerificationStatus: 'Verified',
    locationClassificationAudit: [],
    save: jest.fn().mockResolvedValue(undefined),
    ...overrides
  };
}

function locationAtDistance(distance, accuracy = 0) {
  return {
    latitude: office.latitude + (distance / 6371000) * (180 / Math.PI),
    longitude: office.longitude,
    accuracy,
    timestamp: new Date().toISOString()
  };
}

function configureRecord(record) {
  attendanceRecord = record;
  mockAttendanceFindOne.mockImplementation((filter) => {
    if (filter.endDayTime?.$exists === true) {
      return makeQuery(attendanceRecord?.endDayTime ? attendanceRecord : null);
    }
    return makeQuery(attendanceRecord?.endDayTime ? null : attendanceRecord);
  });
  mockAttendanceFindOneAndUpdate.mockImplementation(async (_filter, update) => {
    if (!attendanceRecord || attendanceRecord.endDayTime) return null;
    Object.assign(attendanceRecord, update.$set);
    return attendanceRecord;
  });
  mockAttendanceFindById.mockImplementation(() => ({
    select: () => ({ lean: async () => ({ endDayTime: attendanceRecord?.endDayTime || null }) }),
    then: (resolve, reject) => Promise.resolve(attendanceRecord).then(resolve, reject)
  }));
}

beforeEach(() => {
  jest.clearAllMocks();
  configureRecord(makeRecord());
  mockDailyAttendanceFindOne.mockResolvedValue(null);
  mockWorkSessionFindOne.mockResolvedValue(null);
  mockWorkSessionUpdateOne.mockResolvedValue({ modifiedCount: 1 });
  mockUserFindById.mockImplementation((id) => ({
    select: () => ({
      lean: async () => ({ _id: id, tenantId: 'test-tenant' })
    })
  }));
  mockReverseGeocode.mockResolvedValue({ city: 'Test locality' });
});

describe('End Day geolocation integration', () => {
  test.each([
    ['exact office coordinates', { ...office, accuracy: 5, timestamp: new Date().toISOString() }],
    ['inside the geofence', locationAtDistance(500, 5)],
    ['the inclusive 1500 metre boundary', locationAtDistance(1500, 0)]
  ])('classifies %s from the backend and preserves Start Day location', async (_label, reading) => {
    const originalStartLocation = attendanceRecord.startDayLocation;
    const originalStartClassification = attendanceRecord.workLocationType;

    const response = await request(app)
      .post(`/api/attendance/end-day/${mockEmployeeId}`)
      .send(reading)
      .expect(200);

    expect(response.body.endDayLocation.classification).toBe('Office');
    expect(response.body.endDayLocation.displayLocation).toBe('Blackhole Infiverse LLP');
    expect(attendanceRecord.startDayLocation).toBe(originalStartLocation);
    expect(attendanceRecord.workLocationType).toBe(originalStartClassification);
    expect(attendanceRecord.endDayLocation.timestamp).toBeDefined();
  });

  test('classifies a reliable remote reading and tolerates reverse-geocoding failure', async () => {
    mockReverseGeocode.mockRejectedValueOnce(new Error('geocoder unavailable'));

    const response = await request(app)
      .post(`/api/attendance/end-day/${mockEmployeeId}`)
      .send(locationAtDistance(2000))
      .expect(200);

    expect(response.body.endDayLocation.classification).toBe('Remote');
    expect(response.body.endDayLocation.verificationStatus).toBe('Verified');
    expect(response.body.endDayLocation.displayLocation).toBe('Remote location');
  });

  test('persists End Day location independently to DailyAttendance', async () => {
    const startLocation = { ...office, address: 'Original Start Day location' };
    const dailyRecord = {
      startDayLocation: startLocation,
      save: jest.fn().mockResolvedValue(undefined)
    };
    mockDailyAttendanceFindOne.mockResolvedValueOnce(dailyRecord);

    const response = await request(app)
      .post(`/api/attendance/end-day/${mockEmployeeId}`)
      .send({ ...office, accuracy: 5, timestamp: new Date().toISOString() })
      .expect(200);

    expect(dailyRecord.endDayLocation.classification).toBe('Office');
    expect(dailyRecord.endDayTime).toEqual(new Date(response.body.data.endTime));
    expect(dailyRecord.startDayLocation).toBe(startLocation);
    expect(dailyRecord.save).toHaveBeenCalled();
  });

  test.each([
    ['unavailable GPS after permission denial or timeout', {}],
    ['uncertain boundary accuracy', locationAtDistance(1499, 2)],
    ['invalid coordinates', {
      latitude: 91,
      longitude: office.longitude,
      accuracy: 5,
      timestamp: new Date().toISOString()
    }],
    ['stale coordinates', {
      ...locationAtDistance(500, 5),
      timestamp: new Date(Date.now() - 121000).toISOString()
    }]
  ])('closes attendance with pending location verification for %s', async (_label, reading) => {
    const response = await request(app)
      .post(`/api/attendance/end-day/${mockEmployeeId}`)
      .send(reading)
      .expect(200);

    expect(response.body.endDayLocation.classification).toBe('Pending');
    expect(response.body.endDayLocation.verificationStatus).toBe('Pending');
    expect(attendanceRecord.endDayTime).toBeInstanceOf(Date);
  });

  test('ignores a client-supplied WFH classification for an office reading', async () => {
    const response = await request(app)
      .post(`/api/attendance/end-day/${mockEmployeeId}`)
      .send({
        ...office,
        accuracy: 5,
        timestamp: new Date().toISOString(),
        workLocationType: 'Remote',
        classification: 'Remote'
      })
      .expect(200);

    expect(response.body.endDayLocation.classification).toBe('Office');
    expect(attendanceRecord.workLocationType).toBe('Office');
  });

  test('keeps Start Day WFH classification when End Day is also remote', async () => {
    configureRecord(makeRecord({ workLocationType: 'Remote' }));

    const response = await request(app)
      .post(`/api/attendance/end-day/${mockEmployeeId}`)
      .send(locationAtDistance(2000))
      .expect(200);

    expect(response.body.endDayLocation.classification).toBe('Remote');
    expect(attendanceRecord.workLocationType).toBe('Remote');
  });

  test('keeps Start Day WFH classification when End Day is Office', async () => {
    configureRecord(makeRecord({ workLocationType: 'Remote' }));

    const response = await request(app)
      .post(`/api/attendance/end-day/${mockEmployeeId}`)
      .send({ ...office, accuracy: 5, timestamp: new Date().toISOString() })
      .expect(200);

    expect(response.body.endDayLocation.classification).toBe('Office');
    expect(attendanceRecord.workLocationType).toBe('Remote');
  });

  test('uses an atomic close so duplicate End Day requests cannot both succeed', async () => {
    const reading = { ...office, accuracy: 5, timestamp: new Date().toISOString() };
    const responses = await Promise.all([
      request(app).post(`/api/attendance/end-day/${mockEmployeeId}`).send(reading),
      request(app).post(`/api/attendance/end-day/${mockEmployeeId}`).send(reading)
    ]);

    expect(responses.map((response) => response.status).sort()).toEqual([200, 400]);
    expect(mockAttendanceFindOneAndUpdate).toHaveBeenCalled();
  });

  test('records an employee retry separately and preserves the original End Day location and time', async () => {
    const endTime = new Date(Date.now() - 60 * 1000);
    const originalEndLocation = {
      classification: 'Pending',
      verificationStatus: 'Pending',
      address: 'Location verification pending',
      timestamp: new Date(Date.now() - 60 * 1000)
    };
    configureRecord(makeRecord({
      endDayTime: endTime,
      endDayLocation: originalEndLocation
    }));
    const retryTimestamp = new Date().toISOString();

    const response = await request(app)
      .post(`/api/attendance/retry-location/${mockEmployeeId}`)
      .send({
        ...office,
        accuracy: 5,
        timestamp: retryTimestamp,
        locationType: 'EndDay',
        attendanceId: recordId
      })
      .expect(202);

    expect(response.body.endDayLocation.classification).toBe('Pending');
    expect(response.body.endDayLocation.verificationStatus).toBe('Pending');
    expect(response.body.endDayLocation.verificationAttempts[0].classification).toBe('Office');
    expect(response.body.endDayLocation.verificationAttempts[0].timestamp).toBe(retryTimestamp);
    expect(attendanceRecord.endDayTime).toBe(endTime);
    expect(attendanceRecord.endDayLocation.timestamp).toBe(originalEndLocation.timestamp);
    expect(attendanceRecord.workLocationType).toBe('Office');
  });

  test('allows an authorized admin correction with an audit entry and rejects employee correction', async () => {
    configureRecord(makeRecord({
      endDayTime: new Date(),
      endDayLocation: {
        classification: 'Pending',
        verificationStatus: 'Pending',
        address: 'Location verification pending'
      }
    }));

    await request(app)
      .patch(`/api/attendance/${recordId}/location-classification`)
      .send({
        locationType: 'EndDay',
        classification: 'Office',
        reason: 'Reviewed the attendance evidence.'
      })
      .expect(403);

    const response = await request(app)
      .patch(`/api/attendance/${recordId}/location-classification`)
      .set('x-test-role', 'Admin')
      .send({
        locationType: 'EndDay',
        classification: 'Office',
        reason: 'Reviewed the attendance evidence.'
      })
      .expect(200);

    expect(response.body.endDayWorkLocationType).toBe('Office');
    expect(attendanceRecord.endDayLocation.displayLocation).toBe('Blackhole Infiverse LLP');
    expect(attendanceRecord.workLocationType).toBe('Office');
    expect(attendanceRecord.locationClassificationAudit).toHaveLength(1);
    expect(attendanceRecord.locationClassificationAudit[0].locationType).toBe('EndDay');
  });

  test('keeps hours and break totals separate when closing the workday', async () => {
    const workSession = {
      status: 'active',
      totalBreakTime: 30,
      save: jest.fn().mockResolvedValue(undefined)
    };
    mockWorkSessionFindOne.mockResolvedValueOnce(workSession);

    const response = await request(app)
      .post(`/api/attendance/end-day/${mockEmployeeId}`)
      .send({})
      .expect(200);

    expect(response.body.attendance.breakTime).toBe(30);
    expect(response.body.attendance.hoursWorked).toBeGreaterThan(7.9);
    expect(workSession.status).toBe('completed');
    expect(response.body.endDayLocation.verificationStatus).toBe('Pending');
  });
});
