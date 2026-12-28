"use strict";

const fs = require("fs");
const { spawnSync } = require("child_process");
const { STATE_FILE, readState } = require("./helpers/testMongo");

module.exports = async () => {
  const state = readState();
  if (state && state.pid) {
    if (process.platform === "win32") {
      spawnSync("taskkill", ["/PID", String(state.pid), "/T", "/F"], { stdio: "ignore" });
    } else {
      try {
        process.kill(state.pid, "SIGTERM");
      } catch {
        // Process already exited.
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (state && state.dbPath) {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        fs.rmSync(state.dbPath, { recursive: true, force: true });
        break;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
    }
  }
  try {
    fs.unlinkSync(STATE_FILE);
  } catch {
    // Nothing to clean up.
  }
};
