const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const User = require("../models/User");

// Hard guard: refuse to load this middleware if JWT_SECRET is absent.
// This keeps the startup env-validation in sync with the actual point of use
// and ensures no request can be verified against a predictable fallback secret.
if (!process.env.JWT_SECRET) {
  throw new Error(
    "[auth.js] JWT_SECRET environment variable is not set. " +
    "The server will not start without it. " +
    "Set JWT_SECRET to a long random secret before running."
  );
}

async function loadUserAuthState(userId) {
  if (!userId || typeof User.findById !== "function") return null;
  const isConnected = mongoose.connection && mongoose.connection.readyState === 1;
  const isMocked = Boolean(User.findById.mock);
  if (!isConnected && !isMocked) return null;

  try {
    const queryOrDoc = User.findById(userId);
    if (queryOrDoc && typeof queryOrDoc.select === "function") {
      return await queryOrDoc.select("tokenVersion stillExist");
    }
    return await queryOrDoc;
  } catch {
    return null;
  }
}

module.exports = async (req, res, next) => {
  let token = req.header("x-auth-token");
  if (!token && req.header("Authorization")) {
    const authHeader = req.header("Authorization");
    if (authHeader.startsWith("Bearer ")) {
      token = authHeader.substring(7);
    } else {
      token = authHeader;
    }
  }

  if (!token) {
    return res.status(401).json({ error: "No token, authorization denied" });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET, {
      algorithms: ["HS256"],
    });
    const resolvedId =
      decoded.id ||
      decoded.user_id ||
      decoded.sub ||
      (decoded._id ? String(decoded._id) : undefined);
    if (resolvedId) {
      const normalizedId = String(resolvedId);
      decoded.id = normalizedId;
      decoded.user_id = normalizedId;
      if (!decoded.sub) {
        decoded.sub = normalizedId;
      }

      const userState = await loadUserAuthState(normalizedId);
      if (userState) {
        if (userState.stillExist === 0 || userState.stillExist === "0") {
          return res.status(401).json({
            error: "Your account has been deactivated. Please contact Administrator.",
            code: "ACCOUNT_DEACTIVATED",
          });
        }
        const currentVersion = Number(userState.tokenVersion) || 0;
        const tokenVersion =
          decoded.tokenVersion !== undefined ? Number(decoded.tokenVersion) : 0;
        if (
          (decoded.tokenVersion !== undefined && tokenVersion !== currentVersion) ||
          (decoded.tokenVersion === undefined && currentVersion > 0)
        ) {
          return res.status(401).json({
            error: "Your password was changed. Please log in again.",
            code: "PASSWORD_CHANGED",
          });
        }
      }
    }
    req.user = decoded;
    next();
  } catch (error) {
    return res.status(401).json({ error: "Token is not valid" });
  }
};
