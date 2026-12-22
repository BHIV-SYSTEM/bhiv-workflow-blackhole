/**
 * Feature 9 — cross-midnight (night-shift) session reporting.
 *
 * A session that runs 22:00 → 05:00 must be split across both IST calendar
 * days without losing or duplicating a single second, and a same-day session
 * must be byte-identical to before (single day, full total).
 */

jest.mock('../models/WorkSession', () => ({ find: jest.fn() }));
jest.mock('../models/Attendance', () => ({ find: jest.fn() }));
jest.mock('../models/DailyAttendance', () => ({ find: jest.fn() }));
jest.mock('../models/DeviceSession', () => ({ find: jest.fn() }));

const WorkSession = require('../models/WorkSession');
const Attendance = require('../models/Attendance');
const DailyAttendance = require('../models/DailyAttendance');
const DeviceSession = require('../models/DeviceSession');
const {
  splitSecondsAcrossIstDays,
  resolveSessionsMap
} = require('../utils/telemetryMetrics');

// Chainable query stub: .select().sort().lean() → resolves rows.
const chainable = (rows) => {
  const c = {
    select: jest.fn(() => c),
    sort: jest.fn(() => c),
    lean: jest.fn(() => Promise.resolve(rows))
  };
  return c;
};

const stubEmpty = () => {
  Attendance.find.mockImplementation(() => chainable([]));
  DailyAttendance.find.mockImplementation(() => chainable([]));
  DeviceSession.find.mockImplementation(() => chainable([]));
};

beforeEach(() => {
  jest.clearAllMocks();
});

describe('splitSecondsAcrossIstDays', () => {
  // 22:00 IST 16 Dec → 05:00 IST 17 Dec = 7h total.
  const start = Date.parse('2026-12-16T16:30:00Z'); // 22:00 IST 16 Dec
  const end = Date.parse('2026-12-16T23:30:00Z'); // 05:00 IST 17 Dec

  it('splits an overnight session at midnight into both days', () => {
    const segs = splitSecondsAcrossIstDays(start, end, 7 * 3600);
    expect(segs).toHaveLength(2);
    expect(segs[0].dateKey).toBe('2026-12-16');
    expect(segs[1].dateKey).toBe('2026-12-17');
    expect(segs[0].seconds).toBe(2 * 3600); // 22:00→24:00
    expect(segs[1].seconds).toBe(5 * 3600); // 00:00→05:00
  });

  it('never loses or duplicates seconds (parts sum to the total)', () => {
    const segs = splitSecondsAcrossIstDays(start, end, 7 * 3600);
    const sum = segs.reduce((s, x) => s + x.seconds, 0);
    expect(sum).toBe(7 * 3600);
  });

  it('returns a single segment holding the whole total for a same-day session', () => {
    const s = Date.parse('2026-12-16T04:30:00Z'); // 10:00 IST
    const e = Date.parse('2026-12-16T12:30:00Z'); // 18:00 IST
    const segs = splitSecondsAcrossIstDays(s, e, 8 * 3600);
    expect(segs).toHaveLength(1);
    expect(segs[0].dateKey).toBe('2026-12-16');
    expect(segs[0].seconds).toBe(8 * 3600);
  });

  it('falls back to the start day for a zero/negative duration', () => {
    const segs = splitSecondsAcrossIstDays(start, start, 3600);
    expect(segs).toHaveLength(1);
    expect(segs[0].dateKey).toBe('2026-12-16');
    expect(segs[0].seconds).toBe(3600);
  });

  it('splits a session spanning three calendar days', () => {
    const s = Date.parse('2026-12-15T18:30:00Z'); // 00:00 IST 16 Dec
    const e = Date.parse('2026-12-18T00:30:00Z'); // 06:00 IST 18 Dec (54h)
    const segs = splitSecondsAcrossIstDays(s, e, 54 * 3600);
    expect(segs.map((x) => x.dateKey)).toEqual(['2026-12-16', '2026-12-17', '2026-12-18']);
    expect(segs[0].seconds).toBe(24 * 3600);
    expect(segs[1].seconds).toBe(24 * 3600);
    expect(segs[2].seconds).toBe(6 * 3600);
    const sum = segs.reduce((a, x) => a + x.seconds, 0);
    expect(sum).toBe(54 * 3600);
  });
});

describe('resolveSessionsMap — overnight WorkSession', () => {
  it('reports a 22:00→05:00 session on both calendar days', async () => {
    stubEmpty();
    WorkSession.find.mockImplementation(() =>
      chainable([
        {
          employee: 'emp1',
          date: new Date('2026-12-15T18:30:00Z'), // start day = 16 Dec IST
          startTime: new Date('2026-12-16T16:30:00Z'), // 22:00 IST 16 Dec
          status: 'completed',
          endTime: new Date('2026-12-16T23:30:00Z'), // 05:00 IST 17 Dec
          totalBreakTime: 0
        }
      ])
    );

    const now = new Date('2026-12-17T01:00:00Z'); // 06:30 IST 17 Dec
    const map = await resolveSessionsMap(['emp1'], new Date('2026-12-15T00:00:00Z'), new Date('2026-12-18T00:00:00Z'), now);

    const day1 = map.get('emp1_2026-12-16');
    const day2 = map.get('emp1_2026-12-17');
    expect(day1).toBeTruthy();
    expect(day2).toBeTruthy();
    expect(day1.sessionSeconds).toBe(2 * 3600);
    expect(day2.sessionSeconds).toBe(5 * 3600);
    expect(day1.sessionSeconds + day2.sessionSeconds).toBe(7 * 3600);
    // The session start is preserved on both day rows.
    expect(new Date(day1.startTime).toISOString()).toBe('2026-12-16T16:30:00.000Z');
    expect(new Date(day2.startTime).toISOString()).toBe('2026-12-16T16:30:00.000Z');
  });

  it('keeps a same-day session on a single day (no regression)', async () => {
    stubEmpty();
    WorkSession.find.mockImplementation(() =>
      chainable([
        {
          employee: 'emp1',
          date: new Date('2026-12-15T18:30:00Z'), // 16 Dec IST
          startTime: new Date('2026-12-16T04:30:00Z'), // 10:00 IST
          status: 'completed',
          endTime: new Date('2026-12-16T12:30:00Z'), // 18:00 IST
          totalBreakTime: 0
        }
      ])
    );

    const now = new Date('2026-12-16T13:00:00Z');
    const map = await resolveSessionsMap(['emp1'], new Date('2026-12-15T00:00:00Z'), new Date('2026-12-18T00:00:00Z'), now);

    expect(map.get('emp1_2026-12-16').sessionSeconds).toBe(8 * 3600);
    expect(map.has('emp1_2026-12-17')).toBe(false);
  });

  it('uses live `now` (not start+8h) for an open overnight session', async () => {
    stubEmpty();
    WorkSession.find.mockImplementation(() =>
      chainable([
        {
          employee: 'emp1',
          date: new Date('2026-12-15T18:30:00Z'),
          startTime: new Date('2026-12-16T16:30:00Z'), // 22:00 IST 16 Dec
          status: 'active', // still open at 05:00 IST 17 Dec
          totalBreakTime: 0
        }
      ])
    );

    const now = new Date('2026-12-16T23:30:00Z'); // 05:00 IST 17 Dec → 7h elapsed
    const map = await resolveSessionsMap(['emp1'], new Date('2026-12-15T00:00:00Z'), new Date('2026-12-18T00:00:00Z'), now);

    const day1 = map.get('emp1_2026-12-16');
    const day2 = map.get('emp1_2026-12-17');
    expect(day1.sessionSeconds + day2.sessionSeconds).toBe(7 * 3600);
  });

  it('returns day-2 hours when the caller queries ONLY day 2 (overnight overlap)', async () => {
    stubEmpty();
    WorkSession.find.mockImplementation(() =>
      chainable([
        {
          employee: 'emp1',
          date: new Date('2026-12-15T18:30:00Z'), // 16 Dec IST — outside the query range
          startTime: new Date('2026-12-16T16:30:00Z'), // 22:00 IST 16 Dec
          status: 'completed',
          endTime: new Date('2026-12-16T23:30:00Z'), // 05:00 IST 17 Dec
          totalBreakTime: 0
        }
      ])
    );

    const now = new Date('2026-12-17T01:00:00Z');
    // Range = IST day 17 only (16 Dec 18:30Z → 17 Dec 18:30Z).
    const map = await resolveSessionsMap(
      ['emp1'],
      new Date('2026-12-16T18:30:00Z'),
      new Date('2026-12-17T18:30:00Z'),
      now
    );

    expect(map.get('emp1_2026-12-17')).toBeTruthy();
    expect(map.get('emp1_2026-12-17').sessionSeconds).toBe(5 * 3600);
    // Range guard: day 1 belongs to a different query and must not leak in.
    expect(map.has('emp1_2026-12-16')).toBe(false);
  });

  it('drops a stale open session bounded to 18h that ends before the range', async () => {
    stubEmpty();
    WorkSession.find.mockImplementation(() =>
      chainable([
        {
          employee: 'emp1',
          date: new Date('2026-12-10T18:30:00Z'), // 11 Dec IST
          startTime: new Date('2026-12-11T16:30:00Z'), // 22:00 IST 11 Dec, never ended
          status: 'active',
          totalBreakTime: 0
        }
      ])
    );

    const now = new Date('2026-12-17T01:00:00Z'); // days later
    const map = await resolveSessionsMap(
      ['emp1'],
      new Date('2026-12-16T18:30:00Z'), // IST day 17
      new Date('2026-12-17T18:30:00Z'),
      now
    );

    // 18h bound ends 12 Dec 16:30 IST — well before day 17 → nothing emitted.
    expect(map.size).toBe(0);
  });
});

describe('resolveSessionsMap — CURRENT device (switch-aware Device column)', () => {
  const dayKey = '2026-12-16';
  const attendanceRow = (startDevice) => ({
    user: 'emp1',
    date: new Date('2026-12-15T18:30:00Z'), // 16 Dec IST midnight
    startDayTime: new Date('2026-12-16T04:30:00Z'), // 10:00 IST
    endDayTime: new Date('2026-12-16T12:30:00Z'), // 18:00 IST
    totalHoursWorked: 8,
    deviceInfo: { deviceType: startDevice }
  });

  const resolve = async () => {
    WorkSession.find.mockImplementation(() => chainable([]));
    DailyAttendance.find.mockImplementation(() => chainable([]));
    return resolveSessionsMap(
      ['emp1'],
      new Date('2026-12-15T00:00:00Z'),
      new Date('2026-12-18T00:00:00Z'),
      new Date('2026-12-16T13:00:00Z')
    );
  };

  it('shows Desktop when the employee started on Mobile but switched to PC', async () => {
    Attendance.find.mockImplementation(() => chainable([attendanceRow('Mobile')]));
    DeviceSession.find.mockImplementation(() =>
      chainable([{ user: 'emp1', date: new Date('2026-12-15T18:30:00Z'), activeDevice: { deviceType: 'Desktop', switchedAt: new Date('2026-12-16T06:00:00Z') } }])
    );

    const map = await resolve();
    expect(map.get(`emp1_${dayKey}`).deviceType).toBe('Desktop');
  });

  it('shows Mobile when the employee started on PC but switched to Mobile', async () => {
    Attendance.find.mockImplementation(() => chainable([attendanceRow('Desktop')]));
    DeviceSession.find.mockImplementation(() =>
      chainable([{ user: 'emp1', date: new Date('2026-12-15T18:30:00Z'), activeDevice: { deviceType: 'Mobile', switchedAt: new Date('2026-12-16T06:00:00Z') } }])
    );

    const map = await resolve();
    expect(map.get(`emp1_${dayKey}`).deviceType).toBe('Mobile');
  });

  it('falls back to the start-day device when no DeviceSession exists (legacy days)', async () => {
    Attendance.find.mockImplementation(() => chainable([attendanceRow('Mobile')]));
    DeviceSession.find.mockImplementation(() => chainable([]));

    const map = await resolve();
    expect(map.get(`emp1_${dayKey}`).deviceType).toBe('Mobile');
  });

  it('uses the last switch history entry when the day is closed (activeDevice nulled)', async () => {
    Attendance.find.mockImplementation(() => chainable([attendanceRow('Mobile')]));
    DeviceSession.find.mockImplementation(() =>
      chainable([{ user: 'emp1', date: new Date('2026-12-15T18:30:00Z'), activeDevice: null, history: [{ from: 'Mobile', to: 'Desktop', switchedAt: new Date('2026-12-16T06:00:00Z') }] }])
    );

    const map = await resolve();
    expect(map.get(`emp1_${dayKey}`).deviceType).toBe('Desktop');
  });

  it('keeps the start-day device for a closed day with no switch history', async () => {
    Attendance.find.mockImplementation(() => chainable([attendanceRow('Mobile')]));
    DeviceSession.find.mockImplementation(() =>
      chainable([{ user: 'emp1', date: new Date('2026-12-15T18:30:00Z'), activeDevice: null, history: [] }])
    );

    const map = await resolve();
    expect(map.get(`emp1_${dayKey}`).deviceType).toBe('Mobile');
  });

  it('retains pre-midnight Mobile ownership on Day 2 of an overnight 23:00->03:00 shift', async () => {
    WorkSession.find.mockImplementation(() =>
      chainable([
        {
          employee: 'emp1',
          date: new Date('2026-12-16T18:30:00Z'), // 17 Dec IST
          startTime: new Date('2026-12-17T17:30:00Z'), // 23:00 IST 17 Dec
          status: 'completed',
          endTime: new Date('2026-12-17T21:30:00Z'), // 03:00 IST 18 Dec
          totalBreakTime: 0
        }
      ])
    );
    Attendance.find.mockImplementation(() => chainable([]));
    DailyAttendance.find.mockImplementation(() => chainable([]));
    DeviceSession.find.mockImplementation(() =>
      chainable([
        {
          user: 'emp1',
          date: new Date('2026-12-16T18:30:00Z'), // 17 Dec IST
          activeDevice: { deviceType: 'Mobile' },
          history: []
        }
      ])
    );

    // Caller queries ONLY Day 2 (18 Dec IST: 17 Dec 18:30Z -> 18 Dec 18:30Z)
    const map = await resolveSessionsMap(
      ['emp1'],
      new Date('2026-12-17T18:30:00Z'),
      new Date('2026-12-18T18:30:00Z'),
      new Date('2026-12-18T06:00:00Z')
    );

    const day2Entry = map.get('emp1_2026-12-18');
    expect(day2Entry).toBeTruthy();
    expect(day2Entry.sessionSeconds).toBe(3 * 3600);
    expect(day2Entry.deviceType).toBe('Mobile');
  });
});
