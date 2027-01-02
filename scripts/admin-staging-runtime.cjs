"use strict";
// This entrypoint is mounted by the host agent. The draft has a read-only seed,
// isolated data volumes and a writable local workspace owned by the sandbox.
const fs = require("node:fs");
const path = require("node:path");
const { spawn, execFile } = require("node:child_process");
const http = require("node:http");
const { promisify } = require("node:util");
const { once } = require("node:events");

const preview = process.env.CODE_EDITOR_PREVIEW_SANDBOX === "true";
const seed = preview ? "/seed/current" : "/seed";
const workspace = "/workspace";
if (process.env.STAGING_SANDBOX !== "true" || !fs.existsSync(path.join(seed, "server.js")))
  throw new Error("staging_snapshot_required");

function prepareWorkspace(directory = fs.realpathSync(seed)) {
  fs.cpSync(directory, workspace, {
    recursive: true,
    dereference: false,
    filter: source =>
      ![".env", ".git", "node_modules", "backups", "addon-data", ".preview-node.json"].includes(path.basename(source))
  });
  fs.symlinkSync("/app/node_modules", path.join(workspace, "node_modules"), "dir");
}

async function start() {
  process.chdir(workspace);
  process.env.ADMIN_OPERATIONS_ENABLED = "false";
  const mongoose = require("/workspace/node_modules/mongoose");
  // Leave room for MongoDB's own threads under the staging container's 128 PID limit
  // when Mongoose creates collections and indexes concurrently on a cold start.
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 15000, maxPoolSize: 10 });
  const fresh = !(await mongoose.connection.db.listCollections({}, { nameOnly: true }).toArray()).length;
  if (!/^staging_[a-f0-9]{32}$/.test(mongoose.connection.name) || (!preview && !fresh))
    throw new Error("staging_fresh_database_required");
  if (fresh) {
    const migrations = require("/workspace/services/migrations");
    for (const migration of migrations.discover()) {
      await migrations.applyOne(migration.id, { confirmation: "MIGRATE " + migration.id });
    }
  }
  await require("/workspace/server.js").bootstrap();
}

function readMarker() {
  const directory = fs.realpathSync(seed);
  if (!/^\/seed\/(?:base|[a-f0-9]{64})$/.test(directory)) throw new Error("preview_snapshot_invalid");
  const file = path.join(directory, ".preview-node.json");
  if (directory === "/seed/base") return { directory, boot: "base", files: [] };
  const { boot, files } = JSON.parse(fs.readFileSync(file, "utf8"));
  if (
    !/^(?:base|[a-f0-9]{64})$/.test(boot) ||
    !Array.isArray(files) ||
    files.length > 100 ||
    !files.every(
      filename =>
        typeof filename === "string" &&
        !/(^|\/)\.|[\\\x00-\x1f]/.test(filename) &&
        /^(?:(?:app|server|instrumentation)\.(?:js|mjs|cjs)|(?:services|routers|middleware|models)\/.+\.(?:js|mjs|cjs))$/.test(
          filename
        )
    )
  ) {
    throw new Error("preview_boot_marker_invalid");
  }
  return { directory, boot, files };
}

function validator() {
  const execute = promisify(execFile);
  const allowed =
    /^(?:(?:app|server|instrumentation)\.(?:js|mjs|cjs)|(?:services|routers|middleware|models)\/.+\.(?:js|mjs|cjs)|views\/.+\.ejs)$/;
  let checking = false;
  return http
    .createServer({ requestTimeout: 14000, headersTimeout: 3000 }, async (req, res) => {
      if (req.method !== "POST" || req.url !== "/check") return res.writeHead(404).end();
      if (checking) return res.writeHead(429).end();
      checking = true;
      try {
        let raw = "";
        for await (const chunk of req) {
          raw += chunk;
          if (raw.length > 56000) return res.writeHead(413).end();
        }
        const { revision, paths } = JSON.parse(raw);
        if (!/^[a-f0-9]{64}$/.test(revision) || !Array.isArray(paths) || paths.length > 100)
          return res.writeHead(400).end();
        const root = path.join("/seed", revision);
        for (const file of paths) {
          if (typeof file !== "string" || !allowed.test(file) || /(^|\/)\.|[\\\x00-\x1f]/.test(file))
            return res.writeHead(400).end();
          const candidate = path.join(root, file);
          if (file.endsWith(".ejs"))
            require("/app/node_modules/ejs").compile(fs.readFileSync(candidate, "utf8"), { filename: candidate });
          else await execute(process.execPath, ["--check", candidate], { timeout: 4000, maxBuffer: 16384 });
        }
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ revision }));
      } catch {
        res.writeHead(422).end();
      } finally {
        checking = false;
      }
    })
    .listen(3002, "0.0.0.0");
}

async function supervise() {
  let applied = readMarker();
  prepareWorkspace(applied.directory);
  let child;
  let busy = false;
  let closing = false;
  function launch(boot) {
    child = spawn(process.execPath, [__filename, "preview-worker"], {
      stdio: "inherit",
      env: { ...process.env, CODE_EDITOR_PREVIEW_BOOT: boot }
    });
    child.on("error", error => process.stderr.write(error.message + "\n"));
  }
  async function stopWorker() {
    if (!child?.pid || child.exitCode !== null || child.signalCode) return;
    const stopped = once(child, "exit");
    const hardStop = setTimeout(() => child.kill("SIGKILL"), 1200);
    child.kill("SIGTERM");
    try {
      await stopped;
    } finally {
      clearTimeout(hardStop);
    }
  }
  const checks = validator();
  launch(applied.boot);
  const watch = setInterval(async () => {
    if (busy || closing) return;
    busy = true;
    try {
      const next = readMarker();
      if (next.boot === applied.boot) return;
      await stopWorker();
      if (closing) return;
      const files = new Set([...applied.files, ...next.files]);
      applied = next;
      for (const file of files) {
        const source = path.join(next.directory, file);
        const target = path.join(workspace, file);
        if (!fs.existsSync(source)) fs.rmSync(target, { force: true });
        else {
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.copyFileSync(source, target);
        }
      }
      launch(next.boot);
    } catch (error) {
      process.stderr.write(error.message + "\n");
    } finally {
      busy = false;
    }
  }, 300);
  async function close() {
    closing = true;
    clearInterval(watch);
    checks.close();
    try {
      await stopWorker();
    } finally {
      process.exit(0);
    }
  }
  process.once("SIGTERM", close);
  process.once("SIGINT", close);
}

async function run() {
  if (preview && process.argv[2] !== "preview-worker") return supervise();
  if (!preview) prepareWorkspace();
  return start();
}
run().catch(error => {
  process.stderr.write(String(error.message) + "\n");
  process.exit(1);
});
