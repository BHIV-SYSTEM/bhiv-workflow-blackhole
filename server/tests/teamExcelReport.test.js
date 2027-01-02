const fs = require('fs');
const os = require('os');
const path = require('path');
const ExcelJS = require('exceljs');
const {
  isExcludedReportUser,
  normalizeMemberGoalFields,
  computeQualitativeRating,
  getPerformanceGroup,
  enrichAndRankTeamMembers,
  buildTeamReportWorkbook
} = require('../utils/teamExcelReport');
const {
  summarizeActivitiesWithSession,
  getEfficiencyLabel,
  getLocalDateKey,
  getIstDayBounds,
  getIstRangeBounds
} = require('../utils/telemetryMetrics');

describe('Team Excel Report (.xlsx) & Unified Telemetry', () => {
  test('filters blank, Bhiv test, Bhiv Sips, and dummy accounts', () => {
    expect(isExcludedReportUser({ name: 'Bhiv test', email: 'test@bhiv.com' })).toBe(true);
    expect(isExcludedReportUser({ name: 'Bhiv Sips', email: 'sips@bhiv.com' })).toBe(true);
    expect(isExcludedReportUser({ name: '', email: '' })).toBe(true);
    expect(isExcludedReportUser({ name: 'Dummy Account', email: 'dummy@example.com' })).toBe(true);
    expect(isExcludedReportUser({ name: 'Rudra Parmeshwar', email: 'rudra@blackholeinfiverse.com' })).toBe(false);
  });

  test('normalizes AIMS, Blockers, and Achievements per spec', () => {
    expect(normalizeMemberGoalFields('-', '', null)).toEqual({
      aim: 'NOT Mention',
      blocker: 'NOT Mention',
      achievement: 'NOT Mention',
      allMissing: true
    });

    expect(normalizeMemberGoalFields('Deploy workflow', 'Staging token pending', '')).toEqual({
      aim: 'Deploy workflow',
      blocker: 'Staging token pending',
      achievement: 'None',
      allMissing: false
    });

    expect(normalizeMemberGoalFields('Deploy workflow', '', 'Deployed PR #42 and passed 50/50 tests')).toEqual({
      aim: 'Deploy workflow',
      blocker: 'None',
      achievement: 'Deployed PR #42 and passed 50/50 tests',
      allMissing: false
    });

    expect(normalizeMemberGoalFields('Research module', '-', '-')).toEqual({
      aim: 'Research module',
      blocker: 'NOT Mention',
      achievement: 'NOT Mention',
      allMissing: false
    });
  });

  test('computes qualitative rating: 0.0 when all missing, high when concrete evidence present', () => {
    const missingGoals = normalizeMemberGoalFields('', '', '');
    expect(computeQualitativeRating({
      ...missingGoals,
      activeSeconds: 8 * 3600,
      avgProductivity: 70
    })).toBe(0.0);

    const strongRating = computeQualitativeRating({
      aim: 'Complete end-to-end production hardening and verify test suite across modules',
      blocker: 'Resolved Docker container mount permission issue on staging VM',
      achievement: 'Merged PR and deployed release; 183/183 unit tests passed with 100% build invariance',
      allMissing: false,
      activeSeconds: 8 * 3600,
      avgProductivity: 82
    });
    expect(strongRating).toBeGreaterThanOrEqual(4.5);
    expect(strongRating).toBeLessThanOrEqual(5.0);
  });

  test('builds two-sheet .xlsx workbook with Idle Time, highlights, and Executive Summary', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'niyantran-xlsx-'));
    try {
      const rawMembers = [
        {
          id: '1',
          employeeId: 'BHIV109',
          name: 'Prakash Yadav',
          email: 'prakash@blackholeinfiverse.com',
          totalActivities: 177,
          avgProductivity: 85,
          activeSeconds: 9 * 3600,
          activeHoursFormatted: '9h 0m',
          idleSeconds: 2700,
          idleTimeFormatted: '0h 45m',
          totalKeystrokes: 2639,
          avgMouse: 83,
          efficiency: getEfficiencyLabel(85, true),
          aim: 'Parikshak evaluation engine schema v1.0',
          blocker: 'Resolved exception boundary panic',
          achievement: 'Verified 183/183 unit tests passed and deployed build'
        },
        {
          id: '2',
          employeeId: 'BHIV154',
          name: 'Gauri Deshpande',
          email: 'gauri@blackholeinfiverse.com',
          totalActivities: 95,
          avgProductivity: 67, // 65% - 79% -> Moderate (Yellow/Orange)
          activeSeconds: 6 * 3600,
          activeHoursFormatted: '6h 0m',
          idleSeconds: 1800,
          idleTimeFormatted: '0h 30m',
          totalKeystrokes: 0, // missing keystrokes -> Blue highlight
          avgMouse: 75,
          efficiency: getEfficiencyLabel(67, true),
          aim: 'Complete UI/UX build for module',
          blocker: 'Work in progress',
          achievement: ''
        },
        {
          id: '3',
          employeeId: 'BHIV9',
          name: 'Karan Bharda',
          email: 'karan@blackholeinfiverse.com',
          totalActivities: 20,
          avgProductivity: 49,
          activeSeconds: 1800, // < 1h -> Dark Red highlight
          activeHoursFormatted: '0h 30m',
          idleSeconds: 3600,
          idleTimeFormatted: '1h 0m',
          totalKeystrokes: 100,
          avgMouse: 50,
          efficiency: getEfficiencyLabel(49, true),
          aim: '-',
          blocker: '-',
          achievement: '-'
        },
        {
          id: '4',
          employeeId: 'BHIV999',
          name: 'Bhiv test',
          email: 'bhivtest@blackholeinfiverse.com',
          totalActivities: 10,
          avgProductivity: 90,
          activeSeconds: 3600,
          activeHoursFormatted: '1h 0m',
          idleSeconds: 0,
          idleTimeFormatted: '0h 0m',
          totalKeystrokes: 50,
          avgMouse: 50,
          efficiency: 'High Efficiency',
          aim: 'Test',
          blocker: 'None',
          achievement: 'Test'
        }
      ];

      const result = await buildTeamReportWorkbook({
        rawMembers,
        startDate: '2026-11-23',
        endDate: '2026-11-23',
        reportsDir: tmpDir
      });

      expect(fs.existsSync(result.filepath)).toBe(true);
      expect(result.summary.totalActiveEmployees).toBe(3); // Bhiv test excluded
      expect(result.summary.highCount).toBe(1);
      expect(result.summary.moderateCount).toBe(1);
      expect(result.summary.lowCount).toBe(1);
      expect(result.summary.missingKeystrokesCount).toBe(1);
      expect(result.summary.overEightHoursCount).toBe(1);
      expect(result.summary.underOneHourCount).toBe(1);

      const wb = new ExcelJS.Workbook();
      await wb.xlsx.readFile(result.filepath);
      expect(wb.worksheets.map((s) => s.name)).toEqual(['Team Report', 'Executive Summary']);

      const teamSheet = wb.getWorksheet('Team Report');
      const headerValues = teamSheet.getRow(8).values.slice(1);
      expect(headerValues).toEqual([
        'Rank', 'Emp ID', 'Name', 'Date', 'Activities', 'Productivity (%)',
        'Rating', 'Total Active Hour', 'Effective Active Time', 'Idle Time', 'Key Strokes', 'Mouse Score',
        'Efficiency', 'AIMS', 'BLOCKERS/ERRORS', 'ACHIEVEMENTS',
        'Combined Score', 'Performance Group'
      ]);

      // Row 9: High (>=80%), Active Hour > 8h -> Purple
      expect(teamSheet.getRow(9).getCell(3).value).toBe('Prakash Yadav');
      expect(teamSheet.getRow(9).getCell(9).value).toBe('9h 0m');
      expect(teamSheet.getRow(9).getCell(10).value).toBe('0h 45m');
      expect(teamSheet.getRow(9).getCell(8).fill.fgColor.argb).toBe('FF6B21A8');
      expect(teamSheet.getRow(9).getCell(1).fill.fgColor.argb).toBe('FFD1FAE5');

      // Row 10: Moderate (65%-79%), Missing Keystrokes -> Blue, empty Achievement -> 'None'
      expect(teamSheet.getRow(10).getCell(3).value).toBe('Gauri Deshpande');
      expect(teamSheet.getRow(10).getCell(1).fill.fgColor.argb).toBe('FFFED7AA');
      expect(teamSheet.getRow(10).getCell(11).value).toBe('-');
      expect(teamSheet.getRow(10).getCell(11).fill.fgColor.argb).toBe('FF1D4ED8');
      expect(teamSheet.getRow(10).getCell(16).value).toBe('None');
      expect(teamSheet.getRow(10).getCell(18).value).toBe('Moderate Performance (65%-79%)');

      // Row 11: Low (<65%), Dark Red row, Active < 1h -> Dark Red, all 3 missing -> NOT Mention + Rating 0.0
      expect(teamSheet.getRow(11).getCell(3).value).toBe('Karan Bharda');
      expect(teamSheet.getRow(11).getCell(1).fill.fgColor.argb).toBe('FF991B1B');
      expect(teamSheet.getRow(11).getCell(7).value).toBe(0);
      expect(teamSheet.getRow(11).getCell(8).fill.fgColor.argb).toBe('FF7F1D1D');
      expect(teamSheet.getRow(11).getCell(14).value).toBe('NOT Mention');
      expect(teamSheet.getRow(11).getCell(14).fill.fgColor.argb).toBe('FF7F1D1D');
      expect(teamSheet.getRow(11).getCell(18).value).toBe('Low Performance (<65%)');

      // Executive Summary formulas use 65% and <65%
      const summarySheet = wb.getWorksheet('Executive Summary');
      expect(summarySheet.getRow(6).getCell(1).value).toContain('65% - 79%');
      expect(summarySheet.getRow(6).getCell(2).value.formula).toContain('">=0.65"');
      expect(summarySheet.getRow(7).getCell(1).value).toContain('< 65%');
      expect(summarySheet.getRow(7).getCell(2).value.formula).toContain('"<0.65"');

      expect(getPerformanceGroup(80).tier).toBe('high');
      expect(getPerformanceGroup(79).tier).toBe('moderate');
      expect(getPerformanceGroup(65).tier).toBe('moderate');
      expect(getPerformanceGroup(64).tier).toBe('low');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('IST day boundary helpers match IST midnight regardless of host timezone', () => {
    expect(getLocalDateKey('2026-11-26T18:30:00.000Z')).toBe('2026-11-27');
    expect(getLocalDateKey('2026-11-26T18:29:59.000Z')).toBe('2026-11-26');
    const bounds = getIstDayBounds('2026-11-27');
    expect(bounds.start.toISOString()).toBe('2026-11-26T18:30:00.000Z');
    expect(bounds.end.toISOString()).toBe('2026-11-27T18:29:59.999Z');
    expect(bounds.dateKey).toBe('2026-11-27');
    const range = getIstRangeBounds('2026-11-27', '2026-11-27');
    expect(range.start.toISOString()).toBe('2026-11-26T18:30:00.000Z');
    expect(range.end.toISOString()).toBe('2026-11-27T18:29:59.999Z');
  });

  test('telemetryMetrics exposes idleTimeFormatted consistent with activeSeconds', () => {
    const now = new Date();
    const res = summarizeActivitiesWithSession([
      {
        timestamp: now,
        interval_seconds: 60,
        keystroke_count: 25,
        mouse_activity_score: 70,
        idle_duration: 0,
        active_application: { name: 'VS Code' }
      },
      {
        timestamp: now,
        interval_seconds: 120,
        keystroke_count: 0,
        mouse_activity_score: 0,
        idle_duration: 360,
        active_application: { name: 'VS Code' }
      }
    ], null);

    expect(res.totalIdleSeconds).toBe(120);
    expect(res.idleTimeFormatted).toBe('0h 2m');
    expect(res.activeSeconds).toBe(60);
    expect(res.legacyProductivityEfficiency).toBe('Moderate Efficiency');
  });

  test('deduplicates overlapping idle intervals and ignores background browser idle polls alongside desktop agent', () => {
    const base = new Date('2026-11-28T06:30:00.000Z').getTime();
    const res = summarizeActivitiesWithSession([
      // Desktop agent active work sample
      {
        timestamp: new Date(base),
        interval_seconds: 5,
        keystroke_count: 10,
        mouse_activity_score: 60,
        idle_duration: 0,
        active_application: { name: 'VS Code' },
        metadata: { source: 'desktop_agent' }
      },
      // Background browser tab logging 0-input idle (>=300s) -> must NOT inflate desktop idle time
      {
        timestamp: new Date(base + 10000),
        interval_seconds: 30,
        keystroke_count: 0,
        mouse_activity_score: 0,
        mouse_event_count: 0,
        idle_duration: 600,
        active_application: { name: 'Browser' },
        metadata: { source: 'browser' }
      },
      // Two overlapping desktop idle samples covering [base+20s..base+25s] and [base+22s..base+27s] -> union = 7s (not 10s)
      {
        timestamp: new Date(base + 25000),
        interval_seconds: 5,
        keystroke_count: 0,
        mouse_activity_score: 0,
        idle_duration: 350,
        active_application: { name: 'VS Code' },
        metadata: { source: 'desktop_agent' }
      },
      {
        timestamp: new Date(base + 27000),
        interval_seconds: 5,
        keystroke_count: 0,
        mouse_activity_score: 0,
        idle_duration: 352,
        active_application: { name: 'VS Code' },
        metadata: { source: 'desktop_agent' }
      }
    ], null);

    expect(res.totalIdleSeconds).toBe(7);
  });

  test('dayProductivity buckets hourly trend points in IST regardless of host timezone', () => {
    const { computeDayProductivity } = require('../utils/dayProductivity');
    // 03:58 UTC = 09:28 IST, 06:55 UTC = 12:25 IST
    const dp = computeDayProductivity([
      {
        timestamp: new Date('2026-11-28T03:58:00.000Z'),
        interval_seconds: 5,
        keystroke_count: 10,
        mouse_activity_score: 70,
        idle_duration: 0,
        active_application: { name: 'VS Code' }
      },
      {
        timestamp: new Date('2026-11-28T06:55:00.000Z'),
        interval_seconds: 5,
        keystroke_count: 10,
        mouse_activity_score: 70,
        idle_duration: 0,
        active_application: { name: 'VS Code' }
      }
    ]);

    expect(dp.hourly.map((h) => h.hour)).toEqual([9, 12]);
  });

  test('generateTeamReport builds a valid PDF with Idle Time, Rating, and Executive Summary', async () => {
    const reportGenerator = require('../services/reportGenerator');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'niyantran-pdf-'));
    const origDir = reportGenerator.reportsDir;
    const origGather = reportGenerator.gatherTeamReportData.bind(reportGenerator);

    reportGenerator.reportsDir = tmpDir;
    reportGenerator.gatherTeamReportData = async () => ({
      period: { startDate: '2026-11-23', endDate: '2026-11-23' },
      totalEmployees: 2,
      activeMembersCount: 2,
      teamSummary: {
        teamAvgProductivity: 78,
        teamAvgRating: 4.1,
        teamTotalHours: 14,
        teamTotalHoursFormatted: '14h 0m',
        teamTotalIdleHoursFormatted: '1h 15m',
        teamTotalKeystrokes: 2639,
        teamTotalAlerts: 0,
        teamTotalActivities: 197
      },
      members: [
        {
          id: '1',
          employeeId: 'BHIV109',
          name: 'Prakash Yadav',
          email: 'prakash@blackholeinfiverse.com',
          totalActivities: 177,
          avgProductivity: 85,
          activeSeconds: 9 * 3600,
          activeHoursFormatted: '9h 0m',
          idleSeconds: 2700,
          idleTimeFormatted: '0h 45m',
          totalKeystrokes: 2639,
          avgMouse: 83,
          efficiency: 'High Efficiency',
          effColor: '#10b981',
          aim: 'Parikshak evaluation engine schema v1.0',
          blocker: 'Resolved exception boundary panic',
          achievement: 'Verified 183/183 unit tests passed'
        },
        {
          id: '2',
          employeeId: 'BHIV9',
          name: 'Karan Bharda',
          email: 'karan@blackholeinfiverse.com',
          totalActivities: 20,
          avgProductivity: 49,
          activeSeconds: 1800,
          activeHoursFormatted: '0h 30m',
          idleSeconds: 1800,
          idleTimeFormatted: '0h 30m',
          totalKeystrokes: 0,
          avgMouse: 50,
          efficiency: 'Moderate Efficiency',
          effColor: '#f59e0b',
          aim: '-',
          blocker: '-',
          achievement: '-'
        }
      ],
      teamApps: { 'VS Code': 150 },
      alertStats: {},
      dailyTeamScores: []
    });

    try {
      const pdf = await reportGenerator.generateTeamReport('2026-11-23', '2026-11-23');
      expect(fs.existsSync(pdf.filepath)).toBe(true);
      expect(pdf.size).toBeGreaterThan(1500);
      const header = fs.readFileSync(pdf.filepath).subarray(0, 5).toString('utf8');
      expect(header).toBe('%PDF-');
    } finally {
      reportGenerator.reportsDir = origDir;
      reportGenerator.gatherTeamReportData = origGather;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('telemetryMetrics applies 1-hour daily idle grace allowance and computes Effective Active Time', () => {
    const base = new Date('2026-12-01T04:00:00.000Z').getTime();
    const buildIdleLogs = (count) => Array.from({ length: count }, (_, idx) => ({
      timestamp: new Date(base + idx * 60000),
      interval_seconds: 60,
      keystroke_count: 0,
      mouse_activity_score: 0,
      idle_duration: 360 + idx * 60,
      active_application: { name: 'VS Code' },
      metadata: { source: 'desktop_agent' }
    }));

    // Case 1: 45m raw idle (45 * 60s = 2700s <= 1h grace) on an 8h 30m session -> countedIdle = 0m, effective = 8h 30m
    const underRes = summarizeActivitiesWithSession(buildIdleLogs(45), { sessionSeconds: 8 * 3600 + 1800 });
    expect(underRes.rawIdleSeconds).toBe(2700);
    expect(underRes.countedIdleSeconds).toBe(0);
    expect(underRes.countedIdleTimeFormatted).toBe('0h 0m');
    expect(underRes.activeSeconds).toBe(8 * 3600 + 1800);
    expect(underRes.effectiveActiveSeconds).toBe(8 * 3600 + 1800);
    expect(underRes.effectiveActiveHoursFormatted).toBe('8h 30m');

    // Case 2: 1h 03m raw idle (63 * 60s = 3780s = 3600 + 180s) on an 8h 30m session -> countedIdle = 3m, effective = 8h 27m
    const overRes = summarizeActivitiesWithSession(buildIdleLogs(63), { sessionSeconds: 8 * 3600 + 1800 });
    expect(overRes.rawIdleSeconds).toBe(3780);
    expect(overRes.countedIdleSeconds).toBe(180);
    expect(overRes.countedIdleTimeFormatted).toBe('0h 3m');
    expect(overRes.activeSeconds).toBe(8 * 3600 + 1800);
    expect(overRes.effectiveActiveSeconds).toBe(8 * 3600 + 1620);
    expect(overRes.effectiveActiveHoursFormatted).toBe('8h 27m');
  });

  test('credits session active hours for browser telemetry with real input while blocking empty 0-input phantom sessions', () => {
    const now = new Date('2026-12-30T08:00:00.000Z');
    const session = { sessionSeconds: 8 * 3600, deviceType: 'Desktop', startTime: now };

    const withRealBrowserInput = summarizeActivitiesWithSession([
      {
        timestamp: now,
        interval_seconds: 5,
        keystroke_count: 25,
        mouse_activity_score: 92,
        mouse_event_count: 14,
        idle_duration: 0,
        active_application: { name: 'Browser' },
        metadata: { source: 'browser' }
      }
    ], session);

    expect(withRealBrowserInput.activeSeconds).toBe(8 * 3600);
    expect(withRealBrowserInput.activeHours).toBe('8h 0m');
    expect(withRealBrowserInput.effectiveActiveSeconds).toBe(8 * 3600);
    expect(withRealBrowserInput.effectiveActiveHours).toBe('8h 0m');

    const zeroInputBrowserOnly = summarizeActivitiesWithSession([
      {
        timestamp: now,
        interval_seconds: 30,
        keystroke_count: 0,
        mouse_activity_score: 0,
        mouse_event_count: 0,
        idle_duration: 0,
        active_application: { name: 'Browser' },
        metadata: { source: 'browser' }
      }
    ], session);

    expect(zeroInputBrowserOnly.activeSeconds).toBe(0);
    expect(zeroInputBrowserOnly.effectiveActiveSeconds).toBe(0);
  });

  test('exportTeamCSV and generateEmployeeReport include Total Active Hour and Effective Active Time', async () => {
    const reportGenerator = require('../services/reportGenerator');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'niyantran-csv-ind-'));
    const origDir = reportGenerator.reportsDir;
    const origGatherTeam = reportGenerator.gatherTeamReportData.bind(reportGenerator);
    const origGatherEmp = reportGenerator.gatherReportData.bind(reportGenerator);
    const origGetEmpInfo = reportGenerator.getEmployeeInfo.bind(reportGenerator);

    reportGenerator.reportsDir = tmpDir;
    reportGenerator.gatherTeamReportData = async () => ({
      period: { startDate: '2026-12-01', endDate: '2026-12-01' },
      totalEmployees: 1,
      activeMembersCount: 1,
      teamSummary: {
        teamAvgProductivity: 85,
        teamAvgRating: 4.5,
        teamTotalHours: 8.5,
        teamTotalHoursFormatted: '8h 30m',
        teamTotalEffectiveHours: 8.45,
        teamTotalEffectiveHoursFormatted: '8h 27m',
        teamTotalIdleHoursFormatted: '0h 3m',
        teamTotalKeystrokes: 1200,
        teamTotalAlerts: 0,
        teamTotalActivities: 50
      },
      members: [
        {
          id: 'emp1',
          employeeId: 'BHIV101',
          name: 'Aarav Sharma',
          email: 'aarav@blackholeinfiverse.com',
          totalActivities: 50,
          avgProductivity: 85,
          activeSeconds: 8 * 3600 + 1800,
          activeHoursFormatted: '8h 30m',
          effectiveActiveSeconds: 8 * 3600 + 1620,
          effectiveActiveHoursFormatted: '8h 27m',
          idleSeconds: 180,
          idleTimeFormatted: '0h 3m',
          totalKeystrokes: 1200,
          avgMouse: 80,
          efficiency: 'High Efficiency',
          effColor: '#10b981',
          aim: 'Ship idle grace metrics',
          blocker: 'None',
          achievement: 'Completed backend and frontend wiring'
        }
      ],
      teamApps: { 'VS Code': 50 },
      alertStats: {},
      dailyTeamScores: []
    });

    const actTime = new Date('2026-12-01T05:00:00.000Z');
    reportGenerator.gatherReportData = async () => ({
      screenshots: [],
      activities: [
        {
          timestamp: actTime,
          interval_seconds: 5,
          keystroke_count: 100,
          mouse_activity_score: 75,
          idle_duration: 3780,
          active_application: { name: 'VS Code', title: 'reportGenerator.js' },
          metadata: { source: 'desktop_agent' }
        }
      ],
      alerts: [],
      attendances: [],
      sessionsMap: new Map([['emp1_2026-12-01', { sessionSeconds: 8 * 3600 + 1800 }]]),
      aims: [{ date: actTime, aims: 'Ship metrics', blockers: 'None', achievements: 'Done' }],
      progresses: [],
      period: { startDate: '2026-12-01', endDate: '2026-12-01' }
    });
    reportGenerator.getEmployeeInfo = async () => ({
      _id: 'emp1',
      employeeId: 'BHIV101',
      name: 'Aarav Sharma',
      email: 'aarav@blackholeinfiverse.com',
      department: 'Engineering'
    });

    try {
      const teamCsv = await reportGenerator.exportTeamCSV('2026-12-01', '2026-12-01');
      const csvText = fs.readFileSync(teamCsv.filepath, 'utf8');
      expect(csvText).toContain('Total Active Hour,Effective Active Time,Idle Time');
      expect(csvText).toContain('"8h 30m","8h 27m","0h 3m"');

      const empPdf = await reportGenerator.generateEmployeeReport('emp1', '2026-12-01', '2026-12-01');
      expect(fs.existsSync(empPdf.filepath)).toBe(true);
      expect(empPdf.size).toBeGreaterThan(1500);
      expect(fs.readFileSync(empPdf.filepath).subarray(0, 5).toString('utf8')).toBe('%PDF-');
    } finally {
      reportGenerator.reportsDir = origDir;
      reportGenerator.gatherTeamReportData = origGatherTeam;
      reportGenerator.gatherReportData = origGatherEmp;
      reportGenerator.getEmployeeInfo = origGetEmpInfo;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 15000);
});

