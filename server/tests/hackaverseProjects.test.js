/**
 * hackaverseProjects.test.js
 *
 * Tests for the read-only Niyantran Admin Panel -> HackaVerse project bridge:
 *   GET /api/hackaverse/projects
 *   GET /api/hackaverse/status
 */

"use strict";

process.env.HACKAVERSE_BASE_URL = "https://hackaverse.example.test";
process.env.HACKAVERSE_API_KEY = "hv-server-key";

const mockAxiosGet = jest.fn();
jest.mock("axios", () => ({ get: mockAxiosGet }));

jest.mock("../middleware/auth", () => (req, res, next) => {
  req.user = { id: "test-admin", role: "Admin" };
  next();
});

jest.mock("../middleware/adminAuth", () => {
  const pass = (req, res, next) => next();
  return Object.assign(pass, {
    managerOrAboveAuth: pass,
    superAdminAuth: pass,
    adminOnlyAuth: pass,
    floorManagerOrAboveAuth: pass,
  });
});

const express = require("express");
const request = require("supertest");
const hackaverseProjectsRoutes = require("../routes/hackaverseProjects");

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/hackaverse", hackaverseProjectsRoutes);
  return app;
}

describe("Niyantran -> HackaVerse project bridge", () => {
  const originalBaseUrl = process.env.HACKAVERSE_BASE_URL;
  const originalApiKey = process.env.HACKAVERSE_API_KEY;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.HACKAVERSE_BASE_URL = originalBaseUrl;
    process.env.HACKAVERSE_API_KEY = originalApiKey;
  });

  afterAll(() => {
    process.env.HACKAVERSE_BASE_URL = originalBaseUrl;
    process.env.HACKAVERSE_API_KEY = originalApiKey;
  });

  it("returns projects from HackaVerse with server-side key and tenant header", async () => {
    mockAxiosGet.mockResolvedValueOnce({
      data: { success: true, data: [{ project_id: "p1", name: "Blackhole" }] },
    });

    const res = await request(buildApp()).get("/api/hackaverse/projects");

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.source).toBe("hackaverse");
    expect(res.body.tenant_id).toBe("tenant_default");
    expect(res.body.data).toEqual([{ project_id: "p1", name: "Blackhole" }]);

    const [url, config] = mockAxiosGet.mock.calls[0];
    expect(url).toBe("https://hackaverse.example.test/api/projects");
    expect(config.headers["X-API-Key"]).toBe("hv-server-key");
    expect(config.headers["X-Tenant-ID"]).toBe("tenant_default");
  });

  it("returns 503 when HACKAVERSE_API_KEY is not configured", async () => {
    delete process.env.HACKAVERSE_API_KEY;

    const res = await request(buildApp()).get("/api/hackaverse/projects");

    expect(res.status).toBe(503);
    expect(res.body.success).toBe(false);
    expect(res.body.error).toContain("HACKAVERSE_API_KEY");
    expect(mockAxiosGet).not.toHaveBeenCalled();
  });

  it("maps upstream failures to 502 with the upstream status", async () => {
    mockAxiosGet.mockRejectedValueOnce({
      message: "Request failed with status code 401",
      response: { status: 401, data: { detail: "Invalid or missing API Key" } },
    });

    const res = await request(buildApp()).get("/api/hackaverse/projects");

    expect(res.status).toBe(502);
    expect(res.body.success).toBe(false);
    expect(res.body.error).toContain("HTTP 401");
    expect(res.body.error).toContain("Invalid or missing API Key");
  });

  it("status reports configured + reachable with project count", async () => {
    mockAxiosGet.mockResolvedValueOnce({
      data: [{ project_id: "p1" }, { project_id: "p2" }],
    });

    const res = await request(buildApp()).get("/api/hackaverse/status");

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      configured: true,
      reachable: true,
      tenant_id: "tenant_default",
      project_count: 2,
    });
  });

  it("status reports unconfigured without calling HackaVerse", async () => {
    delete process.env.HACKAVERSE_BASE_URL;

    const res = await request(buildApp()).get("/api/hackaverse/status");

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ configured: false, reachable: false });
    expect(mockAxiosGet).not.toHaveBeenCalled();
  });

  it("status reports unreachable on network failure", async () => {
    mockAxiosGet.mockRejectedValueOnce(new Error("connect ECONNREFUSED"));

    const res = await request(buildApp()).get("/api/hackaverse/status");

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      configured: true,
      reachable: false,
      error: "connect ECONNREFUSED",
    });
  });
});
