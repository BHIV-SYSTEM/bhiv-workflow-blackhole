process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-password-security";

jest.mock("../models/User", () => ({
  findOne: jest.fn(),
  findById: jest.fn(),
  updateOne: jest.fn().mockResolvedValue({ acknowledged: true, modifiedCount: 1 }),
}));
jest.mock("../services/karmaClient", () => ({
  signalUserLogin: jest.fn().mockResolvedValue(undefined),
  signalUserLogout: jest.fn().mockResolvedValue(undefined),
  signalSessionResume: jest.fn().mockResolvedValue(undefined),
  signalTaskCreated: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("../services/ems_signals", () => ({
  initializeEmployee: jest.fn(),
  stopTracking: jest.fn(),
}));
jest.mock("../services/auditLogService", () => ({
  log: jest.fn().mockResolvedValue(undefined),
}));

const express = require("express");
const request = require("supertest");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");

const User = require("../models/User");
const authRoutes = require("../routes/auth");
const userRoutes = require("../routes/users");
const adminRoutes = require("../routes/admin");
const auditLogService = require("../services/auditLogService");
const { isPasswordHashed, hashPassword, verifyPassword } = require("../utils/password");

const app = express();
app.use(express.json());
const emitSpy = jest.fn();
const toSpy = jest.fn(() => ({ emit: emitSpy }));
app.use((req, res, next) => {
  req.io = { emit: jest.fn(), to: toSpy };
  next();
});
app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);
app.use("/api/admin", adminRoutes);

const signToken = (payload) => jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: "1h" });

describe("Password hashing & legacy migration helpers", () => {
  it("hashes plaintext passwords cleanly and avoids double-hashing", async () => {
    const hashed = await hashPassword("mySecret123");
    expect(isPasswordHashed(hashed)).toBe(true);
    expect(hashed).not.toBe("mySecret123");

    const rehashed = await hashPassword(hashed);
    expect(rehashed).toBe(hashed);
  });

  it("verifies bcrypt hashes without needing rehash and flags matching plaintext for upgrade", async () => {
    const hashed = await hashPassword("pass1234");
    expect(await verifyPassword("pass1234", hashed)).toEqual({ isMatch: true, needsRehash: false });
    expect(await verifyPassword("wrong123", hashed)).toEqual({ isMatch: false, needsRehash: false });

    expect(await verifyPassword("legacyPw", "legacyPw")).toEqual({ isMatch: true, needsRehash: true });
    expect(await verifyPassword("wrongPw", "legacyPw")).toEqual({ isMatch: false, needsRehash: false });
  });
});

describe("Auth, Admin, and User password endpoints", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("transparently upgrades a legacy plaintext password to bcrypt on successful login", async () => {
    User.findOne.mockResolvedValue({
      _id: "u-legacy-1",
      name: "Legacy User",
      email: "legacy@blackhole.com",
      password: "oldPlainPassword",
      role: "User",
      stillExist: 1,
    });

    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: "legacy@blackhole.com", password: "oldPlainPassword" });

    expect(res.status).toBe(200);
    expect(res.body.token).toBeTruthy();
    expect(User.updateOne).toHaveBeenCalledTimes(1);
    const [filter, update] = User.updateOne.mock.calls[0];
    expect(filter).toEqual({ _id: "u-legacy-1" });
    expect(isPasswordHashed(update.$set.password)).toBe(true);
    expect(await bcrypt.compare("oldPlainPassword", update.$set.password)).toBe(true);
  });

  it("verifies bcrypt-hashed admin passwords on /api/auth/verify-password", async () => {
    const hashed = await hashPassword("adminPass99");
    User.findById.mockResolvedValue({
      _id: "admin-1",
      email: "admin@blackhole.com",
      password: hashed,
      role: "Admin",
    });

    const token = signToken({ id: "admin-1", role: "Admin" });
    const okRes = await request(app)
      .post("/api/auth/verify-password")
      .set("x-auth-token", token)
      .send({ password: "adminPass99" });
    expect(okRes.status).toBe(200);
    expect(okRes.body.success).toBe(true);

    const badRes = await request(app)
      .post("/api/auth/verify-password")
      .set("x-auth-token", token)
      .send({ password: "wrongPassword" });
    expect(badRes.status).toBe(400);
  });

  it("requires auth and hashes new password on PUT /api/users/:id/password", async () => {
    const unauthRes = await request(app)
      .put("/api/users/user-1/password")
      .send({ currentPassword: "abc", newPassword: "newPassword1" });
    expect(unauthRes.status).toBe(401);

    const currentHash = await hashPassword("current123");
    const saveMock = jest.fn().mockResolvedValue(true);
    const userDoc = {
      _id: "user-1",
      email: "emp@blackhole.com",
      password: currentHash,
      stillExist: 1,
      save: saveMock,
    };
    User.findOne.mockResolvedValue(userDoc);

    const token = signToken({ id: "user-1", role: "User" });
    const okRes = await request(app)
      .put("/api/users/user-1/password")
      .set("x-auth-token", token)
      .send({ currentPassword: "current123", newPassword: "newPassword1" });

    expect(okRes.status).toBe(200);
    expect(saveMock).toHaveBeenCalledTimes(1);
    expect(isPasswordHashed(userDoc.password)).toBe(true);
    expect(await bcrypt.compare("newPassword1", userDoc.password)).toBe(true);
    expect(auditLogService.log).toHaveBeenCalledWith(
      "user-1",
      "USER_PASSWORD_CHANGED",
      "USER",
      "user-1"
    );
  });

  it("hashes passwords and logs ADMIN_PASSWORD_CHANGED on PUT /api/admin/users/:id", async () => {
    const currentHash = await hashPassword("beforePass1");
    const saveMock = jest.fn().mockResolvedValue(true);
    const targetDoc = {
      _id: "target-1",
      name: "Target User",
      email: "target@blackhole.com",
      password: currentHash,
      role: "User",
      stillExist: 1,
      toObject() {
        return { ...this };
      },
      save: saveMock,
    };
    User.findById.mockResolvedValue(targetDoc);

    const adminToken = signToken({ id: "admin-1", role: "Admin" });
    const res = await request(app)
      .put("/api/admin/users/target-1")
      .set("x-auth-token", adminToken)
      .send({ name: "Target User", password: "afterPass2" });

    expect(res.status).toBe(200);
    expect(saveMock).toHaveBeenCalledTimes(1);
    expect(isPasswordHashed(targetDoc.password)).toBe(true);
    expect(await bcrypt.compare("afterPass2", targetDoc.password)).toBe(true);
    expect(targetDoc.tokenVersion).toBe(1);
    expect(targetDoc.passwordChangedAt).toBeInstanceOf(Date);
    expect(toSpy).toHaveBeenCalledWith("user_target-1");
    expect(emitSpy).toHaveBeenCalledWith("auth:force-logout", {
      reason: "PASSWORD_CHANGED",
      message: "Your password was changed. Please log in again.",
    });
    expect(res.body.password).toBeUndefined();
    expect(auditLogService.log).toHaveBeenCalledWith(
      "admin-1",
      "ADMIN_PASSWORD_CHANGED",
      "USER",
      "target-1"
    );
  });

  it("rejects stale tokens with 401 PASSWORD_CHANGED when tokenVersion advances", async () => {
    User.findById.mockResolvedValue({
      _id: "user-1",
      stillExist: 1,
      tokenVersion: 2,
    });

    const staleToken = signToken({ id: "user-1", role: "User", tokenVersion: 1 });
    const res = await request(app)
      .put("/api/users/user-1/password")
      .set("x-auth-token", staleToken)
      .send({ currentPassword: "old", newPassword: "newPassword1" });

    expect(res.status).toBe(401);
    expect(res.body.code).toBe("PASSWORD_CHANGED");
    expect(res.body.error).toMatch(/password was changed/i);

    const legacyToken = signToken({ id: "user-1", role: "User" });
    const legacyRes = await request(app)
      .put("/api/users/user-1/password")
      .set("x-auth-token", legacyToken)
      .send({ currentPassword: "old", newPassword: "newPassword1" });

    expect(legacyRes.status).toBe(401);
    expect(legacyRes.body.code).toBe("PASSWORD_CHANGED");
  });
});

