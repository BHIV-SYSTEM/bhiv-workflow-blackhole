const bcrypt = require("bcryptjs");

const BCRYPT_HASH_PATTERN = /^\$2[aby]\$/;
const BCRYPT_ROUNDS = 10;

/**
 * Returns true if the stored value already looks like a bcrypt hash.
 */
function isPasswordHashed(value) {
  return typeof value === "string" && BCRYPT_HASH_PATTERN.test(value);
}

/**
 * Hashes a plaintext password with bcrypt unless it is already a bcrypt hash.
 */
async function hashPassword(password) {
  if (typeof password !== "string" || password.length === 0) {
    throw new Error("Password must be a non-empty string");
  }
  if (isPasswordHashed(password)) {
    return password;
  }
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

/**
 * Verifies a candidate password against either a bcrypt hash or a legacy
 * plaintext password. When a legacy plaintext password matches, `needsRehash`
 * is true so callers can transparently upgrade it to bcrypt in MongoDB.
 */
async function verifyPassword(candidate, stored) {
  if (
    typeof candidate !== "string" ||
    candidate.length === 0 ||
    typeof stored !== "string" ||
    stored.length === 0
  ) {
    return { isMatch: false, needsRehash: false };
  }

  if (isPasswordHashed(stored)) {
    try {
      const isMatch = await bcrypt.compare(candidate, stored);
      return { isMatch, needsRehash: false };
    } catch {
      return { isMatch: false, needsRehash: false };
    }
  }

  const isMatch = candidate === stored;
  return { isMatch, needsRehash: isMatch };
}

/**
 * Emits a real-time force-logout event to all connected sessions of `userId`
 * after their password changes so active browser tabs sign out immediately.
 */
function emitForceLogoutForPasswordChange(req, userId) {
  try {
    const io = req?.io || req?.app?.get?.("io");
    if (!io || !userId) return;
    io.to(`user_${String(userId)}`).emit("auth:force-logout", {
      reason: "PASSWORD_CHANGED",
      message: "Your password was changed. Please log in again.",
    });
  } catch {
    // Non-blocking: JWT tokenVersion check in auth middleware still enforces logout on the next API call.
  }
}

module.exports = {
  BCRYPT_ROUNDS,
  isPasswordHashed,
  hashPassword,
  verifyPassword,
  emitForceLogoutForPasswordChange,
};

