const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { fork } = require("node:child_process");
const mongoose = require("mongoose");
const Migration = require("../../models/CoreMigration");
const Lock = require("../../models/OperationLock");
const uri = process.env.MONGO_URI || "";
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
function worker(service, dbUri) {
  const child = fork(path.join(__dirname, "../helpers/migration-worker.js"), [service], {
    env: { ...process.env, MONGO_URI: dbUri },
    stdio: ["ignore", "ignore", "pipe", "ipc"]
  });
  const messages = [];
  child.on("message", message => messages.push(message));
  return {
    child,
    async wait(type, request) {
      const deadline = Date.now() + 15000;
      while (Date.now() < deadline) {
        const index = messages.findIndex(
          message => message.type === type && (request === undefined || message.request === request)
        );
        if (index >= 0) return messages.splice(index, 1)[0];
        if (child.exitCode !== null) throw new Error("worker exited: " + child.exitCode);
        await delay(30);
      }
      throw new Error("migration worker timeout: " + type + ":" + request + ":" + JSON.stringify(messages));
    }
  };
}
test(
  "R1 shared startup/rollback lease, interrupted recovery, checksum and schema compatibility",
  {
    skip: uri !== "mongodb://127.0.0.1:27017/app_ci" && "requires disposable app_ci MongoDB",
    timeout: 90000
  },
  async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "quangit-r1-"));
    const repo = path.resolve(__dirname, "../..");
    const dbUri = uri.replace(/app_ci$/, "app_ci_r1_" + crypto.randomUUID().replaceAll("-", ""));
    const children = [];
    await fs.cp(path.join(repo, "services"), path.join(root, "services"), { recursive: true });
    await fs.cp(path.join(repo, "models"), path.join(root, "models"), { recursive: true });
    await fs.mkdir(path.join(root, "migrations"));
    await fs.symlink(
      path.dirname(path.dirname(require.resolve("mongoose/package.json"))),
      path.join(root, "node_modules")
    );
    const id = "20261008_001_fixture";
    const fixture = path.join(root, "migrations", id + ".js");
    const content = `module.exports = { id: "${id}", compatibility: "backward-compatible", rollbackSafe: true,
    async up({db, assertLease}) { assertLease(); await db.collection("effects").updateOne({_id:"runs"},{$inc:{count:1}},{upsert:true}); process.send?.({type:"executing"});
      await new Promise(resolve => { const release = message => { if(message === "release"){ process.off("message",release);resolve();} };process.on("message",release); }); assertLease(); },
    async down({db, assertLease}) { assertLease(); await db.collection("effects").updateOne({_id:"rollbacks"},{$inc:{count:1}},{upsert:true}); }
  };`;
    await fs.writeFile(fixture, content);
    const service = path.join(root, "services/migrations.js");
    await mongoose.connect(dbUri);
    try {
      const a = worker(service, dbUri),
        b = worker(service, dbUri);
      children.push(a, b);
      await a.wait("ready");
      await b.wait("ready");
      a.child.send({ command: "init", request: 1 });
      await a.wait("executing");
      const firstRecord = await Migration.findOne({ migrationId: id }).lean();
      const firstLock = await Lock.findById("core-migrations").lean();
      await delay(21000);
      assert.ok((await Migration.findOne({ migrationId: id })).leaseUntil > firstRecord.leaseUntil);
      assert.ok((await Lock.findById("core-migrations")).leaseUntil > firstLock.leaseUntil);
      b.child.send({ command: "init", request: 2, waitMs: 200 });
      assert.equal((await b.wait("error", 2)).code, "migration_wait_timeout");
      assert.equal((await mongoose.connection.db.collection("effects").findOne({ _id: "runs" })).count, 1);
      a.child.send("release");
      assert.equal((await a.wait("result", 1)).ready.ready, true);
      b.child.send({ command: "init", request: 3 });
      assert.equal((await b.wait("result", 3)).ready.ready, true);
      assert.equal((await mongoose.connection.db.collection("effects").findOne({ _id: "runs" })).count, 1);
      a.child.send({ command: "rollback", request: 4 });
      b.child.send({ command: "rollback", request: 5 });
      await delay(500);
      assert.equal((await mongoose.connection.db.collection("effects").findOne({ _id: "rollbacks" })).count, 1);
      assert.equal(await Migration.countDocuments({}), 0);
      // Crash after an actual side effect: no automatic replay, only explicit operator recovery.
      a.child.send({ command: "init", request: 6 });
      await a.wait("executing");
      a.child.kill("SIGKILL");
      await Migration.updateMany({ status: "running" }, { $set: { leaseUntil: new Date(0) } });
      await Lock.updateOne({ _id: "core-migrations" }, { $set: { leaseUntil: new Date(0) } });
      b.child.send({ command: "init", request: 7 });
      assert.equal((await b.wait("error", 7)).code, "migration_recovery_required");
      assert.equal((await Migration.findOne({ migrationId: id })).status, "interrupted");
      assert.equal((await mongoose.connection.db.collection("effects").findOne({ _id: "runs" })).count, 2);
      b.child.send({ command: "apply", request: 8, id, confirmation: "RECOVER " + id });
      await b.wait("executing");
      b.child.send("release");
      await b.wait("result", 8);
      assert.equal((await Migration.findOne({ migrationId: id })).status, "applied");
      // A stale hook cannot overwrite a newer run token, even after its native promise finishes.
      b.child.send({ command: "rollback", request: 20 });
      await b.wait("result", 20);
      b.child.send({ command: "init", request: 21 });
      await b.wait("executing");
      await Migration.updateOne(
        { migrationId: id },
        { $set: { status: "applied", runToken: "new-token", workerId: "new-owner" } }
      );
      b.child.send("release");
      assert.equal((await b.wait("error", 21)).code, "migration_lease_lost");
      assert.equal((await Migration.findOne({ migrationId: id })).runToken, "new-token");
      await fs.appendFile(fixture, "\n// checksum changed\n");
      b.child.send({ command: "init", request: 9 });
      assert.equal((await b.wait("error", 9)).code, "migration_checksum_drift");
      await fs.writeFile(fixture, content);
      await Migration.create({ migrationId: "20271008_001_future", checksum: "future", status: "applied" });
      b.child.send({ command: "init", request: 10 });
      assert.equal((await b.wait("error", 10)).code, "migration_schema_newer_than_source");
      await Migration.deleteOne({ migrationId: "20271008_001_future" });
      // Missing classification is never auto-applied.
      const destructive = path.join(root, "migrations", "20261008_002_destructive.js");
      await fs.writeFile(
        destructive,
        'module.exports={id:"20261008_002_destructive",compatibility:"destructive",async up(){throw new Error("partial failure");},async down(){}};'
      );
      b.child.send({ command: "init", request: 11 });
      assert.equal((await b.wait("error", 11)).code, "migration_maintenance_required");
      assert.equal(await Migration.countDocuments({ migrationId: "20261008_002_destructive" }), 0);
      b.child.send({
        command: "apply",
        request: 12,
        id: "20261008_002_destructive",
        confirmation: "MIGRATE 20261008_002_destructive"
      });
      assert.equal((await b.wait("error", 12)).message, "partial failure");
      assert.equal((await Migration.findOne({ migrationId: "20261008_002_destructive" })).status, "failed");
      b.child.send({ command: "init", request: 13 });
      assert.equal((await b.wait("error", 13)).code, "migration_recovery_required");
      // Failed down hooks preserve direction/history and require explicit recovery.
      await Migration.deleteOne({ migrationId: "20261008_002_destructive" });
      const downId = "20261008_003_down";
      const downContent =
        'module.exports={id:"20261008_003_down",compatibility:"backward-compatible",async up(){},async down({db,assertLease}){assertLease();const value=await db.collection("effects").findOneAndUpdate({_id:"down-attempts"},{$inc:{count:1}},{upsert:true,returnDocument:"after"});if(value.count===1)throw new Error("partial down");}};';
      await fs.writeFile(path.join(root, "migrations", downId + ".js"), downContent);
      await Migration.create({
        migrationId: downId,
        checksum: crypto.createHash("sha256").update(downContent).digest("hex"),
        status: "applied",
        appliedAt: new Date()
      });
      b.child.send({ command: "rollback", request: 30 });
      assert.equal((await b.wait("error", 30)).code, "migration_maintenance_required");
      b.child.send({ command: "rollback", request: 31, confirmation: "ROLLBACK " + downId });
      assert.equal((await b.wait("error", 31)).message, "partial down");
      assert.equal((await Migration.findOne({ migrationId: downId })).direction, "down");
      assert.equal((await Migration.findOne({ migrationId: downId })).status, "failed");
      b.child.send({ command: "init", request: 32 });
      assert.equal((await b.wait("error", 32)).code, "migration_recovery_required");
      b.child.send({ command: "rollback", request: 33, confirmation: "RECOVER " + downId });
      await b.wait("result", 33);
      assert.equal(await Migration.countDocuments({ migrationId: downId }), 0);
      assert.equal((await mongoose.connection.db.collection("effects").findOne({ _id: "down-attempts" })).count, 2);
    } finally {
      for (const item of children) if (item.child.exitCode === null) item.child.kill("SIGKILL");
      await delay(150);
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      await fs.rm(root, { recursive: true, force: true });
    }
  }
);
