/**
 * Feature 9 — attendance-layer midnight split.
 *
 * The 23:59 persistence cron and the attendance syncs must never dump an
 * entire overnight session onto its START date: day 1 keeps only its own
 * hours, and the overnight remainder lands on its own DailyAttendance row.
 * Portions always sum back to the total span (no loss, no duplication), and
 * the underlying session is never ended by any of this.
 */

jest.mock('../models/DailyAttendance', () => {
  const makeDoc = (fields) => ({ ...fields, save: jest.fn().mockResolvedValue(true) });
  const Ctor = jest.fn(function DailyAttendanceMock(fields) {
    return makeDoc(fields);
  });
  Ctor.findOne = jest.fn();
  Ctor.__makeDoc = makeDoc;
  return Ctor;
});

const DailyAttendance = require('../models/DailyAttendance');
const {
  splitSpanAcrossDays,
  persistOvernightPortions,
  reportingEnd
} = require('../services/attendanceCronJobs');

beforeEach(() => {
  jest.clearAllMocks();
});

describe('reportingEnd (open-session 18h bound)', () => {
  it('uses the real end for a completed session, however long', () => {
    const start = new Date(2026, 11, 16, 22, 0, 0);
    const end = new Date(2026, 11, 17, 5, 0, 0);
    expect(reportingEnd({ startDayTime: start, endDayTime: end }, new Date(2026, 11, 17, 12, 0, 0)))
      .toEqual(end);
  });

  it('bounds a still-open session to start + 18h instead of counting forever', () => {
    const start = new Date(2026, 11, 16, 22, 0, 0);
    const now = new Date(2026, 11, 19, 12, 0, 0); // days later, never ended
    const end = reportingEnd({ startDayTime: start, endDayTime: null }, now);
    expect(end.getTime()).toBe(start.getTime() + 18 * 3600 * 1000);
  });

  it('leaves a same-day open session at `now` (under the cap)', () => {
    const start = new Date(2026, 11, 16, 10, 0, 0);
    const now = new Date(2026, 11, 16, 15, 0, 0);
    expect(reportingEnd({ startDayTime: start, endDayTime: null }, now)).toEqual(now);
  });
});

describe('splitSpanAcrossDays', () => {
  it('keeps a same-day session as a single portion', () => {
    const start = new Date(2026, 11, 16, 10, 0, 0); // 10:00 local
    const end = new Date(2026, 11, 16, 18, 0, 0); // 18:00 local
    const portions = splitSpanAcrossDays(start, end, new Date(2026, 11, 16));

    expect(portions).toHaveLength(1);
    expect(portions[0].hours).toBe(8);
    expect(portions[0].date).toEqual(new Date(2026, 11, 16));
    expect(portions[0].start).toEqual(start);
    expect(portions[0].end).toEqual(end);
  });

  it('splits a 22:00→05:00 overnight session into 2h + 5h', () => {
    const start = new Date(2026, 11, 16, 22, 0, 0);
    const end = new Date(2026, 11, 17, 5, 0, 0);
    const portions = splitSpanAcrossDays(start, end, new Date(2026, 11, 16));

    expect(portions).toHaveLength(2);
    expect(portions[0].date).toEqual(new Date(2026, 11, 16));
    expect(portions[0].hours).toBe(2);
    expect(portions[0].end).toEqual(new Date(2026, 11, 17, 0, 0, 0));
    expect(portions[1].date).toEqual(new Date(2026, 11, 17));
    expect(portions[1].start).toEqual(new Date(2026, 11, 17, 0, 0, 0));
    expect(portions[1].hours).toBe(5);

    const total = portions.reduce((s, p) => s + p.hours, 0);
    expect(total).toBe(7); // no hour lost or duplicated
  });

  it('splits a session spanning three calendar days', () => {
    const start = new Date(2026, 11, 16, 22, 0, 0);
    const end = new Date(2026, 11, 19, 6, 0, 0); // 56h later
    const portions = splitSpanAcrossDays(start, end, new Date(2026, 11, 16));

    expect(portions.map((p) => p.hours)).toEqual([2, 24, 24, 6]);
    const total = portions.reduce((s, p) => s + p.hours, 0);
    expect(total).toBe(56);
  });

  it('returns no portions when end is not after start', () => {
    const t = new Date(2026, 11, 16, 10, 0, 0);
    expect(splitSpanAcrossDays(t, t, new Date(2026, 11, 16))).toEqual([]);
    expect(splitSpanAcrossDays(null, new Date(), new Date(2026, 11, 16))).toEqual([]);
  });
});

describe('persistOvernightPortions', () => {
  const portion = {
    date: new Date(2026, 11, 17),
    start: new Date(2026, 11, 17, 0, 0, 0),
    end: new Date(2026, 11, 17, 5, 0, 0),
    hours: 5
  };
  const buildFields = (p) => ({ totalHoursWorked: p.hours, status: 'Present' });

  it('creates a continuation row when none exists for that day', async () => {
    DailyAttendance.findOne.mockResolvedValue(null);

    const saved = await persistOvernightPortions({
      userId: 'u1',
      portions: [portion],
      buildFields
    });

    expect(saved).toBe(1);
    expect(DailyAttendance.findOne).toHaveBeenCalledWith({
      user: 'u1',
      date: { $gte: portion.date, $lt: new Date(2026, 11, 18) }
    });
    expect(DailyAttendance).toHaveBeenCalledWith(expect.objectContaining({
      user: 'u1',
      date: portion.date,
      totalHoursWorked: 5,
      status: 'Present'
    }));
  });

  it('never overwrites a real clock-in row for that day', async () => {
    // A genuine day-2 attendance row starting at 09:15, not at midnight.
    DailyAttendance.findOne.mockResolvedValue({
      startDayTime: new Date(2026, 11, 17, 9, 15, 0),
      save: jest.fn()
    });

    const saved = await persistOvernightPortions({
      userId: 'u1',
      portions: [portion],
      buildFields
    });

    expect(saved).toBe(0);
    expect(DailyAttendance).not.toHaveBeenCalled();
  });

  it('refreshes its own open continuation row (start == day boundary)', async () => {
    const ownRow = {
      startDayTime: new Date(2026, 11, 17, 0, 0, 0),
      totalHoursWorked: 3, // stale partial from an earlier run
      save: jest.fn().mockResolvedValue(true)
    };
    DailyAttendance.findOne.mockResolvedValue(ownRow);

    const saved = await persistOvernightPortions({
      userId: 'u1',
      portions: [portion],
      buildFields
    });

    expect(saved).toBe(1);
    expect(ownRow.totalHoursWorked).toBe(5);
    expect(ownRow.save).toHaveBeenCalled();
  });
});
