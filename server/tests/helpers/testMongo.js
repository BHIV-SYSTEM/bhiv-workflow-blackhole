"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

// Shared between Jest's globalSetup/globalTeardown (which run in the parent
// process) and the test workers. The state file guarantees workers use the
// exact same mongod instance even if the environment is not propagated.
const STATE_FILE = path.join(os.tmpdir(), "niyantran-jest-mongo-state.json");
const DEFAULT_URI = "mongodb://127.0.0.1:27017/niyantran_test";

function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
  } catch {
    return null;
  }
}

function isLocalMongoUri(uri) {
  return /^mongodb:\/\/(?:[^@/]+@)?(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(uri);
}

function getTestMongoUri(suiteName) {
  let baseUri = process.env.TEST_MONGODB_URI;
  if (!baseUri) {
    const state = readState();
    if (state && state.uri) baseUri = state.uri;
  }
  if (!baseUri) baseUri = process.env.TEST_MONGO_URI;
  if (!baseUri && process.env.MONGODB_URI && isLocalMongoUri(process.env.MONGODB_URI)) {
    baseUri = process.env.MONGODB_URI;
  }
  if (!baseUri) baseUri = DEFAULT_URI;

  if (!suiteName) return baseUri;

  // Give each suite its own database so parallel Jest workers cannot observe
  // or clean up each other's fixtures.
  const match = baseUri.match(/^(mongodb(?:\+srv)?:\/\/[^/?]+)(?:\/[^?]*)?(\?.*)?$/i);
  if (!match) return baseUri;
  const safeName = String(suiteName).replace(/[^a-zA-Z0-9_]/g, "_").slice(0, 40);
  return `${match[1]}/niyantran_test_${safeName}${match[2] || ""}`;
}

module.exports = {
  STATE_FILE,
  DEFAULT_URI,
  readState,
  isLocalMongoUri,
  getTestMongoUri,
};
