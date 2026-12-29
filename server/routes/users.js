const express = require("express")
const router = express.Router()
const User = require("../models/User")
const Task = require("../models/Task")
const TaskSubmission = require("../models/TaskSubmission")
const Notification = require("../models/Notification")
const auth = require("../middleware/auth")
const adminAuth = require("../middleware/adminAuth")
const auditLogService = require('../services/auditLogService');
const { hashPassword, verifyPassword, emitForceLogoutForPasswordChange } = require("../utils/password");
const {
  ROLES,
  normalizeRole,
  isAdminOrAbove,
  isManagerOrAbove,
  isFloorManagerOrAbove,
  canManageTargetUser,
  canDeleteTargetUser,
} = require("../utils/roles");
const { computeUserTaskCounts } = require("../utils/taskStats");
const {
  computeDayProductivity,
  efficiencyLabelForDay,
} = require("../utils/dayProductivity");
// Same 8h regular / 1.5x overtime split (and the same 1-hour daily idle
// grace) that Salary Management prices, so the day-end report and the
// payslip can never disagree about an employee's hours.
const { splitHours, IDLE_GRACE_MINUTES } = require("../utils/salaryHours");

// Seconds -> "Xh Ym", never negative, never NaN.
const formatHm = (seconds) => {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  return `${Math.floor(total / 3600)}h ${Math.floor((total % 3600) / 60)}m`;
};

// Helper to get branch filter from request
const getBranchQuery = (req) => {
  const selectedBranch = req.headers['x-branch'] || req.query.branch;
  if (selectedBranch && selectedBranch !== 'all') {
    return { branch: selectedBranch };
  }
  return {};
};

// Escape user input before it is used as a RegExp. Characters such as
// ( [ * + ? \ are valid regex syntax but invalid/unexpected in a literal
// search — unescaped they make Mongo reject the query with
// "invalid regular expression" (500) so the search returns nothing.
const escapeRegex = require("../utils/escapeRegex");

// Search users - SHOW ALL ACTIVE USERS (for selection in dropdowns)
router.get("/search", async (req, res) => {
  try {
    const { q } = req.query;
    const branchQuery = getBranchQuery(req);

    if (!q || q.trim().length === 0) {
      return res.json([]);
    }

    const safeQuery = escapeRegex(q);

    const searchQuery = {
      $and: [
        { stillExist: 1 }, // Only show active users
        branchQuery, // Filter by branch
        {
          $or: [
            { name: { $regex: safeQuery, $options: 'i' } },
            { email: { $regex: safeQuery, $options: 'i' } },
            { role: { $regex: safeQuery, $options: 'i' } }
          ]
        }
      ]
    };

    const users = await User.find(searchQuery)
      .select("-password")
      .populate("department", "name")
      .limit(10);

    // Calculate additional stats for each user
    const usersWithStats = await Promise.all(
      users.map(async (user) => {
        try {
          const tasks = await Task.find({ assignee: user._id });
          const taskBuckets = computeUserTaskCounts(tasks);
          const completedTasks = taskBuckets.completed;
          const activeTasks = taskBuckets.inProgress + taskBuckets.pending;
          const completionRate = tasks.length > 0 ? Math.round((completedTasks / tasks.length) * 100) : 0;

          return {
            _id: user._id,
            name: user.name,
            email: user.email,
            role: user.role,
            avatar: user.avatar,
            joinDate: user.createdAt,
            completionRate,
            activeTasks,
            completedTasks,
            department: user.department,
            stillExist: user.stillExist,
            isActive: user.stillExist === 1
          };
        } catch (error) {
          console.error(`Error calculating stats for user ${user._id}:`, error);
          return {
            _id: user._id,
            name: user.name,
            email: user.email,
            role: user.role,
            avatar: user.avatar,
            joinDate: user.createdAt,
            completionRate: 0,
            activeTasks: 0,
            completedTasks: 0,
            department: user.department,
            stillExist: user.stillExist,
            isActive: user.stillExist === 1
          };
        }
      })
    );

    res.json(usersWithStats);
  } catch (error) {
    console.error("Error searching users:", error);
    res.status(500).json({ error: "Server error" });
  }
});

// Get all users - SHOW ALL ACTIVE USERS (for selection in dropdowns)
router.get("/", async (req, res) => {
  try {
    const { includeExited } = req.query;
    const branchQuery = getBranchQuery(req);

    // Build filter - show all active users filtered by branch
    const filter = { ...branchQuery };
    if (!includeExited || includeExited !== 'true') {
      filter.stillExist = 1;
    }

    const users = await User.find(filter).select("-password").populate("department", "name")

    // Add active indicator to each user
    const usersWithIndicators = users.map(user => ({
      ...user.toObject(),
      isActive: user.stillExist === 1
    }));

    res.json(usersWithIndicators)
  } catch (error) {
    console.error("Error fetching users:", error)
    res.status(500).json({ error: "Server error" })
  }
})

// Get user by ID - SHOW ALL USERS
router.get("/:id", auth, async (req, res) => {
  try {
    const user = await User.findById(req.params.id)
      .select("-password")
      .populate("department", "name");

    if (!user || user.stillExist === 0) {
      return res.status(404).json({ error: "User not found or no longer active" })
    }

    await auditLogService.log(req.user.id, 'VIEW_USER', 'USER', user._id);

    const userObj = user.toObject();
    userObj.isActive = user.stillExist === 1;

    res.json(userObj)
  } catch (error) {
    console.error("Error fetching user:", error)
    res.status(500).json({ error: "Server error" })
  }
})

// @route   GET api/users/:id/daily-summary
// @desc    Get comprehensive daily work summary & performance telemetry for employee self-visibility
// @access  Private
router.get("/:id/daily-summary", auth, async (req, res) => {
  try {
    const userId = req.params.id;

    // Security: Only user or management roles can view
    if (req.user.id !== userId && !isFloorManagerOrAbove(req.user) && !['Lead', 'Governor'].includes(req.user.role)) {
      return res.status(403).json({ error: "Not authorized to view another user's daily summary" });
    }

    const user = await User.findById(userId).populate("department", "name").lean();
    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }

    const { getIstDayBounds } = require("../utils/progressValidation");
    const {
      getLocalDateKey,
      summarizeActivitiesWithSession,
      resolveSessionsMap,
      splitSecondsAcrossIstDays
    } = require("../utils/telemetryMetrics");
    const now = new Date();
    const istNow = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
    const localYear = istNow.getUTCFullYear();
    const localMonth = String(istNow.getUTCMonth() + 1).padStart(2, '0');
    const localDay = String(istNow.getUTCDate()).padStart(2, '0');
    const localDateStr = `${localYear}-${localMonth}-${localDay}`;

    const { start: today, end: tomorrow } = getIstDayBounds(now);

    const Aim = require("../models/Aim");
    const Progress = require("../models/Progress");
    const Attendance = require("../models/Attendance");
    const DailyAttendance = require("../models/DailyAttendance");
    const EmployeeActivity = require("../models/EmployeeActivity");
    const WorkSession = require("../models/WorkSession");

    const [todayAim, todayProgresses, todayActivities, attendanceRecords, dailyAttendanceRecords, workSessionRecords, userTasks, sessionsMap] = await Promise.all([
      Aim.findOne({
        user: userId,
        date: { $gte: today, $lt: tomorrow }
      }).lean(),

      Progress.find({
        user: userId,
        date: { $gte: today, $lt: tomorrow }
      }).populate('task', 'title status priority').sort({ date: -1 }).lean(),

      EmployeeActivity.find({
        employee: userId,
        timestamp: { $gte: today, $lt: tomorrow }
      }).select('timestamp keystroke_count mouse_activity_score mouse_event_count mouse_cadence keystroke_cadence idle_duration productivity_score active_application interval_seconds app_category aiEngaged metadata').lean(),

      Attendance.find({
        user: userId,
        $or: [
          { date: { $gte: today, $lt: tomorrow } },
          { startDayTime: { $gte: today, $lt: tomorrow } },
          { createdAt: { $gte: today, $lt: tomorrow } },
          {
            startDayTime: { $lt: today },
            $or: [{ endDayTime: { $gte: today } }, { endDayTime: null }]
          }
        ]
      }).sort({ createdAt: -1 }).lean(),

      DailyAttendance.find({
        user: userId,
        $or: [
          { date: { $gte: today, $lt: tomorrow } },
          { startDayTime: { $gte: today, $lt: tomorrow } },
          {
            startDayTime: { $lt: today },
            $or: [{ endDayTime: { $gte: today } }, { endDayTime: null }]
          }
        ]
      }).sort({ createdAt: -1 }).lean(),

      WorkSession.find({
        employee: userId,
        $or: [
          { date: { $gte: today, $lt: tomorrow } },
          { startTime: { $gte: today, $lt: tomorrow } },
          {
            startTime: { $lt: today },
            $or: [
              { endTime: { $gte: today } },
              { endTime: null },
              { status: { $in: ['active', 'paused'] } }
            ]
          }
        ]
      }).sort({ updatedAt: -1, startTime: -1 }).lean(),

      Task.find({ assignee: userId }).select('status priority dueDate title progress').lean(),

      resolveSessionsMap([userId], today, tomorrow, now)
    ]);

    // 1. Determine authoritative WorkSession / Attendance seconds (unified with monitoring & reports)
    let sessionSeconds = 0;
    let sessionStart = null;
    let sessionEnd = null;

    const latestWorkSession = (workSessionRecords || [])[0];
    const allAttendance = [...(attendanceRecords || []), ...(dailyAttendanceRecords || [])]
      .sort((a, b) => new Date(b.startDayTime || b.createdAt || 0) - new Date(a.startDayTime || a.createdAt || 0));
    const latestAttendance = allAttendance[0];

    const todayDateKey = getLocalDateKey(now) || localDateStr;
    const clipOvernightSeconds = (startDt, endDt, totalSecs) => {
      const startMs = new Date(startDt).getTime();
      const endMs = new Date(endDt).getTime();
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return totalSecs;
      const segs = splitSecondsAcrossIstDays(startMs, endMs, totalSecs);
      const todaySeg = segs.find((s) => s.dateKey === todayDateKey);
      return todaySeg ? todaySeg.seconds : 0;
    };

    if (latestWorkSession && latestWorkSession.startTime) {
      sessionStart = new Date(latestWorkSession.startTime);
      sessionEnd = (latestWorkSession.status === 'completed' && latestWorkSession.endTime)
        ? new Date(latestWorkSession.endTime)
        : new Date();
      const totalMinutes = Math.max(Math.floor((sessionEnd - sessionStart) / 60000), 0);
      let breakMinutes = latestWorkSession.totalBreakTime || 0;
      if (latestWorkSession.status === 'paused' && latestWorkSession.pausedAt) {
        breakMinutes += Math.max(Math.floor((Date.now() - new Date(latestWorkSession.pausedAt).getTime()) / 60000), 0);
      }
      const activeMinutes = Math.max(totalMinutes - breakMinutes, 0);
      sessionSeconds = clipOvernightSeconds(sessionStart, sessionEnd, activeMinutes * 60);
    } else if (latestAttendance && latestAttendance.startDayTime) {
      sessionStart = new Date(latestAttendance.startDayTime);
      sessionEnd = latestAttendance.endDayTime ? new Date(latestAttendance.endDayTime) : new Date();
      const totalMinutes = Math.max(Math.floor((sessionEnd - sessionStart) / 60000), 0);
      const breakMinutes = latestAttendance.breakTime || 0;
      const activeMinutes = Math.max(totalMinutes - breakMinutes, 0);
      sessionSeconds = clipOvernightSeconds(sessionStart, sessionEnd, activeMinutes * 60);
    } else if (latestAttendance && (latestAttendance.totalHoursWorked > 0 || latestAttendance.hoursWorked > 0)) {
      sessionSeconds = Math.round((latestAttendance.totalHoursWorked || latestAttendance.hoursWorked) * 3600);
    }

    const sessionMapEntry =
      sessionsMap.get(`${userId}_${getLocalDateKey(now)}`) ||
      sessionsMap.get(`${userId}_${localDateStr}`) ||
      (sessionSeconds > 0 ? { sessionSeconds, startTime: sessionStart, deviceType: latestAttendance?.deviceInfo?.deviceType } : null);

    // If this report is for an overnight shift that began before midnight and
    // aim/progress were saved pre-midnight under the shift-start date, include them.
    let resolvedAim = todayAim;
    let resolvedProgresses = todayProgresses;
    const shiftStartRef = sessionMapEntry?.startTime || sessionStart;
    if (shiftStartRef && new Date(shiftStartRef) < today) {
      const { start: shiftStartDay } = getIstDayBounds(new Date(shiftStartRef));
      if (!resolvedAim) {
        resolvedAim = await Aim.findOne({
          user: userId,
          date: { $gte: shiftStartDay, $lt: tomorrow }
        }).sort({ date: -1 }).lean();
      }
      if (!resolvedProgresses || resolvedProgresses.length === 0) {
        resolvedProgresses = await Progress.find({
          user: userId,
          date: { $gte: shiftStartDay, $lt: tomorrow }
        }).populate('task', 'title status priority').sort({ date: -1 }).lean();
      }
    }

    // 2. Compute unified telemetry metrics via shared telemetryMetrics helper (matches Reports & Monitoring 100%)
    const unified = summarizeActivitiesWithSession(todayActivities || [], sessionMapEntry);

    let totalMouseEvents = 0;
    let totalMouseScoreRaw = 0;
    (todayActivities || []).forEach(act => {
      totalMouseEvents += (act.mouse_event_count || 0);
      totalMouseScoreRaw += (act.mouse_activity_score || 0);
    });
    if (totalMouseEvents === 0 && (totalMouseScoreRaw > 0 || (todayActivities || []).length > 0)) {
      totalMouseEvents = Math.round(totalMouseScoreRaw * 2.5);
    }

    const totalKeystrokes = unified.totalKeystrokes;
    const rawIdleSeconds = unified.totalIdleSeconds;
    const countedIdleSeconds = unified.countedIdleSeconds ?? unified.totalIdleSeconds;
    const totalActiveSeconds = unified.activeSeconds;
    const effectiveActiveSeconds = unified.effectiveActiveSeconds ?? unified.activeSeconds;
    const totalHours = Math.round((totalActiveSeconds / 3600) * 10) / 10;
    const h = Math.floor(totalActiveSeconds / 3600);
    const m = Math.floor((totalActiveSeconds % 3600) / 60);
    const activeHoursFormatted = `${h}h ${m}m`;
    const effHours = Math.round((effectiveActiveSeconds / 3600) * 10) / 10;
    const effH = Math.floor(effectiveActiveSeconds / 3600);
    const effM = Math.floor((effectiveActiveSeconds % 3600) / 60);
    const effectiveActiveHoursFormatted = unified.effectiveActiveHoursFormatted || `${effH}h ${effM}m`;

    const resolvedSessionSec = sessionMapEntry?.sessionSeconds || sessionSeconds;
    const sessionH = Math.floor(resolvedSessionSec / 3600);
    const sessionM = Math.floor((resolvedSessionSec % 3600) / 60);
    const sessionHoursFormatted = `${sessionH}h ${sessionM}m`;

    // --- Worked vs idle vs payable ---------------------------------------
    // "Worked" is the time on the clock, "idle" the time spent away from it
    // (the first hour of the day is free), and the payable figure is what is
    // left after the free hour — the same equation the monitoring report's
    // Actual Working Hours column and the salary engine both use.
    const workedSeconds = totalActiveSeconds;
    const rawIdleSecondsToday = rawIdleSeconds;
    const countedIdleSecondsToday = countedIdleSeconds;
    const actualWorkingSeconds = effectiveActiveSeconds;
    const actualWorkingHoursFormatted = effectiveActiveHoursFormatted;

    // --- Regular vs overtime ---------------------------------------------
    // 8h/day regular, anything beyond paid at 1.5x — split from the payable
    // figure, exactly as POST /new-salary/calculate does for that day.
    const payableHours = Math.round((actualWorkingSeconds / 3600) * 100) / 100;
    const daySplit = splitHours(payableHours);
    const regularHours = daySplit.regularHours;
    const overtimeHours = daySplit.overtimeHours;

    const avgProductivity = unified.legacyAvgProductivityScore;
    const avgMouse = unified.avgMouseActivity;
    let efficiencyScore = 0;
    let efficiencyLabel = efficiencyLabelForDay(0, false);
    const scopedActivities = todayActivities || [];

    // Canonical red/yellow/green day score — the same value shown in the
    // employee's live progress and the admin daily view. Legacy fields above
    // stay intact for existing consumers.
    let dayProductivity = { score: 0, zone: 'none' };
    if (scopedActivities.length > 0) {
      const dayResult = computeDayProductivity(
        [...scopedActivities].sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime())
      );
      const hasMeaningfulActivity = dayResult.zone !== 'none';
      dayProductivity = { score: dayResult.score, zone: dayResult.zone };
      efficiencyScore = dayResult.score;
      efficiencyLabel = efficiencyLabelForDay(dayResult.score, hasMeaningfulActivity);
    }

    // Task counts
    const taskCounts = computeUserTaskCounts(userTasks);

    // Determine current Aim, Blocker, Achievement
    const latestProgress = (resolvedProgresses && resolvedProgresses[0]) || {};
    let aimText = "No aim set for today";
    let blockerText = "No blockers reported";
    let achievementText = "In progress";
    let progressPct = 0;
    let completionStatus = "Not Set";

    if (resolvedAim?.aims && resolvedAim.aims.trim() !== '') {
      aimText = resolvedAim.aims;
      completionStatus = resolvedAim.completionStatus || 'Pending';
      progressPct = resolvedAim.progressPercentage || 0;
      if (resolvedAim.blockers) blockerText = resolvedAim.blockers;
      if (resolvedAim.achievements) achievementText = resolvedAim.achievements;
    }

    if (latestProgress?.blockers && latestProgress.blockers.trim() !== '') {
      blockerText = latestProgress.blockers;
    }
    if (latestProgress?.achievements && latestProgress.achievements.trim() !== '') {
      achievementText = latestProgress.achievements;
    }
    if (latestProgress?.progressPercentage !== undefined && latestProgress?.progressPercentage !== null) {
      progressPct = latestProgress.progressPercentage;
    }
    if ((!resolvedAim || !resolvedAim.aims) && latestProgress?.notes && latestProgress.notes.trim() !== '') {
      aimText = latestProgress.notes;
      completionStatus = 'Logged in Progress';
    }

    res.json({
      date: localDateStr,
      employee: {
        id: user._id,
        name: user.name,
        email: user.email,
        employeeId: user.employeeId,
        department: user.department?.name || 'General'
      },
      workSummary: {
        aim: aimText,
        blockers: blockerText,
        achievements: achievementText,
        progressPercentage: progressPct,
        completionStatus,
        hasAimToday: !!resolvedAim,
        hasProgressToday: (resolvedProgresses || []).length > 0 && !!(latestProgress?.notes || latestProgress?.achievements),
        updatesCount: (resolvedProgresses || []).length
      },
      metrics: {
        activeSeconds: totalActiveSeconds,
        activeHours: totalHours,
        activeHoursFormatted,
        effectiveActiveSeconds,
        effectiveActiveHours: effHours,
        effectiveActiveHoursFormatted,
        sessionHoursFormatted,
        // Worked vs idle vs payable (1h of idle each day is free):
        workedHoursFormatted: formatHm(workedSeconds),
        rawIdleHoursFormatted: formatHm(rawIdleSecondsToday),
        idleDeductionHoursFormatted: formatHm(countedIdleSecondsToday),
        idleDeductionSeconds: countedIdleSecondsToday,
        actualWorkingSeconds,
        actualWorkingHoursFormatted,
        idleGraceMinutes: IDLE_GRACE_MINUTES,
        // Regular vs overtime on the payable figure (8h regular, 1.5x OT).
        regularHours,
        overtimeHours,
        regularHoursFormatted: formatHm(regularHours * 3600),
        overtimeHoursFormatted: formatHm(overtimeHours * 3600),
        overtimeMultiplier: 1.5,
        targetHours: 8,
        productivityScore: dayProductivity.score,
        legacyProductivityScore: avgProductivity,
        dayProductivity,
        efficiencyScore,
        efficiencyLabel,
        hasActivity: unified.hasActivity || scopedActivities.length > 0,
        keystrokes: totalKeystrokes,
        mouseScore: avgMouse,
        mouseEvents: totalMouseEvents,
        idleSeconds: countedIdleSeconds,
        rawIdleSeconds,
        idleDurationMinutes: Math.round(countedIdleSeconds / 60),
        activitiesCount: scopedActivities.length
      },
      taskCounts,
      todayProgresses: todayProgresses.map(p => ({
        id: p._id,
        taskTitle: p.task?.title || 'Direct/WhatsApp Task',
        progressPercentage: p.progressPercentage,
        notes: p.notes,
        blockers: p.blockers,
        achievements: p.achievements,
        time: p.date
      }))
    });
  } catch (error) {
    console.error("Error in get daily summary:", error);
    res.status(500).json({ error: error.message || "Failed to fetch daily summary" });
  }
})

// Update user
router.put("/:id", auth, async (req, res) => {
  try {
    const { id } = req.params
    const updates = { ...req.body }

    const targetUser = await User.findById(id)
    if (!targetUser) {
      return res.status(404).json({ error: "User not found" })
    }

    const isSelf = req.user.id === id
    const normalizedNextRole = updates.role !== undefined ? normalizeRole(updates.role) : null

    if (updates.role !== undefined || updates.stillExist !== undefined || updates.department !== undefined) {
      if (!isManagerOrAbove(req.user) || !canManageTargetUser(req.user, targetUser.role, normalizedNextRole)) {
        return res.status(403).json({ error: "Not authorized to modify role, department, or status for this user" })
      }
      if (normalizedNextRole) updates.role = normalizedNextRole
    } else if (!isSelf && (!isManagerOrAbove(req.user) || !canManageTargetUser(req.user, targetUser.role))) {
      return res.status(403).json({ error: "Not authorized to update this user" })
    }

    // Remove password from updates (use separate endpoint for password changes)
    if (updates.password) {
      delete updates.password
    }

    const user = await User.findByIdAndUpdate(id, { $set: updates }, { new: true }).select("-password")

    await auditLogService.log(req.user.id, 'UPDATE_USER', 'USER', user._id);

    res.json(user)
  } catch (error) {
    console.error("Error updating user:", error)
    res.status(500).json({ error: "Server error" })
  }
})

// Update user status (SuperAdmin/Admin/Manager within scope) - for setting stillExist
router.put("/:id/status", auth, adminAuth, async (req, res) => {
  try {
    const { id } = req.params
    const { stillExist } = req.body

    if (stillExist !== 0 && stillExist !== 1) {
      return res.status(400).json({ error: "stillExist must be 0 or 1" })
    }

    const targetUser = await User.findById(id)
    if (!targetUser) {
      return res.status(404).json({ error: "User not found" })
    }

    if (!canManageTargetUser(req.user, targetUser.role)) {
      return res.status(403).json({ error: "Not authorized to change status for this user role" })
    }

    const user = await User.findByIdAndUpdate(
      id,
      { $set: { stillExist } },
      { new: true }
    ).select("-password").populate("department", "name")

    if (!user) {
      return res.status(404).json({ error: "User not found" })
    }

    res.json({
      success: true,
      message: stillExist === 1 ? "User reactivated successfully" : "User marked as exited successfully",
      user
    })
  } catch (error) {
    console.error("Error updating user status:", error)
    res.status(500).json({ error: "Server error" })
  }
})

// Update user work mode (admin only) - WFH or WFO
// workMode only records WHERE hours are tracked (remote vs office).
// Hours and overtime rules are identical for both: past 8h/day is overtime
// for office employees and work-from-home employees alike.
router.put("/:id/work-mode", auth, adminAuth, async (req, res) => {
  try {
    const { id } = req.params
    const { workMode } = req.body

    // Validate workMode
    if (!['WFH', 'WFO'].includes(workMode)) {
      return res.status(400).json({
        error: "workMode must be 'WFH' (Work From Home) or 'WFO' (Work From Office)"
      })
    }

    const user = await User.findByIdAndUpdate(
      id,
      { $set: { workMode } },
      { new: true }
    ).select("-password").populate("department", "name")

    if (!user) {
      return res.status(404).json({ error: "User not found" })
    }

    await auditLogService.log(req.user.id, 'UPDATE_USER_WORK_MODE', 'USER', user._id, {
      newWorkMode: workMode,
      note: 'Location tagging only — no hour cap; overtime counts past 8h/day for both modes'
    });

    res.json({
      success: true,
      message: workMode === 'WFH'
        ? "User set to Work From Home (hours tracked as remote; overtime counts as usual)"
        : "User set to Work From Office (hours tracked as office; overtime counts as usual)",
      user,
      rules: {
        workMode,
        maxHoursPerDay: 'Unlimited (hours past 8/day are overtime)',
        overtimeAllowed: true,
        description: 'Work mode only tags where the hours were worked. WFH and office employees are paid overtime identically for hours past 8 per calendar day.'
      }
    })
  } catch (error) {
    console.error("Error updating user work mode:", error)
    res.status(500).json({ error: "Server error" })
  }
})

// Bulk update work mode for multiple users (admin only)
router.put("/bulk/work-mode", auth, adminAuth, async (req, res) => {
  try {
    const { userIds, workMode } = req.body

    if (!userIds || !Array.isArray(userIds) || userIds.length === 0) {
      return res.status(400).json({ error: "userIds must be a non-empty array" })
    }

    if (!['WFH', 'WFO'].includes(workMode)) {
      return res.status(400).json({
        error: "workMode must be 'WFH' (Work From Home) or 'WFO' (Work From Office)"
      })
    }

    const result = await User.updateMany(
      { _id: { $in: userIds } },
      { $set: { workMode } }
    )

    await auditLogService.log(req.user.id, 'BULK_UPDATE_WORK_MODE', 'USER', null, {
      userCount: userIds.length,
      newWorkMode: workMode
    });

    res.json({
      success: true,
      message: `Updated ${result.modifiedCount} users to ${workMode}`,
      modifiedCount: result.modifiedCount,
      rules: {
        workMode,
        maxHoursPerDay: 'Unlimited (hours past 8/day are overtime)',
        overtimeAllowed: true
      }
    })
  } catch (error) {
    console.error("Error bulk updating work mode:", error)
    res.status(500).json({ error: "Server error" })
  }
})

// Get all users including exited ones - SCOPED BY ROLE
router.get("/admin/all", auth, adminAuth, async (req, res) => {
  try {
    const filter = {};
    if (normalizeRole(req.user?.role) === ROLES.MANAGER) {
      filter.role = { $in: [ROLES.FLOOR_MANAGER, ROLES.USER, "user", "floor manager"] };
    }
    const users = await User.find(filter).select("-password").populate("department", "name")

    // Add active indicator to each user
    const usersWithIndicators = users.map(user => ({
      ...user.toObject(),
      isActive: user.stillExist === 1
    }));

    res.json(usersWithIndicators)
  } catch (error) {
    console.error("Error fetching all users:", error)
    res.status(500).json({ error: "Server error" })
  }
})

// Delete user (role-hierarchy enforced)
router.delete("/:id", auth, adminAuth, async (req, res) => {
  try {
    const targetUser = await User.findById(req.params.id)
    if (!targetUser) {
      return res.status(404).json({ error: "User not found" })
    }

    if (!canDeleteTargetUser(req.user, targetUser.role)) {
      return res.status(403).json({
        error: `Not authorized to delete a ${normalizeRole(targetUser.role)} account. Only SuperAdmin can delete any account.`,
      })
    }

    // Check if there are tasks assigned to this user
    const tasksCount = await Task.countDocuments({ assignee: req.params.id })

    if (tasksCount > 0) {
      return res.status(400).json({
        error: "Cannot delete user with assigned tasks. Consider marking as exited instead.",
      })
    }

    const user = await User.findByIdAndDelete(req.params.id)

    if (!user) {
      return res.status(404).json({ error: "User not found" })
    }

    res.json({ message: "User deleted successfully" })
  } catch (error) {
    console.error("Error deleting user:", error)
    res.status(500).json({ error: "Server error" })
  }
})

// Get tasks assigned to user - Protected by auth
router.get("/:id/tasks", auth, async (req, res) => {
  try {
    const { status } = req.query

    // Check authorization: user can only view their own tasks unless managerial role
    const authUserId = req.user ? (req.user.id || req.user._id) : null;
    if (!req.user || (!isFloorManagerOrAbove(req.user) && (!authUserId || authUserId.toString() !== req.params.id))) {
      return res.status(403).json({ error: "Not authorized to access these tasks" });
    }

    // Verify user exists
    const user = await User.findById(req.params.id)
    if (!user) {
      return res.status(404).json({ error: "User not found" })
    }

    // Build filter object
    const filter = { assignee: req.params.id }
    if (status) filter.status = status

    // ✅ FIX: Add limit and lean for performance
    const tasks = await Task.find(filter)
      .populate("department", "name color")
      .populate([
        { path: "dependencies", select: "title status" },
        {
          path: "assignee",
          select: "name email employeeId canonicalEmployeeId department",
          populate: { path: "department", select: "name" },
        },
      ])
      .sort({ createdAt: -1 }) // Most recent first
      .limit(100) // Limit to 100 most recent tasks
      .lean() // Use lean for better performance

    if (tasks.length > 0) {
      const taskIds = tasks.map((t) => t._id)
      const subs = await TaskSubmission.find({ task: { $in: taskIds } })
        .sort({ createdAt: -1 })
        .lean()
      const latestSubByTaskId = new Map()
      for (const s of subs) {
        const key = String(s.task)
        if (!latestSubByTaskId.has(key)) {
          latestSubByTaskId.set(key, s)
        }
      }
      for (const t of tasks) {
        t.submission = latestSubByTaskId.get(String(t._id)) || null
      }
    }

    res.json(tasks)
  } catch (error) {
    console.error("Error fetching user tasks:", error)
    res.status(500).json({ error: "Server error" })
  }
})

// Change password - authenticated self or Admin+
router.put("/:id/password", auth, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body

    if (req.user.id !== req.params.id && !isAdminOrAbove(req.user)) {
      return res.status(403).json({ error: "Not authorized to change this user's password" })
    }

    if (!currentPassword || !newPassword) {
      return res.status(400).json({
        error: "Current password and new password are required",
      })
    }

    if (typeof newPassword !== "string" || newPassword.length < 6) {
      return res.status(400).json({
        error: "New password must be at least 6 characters long",
      })
    }

    const user = await User.findOne({ _id: req.params.id, stillExist: 1 })

    if (!user) {
      return res.status(404).json({ error: "User not found or no longer active" })
    }

    // Verify current password (supports both bcrypt hashes and legacy plaintext)
    const { isMatch } = await verifyPassword(currentPassword, user.password)

    if (!isMatch) {
      return res.status(400).json({ error: "Current password is incorrect" })
    }

    // Hash and store new password (bump tokenVersion so existing sessions sign out)
    user.password = await hashPassword(newPassword)
    user.tokenVersion = (Number(user.tokenVersion) || 0) + 1
    user.passwordChangedAt = new Date()
    if (!user.$locals) user.$locals = {}
    user.$locals.tokenVersionBumped = true
    await user.save()

    await auditLogService.log(req.user.id, 'USER_PASSWORD_CHANGED', 'USER', user._id)
    console.log(`🔐 [AUDIT] User ${req.user.id} changed password for ${user.email}`)
    emitForceLogoutForPasswordChange(req, user._id)

    res.json({ message: "Password updated successfully" })
  } catch (error) {
    console.error("Error changing password:", error)
    res.status(500).json({ error: "Server error" })
  }
})

// Get submissions by a user - SHOW ALL USERS
router.get("/:id/submissions", auth, async (req, res) => {
  try {
    // Check if user exists (allow both active and inactive for submissions history)
    const user = await User.findById(req.params.id)
    if (!user) {
      return res.status(404).json({ error: "User not found" })
    }

    // Check if user is requesting their own submissions or if requester is managerial
    if (req.user.id !== req.params.id && !isFloorManagerOrAbove(req.user)) {
      return res.status(403).json({ error: "Not authorized to access these submissions" })
    }

    // Try to find submissions, but handle the case where TaskSubmission model might not exist
    let submissions = []
    try {
      // ✅ FIX: Add limit and lean for performance
      submissions = await TaskSubmission.find({ user: req.params.id })
        .populate("task", "title status task_id product")
        .sort({ createdAt: -1 })
        .limit(50) // Limit to 50 most recent submissions
        .lean() // Use lean for better performance

      // Filter out orphaned submissions whose task was deleted by admin
      submissions = submissions.filter(s => s.task !== null && s.task !== undefined);
    } catch (submissionError) {
      console.log("TaskSubmission model not found or error:", submissionError.message)
      // Return empty array if TaskSubmission model doesn't exist
      submissions = []
    }

    res.json(submissions)
  } catch (error) {
    console.error("Error fetching user submissions:", error)
    res.status(500).json({ error: "Server error" })
  }
})

// Get user notifications - SHOW ALL USERS
router.get("/:id/notifications", auth, async (req, res) => {
  try {
    // Verify user exists
    const user = await User.findById(req.params.id)
    if (!user) {
      return res.status(404).json({ error: "User not found" })
    }

    // Check if user is requesting their own notifications or if requester is admin/superadmin
    if (req.user.id !== req.params.id && !isAdminOrAbove(req.user)) {
      return res.status(403).json({ error: "Not authorized to access these notifications" })
    }

    const dbNotifications = await Notification.find({
      $or: [
        { recipient: req.params.id },
        { user: req.params.id }
      ]
    })
      .sort({ createdAt: -1 })
      .limit(50)
      .populate("task", "title")
      .lean();

    const notifications = dbNotifications.map(n => ({
      id: n._id.toString(),
      _id: n._id.toString(),
      type: n.type,
      title: n.title,
      message: n.message,
      createdAt: n.createdAt,
      read: !!n.read,
      taskId: n.task?._id ? n.task._id.toString() : (n.task ? n.task.toString() : null),
      taskTitle: n.task?.title || null
    }));

    res.json(notifications);
  } catch (error) {
    console.error("Error fetching notifications:", error)
    res.status(500).json({ error: "Server error" })
  }
})

// Mark all notifications as read - SHOW ALL USERS
router.put("/:id/notifications/read-all", auth, async (req, res) => {
  try {
    // Verify user exists
    const user = await User.findById(req.params.id)
    if (!user) {
      return res.status(404).json({ error: "User not found" })
    }

    // Check if user is requesting their own notifications or if requester is admin/superadmin
    if (req.user.id !== req.params.id && !isAdminOrAbove(req.user)) {
      return res.status(403).json({ error: "Not authorized to access these notifications" })
    }

    const result = await Notification.updateMany(
      {
        $or: [
          { recipient: req.params.id },
          { user: req.params.id }
        ],
        read: false
      },
      { $set: { read: true } }
    );

    res.json({
      message: "All notifications marked as read",
      modifiedCount: result.modifiedCount || 0
    });
  } catch (error) {
    console.error("Error marking notifications as read:", error)
    res.status(500).json({ error: "Server error" })
  }
})


module.exports = router
