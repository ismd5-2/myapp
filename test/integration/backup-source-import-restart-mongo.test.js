"use strict";

// This destructive fixture is restricted to a disposable loopback replica and
// its own test database. It never starts the host recovery coordinator.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const sync = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { once } = require("node:events");
const { fork, execFileSync } = require("node:child_process");

const fixture = sync.mkdtempSync(path.join(os.tmpdir(), "backup-source-retry-"));
process.env.BACKUP_ROOT = path.join(fixture, "store");
const mongoose = require("mongoose");
const transfer = require("../../services/backupTransfer");
const jobs = require("../../services/backupUploadJobs");
const backup = require("../../services/backup");
const { safeBackupId } = require("../../services/backupFormat");
const Lock = require("../../models/OperationLock");
const SystemTask = require("../../models/SystemTask");
const taskCenter = require("../../services/tasks");
const taskReadModel = require("../../services/tasks/readModel");

const isolated =
  process.env.NODE_ENV === "test" &&
  process.env.MONGO_URI === "mongodb://127.0.0.1:37109/app_ci" &&
  process.env.UI3_BACKUP_MONGO_URI === process.env.MONGO_URI;

test.after(() => fs.rm(fixture, { recursive: true, force: true }));

function message(child, key) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error("worker observation timed out: " + key)), 90000);
    const received = value => {
      if (value.error) finish(new Error(value.error));
      else if (value[key]) finish(null, value[key]);
      else if (value.terminal)
        finish(new Error("worker terminated before " + key + ": " + JSON.stringify(value.terminal.import)));
    };
    const exited = (code, signal) => finish(new Error("worker exited before " + key + ": " + (signal || code)));
    const failed = error => finish(error);
    function finish(error, value) {
      clearTimeout(timer);
      child.off("message", received);
      child.off("exit", exited);
      child.off("error", failed);
      if (error) reject(error);
      else resolve(value);
    }
    child.on("message", received);
    child.once("exit", exited);
    child.once("error", failed);
  });
}

test(
  "a source import resumes after a real worker dies immediately after publication",
  { skip: !isolated && "requires the disposable recovery MongoDB replica", timeout: 180000 },
  async () => {
    const children = [];
    let connected = false;
    try {
      await fs.mkdir(backup.BACKUP_ROOT, { recursive: true });
      await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_backup_source_retry" });
      connected = true;
      await mongoose.connection.dropDatabase();
      await Lock.init();
      await mongoose.connection.db
        .collection("recoverymarkers")
        .insertOne({ _id: "marker", value: "fixture-before-publish" });

      const source = path.join(fixture, "source"),
        archive = path.join(fixture, "source.tar.gz");
      await fs.mkdir(source);
      await fs.writeFile(
        path.join(source, "package.json"),
        JSON.stringify({ version: require("../../package.json").version })
      );
      await fs.writeFile(path.join(source, "fixture.js"), "// inert source fixture\n");
      execFileSync("tar", ["-czf", archive, "-C", source, "."]);
      const bytes = await fs.readFile(archive);
      const actor = new mongoose.Types.ObjectId().toString();
      const upload = await transfer.create(
        { kind: "source", bytes: bytes.length, sha256: crypto.createHash("sha256").update(bytes).digest("hex") },
        actor
      );
      await transfer.append(upload.id, actor, { offset: 0, data: bytes.toString("base64") });
      assert.equal((await jobs.enqueue(upload.id, actor)).import.state, "queued");

      function worker(mode) {
        const child = fork(
          path.join(__dirname, "../helpers/backup-source-import-worker.cjs"),
          [backup.BACKUP_ROOT, upload.id, actor, mode],
          { stdio: ["ignore", "ignore", "inherit", "ipc"] }
        );
        children.push(child);
        return child;
      }
      const first = worker("pause-after-publication");
      const published = await message(first, "published");
      assert.ok(safeBackupId(published));
      const held = await Lock.find({ _id: { $in: ["backup", "backup-upload-jobs"] } }).lean();
      assert.equal(held.length, 2, "the worker holds real Mongo capture and job leases");
      assert.ok(held.every(row => row.owner && row.expiresAt > new Date()));
      const death = once(first, "exit");
      first.kill("SIGKILL");
      await death;

      const pending = await transfer.status(upload.id, actor);
      assert.equal(pending.import.state, "running");
      assert.equal(pending.import.result, null, "the worker died before reporting the visible backup");
      const inspected = await backup.inspect(published);
      assert.equal(inspected.recoveryReady, true);
      assert.equal(inspected.provenance.trusted, true);
      assert.match(
        await fs.readFile(path.join(backup.BACKUP_ROOT, published, "mongodb", "recoverymarkers.ndjson"), "utf8"),
        /fixture-before-publish/
      );

      // Advance only the dead worker's leases in this isolated database instead
      // of waiting two minutes; no live process is allowed to use them now.
      const expired = await Lock.updateMany(
        { _id: { $in: ["backup", "backup-upload-jobs"] }, owner: { $in: held.map(row => row.owner) } },
        { $set: { expiresAt: new Date(0) } }
      );
      assert.equal(expired.matchedCount, 2);
      const next = worker("resume");
      const finished = await message(next, "terminal");
      assert.equal(finished.import.state, "imported", JSON.stringify(finished.import));
      assert.equal(finished.import.result.id, published);
      assert.equal(finished.import.result.duplicate, true);
      assert.equal(finished.import.result.sourceUpload, true);
      assert.equal(finished.import.result.requiresVerification, true);
      assert.deepEqual(
        (await backup.list()).map(item => item.id),
        [published],
        "restart must reuse the published point"
      );
      await assert.rejects(fs.stat(path.join(backup.BACKUP_ROOT, ".control", "uploads", upload.id, "payload")), {
        code: "ENOENT"
      });

      // The new Task Center must classify both real import attempts as backup
      // work and retain access to rows created before that kind was registered.
      const attempts = await SystemTask.find({ kind: "backup_import" }).lean();
      assert.equal(attempts.length, 2);
      assert.ok(attempts.every(task => task.category === "backup"));
      const legacyOther = await SystemTask.create({
        kind: "backup_import",
        category: "other",
        title: "Previously misclassified import",
        status: "success",
        isTerminal: true
      });
      const legacyBlank = await SystemTask.create({
        kind: "backup_import",
        category: "",
        title: "Legacy import",
        status: "success",
        isTerminal: true
      });
      const unrelated = await SystemTask.create({
        kind: "unrelated_fixture",
        category: "other",
        title: "Unrelated task",
        status: "success",
        isTerminal: true
      });
      const backupReader = { role: "user", permissions: { admin: ["tasks.read", "backups.read"] } };
      const taskReader = { role: "user", permissions: { admin: ["tasks.read"] } };
      const visible = await taskReadModel.list({ user: backupReader, query: { category: "backup" } });
      assert.deepEqual(
        new Set(visible.items.map(task => task.id)),
        new Set([...attempts.map(task => String(task._id)), String(legacyOther._id), String(legacyBlank._id)])
      );
      assert.ok(visible.items.every(task => task.category === "backup"));
      assert.equal((await taskReadModel.get({ user: backupReader, id: legacyOther._id })).task.category, "backup");
      const snapshot = await taskCenter.snapshot(backupReader);
      assert.equal(snapshot.items.find(task => task.id === String(legacyOther._id))?.category, "backup");
      await assert.rejects(taskReadModel.get({ user: taskReader, id: legacyOther._id }), { statusCode: 404 });
      assert.deepEqual((await taskReadModel.list({ user: taskReader })).items, []);
      const other = await taskReadModel.list({ user: { role: "admin" }, query: { category: "other" } });
      assert.deepEqual(
        other.items.map(task => task.id),
        [String(unrelated._id)]
      );
      const analytics = await taskReadModel.analyticsSummary({ user: backupReader });
      assert.equal(analytics.total, attempts.length + 2);
      assert.deepEqual(Object.keys(analytics.countsByCategoryAndStatus), ["backup"]);
    } finally {
      for (const child of children) {
        if (child.exitCode === null && child.signalCode === null) {
          const exited = once(child, "exit");
          child.kill("SIGKILL");
          await exited;
        }
      }
      await jobs.stop();
      if (connected) {
        await mongoose.connection.dropDatabase();
        await mongoose.disconnect();
      }
    }
  }
);
