process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-admin-report';

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');

const chainable = (val, unpopulatedVal = null) => {
  let populated = false;
  const resolveVal = () => (populated || !unpopulatedVal ? val : unpopulatedVal);
  const obj = {
    select: () => obj,
    populate: () => {
      populated = true;
      return obj;
    },
    sort: () => obj,
    limit: () => obj,
    lean: () => Promise.resolve(resolveVal()),
    then: (resolve, reject) => Promise.resolve(resolveVal()).then(resolve, reject)
  };
  return obj;
};

const Task = require('../models/Task');
const User = require('../models/User');
const Department = require('../models/Department');
const Aim = require('../models/Aim');
const Progress = require('../models/Progress');
const DailyAttendance = require('../models/DailyAttendance');
const Attendance = require('../models/Attendance');
const WorkSession = require('../models/WorkSession');
const DeviceSession = require('../models/DeviceSession');
const EmployeeActivity = require('../models/EmployeeActivity');

jest.spyOn(Task, 'aggregate').mockResolvedValue([]);
jest.spyOn(Department, 'countDocuments').mockResolvedValue(1);
jest.spyOn(Department, 'find').mockImplementation(() => chainable([{ _id: 'dept1', name: 'Engineering' }]));
jest.spyOn(User, 'countDocuments').mockResolvedValue(1);

const emp1 = {
  _id: 'emp1',
  name: 'Rudra Amberkar',
  email: 'rudra@blackholeinfiverse.com',
  employeeId: 'BHIVMSSU0017',
  role: 'Employee',
  department: { _id: 'dept1', name: 'Engineering' }
};

jest.spyOn(User, 'find').mockImplementation(() => chainable([emp1]));
jest.spyOn(Aim, 'find').mockImplementation(() => chainable([]));
jest.spyOn(Progress, 'find').mockImplementation(() => chainable([]));
jest.spyOn(WorkSession, 'find').mockImplementation(() => chainable([]));
jest.spyOn(DeviceSession, 'find').mockImplementation(() => chainable([]));

const adminToken = jwt.sign(
  { user: { id: 'admin1', role: 'Admin' }, id: 'admin1', role: 'Admin' },
  process.env.JWT_SECRET
);

const dashboardRouter = require('../routes/dashboard');
const app = express();
app.use('/api/dashboard', dashboardRouter);

describe('GET /api/dashboard/admin-report canonical hours consistency', () => {
  const origDbDescriptor = Object.getOwnPropertyDescriptor(EmployeeActivity, 'db');
  const origAggregate = EmployeeActivity.aggregate;

  afterEach(() => {
    if (origDbDescriptor) {
      Object.defineProperty(EmployeeActivity, 'db', origDbDescriptor);
    }
    EmployeeActivity.aggregate = origAggregate;
    jest.restoreAllMocks();
  });

  it('uses canonical telemetryMetrics active/effective hours matching ReportsGenerator', async () => {
    const dayDate = new Date('2026-12-30T00:00:00.000Z');
    const startDayTime = new Date('2026-12-30T04:20:00.000Z'); // 9:50 AM IST
    const endDayTime = new Date('2026-12-30T12:20:00.000Z');   // 5:50 PM IST

    const attRecordPopulated = {
      user: emp1,
      date: dayDate,
      startDayTime,
      endDayTime,
      totalHoursWorked: 8,
      workLocationType: 'Home',
      deviceInfo: { deviceType: 'Desktop' }
    };
    const attRecordLean = { ...attRecordPopulated, user: 'emp1' };

    Object.defineProperty(EmployeeActivity, 'db', {
      value: { readyState: 1 },
      configurable: true
    });
    EmployeeActivity.aggregate = null; // Exercise cursor path -> summarizeActivitiesWithSession

    jest.spyOn(Task, 'aggregate').mockResolvedValue([]);
    jest.spyOn(Department, 'countDocuments').mockResolvedValue(1);
    jest.spyOn(Department, 'find').mockImplementation(() => chainable([{ _id: 'dept1', name: 'Engineering' }]));
    jest.spyOn(User, 'countDocuments').mockResolvedValue(1);
    jest.spyOn(User, 'find').mockImplementation(() => chainable([emp1]));
    jest.spyOn(Aim, 'find').mockImplementation(() => chainable([]));
    jest.spyOn(Progress, 'find').mockImplementation(() => chainable([]));
    jest.spyOn(WorkSession, 'find').mockImplementation(() => chainable([]));
    jest.spyOn(DeviceSession, 'find').mockImplementation(() => chainable([]));
    jest.spyOn(DailyAttendance, 'find').mockImplementation(() => chainable([attRecordPopulated], [attRecordLean]));
    jest.spyOn(Attendance, 'find').mockImplementation(() => chainable([attRecordPopulated], [attRecordLean]));

    const cursorDocs = [
      {
        employee: 'emp1',
        timestamp: new Date('2026-12-30T06:00:00.000Z'),
        interval_seconds: 5,
        keystroke_count: 25,
        mouse_activity_score: 92,
        mouse_event_count: 14,
        idle_duration: 0,
        active_application: { name: 'Browser' },
        metadata: { source: 'browser' }
      }
    ];
    jest.spyOn(EmployeeActivity, 'find').mockImplementation(() => ({
      select: () => ({
        sort: () => ({
          limit: () => ({
            lean: () => ({
              cursor: () => ({
                async *[Symbol.asyncIterator]() {
                  for (const doc of cursorDocs) yield doc;
                }
              })
            })
          })
        })
      })
    }));

    const res = await request(app)
      .get('/api/dashboard/admin-report?date=2026-12-30')
      .set('x-auth-token', adminToken)
      .expect(200);

    expect(res.body.usersWithStartDay).toHaveLength(1);
    const row = res.body.usersWithStartDay[0];
    expect(row.activeSeconds).toBe(8 * 3600);
    expect(row.activeHoursFormatted).toBe('8h 0m');
    expect(row.effectiveActiveHoursFormatted).toBe('8h 0m');
    expect(row.totalHoursWorked).toBe(8);
  });
});

