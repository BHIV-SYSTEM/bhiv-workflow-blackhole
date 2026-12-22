/**
 * Feature 9 — ending a night-shift session AFTER midnight.
 *
 * A session started at 22:00 yesterday must still be found at 05:00 today
 * (previously the lookup was windowed to TODAY only, so night-shift users
 * got SESSION_NOT_FOUND and their session stayed open forever). The widened
 * window must stay bounded to the previous day so a stale record from weeks
 * ago can never be matched.
 */

const request = require('supertest');
const express = require('express');

jest.mock('../middleware/auth', () => (req, res, next) => {
  req.user = { id: 'emp1', role: 'Employee' };
  next();
});
jest.mock('../middleware/adminAuth', () => {
  const gate = (req, res, next) => next();
  return Object.assign(gate, { floorManagerOrAboveAuth: gate });
});

jest.mock('../models/WorkSession', () => ({ findOne: jest.fn() }));
jest.mock('../models/WebsiteWhitelist', () => ({}));
jest.mock('../models/User', () => ({}));
jest.mock('../models/Department', () => ({}));
jest.mock('../models/EmployeeActivity', () => ({}));
jest.mock('../models/MonitoringAlert', () => ({}));
jest.mock('../models/ScreenCapture', () => ({}));
jest.mock('../models/Aim', () => ({}));
jest.mock('../models/Progress', () => ({}));

jest.mock('../services/activityTracker', () => ({}));
jest.mock('../services/websiteMonitor', () => ({}));
jest.mock('../services/intelligentScreenCapture', () => ({}));
jest.mock('../services/groqAIService', () => ({}));
jest.mock('../services/reportGenerator', () => ({}));

jest.mock('../utils/screenshotPolicy', () => ({
  invalidateScreenshotPolicyCache: jest.fn(),
  ensureDefaultScreenshotExclusions: jest.fn()
}));
jest.mock('../utils/cloudinary', () => ({
  getViolationScreenshots: jest.fn(),
  generateOptimizedScreenshotUrl: jest.fn()
}));

jest.mock('../utils/progressValidation', () => {
  const actual = jest.requireActual('../utils/progressValidation');
  return {
    ...actual,
    findDailyProgressStatus: jest.fn(),
    syncAttendanceCloseFromWorkSession: jest.fn()
};
});

const WorkSession = require('../models/WorkSession');
const {
  findDailyProgressStatus,
  syncAttendanceCloseFromWorkSession,
  getDailyProgressWindow
} = require('../utils/progressValidation');
const monitoringRouter = require('../routes/monitoring');

const app = express();
app.use(express.json());
app.use('/api/monitoring', monitoringRouter);

const chainTo = (value) => ({ sort: jest.fn(() => Promise.resolve(value)) });

beforeEach(() => {
  jest.clearAllMocks();
  findDailyProgressStatus.mockResolvedValue({
    hasProgressContent: true,
    todayProgress: null,
    count: 1,
    windowStart: new Date(),
    windowEnd: new Date()
  });
  syncAttendanceCloseFromWorkSession.mockResolvedValue(undefined);
});

describe('POST /api/monitoring/work-session/end — overnight sessions', () => {
  const { start: todayStart, end: tomorrowStart } = getDailyProgressWindow();
  const previousDayStart = new Date(todayStart.getTime() - 24 * 60 * 60 * 1000);

  it('finds and ends a session that started yesterday evening (after midnight)', async () => {
    const session = {
      _id: 'sess1',
      employee: 'emp1',
      date: previousDayStart, // started on the previous IST day
      startTime: new Date(previousDayStart.getTime() + 22 * 3600 * 1000), // 22:00 yesterday
      status: 'active',
      totalBreakTime: 0,
      save: jest.fn().mockResolvedValue(undefined)
    };
    WorkSession.findOne.mockImplementation(() => chainTo(session));

    const response = await request(app)
      .post('/api/monitoring/work-session/end')
      .send({ employeeId: 'emp1' })
      .expect(200);

    expect(response.body.success).toBe(true);
    expect(session.status).toBe('completed');
    expect(session.endTime).toBeInstanceOf(Date);
    expect(session.save).toHaveBeenCalled();
    expect(syncAttendanceCloseFromWorkSession).toHaveBeenCalled();
  });

  it('widens the lookup to exactly the previous IST midnight (bounded, not unbounded)', async () => {
    WorkSession.findOne.mockImplementation(() => chainTo(null));

    await request(app)
      .post('/api/monitoring/work-session/end')
      .send({ employeeId: 'emp1' })
      .expect(400);

    // Both the active/paused probe and the fallback probe use the window.
    expect(WorkSession.findOne).toHaveBeenCalledTimes(2);
    for (const [filter] of WorkSession.findOne.mock.calls) {
      expect(filter.date.$gte.toISOString()).toBe(previousDayStart.toISOString());
      expect(filter.date.$lt.toISOString()).toBe(tomorrowStart.toISOString());
      // Bounded: never older than one day, so weeks-old stale rows can't match.
      expect(filter.date.$gte.getTime()).toBe(todayStart.getTime() - 24 * 60 * 60 * 1000);
    }
  });

  it('returns SESSION_NOT_FOUND when nothing is open or completed in the window', async () => {
    WorkSession.findOne.mockImplementation(() => chainTo(null));

    const response = await request(app)
      .post('/api/monitoring/work-session/end')
      .send({ employeeId: 'emp1' })
      .expect(400);

    expect(response.body.code).toBe('SESSION_NOT_FOUND');
    expect(syncAttendanceCloseFromWorkSession).not.toHaveBeenCalled();
  });

  it('falls back to any-status lookup and reports SESSION_ALREADY_ENDED for a finished session', async () => {
    const finished = {
      _id: 'sess2',
      date: previousDayStart,
      status: 'completed',
      save: jest.fn()
    };
    WorkSession.findOne
      .mockImplementationOnce(() => chainTo(null)) // active/paused probe: nothing
      .mockImplementationOnce(() => chainTo(finished)); // fallback: found completed

    const response = await request(app)
      .post('/api/monitoring/work-session/end')
      .send({ employeeId: 'emp1' })
      .expect(400);

    expect(response.body.code).toBe('SESSION_ALREADY_ENDED');
    expect(finished.save).not.toHaveBeenCalled();
  });
});
