const express = require("express");
const router = express.Router();
const crypto = require("crypto");
const mongoose = require("mongoose");

const auth = require("../middleware/auth");
const User = require("../models/User");
const Attendance = require("../models/Attendance");
const DailyAttendance = require("../models/DailyAttendance");
const Aim = require("../models/Aim");
const Task = require("../models/Task");
const Progress = require("../models/Progress");
const ProductContext = require("../models/ProductContext");
const TaskSubmission = require("../models/TaskSubmission");
const AIReview = require("../models/AIReview");
const WorkflowIssue = require("../models/WorkflowIssue");

const {
  hasMeaningfulProgress,
  checkPreviousDayMissingProgress,
} = require("../utils/progressValidation");
const { resolveWorkLocationType } = require("../utils/liveLocationView");

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RANGE_DAYS = 366;
const VALID_ISSUE_CATEGORIES = new Set([
  "attendance",
  "task_blocker",
  "parikshak_doubt",
  "progress_issue",
  "general",
]);

/**
 * Constant-time string comparison using SHA-256 digests so length differences
 * neither throw nor leak secret length through timing.
 */
function safeSecretEquals(provided, expected) {
  if (typeof provided !== "string" || typeof expected !== "string") return false;
  const a = provided.trim();
  const b = expected.trim();
  if (!a || !b) return false;
  const hashA = crypto.createHash("sha256").update(a, "utf8").digest();
  const hashB = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Convert any Date / timestamp into an IST YYYY-MM-DD key.
 * Note: Both IST-midnight Date objects (e.g. 2026-12-14T18:30:00Z) and
 * UTC-midnight Date objects (e.g. 2026-12-15T00:00:00Z) map to "2026-12-15".
 */
function toIstDateKey(value = new Date()) {
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  const shifted = new Date(parsed.getTime() + IST_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Parse and validate YYYY-MM-DD string into UTC ms corresponding to 00:00:00 IST.
 */
function parseIstDateString(dateStr) {
  if (typeof dateStr !== "string" || !DATE_RE.test(dateStr.trim())) {
    return null;
  }
  const clean = dateStr.trim();
  const [yStr, mStr, dStr] = clean.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  const utcMidnight = new Date(Date.UTC(y, m - 1, d));
  if (
    utcMidnight.getUTCFullYear() !== y ||
    utcMidnight.getUTCMonth() !== m - 1 ||
    utcMidnight.getUTCDate() !== d
  ) {
    return null;
  }
  const istStartMs = utcMidnight.getTime() - IST_OFFSET_MS;
  return {
    dateKey: clean,
    istStart: new Date(istStartMs),
    istEnd: new Date(istStartMs + DAY_MS),
    utcEnd: new Date(utcMidnight.getTime() + DAY_MS),
  };
}

/**
 * Resolve and validate [start_date, end_date] from query parameters.
 */
function resolveDateRange(query = {}) {
  const todayKey = toIstDateKey(new Date());
  const rawSingle = typeof query.date === "string" ? query.date.trim() : "";
  const rawStart =
    typeof query.start_date === "string" && query.start_date.trim()
      ? query.start_date.trim()
      : rawSingle || todayKey;
  const rawEnd =
    typeof query.end_date === "string" && query.end_date.trim()
      ? query.end_date.trim()
      : rawStart;

  const startParsed = parseIstDateString(rawStart);
  if (!startParsed) {
    return { error: "Invalid start_date. Expected format YYYY-MM-DD." };
  }
  const endParsed = parseIstDateString(rawEnd);
  if (!endParsed) {
    return { error: "Invalid end_date. Expected format YYYY-MM-DD." };
  }
  if (startParsed.istStart.getTime() > endParsed.istStart.getTime()) {
    return { error: "start_date must be less than or equal to end_date." };
  }

  const totalDays =
    Math.round((endParsed.istStart.getTime() - startParsed.istStart.getTime()) / DAY_MS) + 1;
  if (totalDays > MAX_RANGE_DAYS) {
    return { error: `Date range cannot exceed ${MAX_RANGE_DAYS} days.` };
  }

  // Broad DB query window covering both IST timestamps and UTC-midnight date fields;
  // exact IST dateKey filtering [startKey..endKey] is applied in memory afterwards.
  const dbStart = startParsed.istStart;
  const dbEnd = new Date(Math.max(endParsed.istEnd.getTime(), endParsed.utcEnd.getTime()));

  return {
    startKey: startParsed.dateKey,
    endKey: endParsed.dateKey,
    totalDays,
    istStart: startParsed.istStart,
    istEnd: endParsed.istEnd,
    dbStart,
    dbEnd,
  };
}

function isKeyInRange(dateKey, startKey, endKey) {
  return Boolean(dateKey && dateKey >= startKey && dateKey <= endKey);
}

/**
 * Resolve strictly isolated workflow user identity.
 *
 * SECURITY RULE:
 *   NEVER reads user_id or email from req.query or req.body.
 *   Supports:
 *     1. Server-to-server MITRA service key: X-Mitra-Service-Key + X-User-Email
 *     2. User Workflow JWT: Authorization: Bearer <token> or x-auth-token
 */
async function resolveWorkflowUser(req, res, next) {
  try {
    const mitraServiceKey = req.header("x-mitra-service-key");
    if (mitraServiceKey !== undefined) {
      const configuredSecret = (process.env.MITRA_SERVICE_KEY || "").trim();
      if (!configuredSecret) {
        return res.status(503).json({
          error: "MITRA_SERVICE_KEY is not configured on the Workflow server",
        });
      }
      if (!safeSecretEquals(String(mitraServiceKey), configuredSecret)) {
        return res.status(401).json({
          error: "Invalid X-Mitra-Service-Key",
        });
      }

      const headerEmail = String(req.header("x-user-email") || "")
        .trim()
        .toLowerCase();
      if (!headerEmail || !headerEmail.includes("@")) {
        return res.status(400).json({
          error: "Valid X-User-Email header is required with X-Mitra-Service-Key",
        });
      }

      const user = await User.findOne({ email: headerEmail }).lean();
      if (!user) {
        return res.status(404).json({
          error: "No Niyantran Workflow account found for this company email",
          code: "USER_NOT_FOUND",
          no_data: true,
        });
      }
      if (user.stillExist === 0) {
        return res.status(403).json({
          error: "User account has been deactivated",
          code: "ACCOUNT_DEACTIVATED",
        });
      }

      req.workflowUser = user;
      req.workflowAuthMode = "mitra_service_key";
      return next();
    }

    // Standard Workflow JWT path
    return auth(req, res, async () => {
      try {
        const jwtId = req.user?.user_id || req.user?.sub || req.user?.id;
        const jwtEmail = String(req.user?.email || "")
          .trim()
          .toLowerCase();

        let user = null;
        if (jwtId && mongoose.Types.ObjectId.isValid(String(jwtId))) {
          user = await User.findById(String(jwtId)).lean();
        }
        if (!user && jwtEmail) {
          user = await User.findOne({ email: jwtEmail }).lean();
        }

        if (!user) {
          return res.status(404).json({
            error: "Authenticated user account not found",
            code: "USER_NOT_FOUND",
            no_data: true,
          });
        }
        if (user.stillExist === 0) {
          return res.status(403).json({
            error: "User account has been deactivated",
            code: "ACCOUNT_DEACTIVATED",
          });
        }

        req.workflowUser = user;
        req.workflowAuthMode = "user_jwt";
        return next();
      } catch (innerErr) {
        console.error("[workflowActivity] JWT user lookup error:", innerErr.message);
        return res.status(500).json({ error: "Failed to resolve authenticated user" });
      }
    });
  } catch (err) {
    console.error("[workflowActivity] Auth resolution error:", err.message);
    return res.status(500).json({ error: "Authentication check failed" });
  }
}

function classifyWorkMode(record) {
  let locType = record?.workLocationType;
  if (!locType || locType === "Pending" || locType === "Hybrid") {
    try {
      locType = resolveWorkLocationType(record);
    } catch (_) {
      locType = record?.workLocationType || "Pending";
    }
  }
  const normalized = String(locType || "").toLowerCase();
  if (normalized === "office") {
    return { workMode: "WFO", workLocationType: "Office" };
  }
  if (normalized === "home" || normalized === "remote" || normalized === "wfh") {
    return { workMode: "WFH", workLocationType: locType === "Home" ? "Home" : "Remote" };
  }
  return { workMode: "UNKNOWN", workLocationType: locType || "Pending" };
}

function mergeAttendanceByDate(attendanceDocs, dailyDocs, startKey, endKey) {
  const byDate = new Map();

  const ingest = (doc, sourceModel) => {
    const key = toIstDateKey(doc.startDayTime || doc.biometricTimeIn || doc.date);
    if (!isKeyInRange(key, startKey, endKey)) return;

    const existing = byDate.get(key) || {};
    const primary = sourceModel === "DailyAttendance" ? { ...existing, ...doc } : { ...doc, ...existing };
    const { workMode, workLocationType } = classifyWorkMode(
      doc.workLocationType ? doc : existing.workLocationType ? existing : primary
    );

    const hoursWorked = Number(
      doc.totalHoursWorked ??
        doc.hoursWorked ??
        existing.totalHoursWorked ??
        existing.hoursWorked ??
        0
    );
    const overtimeHours = Number(doc.overtimeHours ?? existing.overtimeHours ?? 0);
    const startDayTime = doc.startDayTime || existing.startDayTime || null;
    const endDayTime = doc.endDayTime || existing.endDayTime || null;
    const biometricTimeIn = doc.biometricTimeIn || existing.biometricTimeIn || null;
    const biometricTimeOut = doc.biometricTimeOut || existing.biometricTimeOut || null;
    const isLeave = Boolean(doc.isLeave || existing.isLeave || doc.status === "On Leave");
    const isPresent = Boolean(
      doc.isPresent ||
        existing.isPresent ||
        startDayTime ||
        biometricTimeIn ||
        doc.status === "Present"
    );

    byDate.set(key, {
      date: key,
      status:
        doc.status ||
        existing.status ||
        (isLeave ? "On Leave" : isPresent ? "Present" : "Absent"),
      isPresent,
      isLeave,
      startDayTime,
      endDayTime,
      dayStarted: Boolean(startDayTime),
      dayEnded: Boolean(endDayTime),
      autoEnded: Boolean(doc.autoEnded || existing.autoEnded),
      biometricTimeIn,
      biometricTimeOut,
      hoursWorked: Math.round(hoursWorked * 100) / 100,
      overtimeHours: Math.round(overtimeHours * 100) / 100,
      workMode,
      workLocationType,
      startLocationAddress:
        doc.startDayLocation?.address || existing.startDayLocation?.address || null,
      endLocationAddress:
        doc.endDayLocation?.displayLocation ||
        doc.endDayLocation?.address ||
        existing.endDayLocation?.displayLocation ||
        existing.endDayLocation?.address ||
        null,
      hasDiscrepancy: Boolean(doc.hasDiscrepancy || existing.hasDiscrepancy),
      discrepancyReason:
        doc.discrepancyType ||
        doc.discrepancyReason ||
        existing.discrepancyType ||
        existing.discrepancyReason ||
        null,
      dailyProgressCompleted: Boolean(
        doc.dailyProgressCompleted || existing.dailyProgressCompleted
      ),
      missedProgressReason:
        (doc.missedProgressReason && doc.missedProgressReason.trim()) ||
        (existing.missedProgressReason && existing.missedProgressReason.trim()) ||
        null,
    });
  };

  for (const doc of attendanceDocs) ingest(doc, "Attendance");
  for (const doc of dailyDocs) ingest(doc, "DailyAttendance");

  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * GET /api/workflow/my-activity?start_date=YYYY-MM-DD&end_date=YYYY-MM-DD
 *
 * Strictly returns ONLY the authenticated user's workflow data for the requested
 * date or date range. Never accepts user_id or email from query/body.
 */
router.get("/my-activity", resolveWorkflowUser, async (req, res) => {
  try {
    const range = resolveDateRange(req.query);
    if (range.error) {
      return res.status(400).json({ error: range.error });
    }

    const user = req.workflowUser;
    const userObjectId = new mongoose.Types.ObjectId(String(user._id));
    const { startKey, endKey, totalDays, dbStart, dbEnd } = range;
    const todayKey = toIstDateKey(new Date());

    // Execute all user-isolated queries in parallel
    const [
      attendanceDocs,
      dailyAttendanceDocs,
      aimDocs,
      progressDocs,
      submissionDocs,
      contextDocs,
      issueDocs,
      previousDayBlockCheck,
    ] = await Promise.all([
      Attendance.find({
        user: userObjectId,
        $or: [
          { date: { $gte: dbStart, $lt: dbEnd } },
          { startDayTime: { $gte: dbStart, $lt: dbEnd } },
          { biometricTimeIn: { $gte: dbStart, $lt: dbEnd } },
        ],
      })
        .sort({ date: 1 })
        .lean(),

      DailyAttendance.find({
        user: userObjectId,
        $or: [
          { date: { $gte: dbStart, $lt: dbEnd } },
          { startDayTime: { $gte: dbStart, $lt: dbEnd } },
          { biometricTimeIn: { $gte: dbStart, $lt: dbEnd } },
        ],
      })
        .sort({ date: 1 })
        .lean(),

      Aim.find({
        user: userObjectId,
        $or: [
          { date: { $gte: dbStart, $lt: dbEnd } },
          { createdAt: { $gte: dbStart, $lt: dbEnd } },
        ],
      })
        .sort({ date: 1, createdAt: 1 })
        .lean(),

      Progress.find({
        user: userObjectId,
        $or: [
          { date: { $gte: dbStart, $lt: dbEnd } },
          { createdAt: { $gte: dbStart, $lt: dbEnd } },
        ],
      })
        .populate("task", "title task_id product status sourceType dueDate")
        .sort({ date: 1, createdAt: 1 })
        .lean(),

      TaskSubmission.find({
        user: userObjectId,
        $or: [
          { createdAt: { $gte: dbStart, $lt: dbEnd } },
          { updatedAt: { $gte: dbStart, $lt: dbEnd } },
          { resubmittedAt: { $gte: dbStart, $lt: dbEnd } },
        ],
      })
        .populate("task", "title task_id product status sourceType")
        .sort({ updatedAt: -1 })
        .lean(),

      ProductContext.find({
        user: userObjectId,
        isDeleted: { $ne: true },
      })
        .sort({ updatedAt: -1 })
        .lean(),

      WorkflowIssue.find({
        user: userObjectId,
        date: { $gte: startKey, $lte: endKey },
      })
        .populate("task", "title task_id product status")
        .sort({ date: 1, createdAt: 1 })
        .lean(),

      checkPreviousDayMissingProgress(userObjectId).catch(() => ({
        missing: false,
        reasonRequired: false,
      })),
    ]);

    // 1. Attendance
    const attendance = mergeAttendanceByDate(
      attendanceDocs,
      dailyAttendanceDocs,
      startKey,
      endKey
    );

    // 2. Daily AIMs
    const aims = aimDocs
      .map((doc) => {
        const dateKey = toIstDateKey(doc.date || doc.createdAt);
        return {
          id: String(doc._id),
          date: dateKey,
          aim: doc.aims,
          completionStatus: doc.completionStatus,
          completed: Boolean(doc.completed),
          completionComment: doc.completionComment || null,
          workLocation: doc.workLocation || null,
          progressPercentage: doc.progressPercentage ?? 0,
          achievements: doc.achievements || null,
          blockers: doc.blockers || null,
          progressNotes: doc.progressNotes || null,
        };
      })
      .filter((a) => isKeyInRange(a.date, startKey, endKey));

    // 3. Progress Updates (Note, Blockers, Key Achievements)
    const progressTaskIds = new Set();
    const meaningfulProgressDates = new Set();

    const progressUpdates = progressDocs
      .map((doc) => {
        const dateKey = toIstDateKey(doc.date || doc.createdAt);
        const meaningful = hasMeaningfulProgress(doc);
        if (meaningful && isKeyInRange(dateKey, startKey, endKey)) {
          meaningfulProgressDates.add(dateKey);
        }
        if (doc.task?._id) {
          progressTaskIds.add(String(doc.task._id));
        }
        return {
          id: String(doc._id),
          date: dateKey,
          timestamp: doc.createdAt || doc.date,
          progressPercentage: doc.progressPercentage ?? 0,
          note: doc.notes || "",
          blockers: doc.blockers || "",
          keyAchievements: doc.achievements || "",
          hasMeaningfulProgress: meaningful,
          imagesCount: Array.isArray(doc.progressImages) ? doc.progressImages.length : 0,
          task: doc.task
            ? {
                id: String(doc.task._id),
                task_id: doc.task.task_id || null,
                title: doc.task.title,
                product: doc.task.product || null,
                status: doc.task.status,
              }
            : null,
        };
      })
      .filter((p) => isKeyInRange(p.date, startKey, endKey));

    // 4. Submissions & AIReview (Parikshak)
    const filteredSubmissions = submissionDocs.filter((sub) => {
      const createdKey = toIstDateKey(sub.createdAt);
      const updatedKey = toIstDateKey(sub.updatedAt);
      const resubKey = sub.resubmittedAt ? toIstDateKey(sub.resubmittedAt) : null;
      return (
        isKeyInRange(createdKey, startKey, endKey) ||
        isKeyInRange(updatedKey, startKey, endKey) ||
        isKeyInRange(resubKey, startKey, endKey)
      );
    });

    for (const sub of filteredSubmissions) {
      if (sub.task?._id) {
        progressTaskIds.add(String(sub.task._id));
      }
    }

    const submissionIds = filteredSubmissions.map((s) => s._id);
    const aiReviews =
      submissionIds.length > 0
        ? await AIReview.find({ submissionId: { $in: submissionIds } }).lean()
        : [];
    const aiReviewBySubmission = new Map(
      aiReviews.map((rev) => [String(rev.submissionId), rev])
    );

    const parikshakReviews = filteredSubmissions.map((sub) => {
      const linkedAi = aiReviewBySubmission.get(String(sub._id));
      const dateKey = toIstDateKey(sub.resubmittedAt || sub.updatedAt || sub.createdAt);
      return {
        submissionId: String(sub._id),
        date: dateKey,
        status: sub.status,
        githubLink: sub.githubLink || null,
        notes: sub.notes || null,
        feedback: sub.feedback || null,
        task: sub.task
          ? {
              id: String(sub.task._id),
              task_id: sub.task.task_id || null,
              title: sub.task.title,
              product: sub.task.product || null,
            }
          : null,
        parikshakReview: sub.parikshakReview || null,
        aiReviewDetails: sub.aiReviewDetails || null,
        aiAudit: linkedAi
          ? {
              reviewStatus: linkedAi.reviewStatus,
              overallScore: linkedAi.overallScore ?? null,
              completionPercentage: linkedAi.completionPercentage ?? null,
              codeQualityScore: linkedAi.codeQualityScore ?? null,
              aiSummary: linkedAi.aiSummary || null,
              recommendations: linkedAi.recommendations || [],
            }
          : null,
      };
    });

    // 5. Tasks & WhatsApp-registered tasks strictly assigned to this user
    const referencedTaskObjectIds = Array.from(progressTaskIds)
      .filter((id) => mongoose.Types.ObjectId.isValid(id))
      .map((id) => new mongoose.Types.ObjectId(id));

    const taskOrClauses = [
      { createdAt: { $gte: dbStart, $lt: dbEnd } },
      { updatedAt: { $gte: dbStart, $lt: dbEnd } },
      { dueDate: { $gte: dbStart, $lt: dbEnd } },
      { executionStartedAt: { $gte: dbStart, $lt: dbEnd } },
      { submittedForReviewAt: { $gte: dbStart, $lt: dbEnd } },
      { closedAt: { $gte: dbStart, $lt: dbEnd } },
    ];
    if (referencedTaskObjectIds.length > 0) {
      taskOrClauses.push({ _id: { $in: referencedTaskObjectIds } });
    }

    const rawTasks = await Task.find({
      assignee: userObjectId,
      $or: taskOrClauses,
    })
      .sort({ updatedAt: -1 })
      .lean();

    const tasks = rawTasks
      .filter((t) => {
        if (progressTaskIds.has(String(t._id))) return true;
        const candidateDates = [
          t.createdAt,
          t.updatedAt,
          t.dueDate,
          t.executionStartedAt,
          t.submittedForReviewAt,
          t.closedAt,
        ];
        return candidateDates.some((dt) => dt && isKeyInRange(toIstDateKey(dt), startKey, endKey));
      })
      .map((t) => ({
        id: String(t._id),
        task_id: t.task_id || null,
        title: t.title,
        description: t.description,
        status: t.status,
        priority: t.priority,
        progress: t.progress ?? 0,
        product: t.product || "BHIV",
        sourceType: t.sourceType || "OTHER",
        isWhatsAppTask: t.sourceType === "WHATSAPP",
        originatingPerson: t.originatingPerson || null,
        sourceReference: t.sourceReference || null,
        dueDate: t.dueDate ? toIstDateKey(t.dueDate) : null,
        createdDate: t.createdAt ? toIstDateKey(t.createdAt) : null,
        updatedDate: t.updatedAt ? toIstDateKey(t.updatedAt) : null,
        parikshakReviewId: t.parikshakReviewId || null,
        returnedFeedback: t.returnedFeedback || null,
      }));

    const whatsappTasks = tasks.filter((t) => t.isWhatsAppTask);

    // 6. Knowledge Admin (ProductContext) details
    const allContextsFormatted = contextDocs.map((ctx) => ({
      contextId: ctx.contextId,
      productId: ctx.productId,
      productName: ctx.productName,
      version: ctx.version,
      status: ctx.status,
      summary: ctx.summary || "",
      rejectionReason: ctx.rejectionReason || null,
      outdatedReason: ctx.outdatedReason || null,
      submittedDate: ctx.submittedAt ? toIstDateKey(ctx.submittedAt) : null,
      approvedDate: ctx.approvedAt ? toIstDateKey(ctx.approvedAt) : null,
      updatedDate: ctx.updatedAt ? toIstDateKey(ctx.updatedAt) : null,
    }));

    const contextsInRange = allContextsFormatted.filter(
      (ctx) =>
        isKeyInRange(ctx.updatedDate, startKey, endKey) ||
        isKeyInRange(ctx.submittedDate, startKey, endKey) ||
        isKeyInRange(ctx.approvedDate, startKey, endKey)
    );

    // 7. User-reported issues / blockers
    const issues = issueDocs.map((iss) => ({
      id: String(iss._id),
      date: iss.date,
      category: iss.category,
      title: iss.title || "",
      message: iss.message,
      status: iss.status,
      source: iss.source,
      resolutionNotes: iss.resolutionNotes || "",
      task: iss.task
        ? {
            id: String(iss.task._id),
            task_id: iss.task.task_id || null,
            title: iss.task.title,
            product: iss.task.product || null,
          }
        : null,
      createdAt: iss.createdAt,
    }));

    // 8. Missed mandatory daily progress detection across requested dates
    const missedMandatoryProgress = attendance
      .filter((att) => {
        if (!att.dayStarted || att.isLeave) return false;
        // Do not mark an actively ongoing today shift as missed before the day ends
        if (att.date === todayKey && !att.dayEnded) return false;
        return !meaningfulProgressDates.has(att.date);
      })
      .map((att) => ({
        date: att.date,
        workMode: att.workMode,
        startDayTime: att.startDayTime,
        endDayTime: att.endDayTime,
        reasonRecorded: Boolean(att.missedProgressReason),
        missedProgressReason: att.missedProgressReason || null,
        blocksNextDayLogin: !att.missedProgressReason && att.date < todayKey,
      }));

    // 9. Per-day chronological rollup
    const activeDatesSet = new Set([
      ...attendance.map((a) => a.date),
      ...aims.map((a) => a.date),
      ...progressUpdates.map((p) => p.date),
      ...parikshakReviews.map((r) => r.date),
      ...contextsInRange.map((c) => c.updatedDate || c.submittedDate),
      ...issues.map((i) => i.date),
    ]);
    activeDatesSet.delete(null);

    const days = Array.from(activeDatesSet)
      .filter((d) => isKeyInRange(d, startKey, endKey))
      .sort()
      .map((dateKey) => ({
        date: dateKey,
        attendance: attendance.find((a) => a.date === dateKey) || null,
        aims: aims.filter((a) => a.date === dateKey),
        progress_updates: progressUpdates.filter((p) => p.date === dateKey),
        parikshak_reviews: parikshakReviews.filter((r) => r.date === dateKey),
        issues: issues.filter((i) => i.date === dateKey),
        missed_mandatory_progress:
          missedMandatoryProgress.find((m) => m.date === dateKey) || null,
      }));

    const hasAnyRecords =
      attendance.length > 0 ||
      aims.length > 0 ||
      tasks.length > 0 ||
      contextsInRange.length > 0 ||
      parikshakReviews.length > 0 ||
      progressUpdates.length > 0 ||
      issues.length > 0;

    const totalHoursWorked =
      Math.round(attendance.reduce((sum, a) => sum + (a.hoursWorked || 0), 0) * 100) / 100;
    const totalOvertimeHours =
      Math.round(attendance.reduce((sum, a) => sum + (a.overtimeHours || 0), 0) * 100) / 100;

    return res.status(200).json({
      success: true,
      no_data: !hasAnyRecords,
      user: {
        id: String(user._id),
        email: user.email,
        name: user.name,
        employeeId: user.canonicalEmployeeId || user.employeeId || null,
        role: user.role,
        branch: user.branch || "blackhole_mumbai",
      },
      range: {
        start_date: startKey,
        end_date: endKey,
        total_days: totalDays,
      },
      attendance,
      aims,
      tasks,
      whatsapp_tasks: whatsappTasks,
      knowledge_admin: {
        contexts_updated_in_range: contextsInRange,
        active_contexts: hasAnyRecords ? allContextsFormatted : [],
        parikshak_reviews: parikshakReviews,
      },
      progress_updates: progressUpdates,
      issues,
      daily_report_summary: {
        days_present: attendance.filter((a) => a.isPresent && !a.isLeave).length,
        wfo_days: attendance.filter((a) => a.isPresent && a.workMode === "WFO").length,
        wfh_days: attendance.filter((a) => a.isPresent && a.workMode === "WFH").length,
        leave_days: attendance.filter((a) => a.isLeave).length,
        total_hours_worked: totalHoursWorked,
        total_overtime_hours: totalOvertimeHours,
        aims_set_count: aims.length,
        aims_completed_count: aims.filter((a) => a.completed).length,
        tasks_count: tasks.length,
        whatsapp_tasks_count: whatsappTasks.length,
        progress_updates_count: progressUpdates.length,
        parikshak_reviews_count: parikshakReviews.length,
        issues_logged_count: issues.length,
        missed_mandatory_progress: missedMandatoryProgress,
        next_day_login_blocked: Boolean(previousDayBlockCheck?.missing),
        next_day_login_block_details: previousDayBlockCheck?.missing
          ? {
              reason_required: true,
              previous_date_label: previousDayBlockCheck.previousDateLabel || null,
              min_reason_length: previousDayBlockCheck.minLength || 10,
            }
          : null,
      },
      days,
    });
  } catch (err) {
    console.error("[workflowActivity] GET /my-activity error:", err);
    return res.status(500).json({
      error: "Failed to fetch workflow activity",
    });
  }
});

/**
 * POST /api/workflow/my-issues
 *
 * Log a personal issue, doubt, or blocker for a specific date, strictly tied
 * to the authenticated user's identity (never accepts user_id/email from body).
 */
router.post("/my-issues", resolveWorkflowUser, async (req, res) => {
  try {
    const user = req.workflowUser;
    const userObjectId = new mongoose.Types.ObjectId(String(user._id));

    const rawMessage = typeof req.body?.message === "string" ? req.body.message.trim() : "";
    if (!rawMessage) {
      return res.status(400).json({ error: "message is required" });
    }

    const rawDate =
      typeof req.body?.date === "string" && req.body.date.trim()
        ? req.body.date.trim()
        : toIstDateKey(new Date());
    const parsedDate = parseIstDateString(rawDate);
    if (!parsedDate) {
      return res.status(400).json({ error: "Invalid date. Expected format YYYY-MM-DD." });
    }

    const rawCategory =
      typeof req.body?.category === "string" && req.body.category.trim()
        ? req.body.category.trim().toLowerCase()
        : "general";
    if (!VALID_ISSUE_CATEGORIES.has(rawCategory)) {
      return res.status(400).json({
        error: `Invalid category. Allowed: ${Array.from(VALID_ISSUE_CATEGORIES).join(", ")}`,
      });
    }

    const rawTitle = typeof req.body?.title === "string" ? req.body.title.trim().slice(0, 200) : "";

    let linkedTaskId = null;
    if (req.body?.taskId) {
      const candidateTaskId = String(req.body.taskId).trim();
      if (!mongoose.Types.ObjectId.isValid(candidateTaskId)) {
        return res.status(400).json({ error: "Invalid taskId" });
      }
      const ownedTask = await Task.findOne({
        _id: new mongoose.Types.ObjectId(candidateTaskId),
        assignee: userObjectId,
      })
        .select("_id")
        .lean();
      if (!ownedTask) {
        return res.status(403).json({
          error: "Task not found or not assigned to the authenticated user",
        });
      }
      linkedTaskId = ownedTask._id;
    }

    const created = await WorkflowIssue.create({
      user: userObjectId,
      date: parsedDate.dateKey,
      category: rawCategory,
      title: rawTitle,
      message: rawMessage.slice(0, 2000),
      task: linkedTaskId,
      source: req.workflowAuthMode === "mitra_service_key" ? "mitra" : "web",
    });

    return res.status(201).json({
      success: true,
      issue: {
        id: String(created._id),
        user_id: String(user._id),
        email: user.email,
        date: created.date,
        category: created.category,
        title: created.title,
        message: created.message,
        task: created.task ? String(created.task) : null,
        status: created.status,
        source: created.source,
        createdAt: created.createdAt,
      },
    });
  } catch (err) {
    console.error("[workflowActivity] POST /my-issues error:", err);
    return res.status(500).json({ error: "Failed to log workflow issue" });
  }
});

/**
 * GET /api/workflow/my-issues
 *
 * List issues/blockers logged by the authenticated user.
 */
router.get("/my-issues", resolveWorkflowUser, async (req, res) => {
  try {
    const user = req.workflowUser;
    const userObjectId = new mongoose.Types.ObjectId(String(user._id));

    const query = { user: userObjectId };
    if (req.query.start_date || req.query.end_date || req.query.date) {
      const range = resolveDateRange(req.query);
      if (range.error) {
        return res.status(400).json({ error: range.error });
      }
      query.date = { $gte: range.startKey, $lte: range.endKey };
    }
    if (typeof req.query.status === "string" && req.query.status.trim()) {
      query.status = req.query.status.trim().toLowerCase();
    }

    const docs = await WorkflowIssue.find(query)
      .populate("task", "title task_id product status")
      .sort({ date: -1, createdAt: -1 })
      .limit(200)
      .lean();

    const issues = docs.map((iss) => ({
      id: String(iss._id),
      date: iss.date,
      category: iss.category,
      title: iss.title || "",
      message: iss.message,
      status: iss.status,
      source: iss.source,
      resolutionNotes: iss.resolutionNotes || "",
      task: iss.task
        ? {
            id: String(iss.task._id),
            task_id: iss.task.task_id || null,
            title: iss.task.title,
            product: iss.task.product || null,
          }
        : null,
      createdAt: iss.createdAt,
    }));

    return res.status(200).json({
      success: true,
      no_data: issues.length === 0,
      count: issues.length,
      issues,
    });
  } catch (err) {
    console.error("[workflowActivity] GET /my-issues error:", err);
    return res.status(500).json({ error: "Failed to fetch workflow issues" });
  }
});

module.exports = router;
