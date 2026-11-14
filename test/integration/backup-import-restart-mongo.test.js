"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  os = require("node:os"),
  crypto = require("node:crypto"),
  { fork, execFileSync } = require("node:child_process"),
  mongoose = require("mongoose");
const transfer = require("../../services/backupTransfer"),
  jobs = require("../../services/backupUploadJobs"),
  backup = require("../../services/backup"),
  Lock = require("../../models/OperationLock");
function message(child, key) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(Error("worker observation timeout"));
    }, 20000);
    const received = value => {
      if (value[key] || value.error) {
        cleanup();
        value.error ? reject(Error(value.error)) : resolve(value[key]);
      }
    };
    const exited = code => {
      cleanup();
      reject(Error("worker exited before observation: " + code));
    };
    const cleanup = () => {
      clearTimeout(timer);
      child.off("message", received);
      child.off("exit", exited);
    };
    child.on("message", received);
    child.once("exit", exited);
  });
}
test(
  "durable import resumes after worker death, deduplicates finish and releases the uploaded payload",
  {
    timeout: 60000,
    skip: process.env.MONGO_URI !== "mongodb://127.0.0.1:27017/app_ci" && "disposable replica required"
  },
  async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "app-upload-jobs-")),
      prior = backup.BACKUP_ROOT,
      actor = new mongoose.Types.ObjectId().toString();
    const id = "2030-01-01T00-00-00-000Z",
      children = [];
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_upload_worker_restart" });
    backup.BACKUP_ROOT = path.join(directory, "store");
    try {
      await mongoose.connection.dropDatabase();
      await Lock.init();
      await fs.mkdir(backup.BACKUP_ROOT);
      const source = path.join(directory, "source", id),
        manifest = { formatVersion: 2, encoding: "mongodb-ejson", checksumAlgorithm: "sha256", collections: [] };
      await fs.mkdir(path.join(source, "mongodb"), { recursive: true });
      await fs.writeFile(path.join(source, "backup.json"), JSON.stringify({ id, database: manifest }));
      await fs.writeFile(path.join(source, "mongodb", "manifest.json"), JSON.stringify(manifest));
      const archive = path.join(directory, "fixture.tgz");
      execFileSync("tar", ["-czf", archive, "-C", path.dirname(source), id]);
      const bytes = await fs.readFile(archive),
        upload = await transfer.create(
          { bytes: bytes.length, sha256: crypto.createHash("sha256").update(bytes).digest("hex") },
          actor
        );
      await transfer.append(upload.id, actor, { offset: 0, data: bytes.toString("base64") });
      assert.equal((await jobs.enqueue(upload.id, actor)).import.state, "queued");
      assert.equal((await jobs.enqueue(upload.id, actor)).import.state, "queued");
      await assert.rejects(transfer.remove(upload.id, actor), { statusCode: 409 });
      await assert.rejects(transfer.status(upload.id, new mongoose.Types.ObjectId()), { statusCode: 403 });
      const worker = mode => {
        const child = fork(
          path.join(__dirname, "../helpers/backup-import-worker.cjs"),
          [backup.BACKUP_ROOT, upload.id, actor, mode],
          { stdio: ["ignore", "ignore", "inherit", "ipc"] }
        );
        children.push(child);
        return child;
      };
      const first = worker("pause");
      await message(first, "claimed");
      first.kill("SIGKILL");
      await new Promise(resolve => first.once("exit", resolve));
      assert.equal((await transfer.status(upload.id, actor)).import.state, "running");
      // Simulate the passage of lease time in this disposable DB, without a two-minute test sleep.
      await Lock.updateMany({}, { $set: { expiresAt: new Date(0) } });
      const next = worker("resume"),
        result = await message(next, "terminal");
      assert.equal(result.import.state, "imported");
      assert.equal(result.import.result.id, id);
      assert.equal(result.offset, bytes.length);
      assert.equal((await backup.inspectDirectory(path.join(backup.BACKUP_ROOT, id), id)).restorable, true);
      await assert.rejects(fs.stat(path.join(backup.BACKUP_ROOT, ".control/uploads", upload.id, "payload")), {
        code: "ENOENT"
      });
      assert.equal(
        (await jobs.enqueue(upload.id, actor)).import.result.id,
        id,
        "a lost finish response never duplicates the import"
      );
      assert.equal((await transfer.listUploads(actor)).length, 1);
    } finally {
      children.forEach(child => {
        if (child.exitCode === null) child.kill("SIGKILL");
      });
      await jobs.stop();
      backup.BACKUP_ROOT = prior;
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      await fs.rm(directory, { recursive: true, force: true });
    }
  }
);
