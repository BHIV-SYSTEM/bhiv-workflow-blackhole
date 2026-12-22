const cron = require('node-cron');
const Attendance = require('../models/Attendance');
const DailyAttendance = require('../models/DailyAttendance');
const Aim = require('../models/Aim');
const User = require('../models/User');

// ============================================
// DAILY ATTENDANCE DATA PERSISTENCE SERVICE
// ============================================
// This service ensures attendance data is permanently stored at end of day

// Feature 9 — upper bound for an OPEN session's reporting span. A stale
// un-ended row (agent crashed, user never hit End) must not mint hours —
// or Present rows — for days on end. Matches the 18h overnight cutoff used
// by telemetryMetrics/attendanceStatus so both layers agree.
const MAX_OPEN_SPAN_MS = 18 * 60 * 60 * 1000;

/**
 * Effective reporting end for a session: its real end when completed, else
 * `now` bounded by the 18h open-session cap. Never auto-ends anything — it
 * only decides how far hours are counted.
 */
function reportingEnd(attendance, now) {
  if (attendance.endDayTime) return new Date(attendance.endDayTime);
  if (!attendance.startDayTime) return new Date(now);
  const startMs = new Date(attendance.startDayTime).getTime();
  if (Number.isNaN(startMs)) return new Date(now);
  return new Date(Math.min(new Date(now).getTime(), startMs + MAX_OPEN_SPAN_MS));
}

/**
 * Check if a user is WFH based on workMode or workLocationType.
 * Used only to tag WHERE the hours were worked (remote vs office) — never to
 * decide how many hours or overtime are earned: those are the same for
 * everyone.
 * @param {Object} attendance - Attendance record
 * @param {Object} user - User document (optional)
 * @returns {boolean} - True if WFH, false if WFO
 */
async function isUserWFH(attendance, user = null) {
  // Check workLocationType first
  if (attendance.workLocationType === 'Home' || attendance.workLocationType === 'Remote') {
    return true;
  }
  
  // Check workPattern
  if (attendance.workPattern === 'Remote') {
    return true;
  }
  
  // Check user's workMode
  if (user?.workMode === 'WFH') {
    return true;
  }
  
  // Fetch user workMode if not provided
  if (!user && attendance.user) {
    const userId = attendance.user._id || attendance.user;
    const userDoc = await User.findById(userId).select('workMode').lean();
    if (userDoc?.workMode === 'WFH') {
      return true;
    }
  }
  
  return false;
}

/**
 * Feature 9 — split an overnight work span into per-calendar-day portions.
 *
 * A 22:00 → 05:00 session must contribute 2h to day 1 and 5h to day 2: the
 * portions sum exactly to the span (no hour lost or duplicated) and midnight
 * only decides WHICH DailyAttendance row each hour lands on — it never ends
 * the underlying session. `anchorDate` (the record's stored `date`) defines
 * day 1 so the split matches how the row itself was written.
 *
 * @returns {Array<{date: Date, start: Date, end: Date, hours: number}>}
 */
function splitSpanAcrossDays(startDate, endDate, anchorDate) {
  const portions = [];
  if (!startDate || !endDate) return portions;
  const start = new Date(startDate);
  const end = new Date(endDate);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
    return portions;
  }

  let dayStart = new Date(anchorDate || start);
  dayStart.setHours(0, 0, 0, 0);
  let cursor = start;
  let guard = 0;
  while (cursor < end && guard < 7) {
    guard += 1;
    const dayEnd = new Date(dayStart);
    dayEnd.setDate(dayEnd.getDate() + 1);
    const portionEnd = end < dayEnd ? new Date(end) : dayEnd;
    if (portionEnd > cursor) {
      portions.push({
        date: new Date(dayStart),
        start: new Date(cursor),
        end: portionEnd,
        hours: Math.max(0, (portionEnd - cursor) / 3600000)
      });
    }
    cursor = portionEnd;
    dayStart = dayEnd;
  }
  return portions;
}

/**
 * Persist the overnight remainder of a session (portions AFTER day 1) as its
 * own DailyAttendance row per calendar day, so day 1 never absorbs day 2's
 * hours and reports show a clean midnight split.
 *
 * A row that already exists for a continuation day is left untouched UNLESS
 * it is a continuation row this helper created earlier (start exactly at the
 * day boundary) — those are refreshed while the session is still open. A
 * real clock-in row for that day is never overwritten.
 *
 * @param {Object} args
 * @param {string|ObjectId} args.userId - Employee the portions belong to
 * @param {Array} args.portions - Overnight portions (typically slice(1))
 * @param {Function} args.buildFields - (portion) => fields for DailyAttendance
 * @returns {number} rows created or updated
 */
async function persistOvernightPortions({ userId, portions, buildFields }) {
  let saved = 0;
  for (const portion of portions) {
    const dayEnd = new Date(portion.date);
    dayEnd.setDate(dayEnd.getDate() + 1);
    const existing = await DailyAttendance.findOne({
      user: userId,
      date: { $gte: portion.date, $lt: dayEnd }
    });
    const portionStartMs = portion.start.getTime();
    const isOurRow = Boolean(
      existing &&
      existing.startDayTime &&
      new Date(existing.startDayTime).getTime() === portionStartMs
    );
    if (existing && !isOurRow) continue;

    const fields = buildFields(portion);
    if (existing) {
      Object.assign(existing, fields);
      await existing.save();
    } else {
      await new DailyAttendance({ user: userId, date: portion.date, ...fields }).save();
    }
    saved += 1;
  }
  return saved;
}

/**
 * Auto-end active work sessions and persist data to DailyAttendance
 * Runs at 11:59 PM every day
 */
function startAttendancePersistenceCron() {
  // Run at 11:59 PM every day
  cron.schedule('59 23 * * *', async () => {
    console.log('🔄 [CRON] Starting end-of-day attendance persistence...');
    
    try {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const tomorrow = new Date(today);
      tomorrow.setDate(tomorrow.getDate() + 1);

      // Find all attendance records from today OR active open sessions starting before today
      const todayAttendance = await Attendance.find({
        $or: [
          { date: { $gte: today, $lt: tomorrow } },
          {
            startDayTime: { $exists: true, $ne: null },
            $or: [{ endDayTime: { $exists: false } }, { endDayTime: null }]
          }
        ]
      }).populate('user', 'name email department');

      // Get all AIMS from today
      const todayAims = await Aim.find({
        date: { $gte: today, $lt: tomorrow }
      });

      const aimMap = new Map();
      todayAims.forEach(aim => {
        aimMap.set(aim.user.toString(), aim);
      });

      let persistedCount = 0;
      let autoEndedCount = 0;

      for (const attendance of todayAttendance) {
        if (!attendance.user) continue;
        
        const userId = attendance.user._id;
        const aim = aimMap.get(userId.toString());
        
        // Check if this is a WFH employee
        const wfhStatus = await isUserWFH(attendance, attendance.user);
        
        // Calculate hours worked (but don't auto-end - let user manually end)
        // Hours are never capped by work location: a WFH employee's extra
        // hours count exactly like an office employee's.
        const now = new Date();

        const sessionDate = attendance.date || today;
        const sessionDateStart = new Date(sessionDate);
        sessionDateStart.setHours(0, 0, 0, 0);
        const sessionDateEnd = new Date(sessionDateStart);
        sessionDateEnd.setDate(sessionDateEnd.getDate() + 1);

        // Feature 9 — split the span at midnight. Day 1 keeps only its own
        // hours (a completed 22:00→05:00 session contributes 2h here, not 7h)
        // and the overnight remainder is persisted to day 2's row below. The
        // session itself is NEVER ended here — the reporting end only bounds
        // how far hours are counted (18h cap for open sessions).
        const effectiveEnd = reportingEnd(attendance, now);
        const portions = attendance.startDayTime
          ? splitSpanAcrossDays(attendance.startDayTime, effectiveEnd, sessionDate)
          : [];
        const day1Portion = portions[0] || null;
        const isOpen = !attendance.endDayTime;

        let hoursWorked = day1Portion
          ? day1Portion.hours
          : (attendance.hoursWorked || 0);
        // Day-1 row keeps `endDayTime = null` while the session is still open
        // (previous behaviour); a COMPLETED overnight session is clamped to
        // midnight so day 2's hours never land on day 1.
        const endTime = attendance.endDayTime
          ? (day1Portion ? day1Portion.end : attendance.endDayTime)
          : null;

        if (isOpen && attendance.startDayTime) {
          console.log(`ℹ️ User ${attendance.user.name} has active work day (${Math.round(hoursWorked * 100) / 100}h on day 1) - waiting for manual end`);
        }

        // Create or update DailyAttendance record
        let dailyRecord = await DailyAttendance.findOne({
          user: userId,
          date: { $gte: sessionDateStart, $lt: sessionDateEnd }
        });

        // 🔧 FETCH WORK SESSION TO GET BREAK TIME (pause/resume time)
        const WorkSession = require('../models/WorkSession');
        const workSession = await WorkSession.findOne({
          employee: userId,
          date: { $gte: sessionDateStart, $lt: sessionDateEnd }
        });
        
        let breakTimeMinutes = 0;
        if (workSession && workSession.totalBreakTime) {
          breakTimeMinutes = workSession.totalBreakTime;
          console.log(`⏸️ Found ${breakTimeMinutes} minutes of break time for user ${attendance.user.name}`);
        }

        if (!dailyRecord) {
          // Create new daily record
          dailyRecord = new DailyAttendance({
            user: userId,
            date: sessionDate,
            startDayTime: attendance.startDayTime,
            endDayTime: endTime,
            totalHoursWorked: Math.round(hoursWorked * 100) / 100,
            breakTime: breakTimeMinutes, // Include break time from work session
            workLocationType: attendance.workLocationType || (wfhStatus ? 'Home' : 'Office'),
            startDayLocation: attendance.startDayLocation,
            endDayLocation: attendance.endDayLocation,
            isPresent: !!attendance.startDayTime,
            status: attendance.startDayTime ? 'Present' : 'Absent',
            verificationMethod: attendance.verificationMethod || 'manual',
            dailyProgressCompleted: !!attendance.progressSubmitted,
            dailyAimCompleted: aim ? (aim.completionStatus !== 'Pending') : false,
            aimCompletionStatus: aim?.completionStatus || 'Not Set',
            aimCompletionComment: aim?.completionComment || '',
            autoEnded: attendance.autoEnded || false,
            spamStatus: (attendance.autoEnded) ? 'Pending Review' : 'Valid',
            spamReason: (attendance.autoEnded) ? (attendance.spamReason || 'Auto-ended by system') : undefined,
            // Overtime applies to WFH and office employees alike: hours past
            // the standard 8 are paid as overtime for everyone.
            overtimeHours: Math.max(0, hoursWorked - 8),
            remoteHours: wfhStatus ? hoursWorked : 0,
            officeHours: wfhStatus ? 0 : hoursWorked
          });
        } else {
          // Update existing record
          dailyRecord.endDayTime = endTime;
          dailyRecord.totalHoursWorked = Math.round(hoursWorked * 100) / 100;
          dailyRecord.breakTime = breakTimeMinutes; // Include break time from work session
          dailyRecord.endDayLocation = attendance.endDayLocation;
          dailyRecord.dailyProgressCompleted = !!attendance.progressSubmitted;
          dailyRecord.dailyAimCompleted = aim ? (aim.completionStatus !== 'Pending') : false;
          dailyRecord.aimCompletionStatus = aim?.completionStatus || 'Not Set';
          dailyRecord.aimCompletionComment = aim?.completionComment || '';
          dailyRecord.autoEnded = attendance.autoEnded || false;
          dailyRecord.spamStatus = (attendance.autoEnded) ? 'Pending Review' : 'Valid';
          if (attendance.autoEnded && attendance.spamReason) {
            dailyRecord.spamReason = attendance.spamReason;
          }
          // Update location split (work location tags hours, never caps them)
          dailyRecord.overtimeHours = Math.max(0, hoursWorked - 8);
          if (wfhStatus) {
            dailyRecord.remoteHours = hoursWorked;
            dailyRecord.officeHours = 0;
            dailyRecord.workLocationType = 'Home';
          }
        }

        await dailyRecord.save();
        persistedCount++;

        // Persist the overnight remainder on ITS OWN calendar day(s) so the
        // attendance layer reports the midnight split (2h + 5h) instead of
        // one inflated day-1 row — and never the same hours twice.
        if (portions.length > 1) {
          const overnightSaved = await persistOvernightPortions({
            userId,
            portions: portions.slice(1),
            buildFields: (portion) => {
              const portionHours = Math.round(portion.hours * 100) / 100;
              const isFinalDay = !isOpen && portion.end >= effectiveEnd - 1;
              return {
                startDayTime: portion.start,
                endDayTime: isOpen ? null : portion.end,
                totalHoursWorked: portionHours,
                breakTime: 0, // the day's break minutes stay on day 1
                workLocationType: attendance.workLocationType || (wfhStatus ? 'Home' : 'Office'),
                startDayLocation: attendance.startDayLocation,
                endDayLocation: isFinalDay ? attendance.endDayLocation : undefined,
                isPresent: true,
                status: 'Present',
                verificationMethod: attendance.verificationMethod || 'manual',
                // AIM/progress are per calendar day and belong to a real
                // clock-in row; a pure overnight continuation has none set.
                dailyProgressCompleted: false,
                dailyAimCompleted: false,
                aimCompletionStatus: 'Not Set',
                aimCompletionComment: '',
                autoEnded: attendance.autoEnded || false,
                spamStatus: (attendance.autoEnded) ? 'Pending Review' : 'Valid',
                ...(attendance.autoEnded && attendance.spamReason ? { spamReason: attendance.spamReason } : {}),
                overtimeHours: Math.max(0, portionHours - 8),
                remoteHours: wfhStatus ? portionHours : 0,
                officeHours: wfhStatus ? 0 : portionHours
              };
            }
          });
          persistedCount += overnightSaved;
        }
      }

      // Handle employees who didn't start their day (mark as absent)
      const activeUsers = await User.find({ stillExist: 1 }).select('_id');
      const attendedUserIds = new Set(todayAttendance.map(a => a.user._id.toString()));
      
      for (const user of activeUsers) {
        const userId = user._id.toString();
        if (!attendedUserIds.has(userId)) {
          // Check if they have an AIM (present via AIM only)
          const aim = aimMap.get(userId);
          
          let dailyRecord = await DailyAttendance.findOne({
            user: user._id,
            date: { $gte: today, $lt: tomorrow }
          });

          if (!dailyRecord) {
            // Create absent record (unless they have AIMS)
            const isPresent = !!aim;
            dailyRecord = new DailyAttendance({
              user: user._id,
              date: today,
              isPresent: isPresent,
              status: isPresent ? 'Present' : 'Absent',
              totalHoursWorked: 0,
              dailyAimCompleted: aim ? (aim.completionStatus !== 'Pending') : false,
              aimCompletionStatus: aim?.completionStatus || 'Not Set',
              workLocationType: 'Not Applicable'
            });
            
            await dailyRecord.save();
            persistedCount++;
          }
        }
      }

      console.log(`✅ [CRON] End-of-day persistence complete:`);
      console.log(`   - ${persistedCount} DailyAttendance records persisted`);
      console.log(`   - Note: Auto-end day is disabled - users must manually end their work day`);
      
    } catch (error) {
      console.error('❌ [CRON] Error in attendance persistence:', error);
    }
  });

  console.log('📅 Attendance persistence cron job scheduled (11:59 PM daily)');
}

/**
 * Sync existing attendance records to DailyAttendance (run on server start)
 * Enhanced to sync ALL available data and backfill historical records
 */
async function syncExistingAttendance() {
  try {
    console.log('🔄 Syncing existing attendance records to DailyAttendance...');
    
    // Get the last 90 days of attendance (extended from 30 days)
    const ninetyDaysAgo = new Date();
    ninetyDaysAgo.setDate(ninetyDaysAgo.getDate() - 90);
    ninetyDaysAgo.setHours(0, 0, 0, 0);
    
    // Get earliest attendance record date (for completeness)
    const earliestAttendance = await Attendance.findOne()
      .sort({ date: 1 })
      .select('date')
      .lean();
    
    const startDate = earliestAttendance ? new Date(earliestAttendance.date) : ninetyDaysAgo;
    startDate.setHours(0, 0, 0, 0);
    
    console.log(`📅 Syncing attendance from ${startDate.toISOString().split('T')[0]} to today...`);
    
    const attendanceRecords = await Attendance.find({
      date: { $gte: startDate }
    }).populate('user', '_id name email');

    let syncedCount = 0;
    let skippedCount = 0;
    
    for (const attendance of attendanceRecords) {
      if (!attendance.user) continue;
      
      const dateStart = new Date(attendance.date);
      dateStart.setHours(0, 0, 0, 0);
      const dateEnd = new Date(dateStart);
      dateEnd.setDate(dateEnd.getDate() + 1);
      
      // Feature 9 — split the span at midnight so day 1 only carries its own
      // hours and the overnight remainder gets its own DailyAttendance row.
      // Open sessions are bounded by `now` (18h cap); never auto-ended.
      const effectiveEnd = reportingEnd(attendance, new Date());
      const portions = attendance.startDayTime
        ? splitSpanAcrossDays(attendance.startDayTime, effectiveEnd, attendance.date)
        : [];
      const day1Portion = portions[0] || null;
      // Day-1 end: real end clamped at midnight (or `now` for a same-day
      // open session) — never the overnight end, which belongs to day 2.
      const endTime = day1Portion ? day1Portion.end : attendance.endDayTime;
      const hoursWorked = day1Portion ? day1Portion.hours : 0;

      // Create DailyAttendance record
      const existing = await DailyAttendance.findOne({
        user: attendance.user._id,
        date: { $gte: dateStart, $lt: dateEnd }
      });

      if (existing) {
        skippedCount++;
      } else {
        const dailyRecord = new DailyAttendance({
          user: attendance.user._id,
          date: attendance.date,
          startDayTime: attendance.startDayTime,
          endDayTime: endTime,
          totalHoursWorked: Math.round(hoursWorked * 100) / 100,
          workLocationType: attendance.workLocationType || 'Office',
          startDayLocation: attendance.startDayLocation,
          endDayLocation: attendance.endDayLocation,
          isPresent: !!attendance.startDayTime,
          status: attendance.startDayTime ? 'Present' : 'Absent',
          verificationMethod: attendance.verificationMethod || 'manual'
        });

        await dailyRecord.save();
        syncedCount++;
      }

      // Backfill the overnight continuation day(s) even when day 1 exists.
      if (portions.length > 1) {
        await persistOvernightPortions({
          userId: attendance.user._id,
          portions: portions.slice(1),
          buildFields: (portion) => ({
            startDayTime: portion.start,
            endDayTime: portion.end,
            totalHoursWorked: Math.round(portion.hours * 100) / 100,
            workLocationType: attendance.workLocationType || 'Office',
            startDayLocation: attendance.startDayLocation,
            endDayLocation: attendance.endDayLocation,
            isPresent: true,
            status: 'Present',
            verificationMethod: attendance.verificationMethod || 'manual'
          })
        });
      }
    }
    
    console.log(`✅ Synced ${syncedCount} historical attendance records (${skippedCount} already synced)`);
    
  } catch (error) {
    console.error('❌ Error syncing existing attendance:', error);
  }
}

/**
 * Force sync attendance records for a specific date range
 * Can be called manually or on demand
 */
async function forceSyncAttendanceRange(startDate, endDate) {
  try {
    console.log(`🔄 Force syncing attendance from ${startDate.toISOString().split('T')[0]} to ${endDate.toISOString().split('T')[0]}...`);
    
    const attendanceRecords = await Attendance.find({
      date: { $gte: startDate, $lte: endDate }
    }).populate('user', '_id name email');

    let syncedCount = 0;
    
    for (const attendance of attendanceRecords) {
      if (!attendance.user) continue;
      
      const dateStart = new Date(attendance.date);
      dateStart.setHours(0, 0, 0, 0);
      const dateEnd = new Date(dateStart);
      dateEnd.setDate(dateEnd.getDate() + 1);
      
      // Check if DailyAttendance already exists
      let existing = await DailyAttendance.findOne({
        user: attendance.user._id,
        date: { $gte: dateStart, $lt: dateEnd }
      });
      
      // Feature 9 — split at midnight: day 1 keeps only its own hours; the
      // overnight remainder is written to its own row below. Open sessions
      // are bounded by `now` (18h cap), never auto-ended.
      const effectiveEnd = reportingEnd(attendance, new Date());
      const portions = attendance.startDayTime
        ? splitSpanAcrossDays(attendance.startDayTime, effectiveEnd, attendance.date)
        : [];
      const day1Portion = portions[0] || null;
      const endTime = day1Portion ? day1Portion.end : attendance.endDayTime;
      const hoursWorked = day1Portion ? day1Portion.hours : 0;
      
      if (existing) {
        // Update existing record
        existing.startDayTime = attendance.startDayTime;
        existing.endDayTime = endTime;
        existing.totalHoursWorked = Math.round(hoursWorked * 100) / 100;
        existing.workLocationType = attendance.workLocationType || 'Office';
        existing.startDayLocation = attendance.startDayLocation;
        existing.endDayLocation = attendance.endDayLocation;
        existing.isPresent = !!attendance.startDayTime;
        existing.status = attendance.startDayTime ? 'Present' : 'Absent';
        existing.verificationMethod = attendance.verificationMethod || 'manual';
        await existing.save();
      } else {
        // Create new record
        const dailyRecord = new DailyAttendance({
          user: attendance.user._id,
          date: attendance.date,
          startDayTime: attendance.startDayTime,
          endDayTime: endTime,
          totalHoursWorked: Math.round(hoursWorked * 100) / 100,
          workLocationType: attendance.workLocationType || 'Office',
          startDayLocation: attendance.startDayLocation,
          endDayLocation: attendance.endDayLocation,
          isPresent: !!attendance.startDayTime,
          status: attendance.startDayTime ? 'Present' : 'Absent',
          verificationMethod: attendance.verificationMethod || 'manual'
        });
        await dailyRecord.save();
      }

      // Bring the overnight continuation day(s) in line as well.
      if (portions.length > 1) {
        await persistOvernightPortions({
          userId: attendance.user._id,
          portions: portions.slice(1),
          buildFields: (portion) => ({
            startDayTime: portion.start,
            endDayTime: portion.end,
            totalHoursWorked: Math.round(portion.hours * 100) / 100,
            workLocationType: attendance.workLocationType || 'Office',
            startDayLocation: attendance.startDayLocation,
            endDayLocation: attendance.endDayLocation,
            isPresent: true,
            status: 'Present',
            verificationMethod: attendance.verificationMethod || 'manual'
          })
        });
      }
      
      syncedCount++;
    }
    
    console.log(`✅ Force sync complete: ${syncedCount} records processed`);
    return syncedCount;
    
  } catch (error) {
    console.error('❌ Error in force sync:', error);
    throw error;
  }
}

module.exports = {
  startAttendancePersistenceCron,
  syncExistingAttendance,
  forceSyncAttendanceRange,
  splitSpanAcrossDays,
  persistOvernightPortions,
  reportingEnd
};
