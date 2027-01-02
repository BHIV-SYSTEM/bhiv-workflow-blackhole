const express = require("express")
const router = express.Router()
const mongoose = require("mongoose")
const Task = require("../models/Task")
const User = require("../models/User")
const Department = require("../models/Department")
const Aim = require("../models/Aim")
const Progress = require("../models/Progress")
const DailyAttendance = require("../models/DailyAttendance")
const Attendance = require("../models/Attendance")
const TaskEvaluation = require("../models/TaskEvaluation")
const auth = require("../middleware/auth")
const { isFloorManagerOrAbove } = require("../utils/roles")
const { branchFilter } = require("../middleware/branchMiddleware")
const { formatEmployeeId } = require("../utils/employeeId")
const {
  getIstDayBounds,
  eachIstDateKey,
  getLocalDateKey,
  formatDurationHM,
  canonicalIdleByEmployeeDay,
} = require("../utils/telemetryMetrics")
const {
  COMPLETED_STATUSES,
  COMPLETED_MATCH,
  IN_PROGRESS_MATCH,
  PENDING_MATCH,
  isTaskCompleted,
  aggregateTaskBuckets,
} = require("../utils/taskStats")

// Helper to get branch filter from request
const getBranchQuery = (req) => {
  const selectedBranch = req.headers['x-branch'] || req.query.branch;
  if (selectedBranch && selectedBranch !== 'all') {
    return { branch: selectedBranch };
  }
  return {};
};

// Get leaderboard stats (all users with task counts in one aggregation)
router.get("/leaderboard", async (req, res) => {
  try {
    const branchQuery = getBranchQuery(req);

    const [users, taskAgg] = await Promise.all([
      User.find(branchQuery)
        .select("name email role department avatar stillExist")
        .populate("department", "name")
        .lean(),
      Task.aggregate([
        { $match: branchQuery },
        { $group: {
          _id: {
            assignee: "$assignee",
            status: "$status",
            isFullProgress: { $gte: [{ $ifNull: ["$progress", 0] }, 100] },
          },
          count: { $sum: 1 },
          deps: { $sum: { $size: { $ifNull: ["$dependencies", []] } } },
        }},
      ]),
    ]);

    // Build map: userId -> { completed, total, deps }
    const statsMap = {};
    taskAgg.forEach(({ _id, count, deps }) => {
      const uid = _id.assignee?.toString();
      if (!uid) return;
      if (!statsMap[uid]) statsMap[uid] = { completedTasks: 0, totalTasks: 0, totalDependencies: 0 };
      statsMap[uid].totalTasks += count;
      if (isTaskCompleted({ status: _id.status, progress: _id.isFullProgress ? 100 : 0 })) {
        statsMap[uid].completedTasks += count;
        statsMap[uid].totalDependencies += deps;
      }
    });

    const leaderboard = users.map((u) => {
      const s = statsMap[u._id.toString()] || { completedTasks: 0, totalTasks: 0, totalDependencies: 0 };
      return {
        ...u,
        completedTasks: s.completedTasks,
        totalTasks: s.totalTasks,
        totalDependencies: s.totalDependencies,
        workload: s.totalTasks - s.completedTasks,
        completionRate: s.totalTasks > 0 ? (s.completedTasks / s.totalTasks) * 100 : 0,
      };
    });

    leaderboard.sort((a, b) => b.completedTasks - a.completedTasks);
    res.json(leaderboard);
  } catch (error) {
    console.error("Error fetching leaderboard:", error);
    res.status(500).json({ error: "Server error" });
  }
});

// Get dashboard stats
router.get("/stats", async (req, res) => {
  try {
    const branchQuery = getBranchQuery(req);
    
    // Optimized: single aggregation instead of 4 separate countDocuments
    const {
      total: totalTasks,
      completed: completedTasks,
      inProgress: inProgressTasks,
      pending: pendingTasks,
    } = await aggregateTaskBuckets(branchQuery, Task)
    const testerApprovalCount = await TaskEvaluation.countDocuments({
      ...branchQuery,
      finalVerdict: { $in: ["APPROVED", "APPROVED WITH MINOR FIXES"] },
    })

    // Calculate change percentages via authentic Task historical aggregation
    const now = new Date();
    const startOfCurrentMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const startOfPrevMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const endOfPrevMonth = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfYesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);

    const [metricsAgg] = await Task.aggregate([
      { $match: branchQuery || {} },
      {
        $facet: {
          tasksThisMonth: [
            { $match: { createdAt: { $gte: startOfCurrentMonth } } },
            { $count: "count" }
          ],
          tasksPrevMonth: [
            { $match: { createdAt: { $gte: startOfPrevMonth, $lte: endOfPrevMonth } } },
            { $count: "count" }
          ],
          completedThisMonth: [
            { $match: { ...COMPLETED_MATCH, updatedAt: { $gte: startOfCurrentMonth } } },
            { $count: "count" }
          ],
          completedPrevMonth: [
            { $match: { ...COMPLETED_MATCH, updatedAt: { $gte: startOfPrevMonth, $lte: endOfPrevMonth } } },
            { $count: "count" }
          ],
          inProgressToday: [
            { $match: { ...IN_PROGRESS_MATCH, updatedAt: { $gte: startOfToday } } },
            { $count: "count" }
          ],
          inProgressYesterday: [
            { $match: { ...IN_PROGRESS_MATCH, updatedAt: { $gte: startOfYesterday, $lt: startOfToday } } },
            { $count: "count" }
          ],
          pendingToday: [
            { $match: { ...PENDING_MATCH, updatedAt: { $gte: startOfToday } } },
            { $count: "count" }
          ],
          pendingYesterday: [
            { $match: { ...PENDING_MATCH, updatedAt: { $gte: startOfYesterday, $lt: startOfToday } } },
            { $count: "count" }
          ],
        }
      }
    ]);

    const countOf = (arr) => arr?.[0]?.count || 0;
    const tasksThisMonthCount = countOf(metricsAgg?.tasksThisMonth);
    const tasksPrevMonthCount = countOf(metricsAgg?.tasksPrevMonth);
    const completedThisMonthCount = countOf(metricsAgg?.completedThisMonth);
    const completedPrevMonthCount = countOf(metricsAgg?.completedPrevMonth);
    const inProgressTodayCount = countOf(metricsAgg?.inProgressToday);
    const inProgressYesterdayCount = countOf(metricsAgg?.inProgressYesterday);
    const pendingTodayCount = countOf(metricsAgg?.pendingToday);
    const pendingYesterdayCount = countOf(metricsAgg?.pendingYesterday);

    const totalTasksChange = tasksPrevMonthCount > 0
      ? Math.round(((tasksThisMonthCount - tasksPrevMonthCount) / tasksPrevMonthCount) * 100)
      : (tasksThisMonthCount > 0 ? 100 : 0);

    const completedTasksChange = completedPrevMonthCount > 0
      ? Math.round(((completedThisMonthCount - completedPrevMonthCount) / completedPrevMonthCount) * 100)
      : (completedThisMonthCount > 0 ? 100 : 0);

    const inProgressTasksChange = inProgressTodayCount - inProgressYesterdayCount;
    const pendingTasksChange = pendingTodayCount - pendingYesterdayCount;

    res.json({
      totalTasks,
      completedTasks,
      inProgressTasks,
      pendingTasks,
      testerApprovalCount,
      totalTasksChange,
      completedTasksChange,
      inProgressTasksChange,
      pendingTasksChange,
    })
  } catch (error) {
    console.error("Error fetching dashboard stats:", error)
    res.status(500).json({ error: "Server error" })
  }
})

// Get department stats
router.get("/departments", async (req, res) => {
  try {
    const branchQuery = getBranchQuery(req);
    const departments = await Department.find().sort({ name: 1 }).lean(); // Added .lean()
    const departmentIds = departments.map(d => d._id)

    // Optimized: single aggregation instead of N×2 countDocuments
    const deptAgg = await Task.aggregate([
      { $match: { department: { $in: departmentIds }, ...branchQuery } },
      { $group: { _id: { department: "$department", status: "$status" }, count: { $sum: 1 } } },
    ])
    const deptMap = {}
    departmentIds.forEach(id => { deptMap[id.toString()] = { total: 0, completed: 0 } })
    deptAgg.forEach(({ _id, count }) => {
      const key = _id.department.toString()
      if (deptMap[key]) {
        deptMap[key].total += count
        if (["Completed", "Closed", "Submitted for Review"].includes(_id.status)) deptMap[key].completed += count
      }
    })
    const departmentStats = departments.map(dept => ({
      id: dept._id,
      name: dept.name,
      color: dept.color || "bg-blue-500",
      total: deptMap[dept._id.toString()]?.total || 0,
      completed: deptMap[dept._id.toString()]?.completed || 0,
    }))

    res.json(departmentStats)
  } catch (error) {
    console.error("Error fetching department stats:", error)
    res.status(500).json({ error: "Server error" })
  }
})

// Get tasks overview
router.get("/tasks-overview", async (req, res) => {
  try {
    const branchQuery = getBranchQuery(req);
    
    // Optimized: single aggregation instead of 6 separate countDocuments
    const [overviewAgg] = await Task.aggregate([
      { $match: branchQuery },
      { $facet: {
        byStatus:   [{ $group: { _id: "$status",   count: { $sum: 1 } } }],
        byPriority: [{ $group: { _id: "$priority", count: { $sum: 1 } } }],
      }},
    ])
    const statusMap   = Object.fromEntries((overviewAgg.byStatus   || []).map(s => [s._id, s.count]))
    const priorityMap = Object.fromEntries((overviewAgg.byPriority || []).map(p => [p._id, p.count]))

    const completedOverviewCount =
      (statusMap["Completed"] || 0) +
      (statusMap["Closed"] || 0) +
      (statusMap["Submitted for Review"] || 0)

    const statusData = [
      { name: "Completed",  value: completedOverviewCount, color: "#22c55e" },
      { name: "In Progress",value: statusMap["In Progress"]|| 0, color: "#3b82f6" },
      { name: "Pending",    value: statusMap["Pending"]    || 0, color: "#f59e0b" },
    ]

    const priorityData = [
      { name: "High",   value: priorityMap["High"]   || 0, color: "#ef4444" },
      { name: "Medium", value: priorityMap["Medium"] || 0, color: "#f59e0b" },
      { name: "Low",    value: priorityMap["Low"]    || 0, color: "#22c55e" },
    ]

    res.json({
      statusData,
      priorityData,
    })
  } catch (error) {
    console.error("Error fetching tasks overview:", error)
    res.status(500).json({ error: "Server error" })
  }
})

// Helpers for formatting relative time and initials for authentic activity feed
function formatRelativeTime(date) {
  if (!date) return "Recently";
  const seconds = Math.floor((new Date() - new Date(date)) / 1000);
  if (seconds < 60) return "Just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes !== 1 ? 's' : ''} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours !== 1 ? 's' : ''} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days !== 1 ? 's' : ''} ago`;
}

function getInitials(name) {
  if (!name) return "U";
  return name.split(" ").map(p => p[0]).filter(Boolean).slice(0, 2).join("").toUpperCase();
}

// Get recent activity (authentic queries over Task and Progress)
router.get("/activity", async (req, res) => {
  try {
    const branchQuery = getBranchQuery(req);

    const [recentTasks, recentProgress] = await Promise.all([
      Task.find(branchQuery)
        .sort({ updatedAt: -1 })
        .limit(10)
        .populate("assignee", "name avatar department")
        .populate("department", "name")
        .lean(),
      Progress.find()
        .sort({ createdAt: -1 })
        .limit(10)
        .populate({
          path: "user",
          select: "name avatar department branch",
          match: branchQuery.branch ? { branch: branchQuery.branch } : {}
        })
        .populate({
          path: "task",
          select: "title department",
          populate: { path: "department", select: "name" }
        })
        .lean(),
    ]);

    const activityList = [];

    for (const t of recentTasks) {
      if (!t.assignee) continue;
      let action = "updated";
      if (isTaskCompleted(t)) {
        action = "completed";
      } else if (t.createdAt && t.updatedAt && Math.abs(new Date(t.updatedAt) - new Date(t.createdAt)) < 10000) {
        action = "created";
      } else if (t.status === "Pending") {
        action = "assigned";
      }

      activityList.push({
        id: `task-${t._id}`,
        timestamp: t.updatedAt || t.createdAt,
        user: {
          name: t.assignee.name || "Unknown",
          avatar: t.assignee.avatar || "",
          initials: getInitials(t.assignee.name),
        },
        action,
        task: t.title,
        department: t.department?.name || "General",
        time: formatRelativeTime(t.updatedAt || t.createdAt),
      });
    }

    for (const p of recentProgress) {
      if (!p.user) continue;
      activityList.push({
        id: `prog-${p._id}`,
        timestamp: p.createdAt || p.date,
        user: {
          name: p.user.name || "Unknown",
          avatar: p.user.avatar || "",
          initials: getInitials(p.user.name),
        },
        action: p.progressPercentage >= 100 ? "completed" : "updated",
        task: p.task?.title || p.notes || "General Progress",
        department: p.task?.department?.name || "General",
        time: formatRelativeTime(p.createdAt || p.date),
      });
    }

    activityList.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    res.json(activityList.slice(0, 10));
  } catch (error) {
    console.error("Error fetching recent activity:", error);
    res.status(500).json({ error: "Server error" });
  }
});

// Get user stats
router.get("/user-stats/:userId", async (req, res) => {
    try {
      let userId = (req.params.userId || '').trim();
      console.log('user id in backend for userstats', userId);

      if (!mongoose.Types.ObjectId.isValid(userId)) {
        return res.status(400).json({ error: 'Invalid user id' });
      }

      const today = new Date();
      const nextWeek = new Date();
      nextWeek.setDate(today.getDate() + 7);
      const userObjId = new mongoose.Types.ObjectId(userId);

      // Optimized: aggregate + upcoming deadlines in parallel (4 queries → 2 parallel)
      const [taskBuckets, rawUpcomingDeadlines] = await Promise.all([
        aggregateTaskBuckets({ assignee: userObjId }, Task),
        Task.find({
          assignee: userId,
          dueDate: { $gte: today, $lte: nextWeek },
          status: { $nin: COMPLETED_STATUSES },
        }).sort({ dueDate: 1 }).limit(20).populate("department", "name color").lean(),
      ]);

      const {
        total: totalTasks,
        completed: completedTasks,
        inProgress: inProgressTasks,
        pending: pendingTasks,
      } = taskBuckets;
      const upcomingDeadlines = rawUpcomingDeadlines.filter((t) => !isTaskCompleted(t)).slice(0, 5);
      const completionRate  = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;
  
      res.json({
        totalTasks,
        completedTasks,
        inProgressTasks,
        pendingTasks,
        completionRate,
        upcomingDeadlines,
      });
    } catch (error) {
      console.error("Error fetching user stats:", error);
      res.status(500).json({ error: "Server error" });
    }
  });
  
// @route   GET api/dashboard/progress-stats
// @desc    Get progress statistics
// @access  Private
router.get("/progress-stats", auth, async (req, res) => {
  try {
    // Get tasks with due dates in the future (LIMIT to 100 for performance)
    const now = new Date();
    const upcomingTasks = await Task.find({
      dueDate: { $gt: now },
      status: { $nin: COMPLETED_STATUSES },
    })
    .populate("assignee", "name")
    .limit(100) // ✅ Added limit
    .lean(); // ✅ Added lean for performance
    
    // Calculate progress statistics
    const progressStats = upcomingTasks.map(task => {
      const totalDays = Math.ceil((new Date(task.dueDate) - new Date(task.createdAt)) / (1000 * 60 * 60 * 24));
      const daysElapsed = Math.ceil((now - new Date(task.createdAt)) / (1000 * 60 * 60 * 24));
      const daysRemaining = Math.ceil((new Date(task.dueDate) - now) / (1000 * 60 * 60 * 24));
      
      // Calculate expected progress based on time elapsed
      const expectedProgress = Math.min(100, Math.round((daysElapsed / totalDays) * 100));
      
      // Calculate progress difference (actual vs expected)
      const progressDifference = task.progress - expectedProgress;
      
      return {
        id: task._id,
        title: task.title,
        assignee: task.assignee?.name || "Unassigned",
        dueDate: task.dueDate,
        actualProgress: task.progress,
        expectedProgress,
        progressDifference,
        daysRemaining,
        totalDays,
        status: progressDifference >= 0 ? "On Track" : "Behind Schedule",
      };
    });
    
    res.json(progressStats);
  } catch (err) {
    console.error(err.message);
    res.status(500).send("Server Error");
  }
});

// @route   GET api/dashboard/admin-report
// @desc    Get comprehensive admin report with date filtering - FILTERED BY BRANCH
// @access  SuperAdmin, Admin, Manager, or Floor Manager
router.get("/admin-report", auth, async (req, res) => {
  try {
    // Check if user has managerial/supervisory role
    if (!isFloorManagerOrAbove(req.user)) {
      return res.status(403).json({ error: "Access denied. Management privileges required." });
    }

    const { date, filter } = req.query;
    const branchQuery = getBranchQuery(req);
    
    // Determine filter type (today, yesterday, weekly, monthly, lifetime, custom)
    const filterType = filter || (date ? 'custom' : 'lifetime');
    
    // Use IST day bounds (same as telemetryMetrics / ReportsGenerator) so UTC
    // servers and IST clients never disagree on day boundaries.
    const todayBounds = getIstDayBounds(new Date());
    let targetDate = todayBounds.start;
    let dateRangeStart = null;
    let dateRangeEnd = null;
    let targetDateKey = todayBounds.dateKey;
    
    if (filterType === 'today') {
      targetDate = todayBounds.start;
      dateRangeStart = todayBounds.start;
      dateRangeEnd = new Date(todayBounds.end.getTime() + 1);
      targetDateKey = todayBounds.dateKey;
    } else if (filterType === 'yesterday') {
      const yBounds = getIstDayBounds(new Date(Date.now() - 24 * 60 * 60 * 1000));
      targetDate = yBounds.start;
      dateRangeStart = yBounds.start;
      dateRangeEnd = new Date(yBounds.end.getTime() + 1);
      targetDateKey = yBounds.dateKey;
    } else if (filterType === 'weekly') {
      const [y, m, d] = todayBounds.dateKey.split('-').map(Number);
      const istMidday = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
      const dayOfWeek = istMidday.getUTCDay();
      const weekStartMidday = new Date(istMidday.getTime() - dayOfWeek * 24 * 60 * 60 * 1000);
      const weekStartBounds = getIstDayBounds(weekStartMidday);
      const weekEndBounds = getIstDayBounds(new Date(weekStartMidday.getTime() + 6 * 24 * 60 * 60 * 1000));
      targetDate = weekStartBounds.start;
      dateRangeStart = weekStartBounds.start;
      dateRangeEnd = new Date(weekEndBounds.end.getTime() + 1);
      targetDateKey = weekStartBounds.dateKey;
    } else if (filterType === 'monthly') {
      const [y, m] = todayBounds.dateKey.split('-').map(Number);
      const monthStartStr = `${y}-${String(m).padStart(2, '0')}-01`;
      const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const monthEndStr = `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
      const mStartBounds = getIstDayBounds(monthStartStr);
      const mEndBounds = getIstDayBounds(monthEndStr);
      targetDate = mStartBounds.start;
      dateRangeStart = mStartBounds.start;
      dateRangeEnd = new Date(mEndBounds.end.getTime() + 1);
      targetDateKey = mStartBounds.dateKey;
    } else if (filterType === 'lifetime') {
      dateRangeStart = null;
      dateRangeEnd = null;
    } else if (date) {
      const customBounds = getIstDayBounds(date);
      targetDate = customBounds.start;
      dateRangeStart = customBounds.start;
      dateRangeEnd = new Date(customBounds.end.getTime() + 1);
      targetDateKey = customBounds.dateKey;
    }
    
    const nextDay = dateRangeEnd || new Date(todayBounds.end.getTime() + 1);

    // 1. Main Admin Dashboard Stats - FILTERED BY BRANCH
    // Optimized: parallel aggregate + counts (6 queries → 3 parallel)
    const [adminTaskStatsAgg, totalUsers, totalDepartments] = await Promise.all([
      Task.aggregate([
        { $match: branchQuery },
        { $facet: {
          total:      [{ $count: "count" }],
          completed:  [{ $match: { status: { $in: ["Completed", "Closed", "Submitted for Review"] } } }, { $count: "count" }],
          inProgress: [{ $match: { status: "In Progress" } }, { $count: "count" }],
          pending:    [{ $match: { status: "Pending" } }, { $count: "count" }],
        }},
      ]),
      User.countDocuments({ stillExist: 1, ...branchQuery }),
      Department.countDocuments(),
    ]);
    const totalTasks      = adminTaskStatsAgg[0]?.total[0]?.count      || 0;
    const completedTasks  = adminTaskStatsAgg[0]?.completed[0]?.count  || 0;
    const inProgressTasks = adminTaskStatsAgg[0]?.inProgress[0]?.count || 0;
    const pendingTasks    = adminTaskStatsAgg[0]?.pending[0]?.count    || 0;

    // 2. Department-wise Task Count - FILTERED BY BRANCH
    // Optimized: single aggregation instead of N×4 countDocuments
    const departments = await Department.find().sort({ name: 1 }).lean();
    const adminDeptIds = departments.map(d => d._id);
    const adminDeptTaskAgg = await Task.aggregate([
      { $match: { department: { $in: adminDeptIds }, ...branchQuery } },
      { $group: { _id: { department: "$department", status: "$status" }, count: { $sum: 1 } } },
    ]);
    const adminDeptMap = {};
    adminDeptIds.forEach(id => {
      adminDeptMap[id.toString()] = { totalTasks: 0, completedTasks: 0, inProgressTasks: 0, pendingTasks: 0 };
    });
    adminDeptTaskAgg.forEach(({ _id, count }) => {
      const key = _id.department.toString();
      if (adminDeptMap[key]) {
        adminDeptMap[key].totalTasks += count;
        if (["Completed", "Closed", "Submitted for Review"].includes(_id.status))  adminDeptMap[key].completedTasks  += count;
        else if (_id.status === "In Progress") adminDeptMap[key].inProgressTasks += count;
        else if (_id.status === "Pending")     adminDeptMap[key].pendingTasks     += count;
      }
    });
    const departmentTaskCounts = departments.map(dept => ({
      id: dept._id,
      name: dept.name,
      color: dept.color || "bg-blue-500",
      ...adminDeptMap[dept._id.toString()],
    }));

    // 3. All Users with Aims and Time - FILTERED BY BRANCH
    // Optimized: bulk aim query instead of N×findOne calls
    const users = await User.find({ stillExist: 1, ...branchQuery })
      .populate("department", "name")
      .select("name email role department branch employeeId")
      .lean(); // ✅ Added lean

    const userIdsList = users.map(u => u._id);
    const allAims = await Aim.find({
      user: { $in: userIdsList },
      date: { $gte: targetDate, $lt: nextDay },
    }).lean();
    const aimsMap = new Map(allAims.map(aim => [aim.user.toString(), aim]));

    const usersWithAims = users.map(user => {
      const aim = aimsMap.get(user._id.toString()) || null;
      return {
        userId: user._id,
        employeeId: user.employeeId || formatEmployeeId(user.email),
        name: user.name,
        email: user.email,
        role: user.role,
        department: user.department?.name || "No Department",
        aim: aim ? {
          aims: aim.aims,
          completionStatus: aim.completionStatus,
          progressPercentage: aim.progressPercentage || 0,
          workSessionInfo: aim.workSessionInfo || null,
          createdAt: aim.createdAt,
        } : null,
      };
    });

    // 4. User Count
    const userCount = users.length;

    // 5. Zero Task Employees (with ability to assign tasks) - FILTERED BY BRANCH
    // Optimized: single aggregation instead of N×countDocuments
    const activeTaskByUserAgg = await Task.aggregate([
      { $match: { assignee: { $in: userIdsList }, status: { $ne: "Completed" }, ...branchQuery } },
      { $group: { _id: "$assignee", count: { $sum: 1 } } },
    ]);
    const userTaskCountMap = new Map(activeTaskByUserAgg.map(t => [t._id.toString(), t.count]));
    const usersWithTaskCounts = users.map(user => ({
      userId: user._id,
      employeeId: user.employeeId || formatEmployeeId(user.email),
      name: user.name,
      email: user.email,
      role: user.role,
      department: user.department?.name || "No Department",
      taskCount: userTaskCountMap.get(user._id.toString()) || 0,
    }));

    const zeroTaskEmployees = usersWithTaskCounts
      .filter((u) => u.taskCount === 0)
      .sort((a, b) => a.name.localeCompare(b.name));

    // 6. Each User Progress Update (for the selected date) - FILTERED BY BRANCH
    const progressUpdates = await Progress.find({
      date: {
        $gte: targetDate,
        $lt: nextDay,
      },
      user: { $in: userIdsList }
    })
      .populate("user", "name email role branch employeeId")
      .populate("task", "title status")
      .sort({ createdAt: -1 })
      .lean(); // ✅ Added lean

    // Some progress records might have missing or deleted users/tasks.
    // Guard against null references so the report doesn't crash.
    const userProgressUpdates = progressUpdates
      .filter((progress) => progress.user) // keep only records with a valid user
      .map((progress) => ({
        id: progress._id,
        userId: progress.user?._id,
        employeeId: progress.user?.employeeId || formatEmployeeId(progress.user?.email),
        userName: progress.user?.name || "Unknown User",
        userEmail: progress.user?.email || "",
        taskId: progress.task?._id || null,
        taskTitle: progress.task?.title || "General Progress",
        progressPercentage: progress.progressPercentage,
        notes: progress.notes,
        blockers: progress.blockers,
        achievements: progress.achievements,
        date: progress.date,
        createdAt: progress.createdAt,
      }));

    // 7. Users who Started Day with Canonical Work Hours (unified with ReportsGenerator)
    const branchUserIds = userIdsList;
    
    let dailyAttendances;
    let activeAttendances = [];
    if (dateRangeStart && dateRangeEnd) {
      [dailyAttendances, activeAttendances] = await Promise.all([
        DailyAttendance.find({
          date: {
            $gte: dateRangeStart,
            $lt: dateRangeEnd,
          },
          startDayTime: { $exists: true },
          user: { $in: branchUserIds }
        })
          .populate("user", "name email role department branch employeeId")
          .sort({ startDayTime: 1 })
          .lean(),
        Attendance.find({
          date: {
            $gte: dateRangeStart,
            $lt: dateRangeEnd,
          },
          startDayTime: { $exists: true },
          user: { $in: branchUserIds }
        })
          .populate("user", "name email role department branch employeeId")
          .sort({ startDayTime: 1 })
          .lean()
      ]);
    } else {
      // Lifetime: get all attendances - FILTERED BY BRANCH
      dailyAttendances = await DailyAttendance.find({
        startDayTime: { $exists: true },
        user: { $in: branchUserIds }
      })
        .populate("user", "name email role department branch employeeId")
        .sort({ startDayTime: -1 })
        .limit(1000)
        .lean();
    }

    // Merge Attendance records that haven't been synced into DailyAttendance yet
    const mergedAttendances = [...dailyAttendances];
    if (activeAttendances.length > 0) {
      const seenEmpDay = new Set(
        dailyAttendances
          .filter((a) => a.user)
          .map((a) => `${a.user._id.toString()}|${getLocalDateKey(a.date || a.startDayTime)}`)
      );
      for (const att of activeAttendances) {
        if (!att.user) continue;
        const key = `${att.user._id.toString()}|${getLocalDateKey(att.date || att.startDayTime)}`;
        if (!seenEmpDay.has(key)) {
          seenEmpDay.add(key);
          mergedAttendances.push(att);
        }
      }
      mergedAttendances.sort((a, b) => new Date(a.startDayTime) - new Date(b.startDayTime));
    }

    // Compute canonical telemetry metrics (activeSeconds, effectiveActiveSeconds, idleSeconds)
    // using the exact same source of truth as ReportsGenerator / Team Excel Export.
    let canonicalMap = new Map();
    if (dateRangeStart && dateRangeEnd && branchUserIds.length > 0) {
      try {
        const inclusiveEnd = new Date(dateRangeEnd.getTime() - 1);
        canonicalMap = await canonicalIdleByEmployeeDay(branchUserIds, dateRangeStart, inclusiveEnd);
      } catch (err) {
        console.warn("⚠️ Admin report canonical telemetry lookup failed:", err.message);
      }
    }

    let usersWithStartDay;
    
    // For weekly, monthly, and lifetime, aggregate hours by user and include all users
    if (filterType === 'weekly' || filterType === 'monthly' || filterType === 'lifetime') {
      const allUsers = users;
      const userHoursMap = new Map();
      const rangeDayKeys = (dateRangeStart && dateRangeEnd)
        ? eachIstDateKey(dateRangeStart, new Date(dateRangeEnd.getTime() - 1))
        : [];
      
      // Initialize all users with 0 hours
      allUsers.forEach((user) => {
        const userId = user._id.toString();
        let canonicalActiveSec = 0;
        let canonicalEffectiveSec = 0;
        let canonicalIdleSec = 0;
        if (rangeDayKeys.length > 0) {
          for (const dk of rangeDayKeys) {
            const c = canonicalMap.get(`${userId}|${dk}`);
            if (c) {
              const actSec = Number(c.activeSeconds || 0);
              const countedIdle = Number(c.countedIdleSeconds || 0);
              canonicalActiveSec += actSec;
              canonicalEffectiveSec += Math.max(0, actSec - countedIdle);
              canonicalIdleSec += Number(c.idleSeconds || 0);
            }
          }
        }
        userHoursMap.set(userId, {
          userId: user._id,
          employeeId: user.employeeId || formatEmployeeId(user.email),
          userName: user.name,
          userEmail: user.email,
          userRole: user.role,
          department: user.department?.name || "No Department",
          totalHoursWorked: Math.round((canonicalActiveSec / 3600) * 100) / 100,
          activeSeconds: canonicalActiveSec,
          activeHoursFormatted: formatDurationHM(canonicalActiveSec),
          effectiveActiveSeconds: canonicalEffectiveSec,
          effectiveActiveHoursFormatted: formatDurationHM(canonicalEffectiveSec),
          idleSeconds: canonicalIdleSec,
          idleTimeFormatted: formatDurationHM(canonicalIdleSec),
        });
      });
      
      // For lifetime (no bounded range), sum stored DailyAttendance hours as before
      if (filterType === 'lifetime') {
        mergedAttendances.forEach((attendance) => {
          if (!attendance.user) return;
          const userId = attendance.user._id.toString();
          if (userHoursMap.has(userId)) {
            const userData = userHoursMap.get(userId);
            userData.totalHoursWorked += attendance.totalHoursWorked || 0;
            userData.activeSeconds = Math.round(userData.totalHoursWorked * 3600);
            userData.activeHoursFormatted = formatDurationHM(userData.activeSeconds);
            userData.effectiveActiveSeconds = userData.activeSeconds;
            userData.effectiveActiveHoursFormatted = userData.activeHoursFormatted;
          }
        });
      }

      usersWithStartDay = Array.from(userHoursMap.values());
    } else {
      // Today, Yesterday, or Custom single day: canonical active hours per user
      usersWithStartDay = mergedAttendances
        .filter((attendance) => attendance.user)
        .map((attendance) => {
          const uid = attendance.user._id.toString();
          const recKey = getLocalDateKey(attendance.date || attendance.startDayTime) || targetDateKey;
          const canonical = canonicalMap.get(`${uid}|${recKey}`);
          const canonicalActiveSec = canonical ? Number(canonical.activeSeconds || 0) : 0;
          const countedIdleSec = canonical ? Number(canonical.countedIdleSeconds || 0) : 0;
          const canonicalEffectiveSec = Math.max(0, canonicalActiveSec - countedIdleSec);
          const canonicalIdleSec = canonical ? Number(canonical.idleSeconds || 0) : 0;

          return {
            userId: attendance.user._id,
            employeeId: attendance.user.employeeId || formatEmployeeId(attendance.user.email),
            userName: attendance.user.name,
            userEmail: attendance.user.email,
            userRole: attendance.user.role,
            department: attendance.user.department?.name || "No Department",
            startDayTime: attendance.startDayTime,
            endDayTime: attendance.endDayTime || null,
            totalHoursWorked: Math.round((canonicalActiveSec / 3600) * 100) / 100,
            activeSeconds: canonicalActiveSec,
            activeHoursFormatted: formatDurationHM(canonicalActiveSec),
            effectiveActiveSeconds: canonicalEffectiveSec,
            effectiveActiveHoursFormatted: formatDurationHM(canonicalEffectiveSec),
            idleSeconds: canonicalIdleSec,
            idleTimeFormatted: formatDurationHM(canonicalIdleSec),
            regularHours: attendance.regularHours || 0,
            overtimeHours: attendance.overtimeHours || 0,
            status: attendance.status,
            workLocationType: attendance.workLocationType || "Office",
          };
        });
    }

    const usersWithStartDayCount = usersWithStartDay.length;

    res.json({
      date: targetDateKey,
      dashboardStats: {
        totalTasks,
        completedTasks,
        inProgressTasks,
        pendingTasks,
        totalUsers,
        totalDepartments,
      },
      departmentTaskCounts,
      usersWithAims,
      userCount,
      zeroTaskEmployees,
      userProgressUpdates,
      usersWithStartDay,
      usersWithStartDayCount,
    });
  } catch (error) {
    console.error("Error generating admin report:", error);
    res.status(500).json({ error: "Server error" });
  }
});

module.exports = router
