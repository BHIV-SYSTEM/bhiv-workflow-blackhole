process.env.JWT_SECRET = process.env.JWT_SECRET || "test-mitra-workflow-jwt-secret-key-2026";
process.env.MITRA_SERVICE_KEY = "test-mitra-s2s-service-secret-999";

const request = require("supertest");
const express = require("express");
const jwt = require("jsonwebtoken");

const USER_A_ID = "675333df5f90bed08b0f0ba1";
const USER_B_ID = "675333df5f90bed08b0f0ba2";
const TASK_A1_ID = "675333df5f90bed08b0f0ca1";
const TASK_A2_ID = "675333df5f90bed08b0f0ca2";
const TASK_B1_ID = "675333df5f90bed08b0f0cb1";
const SUB_A1_ID = "675333df5f90bed08b0f0da1";

const userADoc = {
  _id: USER_A_ID,
  id: USER_A_ID,
  name: "Ashwini Wadekar",
  email: "ashwini@blackholeinfiverse.com",
  password: "Password@123",
  role: "User",
  branch: "blackhole_mumbai",
  employeeId: "BHIV-EMP-147",
  canonicalEmployeeId: "BHIV-EMP-147",
  stillExist: 1,
};

const userBDoc = {
  _id: USER_B_ID,
  id: USER_B_ID,
  name: "Other Employee",
  email: "other@blackholeinfiverse.com",
  password: "Password@456",
  role: "User",
  branch: "blackhole_mumbai",
  employeeId: "BHIV-EMP-200",
  canonicalEmployeeId: "BHIV-EMP-200",
  stillExist: 1,
};

const mockUserFindById = jest.fn();
const mockUserFindOne = jest.fn();
const mockAttendanceFind = jest.fn();
const mockDailyAttendanceFind = jest.fn();
const mockAimFind = jest.fn();
const mockProgressFind = jest.fn();
const mockTaskSubmissionFind = jest.fn();
const mockAIReviewFind = jest.fn();
const mockProductContextFind = jest.fn();
const mockTaskFind = jest.fn();
const mockTaskFindOne = jest.fn();
const mockWorkflowIssueFind = jest.fn();
const mockWorkflowIssueCreate = jest.fn();
const mockCheckPrevMissing = jest.fn();

jest.mock("../models/User", () => ({
  findById: mockUserFindById,
  findOne: mockUserFindOne,
}));
jest.mock("../models/Department", () => ({
  findByIdAndUpdate: jest.fn(),
}));
jest.mock("../models/Attendance", () => ({
  find: mockAttendanceFind,
}));
jest.mock("../models/DailyAttendance", () => ({
  find: mockDailyAttendanceFind,
}));
jest.mock("../models/Aim", () => ({
  find: mockAimFind,
}));
jest.mock("../models/Progress", () => ({
  find: mockProgressFind,
}));
jest.mock("../models/TaskSubmission", () => ({
  find: mockTaskSubmissionFind,
}));
jest.mock("../models/AIReview", () => ({
  find: mockAIReviewFind,
}));
jest.mock("../models/ProductContext", () => ({
  find: mockProductContextFind,
}));
jest.mock("../models/Task", () => ({
  find: mockTaskFind,
  findOne: mockTaskFindOne,
}));
jest.mock("../models/WorkflowIssue", () => ({
  find: mockWorkflowIssueFind,
  create: mockWorkflowIssueCreate,
}));
jest.mock("../services/ems_signals", () => ({
  initializeEmployee: jest.fn(),
  stopTracking: jest.fn(),
}));
jest.mock("../services/karmaClient", () => ({
  signalUserLogin: jest.fn().mockResolvedValue(undefined),
  signalUserLogout: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("../utils/emailService", () => ({
  sendWelcomeEmail: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("../utils/progressValidation", () => {
  const actual = jest.requireActual("../utils/progressValidation");
  return {
    ...actual,
    checkPreviousDayMissingProgress: (...args) => mockCheckPrevMissing(...args),
  };
});

const authRoutes = require("../routes/auth");
const workflowActivityRoutes = require("../routes/workflowActivity");

const app = express();
app.use(express.json());
app.use("/api/auth", authRoutes);
app.use("/api/workflow", workflowActivityRoutes);

function chainableQuery(rows) {
  const q = {
    populate: () => q,
    sort: () => q,
    limit: () => q,
    select: () => q,
    lean: () => Promise.resolve(rows),
    then: (resolve, reject) => Promise.resolve(rows).then(resolve, reject),
  };
  return q;
}

describe("MITRA <-> Niyantran Workflow Integration", () => {
  beforeEach(() => {
    jest.clearAllMocks();

    mockUserFindById.mockImplementation((id) => {
      const str = String(id);
      if (str === USER_A_ID) return chainableQuery(userADoc);
      if (str === USER_B_ID) return chainableQuery(userBDoc);
      return chainableQuery(null);
    });

    mockUserFindOne.mockImplementation((filter) => {
      const email = String(filter?.email || "").toLowerCase();
      if (email === userADoc.email) return chainableQuery(userADoc);
      if (email === userBDoc.email) return chainableQuery(userBDoc);
      return chainableQuery(null);
    });

    mockAttendanceFind.mockReturnValue(chainableQuery([]));
    mockDailyAttendanceFind.mockReturnValue(chainableQuery([]));
    mockAimFind.mockReturnValue(chainableQuery([]));
    mockProgressFind.mockReturnValue(chainableQuery([]));
    mockTaskSubmissionFind.mockReturnValue(chainableQuery([]));
    mockAIReviewFind.mockReturnValue(chainableQuery([]));
    mockProductContextFind.mockReturnValue(chainableQuery([]));
    mockTaskFind.mockReturnValue(chainableQuery([]));
    mockTaskFindOne.mockReturnValue(chainableQuery(null));
    mockWorkflowIssueFind.mockReturnValue(chainableQuery([]));
    mockCheckPrevMissing.mockResolvedValue({ missing: false, reasonRequired: false });
  });

  describe("1. Standardized JWT Identity Claims (HS256)", () => {
    test("POST /api/auth/login issues HS256 JWT containing sub, user_id, email, and name", async () => {
      // Login route awaits User.findOne({ email }) directly as a document
      mockUserFindOne.mockResolvedValueOnce(userADoc);

      const res = await request(app)
        .post("/api/auth/login")
        .send({ email: userADoc.email, password: userADoc.password });

      expect(res.status).toBe(200);
      expect(res.body.token).toBeDefined();

      const decodedComplete = jwt.decode(res.body.token, { complete: true });
      expect(decodedComplete.header.alg).toBe("HS256");

      const verified = jwt.verify(res.body.token, process.env.JWT_SECRET);
      expect(verified.sub).toBe(USER_A_ID);
      expect(verified.user_id).toBe(USER_A_ID);
      expect(verified.id).toBe(USER_A_ID);
      expect(verified.email).toBe(userADoc.email);
      expect(verified.name).toBe(userADoc.name);
    });
  });

  describe("2. Strict User Isolation & Server-to-Server Auth on GET /api/workflow/my-activity", () => {
    test("returns no_data: true and empty arrays when user has no records in range", async () => {
      const tokenA = jwt.sign(
        { sub: USER_A_ID, user_id: USER_A_ID, email: userADoc.email, name: userADoc.name },
        process.env.JWT_SECRET,
        { algorithm: "HS256" }
      );

      const res = await request(app)
        .get("/api/workflow/my-activity?start_date=2026-11-02&end_date=2026-11-02")
        .set("Authorization", `Bearer ${tokenA}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.no_data).toBe(true);
      expect(res.body.user.id).toBe(USER_A_ID);
      expect(res.body.user.email).toBe(userADoc.email);
      expect(res.body.attendance).toEqual([]);
      expect(res.body.aims).toEqual([]);
      expect(res.body.tasks).toEqual([]);
      expect(res.body.whatsapp_tasks).toEqual([]);
      expect(res.body.progress_updates).toEqual([]);
      expect(res.body.days).toEqual([]);
    });

    test("NEVER trusts user_id or email in query params — strictly scopes all queries to JWT user", async () => {
      const tokenA = jwt.sign(
        { sub: USER_A_ID, user_id: USER_A_ID, email: userADoc.email, name: userADoc.name },
        process.env.JWT_SECRET,
        { algorithm: "HS256" }
      );

      const res = await request(app)
        .get(
          `/api/workflow/my-activity?start_date=2026-12-15&end_date=2026-12-15&user_id=${USER_B_ID}&email=${userBDoc.email}`
        )
        .set("Authorization", `Bearer ${tokenA}`);

      expect(res.status).toBe(200);
      expect(res.body.user.id).toBe(USER_A_ID);
      expect(res.body.user.email).toBe(userADoc.email);

      // Verify every DB query filtered strictly by USER_A_ID, never USER_B_ID
      expect(String(mockAttendanceFind.mock.calls[0][0].user)).toBe(USER_A_ID);
      expect(String(mockAimFind.mock.calls[0][0].user)).toBe(USER_A_ID);
      expect(String(mockProgressFind.mock.calls[0][0].user)).toBe(USER_A_ID);
      expect(String(mockTaskFind.mock.calls[0][0].assignee)).toBe(USER_A_ID);
      expect(String(mockProductContextFind.mock.calls[0][0].user)).toBe(USER_A_ID);
    });

    test("supports X-Mitra-Service-Key + X-User-Email server-to-server auth and rejects invalid keys", async () => {
      const badKeyRes = await request(app)
        .get("/api/workflow/my-activity?start_date=2026-12-15&end_date=2026-12-15")
        .set("X-Mitra-Service-Key", "wrong-key")
        .set("X-User-Email", userADoc.email);
      expect(badKeyRes.status).toBe(401);

      const missingEmailRes = await request(app)
        .get("/api/workflow/my-activity?start_date=2026-12-15&end_date=2026-12-15")
        .set("X-Mitra-Service-Key", process.env.MITRA_SERVICE_KEY);
      expect(missingEmailRes.status).toBe(400);

      const okRes = await request(app)
        .get(
          `/api/workflow/my-activity?start_date=2026-12-15&end_date=2026-12-15&email=${userBDoc.email}`
        )
        .set("X-Mitra-Service-Key", process.env.MITRA_SERVICE_KEY)
        .set("X-User-Email", userADoc.email);

      expect(okRes.status).toBe(200);
      expect(okRes.body.user.id).toBe(USER_A_ID);
      expect(okRes.body.user.email).toBe(userADoc.email);
    });

    test("aggregates Attendance (WFO/WFH), AIMs, Tasks & WhatsApp tasks, Knowledge Admin/Parikshak, Progress, and Missed Progress", async () => {
      // Dec 15 (WFO with progress) + Dec 16 (WFH with NO progress -> missed mandatory progress!)
      mockAttendanceFind.mockReturnValue(
        chainableQuery([
          {
            user: USER_A_ID,
            date: new Date("2026-12-15T00:00:00.000Z"),
            startDayTime: new Date("2026-12-15T04:00:00.000Z"),
            endDayTime: new Date("2026-12-15T12:30:00.000Z"),
            hoursWorked: 8.5,
            overtimeHours: 0.5,
            workLocationType: "Office",
            isPresent: true,
            status: "Present",
            dailyProgressCompleted: true,
          },
          {
            user: USER_A_ID,
            date: new Date("2026-12-16T00:00:00.000Z"),
            startDayTime: new Date("2026-12-16T04:30:00.000Z"),
            endDayTime: new Date("2026-12-16T12:30:00.000Z"),
            hoursWorked: 8,
            overtimeHours: 0,
            workLocationType: "Home",
            isPresent: true,
            status: "Present",
            dailyProgressCompleted: false,
          },
        ])
      );

      mockAimFind.mockReturnValue(
        chainableQuery([
          {
            _id: "675333df5f90bed08b0f0ea1",
            user: USER_A_ID,
            date: new Date("2026-12-15T04:05:00.000Z"),
            aims: "Complete MITRA personal report integration",
            completionStatus: "Completed",
            completed: true,
            completionComment: "Delivered API and tests",
            workLocation: "Office",
          },
        ])
      );

      mockProgressFind.mockReturnValue(
        chainableQuery([
          {
            _id: "675333df5f90bed08b0f0fa1",
            user: USER_A_ID,
            date: new Date("2026-12-15T11:30:00.000Z"),
            progressPercentage: 85,
            notes: "Built user-isolated activity route",
            blockers: "Waiting on staging env var",
            achievements: "Zero cross-user leakage verified",
            task: {
              _id: TASK_A1_ID,
              task_id: "TSK-101",
              title: "MITRA Workflow API",
              product: "NIYANTRAN",
              status: "In Progress",
            },
          },
        ])
      );

      mockTaskFind.mockReturnValue(
        chainableQuery([
          {
            _id: TASK_A1_ID,
            task_id: "TSK-101",
            title: "MITRA Workflow API",
            description: "Build /api/workflow/my-activity",
            status: "In Progress",
            priority: "High",
            progress: 85,
            product: "NIYANTRAN",
            sourceType: "WHATSAPP",
            originatingPerson: "Lead",
            dueDate: new Date("2026-12-16T00:00:00.000Z"),
            createdAt: new Date("2026-12-15T04:00:00.000Z"),
            updatedAt: new Date("2026-12-15T11:30:00.000Z"),
          },
          {
            _id: TASK_A2_ID,
            task_id: "TSK-102",
            title: "Regular Sprint Task",
            description: "Update docs",
            status: "Completed",
            priority: "Medium",
            progress: 100,
            product: "MITRA",
            sourceType: "LEAD_INSTRUCTION",
            dueDate: new Date("2026-12-15T00:00:00.000Z"),
            createdAt: new Date("2026-12-15T05:00:00.000Z"),
            updatedAt: new Date("2026-12-15T10:00:00.000Z"),
          },
        ])
      );

      mockProductContextFind.mockReturnValue(
        chainableQuery([
          {
            contextId: "CTX-NIY-147",
            productId: "NIYANTRAN",
            productName: "Niyantran Workflow",
            version: "v1.2",
            status: "ACTIVE",
            summary: "Core workflow context",
            updatedAt: new Date("2026-12-15T06:00:00.000Z"),
          },
        ])
      );

      mockTaskSubmissionFind.mockReturnValue(
        chainableQuery([
          {
            _id: SUB_A1_ID,
            user: USER_A_ID,
            status: "Approved",
            githubLink: "https://github.com/BHIV-SYSTEM/bhiv-workflow-blackhole/pull/10",
            createdAt: new Date("2026-12-15T12:00:00.000Z"),
            updatedAt: new Date("2026-12-15T12:10:00.000Z"),
            task: {
              _id: TASK_A2_ID,
              task_id: "TSK-102",
              title: "Regular Sprint Task",
              product: "MITRA",
            },
            parikshakReview: {
              status: "PASSED",
              score: 92,
              review: "Clean architecture and strict user scoping",
            },
          },
        ])
      );

      mockCheckPrevMissing.mockResolvedValue({
        missing: true,
        reasonRequired: true,
        previousDateLabel: "16 Dec 2026",
        minLength: 10,
      });

      const res = await request(app)
        .get("/api/workflow/my-activity?start_date=2026-12-15&end_date=2026-12-16")
        .set("X-Mitra-Service-Key", process.env.MITRA_SERVICE_KEY)
        .set("X-User-Email", userADoc.email);

      expect(res.status).toBe(200);
      expect(res.body.no_data).toBe(false);
      expect(res.body.attendance).toHaveLength(2);
      expect(res.body.attendance[0].workMode).toBe("WFO");
      expect(res.body.attendance[1].workMode).toBe("WFH");

      expect(res.body.aims).toHaveLength(1);
      expect(res.body.aims[0].aim).toBe("Complete MITRA personal report integration");

      expect(res.body.tasks).toHaveLength(2);
      expect(res.body.whatsapp_tasks).toHaveLength(1);
      expect(res.body.whatsapp_tasks[0].task_id).toBe("TSK-101");

      expect(res.body.knowledge_admin.contexts_updated_in_range).toHaveLength(1);
      expect(res.body.knowledge_admin.parikshak_reviews).toHaveLength(1);
      expect(res.body.knowledge_admin.parikshak_reviews[0].parikshakReview.score).toBe(92);

      expect(res.body.progress_updates).toHaveLength(1);
      expect(res.body.progress_updates[0].note).toBe("Built user-isolated activity route");
      expect(res.body.progress_updates[0].blockers).toBe("Waiting on staging env var");
      expect(res.body.progress_updates[0].keyAchievements).toBe("Zero cross-user leakage verified");

      expect(res.body.daily_report_summary.wfo_days).toBe(1);
      expect(res.body.daily_report_summary.wfh_days).toBe(1);
      expect(res.body.daily_report_summary.total_hours_worked).toBe(16.5);
      expect(res.body.daily_report_summary.missed_mandatory_progress).toHaveLength(1);
      expect(res.body.daily_report_summary.missed_mandatory_progress[0].date).toBe("2026-12-16");
      expect(res.body.daily_report_summary.next_day_login_blocked).toBe(true);
    });
  });

  describe("3. User-Isolated Issue / Blocker Logging (POST & GET /api/workflow/my-issues)", () => {
    test("logs an issue strictly under authenticated JWT user and blocks cross-user taskId", async () => {
      const tokenA = jwt.sign(
        { sub: USER_A_ID, user_id: USER_A_ID, email: userADoc.email, name: userADoc.name },
        process.env.JWT_SECRET,
        { algorithm: "HS256" }
      );

      // Attempt to reference User B's task -> 403
      mockTaskFindOne.mockReturnValueOnce(chainableQuery(null));
      const forbiddenTaskRes = await request(app)
        .post("/api/workflow/my-issues")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({
          date: "2026-12-16",
          category: "task_blocker",
          message: "Trying to attach someone else's task",
          taskId: TASK_B1_ID,
        });
      expect(forbiddenTaskRes.status).toBe(403);

      // Valid issue creation ignores spoofed user_id/email in body
      mockWorkflowIssueCreate.mockImplementationOnce(async (doc) => ({
        _id: "675333df5f90bed08b0f0999",
        ...doc,
        status: "open",
        createdAt: new Date("2026-12-16T13:00:00.000Z"),
      }));

      const createRes = await request(app)
        .post("/api/workflow/my-issues")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({
          user_id: USER_B_ID,
          email: userBDoc.email,
          date: "2026-12-16",
          category: "progress_issue",
          title: "Missed progress submission doubt",
          message: "Power outage prevented end-of-day progress update.",
        });

      expect(createRes.status).toBe(201);
      expect(createRes.body.issue.user_id).toBe(USER_A_ID);
      expect(createRes.body.issue.email).toBe(userADoc.email);
      expect(String(mockWorkflowIssueCreate.mock.calls[0][0].user)).toBe(USER_A_ID);
    });
  });
});
