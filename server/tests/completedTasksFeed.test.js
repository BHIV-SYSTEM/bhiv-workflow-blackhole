"use strict";

const mongoose = require("mongoose");
const request = require("supertest");
const express = require("express");
const jwt = require("jsonwebtoken");

const JWT_SECRET = process.env.JWT_SECRET || "blackhole-e2e-super-secret-key-2026";
process.env.JWT_SECRET = JWT_SECRET;

const Task = require("../models/Task");
const TaskSubmission = require("../models/TaskSubmission");
const tasksRoutes = require("../routes/tasks");

function makeAdminToken() {
  const id = new mongoose.Types.ObjectId().toString();
  return jwt.sign({ id, _id: id, role: "Admin", email: "admin@blackhole.ai" }, JWT_SECRET, { expiresIn: "1h" });
}

describe("CompletedTasks feed & submission sorting/retention", () => {
  let app;
  let token;

  beforeEach(() => {
    app = express();
    app.use(express.json());
    app.use("/api/tasks", tasksRoutes);
    token = makeAdminToken();
    jest.restoreAllMocks();
  });

  test("default GET /api/tasks preserves updatedAt descending sort when includeSubmitted/sortBy not set", async () => {
    const pipelines = [];
    jest.spyOn(Task, "aggregate").mockImplementation(async (pipeline) => {
      pipelines.push(pipeline);
      if (pipeline.some((s) => s.$group)) {
        return [{ total: 1, totalSubmissions: 1 }];
      }
      return [{ _id: new mongoose.Types.ObjectId(), title: "Task 1" }];
    });

    const distinctSpy = jest.spyOn(TaskSubmission, "distinct");

    const res = await request(app)
      .get("/api/tasks?status=Completed&page=1&limit=20")
      .set("x-auth-token", token);

    expect(res.status).toBe(200);
    expect(distinctSpy).not.toHaveBeenCalled();
    const dataPipeline = pipelines.find((p) => !p.some((s) => s.$group));
    const sortStage = dataPipeline.find((s) => s.$sort);
    expect(sortStage).toEqual({ $sort: { updatedAt: -1 } });
  });

  test("includeSubmitted=1 retains submitted tasks even when task.status reverted to In Progress after rejection", async () => {
    const submittedTaskId = new mongoose.Types.ObjectId();
    jest.spyOn(TaskSubmission, "distinct").mockResolvedValue([submittedTaskId]);

    const pipelines = [];
    jest.spyOn(Task, "aggregate").mockImplementation(async (pipeline) => {
      pipelines.push(pipeline);
      if (pipeline.some((s) => s.$group)) {
        return [{ total: 2, totalSubmissions: 1 }];
      }
      return [{ _id: submittedTaskId, title: "Rejected but submitted", status: "In Progress" }];
    });

    const res = await request(app)
      .get("/api/tasks?status=Completed,Submitted%20for%20Review,Closed&page=1&limit=20&includeSubmitted=1")
      .set("x-auth-token", token);

    expect(res.status).toBe(200);
    const dataPipeline = pipelines.find((p) => !p.some((s) => s.$group));
    const matchStage = dataPipeline[0].$match;
    expect(matchStage.$and).toBeDefined();
    const orClause = matchStage.$and.find((c) => Array.isArray(c.$or));
    expect(orClause.$or).toEqual(
      expect.arrayContaining([
        { _id: { $in: [submittedTaskId] } },
      ])
    );
  });

  test("onlyWithSubmissions=1&sortBy=submission sorts by latest submission/resubmission timestamp before skip/limit", async () => {
    const subTaskId = new mongoose.Types.ObjectId();
    jest.spyOn(TaskSubmission, "distinct").mockResolvedValue([subTaskId]);

    const pipelines = [];
    jest.spyOn(Task, "aggregate").mockImplementation(async (pipeline) => {
      pipelines.push(pipeline);
      if (pipeline.some((s) => s.$group)) {
        return [{ total: 1, totalSubmissions: 1 }];
      }
      return [{ _id: subTaskId, title: "Newest Submission", submission: { _id: "sub1", status: "Rejected" } }];
    });

    const res = await request(app)
      .get("/api/tasks?status=Completed,Submitted%20for%20Review,Closed&page=1&limit=20&includeSubmitted=1&onlyWithSubmissions=1&sortBy=submission&submissionStatus=all")
      .set("x-auth-token", token);

    expect(res.status).toBe(200);
    const dataPipeline = pipelines.find((p) => !p.some((s) => s.$group));
    const matchStage = dataPipeline[0].$match;
    expect(matchStage.$and).toEqual(
      expect.arrayContaining([{ _id: { $in: [subTaskId] } }])
    );

    const sortIndex = dataPipeline.findIndex((s) => s.$sort);
    const skipIndex = dataPipeline.findIndex((s) => s.$skip !== undefined);
    expect(sortIndex).toBeGreaterThan(-1);
    expect(skipIndex).toBeGreaterThan(sortIndex);
    expect(dataPipeline[sortIndex].$sort).toEqual({ _submissionSortAt: -1, updatedAt: -1 });

    // Count pipeline should still count totalSubmissions accurately when submissionStatus=all
    const countPipeline = pipelines.find((p) => p.some((s) => s.$group));
    expect(countPipeline.some((s) => s.$lookup && s.$lookup.from === "tasksubmissions")).toBe(true);
  });

  test("GET /api/tasks/stats includes all submitted task IDs including rejected submissions in In Progress", async () => {
    const subTaskId = new mongoose.Types.ObjectId();
    const distinctSpy = jest.spyOn(TaskSubmission, "distinct").mockResolvedValue([subTaskId]);
    jest.spyOn(Task, "aggregate").mockImplementation(async (pipeline) => {
      const groupStage = pipeline.find((s) => s.$group)?.$group;
      if (groupStage?._id === "$department") {
        return [];
      }
      return [
        { _id: "Approved", count: 5 },
        { _id: "Rejected", count: 2 },
      ];
    });

    const res = await request(app)
      .get("/api/tasks/stats")
      .set("x-auth-token", token);

    expect(res.status).toBe(200);
    expect(distinctSpy).toHaveBeenCalledWith("task");
    expect(res.body.rejected).toBe(2);
    expect(res.body.total).toBe(7);
  });
});

