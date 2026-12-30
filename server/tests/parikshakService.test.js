/**
 * parikshakService.test.js
 *
 * Unit tests for server/services/parikshakService.js
 * Mocks axios, TaskSubmission, and Notification — no real HTTP or DB calls.
 */

"use strict";

process.env.PARIKSHAK_URL = "http://mock-parikshak:8000";
process.env.MONGODB_URI = "mongodb://localhost:27017/test";
process.env.JWT_SECRET = "test-jwt-secret";
process.env.TANTRA_EXECUTION_KEY = "test-tantra-key";
process.env.BUCKET_BASE_URL = "http://test-bucket:8001";

// ── Mock axios ────────────────────────────────────────────────────────────────
const mockAxiosPost = jest.fn();
jest.mock("axios", () => ({ post: mockAxiosPost }));

// ── Subject under test ────────────────────────────────────────────────────────
const {
  triggerReview,
  isUniqueCanonicalTaskId,
  buildNextTaskDedupQuery,
  resolvePersistedNextTaskId
} = require("../services/parikshakService");

// ── Fixtures ──────────────────────────────────────────────────────────────────
const makeSubmission = (overrides = {}) => ({
  _id: "sub-abc123",
  task: "task-xyz",
  user: "user-001",
  githubLink: "https://github.com/test/repo",
  notes: "Implemented the full API layer",
  ...overrides,
});

const makeTask = (overrides = {}) => ({
  _id: "task-xyz",
  title: "Build REST API",
  description: "Create a REST API with authentication and CRUD endpoints",
  ...overrides,
});

const parikshakResponse = (status, score) => ({
  status,
  score,
  review: `Review text for ${status}`,
  next_task: "task-next-001",
  trace_id: "trace-bhiv-sub-abc123",
});

const makeMocks = () => ({
  TaskSubmission: { findByIdAndUpdate: jest.fn().mockResolvedValue({}) },
  Notification: { create: jest.fn().mockResolvedValue({}) },
});

// ── PASS ──────────────────────────────────────────────────────────────────────

describe("triggerReview — PASS", () => {
  beforeEach(() => jest.clearAllMocks());

  it("calls POST /parikshak/review with correct payload", async () => {
    mockAxiosPost.mockResolvedValueOnce({ data: parikshakResponse("PASS", 92) });
    const { TaskSubmission, Notification } = makeMocks();

    await triggerReview({ submission: makeSubmission(), task: makeTask(), userName: "Alice", io: null, Notification, TaskSubmission });

    expect(mockAxiosPost).toHaveBeenCalledWith(
      "http://mock-parikshak:8000/parikshak/review",
      expect.objectContaining({
        title: "Build REST API",
        submitted_by: "Alice",
        repo_url: "https://github.com/test/repo",
        trace_id: "trace-bhiv-sub-abc123",
      }),
      expect.objectContaining({ timeout: 180000 })
    );
  });

  it("sets submission status to Approved", async () => {
    mockAxiosPost.mockResolvedValueOnce({ data: parikshakResponse("PASS", 92) });
    const { TaskSubmission, Notification } = makeMocks();

    await triggerReview({ submission: makeSubmission(), task: makeTask(), userName: "Alice", io: null, Notification, TaskSubmission });

    expect(TaskSubmission.findByIdAndUpdate).toHaveBeenCalledWith(
      "sub-abc123",
      expect.objectContaining({ $set: expect.objectContaining({ status: "Approved" }) })
    );
  });

  it("stores full parikshakReview block", async () => {
    mockAxiosPost.mockResolvedValueOnce({ data: parikshakResponse("PASS", 92) });
    const { TaskSubmission, Notification } = makeMocks();

    await triggerReview({ submission: makeSubmission(), task: makeTask(), userName: "Alice", io: null, Notification, TaskSubmission });

    const setArg = TaskSubmission.findByIdAndUpdate.mock.calls[0][1].$set;
    expect(setArg.parikshakReview).toMatchObject({
      status: "PASS",
      score: 92,
      review: "Review text for PASS",
      nextTask: "task-next-001",
    });
    expect(setArg.parikshakReview.reviewedAt).toBeInstanceOf(Date);
  });

  it("creates notification for submitter", async () => {
    mockAxiosPost.mockResolvedValueOnce({ data: parikshakResponse("PASS", 92) });
    const { TaskSubmission, Notification } = makeMocks();

    await triggerReview({ submission: makeSubmission(), task: makeTask(), userName: "Alice", io: null, Notification, TaskSubmission });

    expect(Notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        recipient: "user-001",
        type: "submission_reviewed",
        title: "AI Review: PASS (92/100)",
        task: "task-xyz",
      })
    );
  });

  it("emits parikshak:review-complete socket event", async () => {
    mockAxiosPost.mockResolvedValueOnce({ data: parikshakResponse("PASS", 92) });
    const { TaskSubmission, Notification } = makeMocks();
    const mockEmit = jest.fn();

    await triggerReview({ submission: makeSubmission(), task: makeTask(), userName: "Alice", io: { emit: mockEmit }, Notification, TaskSubmission });

    expect(mockEmit).toHaveBeenCalledWith(
      "parikshak:review-complete",
      expect.objectContaining({
        submissionId: "sub-abc123",
        taskId: "task-xyz",
        userId: "user-001",
        status: "PASS",
        score: 92,
        nextTask: "task-next-001",
      })
    );
  });
});

// ── FAIL ──────────────────────────────────────────────────────────────────────

describe("triggerReview — FAIL", () => {
  beforeEach(() => jest.clearAllMocks());

  it("sets submission status to Pending for manual review", async () => {
    mockAxiosPost.mockResolvedValueOnce({ data: parikshakResponse("FAIL", 30) });
    const { TaskSubmission, Notification } = makeMocks();

    await triggerReview({ submission: makeSubmission(), task: makeTask(), userName: "Bob", io: null, Notification, TaskSubmission });

    const setArg = TaskSubmission.findByIdAndUpdate.mock.calls[0][1].$set;
    expect(setArg.status).toBe("Pending");
    expect(setArg.parikshakReview.status).toBe("FAIL");
    expect(setArg.parikshakReview.score).toBe(30);
  });

  it("still notifies user on FAIL", async () => {
    mockAxiosPost.mockResolvedValueOnce({ data: parikshakResponse("FAIL", 30) });
    const { TaskSubmission, Notification } = makeMocks();

    await triggerReview({ submission: makeSubmission(), task: makeTask(), userName: "Bob", io: null, Notification, TaskSubmission });

    expect(Notification.create).toHaveBeenCalledWith(
      expect.objectContaining({ title: "AI Review: FAIL (30/100)" })
    );
  });
});

// ── PARTIAL ───────────────────────────────────────────────────────────────────

describe("triggerReview — PARTIAL", () => {
  beforeEach(() => jest.clearAllMocks());

  it("sets submission status to Pending", async () => {
    mockAxiosPost.mockResolvedValueOnce({ data: parikshakResponse("PARTIAL", 65) });
    const { TaskSubmission, Notification } = makeMocks();

    await triggerReview({ submission: makeSubmission(), task: makeTask(), userName: "Carol", io: null, Notification, TaskSubmission });

    const setArg = TaskSubmission.findByIdAndUpdate.mock.calls[0][1].$set;
    expect(setArg.status).toBe("Pending");
    expect(setArg.parikshakReview.status).toBe("PARTIAL");
  });
});

// ── Error handling ────────────────────────────────────────────────────────────

describe("triggerReview — error handling", () => {
  beforeEach(() => jest.clearAllMocks());

  it("returns silently when Parikshak HTTP call fails — does not throw", async () => {
    mockAxiosPost.mockRejectedValueOnce(new Error("ECONNREFUSED"));
    const { TaskSubmission, Notification } = makeMocks();

    await expect(
      triggerReview({ submission: makeSubmission(), task: makeTask(), userName: "Dave", io: null, Notification, TaskSubmission })
    ).resolves.toBeUndefined();

    expect(TaskSubmission.findByIdAndUpdate).not.toHaveBeenCalled();
    expect(Notification.create).not.toHaveBeenCalled();
  });

  it("still completes DB write even if Notification.create throws", async () => {
    mockAxiosPost.mockResolvedValueOnce({ data: parikshakResponse("PASS", 88) });
    const { TaskSubmission } = makeMocks();
    const Notification = { create: jest.fn().mockRejectedValueOnce(new Error("DB error")) };

    await expect(
      triggerReview({ submission: makeSubmission(), task: makeTask(), userName: "Eve", io: null, Notification, TaskSubmission })
    ).resolves.toBeUndefined();

    expect(TaskSubmission.findByIdAndUpdate).toHaveBeenCalledTimes(1);
  });

  it("does not throw when io is null", async () => {
    mockAxiosPost.mockResolvedValueOnce({ data: parikshakResponse("PASS", 90) });
    const { TaskSubmission, Notification } = makeMocks();

    await expect(
      triggerReview({ submission: makeSubmission(), task: makeTask(), userName: "Frank", io: null, Notification, TaskSubmission })
    ).resolves.toBeUndefined();
  });

  it("sends empty string for repo_url when githubLink is missing", async () => {
    mockAxiosPost.mockResolvedValueOnce({ data: parikshakResponse("FAIL", 20) });
    const { TaskSubmission, Notification } = makeMocks();

    await triggerReview({ submission: makeSubmission({ githubLink: undefined }), task: makeTask(), userName: "Grace", io: null, Notification, TaskSubmission });

    expect(mockAxiosPost.mock.calls[0][1].repo_url).toBe("");
  });

  it("handles timeout error from Parikshak gracefully", async () => {
    const timeoutErr = new Error("timeout of 30000ms exceeded");
    timeoutErr.code = "ECONNABORTED";
    mockAxiosPost.mockRejectedValueOnce(timeoutErr);
    const { TaskSubmission, Notification } = makeMocks();

    await expect(
      triggerReview({ submission: makeSubmission(), task: makeTask(), userName: "Hank", io: null, Notification, TaskSubmission })
    ).resolves.toBeUndefined();

    expect(TaskSubmission.findByIdAndUpdate).not.toHaveBeenCalled();
  });
});

describe("Next-task deduplication & T-OUT-OF-SYLLABUS handling", () => {
  it("treats T-OUT-OF-SYLLABUS and T-UNKNOWN as non-unique sentinels", () => {
    expect(isUniqueCanonicalTaskId("T-OUT-OF-SYLLABUS")).toBe(false);
    expect(isUniqueCanonicalTaskId("T-UNKNOWN")).toBe(false);
    expect(isUniqueCanonicalTaskId("")).toBe(false);
    expect(isUniqueCanonicalTaskId("T-GOV-002")).toBe(true);
  });

  it("deduplicates T-OUT-OF-SYLLABUS only by title so two distinct dynamic tasks are both allowed", () => {
    const dynQuery = buildNextTaskDedupQuery({
      assigneeId: "user-1",
      nextTaskId: "T-OUT-OF-SYLLABUS",
      nextTaskTitle: "NIYANTRAN Dynamic Follow-up 2"
    });
    expect(dynQuery.$or).toHaveLength(1);
    expect(dynQuery.$or[0].title).toBe("NIYANTRAN Dynamic Follow-up 2");

    const canonicalQuery = buildNextTaskDedupQuery({
      assigneeId: "user-1",
      nextTaskId: "T-GOV-002",
      nextTaskTitle: "Governance Gate"
    });
    expect(canonicalQuery.$or).toHaveLength(2);
    expect(canonicalQuery.$or[0]).toEqual({ task_id: "T-GOV-002" });
  });

  it("generates unique persisted T-DYN-* IDs for sentinels and preserves canonical IDs", () => {
    expect(resolvePersistedNextTaskId("T-GOV-002")).toBe("T-GOV-002");
    const first = resolvePersistedNextTaskId("T-OUT-OF-SYLLABUS");
    const second = resolvePersistedNextTaskId("T-OUT-OF-SYLLABUS");
    expect(first).toMatch(/^T-DYN-[0-9A-F]{8}$/);
    expect(second).toMatch(/^T-DYN-[0-9A-F]{8}$/);
    expect(first).not.toBe(second);
  });
});

describe("triggerReview — document submissions (PDF / Markdown)", () => {
  beforeEach(() => jest.clearAllMocks());

  it("forwards document_url, document_name, document_text, and submission_mode='document' for Robotics/Law tasks", async () => {
    mockAxiosPost.mockResolvedValueOnce({ data: parikshakResponse("PASS", 91) });
    const { TaskSubmission, Notification } = makeMocks();

    await triggerReview({
      submission: makeSubmission({
        githubLink: "",
        documentLink: "https://res.cloudinary.com/demo/raw/upload/legal_brief.md",
        documentName: "legal_brief.md",
        fileType: "text/markdown",
        documentText: "# Legal Brief\n\n## Compliance\nReviewed all statutory clauses.",
        submissionMode: "document",
      }),
      task: makeTask({
        title: "Contract Compliance Review",
        description: "Review vendor agreement and privacy clauses.",
        product: "LAW",
      }),
      userName: "Legal Intern",
      io: null,
      Notification,
      TaskSubmission,
    });

    expect(mockAxiosPost).toHaveBeenCalledWith(
      "http://mock-parikshak:8000/parikshak/review",
      expect.objectContaining({
        product_id: "LAW",
        submission_mode: "document",
        document_url: "https://res.cloudinary.com/demo/raw/upload/legal_brief.md",
        document_name: "legal_brief.md",
        document_file_type: "text/markdown",
        document_text: "# Legal Brief\n\n## Compliance\nReviewed all statutory clauses.",
      }),
      expect.any(Object)
    );
  });
});
