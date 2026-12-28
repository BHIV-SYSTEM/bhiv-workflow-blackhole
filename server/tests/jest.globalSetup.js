"use strict";

const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");
const { spawn, spawnSync } = require("child_process");
const { STATE_FILE, DEFAULT_URI, readState, isLocalMongoUri } = require("./helpers/testMongo");

function probePort(port, host = "127.0.0.1", timeoutMs = 1000) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host });
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      socket.removeAllListeners();
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function findMongodBinary() {
  const candidates = [];
  if (process.env.MONGOD_BINARY) candidates.push(process.env.MONGOD_BINARY);

  const lookup = spawnSync(process.platform === "win32" ? "where" : "which", ["mongod"], {
    encoding: "utf8",
    windowsHide: true,
  });
  if (lookup.status === 0 && lookup.stdout) {
    for (const line of lookup.stdout.split(/\r?\n/)) {
      if (line.trim()) candidates.push(line.trim());
    }
  }

  // mongodb-memory-server / local caches (e.g. ~/.cache/mongodb-binaries).
  const cacheDirs = [
    path.join(os.homedir(), ".cache", "mongodb-binaries"),
    path.join(os.homedir(), ".cache", "mongodb-memory-server"),
  ];
  for (const dir of cacheDirs) {
    try {
      const files = fs
        .readdirSync(dir)
        .filter((name) => /^mongod/i.test(name) && !name.endsWith(".md5"))
        .map((name) => path.join(dir, name));
      candidates.push(...files.sort().reverse());
    } catch {
      // Cache directory does not exist.
    }
  }

  if (process.platform === "win32") {
    try {
      const root = "C:\\Program Files\\MongoDB\\Server";
      for (const version of fs.readdirSync(root).sort().reverse()) {
        candidates.push(path.join(root, version, "bin", "mongod.exe"));
      }
    } catch {
      // MongoDB is not installed in the default location.
    }
  }

  return candidates.find((candidate) => {
    try {
      return fs.statSync(candidate).isFile();
    } catch {
      return false;
    }
  });
}

async function waitForPort(port, child, logPath) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      let logTail = "";
      try {
        logTail = fs.readFileSync(logPath, "utf8").slice(-1500);
      } catch {
        // Ignore missing log.
      }
      throw new Error(`mongod exited early with code ${child.exitCode}.\n${logTail}`);
    }
    if (await probePort(port)) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Timed out waiting for mongod on port ${port}`);
}

async function cleanupSpawnedMongo(state) {
  if (!state) return;
  if (state.pid) {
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
  if (state.dbPath) {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        fs.rmSync(state.dbPath, { recursive: true, force: true });
        break;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
    }
  }
}

module.exports = async () => {
  // Remove any leftover state from an interrupted run before starting fresh.
  const previous = readState();
  await cleanupSpawnedMongo(previous);
  try {
    fs.unlinkSync(STATE_FILE);
  } catch {
    // No previous state file.
  }

  const configuredUri = process.env.TEST_MONGODB_URI || process.env.TEST_MONGO_URI;
  if (configuredUri) {
    process.env.TEST_MONGODB_URI = configuredUri;
    fs.writeFileSync(STATE_FILE, JSON.stringify({ uri: configuredUri, pid: null, dbPath: null }));
    return;
  }

  if (process.env.MONGODB_URI && isLocalMongoUri(process.env.MONGODB_URI)) {
    process.env.TEST_MONGODB_URI = process.env.MONGODB_URI;
    fs.writeFileSync(STATE_FILE, JSON.stringify({ uri: process.env.MONGODB_URI, pid: null, dbPath: null }));
    return;
  }

  if (await probePort(27017)) {
    process.env.TEST_MONGODB_URI = DEFAULT_URI;
    fs.writeFileSync(STATE_FILE, JSON.stringify({ uri: DEFAULT_URI, pid: null, dbPath: null }));
    return;
  }

  const binary = findMongodBinary();
  if (!binary) {
    process.env.TEST_MONGODB_URI = DEFAULT_URI;
    console.warn(
      "[jest] No local MongoDB found on port 27017 and no mongod binary was discoverable. " +
        "Set TEST_MONGODB_URI to a reachable test database; Mongo-backed suites will fail without it."
    );
    return;
  }

  const port = await getFreePort();
  const dbPath = fs.mkdtempSync(path.join(os.tmpdir(), "niyantran-mongo-"));
  const logPath = path.join(dbPath, "mongod.log");
  const child = spawn(
    binary,
    [
      "--dbpath",
      dbPath,
      "--port",
      String(port),
      "--bind_ip",
      "127.0.0.1",
      "--logpath",
      logPath,
      "--wiredTigerCacheSizeGB",
      "0.25",
    ],
    { stdio: "ignore", windowsHide: true }
  );

  try {
    await waitForPort(port, child, logPath);
  } catch (error) {
    await cleanupSpawnedMongo({ pid: child.pid, dbPath });
    throw error;
  }

  const uri = `mongodb://127.0.0.1:${port}/niyantran_test`;
  process.env.TEST_MONGODB_URI = uri;
  fs.writeFileSync(STATE_FILE, JSON.stringify({ uri, pid: child.pid, dbPath }));
};
