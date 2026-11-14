"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  os = require("node:os"),
  { fork } = require("node:child_process"),
  { once } = require("node:events"),
  mongoose = require("mongoose");
test(
  "rotation resumes a killed worker from its durable cursor and running cancellation stops at the next record",
  {
    timeout: 60000,
    skip: process.env.MONGO_URI !== "mongodb://127.0.0.1:27017/app_ci" && "disposable replica required"
  },
  async () => {
    const rotation = require("../../services/keyRotation"),
      cipher = require("../../services/secretCrypto"),
      Run = require("../../models/KeyRotationRun"),
      Lock = require("../../models/OperationLock");
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "app-nc-rotation-resume-")),
      previousFile = process.env.SECRET_KEYRING_FILE,
      previousKey = process.env.TOTP_ENCRYPTION_KEY,
      children = [];
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_nc_key_resume" });
    const actor = new mongoose.Types.ObjectId(),
      req = { user: { _id: actor, role: "admin" }, get: () => "rotation restart fixture" };
    const launch = (id, mode, pause = false) => {
      const child = fork(path.resolve(__dirname, "../helpers/key-rotation-worker.cjs"), [], {
        env: {
          ...process.env,
          NC_ROTATION_DB: "app_ci_nc_key_resume",
          NC_ROTATION_ACTOR: String(actor),
          NC_ROTATION_RUN: id,
          NC_ROTATION_MODE: mode,
          NC_ROTATION_PAUSE: pause ? "1" : "0"
        },
        stdio: ["ignore", "ignore", "inherit", "ipc"]
      });
      children.push(child);
      return child;
    };
    const message = (child, key) =>
      new Promise((resolve, reject) => {
        const listener = value => {
            if (value[key]) {
              child.off("exit", failed);
              child.off("message", listener);
              resolve(value[key]);
            }
          },
          failed = code => reject(Error("worker exited before " + key + ": " + code));
        child.on("message", listener);
        child.once("exit", failed);
      });
    try {
      await mongoose.connection.dropDatabase();
      await Promise.all([Run.init(), Lock.init(), require("../../models/AuditLog").init()]);
      delete process.env.SECRET_KEYRING_FILE;
      process.env.TOTP_ENCRYPTION_KEY = "11".repeat(32);
      const legacy = cipher.encrypt("private-fixture-value");
      const collection = mongoose.connection.db.collection("pushconfigs");
      await collection.insertMany(Array.from({ length: 5 }, (_, i) => ({ _id: "r-0" + i, privateKey: legacy })));
      const file = path.join(directory, "keys.json");
      await fs.writeFile(
        file,
        JSON.stringify({
          purpose: "secrets",
          active: "next",
          legacyKeyId: "initial",
          keys: { initial: "11".repeat(32), next: "22".repeat(32) }
        }),
        { mode: 0o600 }
      );
      process.env.SECRET_KEYRING_FILE = file;
      const preview = await rotation.preview(req),
        child = launch(preview.id, "execute", true);
      await message(child, "checkpoint");
      const exit = once(child, "exit");
      child.kill("SIGKILL");
      await exit;
      const checkpoint = await Run.findById(preview.id).lean();
      assert.equal(checkpoint.processed, 1);
      assert.equal(checkpoint.changed, 1);
      const first = (await collection.findOne({ _id: "r-00" })).privateKey;
      assert.equal(cipher.inspect(first).keyId, "next");
      // Simulate only this dead fixture worker's lease clock passing; no live lease is overridden.
      await Run.updateOne(
        { _id: checkpoint._id, workerId: checkpoint.workerId, runToken: checkpoint.runToken },
        { $set: { leaseUntil: new Date(0) } }
      );
      const lock = await Lock.findById("secret-rotation").lean();
      assert.ok(lock);
      await Lock.updateOne({ _id: lock._id, owner: lock.owner }, { $set: { expiresAt: new Date(0) } });
      const resumed = launch(preview.id, "resume");
      assert.equal(await message(resumed, "done"), "completed");
      const result = await Run.findById(preview.id).lean();
      assert.equal(result.changed, 5);
      assert.equal(result.processed, 5);
      assert.equal(
        (await collection.findOne({ _id: "r-00" })).privateKey,
        first,
        "finished ciphertext is not replaced again"
      );
      for (const doc of await collection.find().toArray())
        assert.equal(cipher.decrypt(doc.privateKey), "private-fixture-value");
      await collection.insertMany(["a-00", "a-01", "a-02"].map(_id => ({ _id, privateKey: legacy })));
      const cancelPreview = await rotation.preview(req),
        cancellable = launch(cancelPreview.id, "execute", true);
      await message(cancellable, "checkpoint");
      await rotation.cancel(req, cancelPreview.id);
      const cancelled = message(cancellable, "done");
      cancellable.send({ continue: true });
      assert.equal(await cancelled, "cancelled");
      assert.equal((await Run.findById(cancelPreview.id)).changed, 1);
      assert.equal((await collection.findOne({ _id: "a-01" })).privateKey, legacy);
      assert.equal((await collection.findOne({ _id: "a-02" })).privateKey, legacy);
    } finally {
      for (const child of children)
        if (child.exitCode === null && child.signalCode === null) {
          const exit = once(child, "exit");
          child.kill("SIGKILL");
          await exit;
        }
      await rotation.stop();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      await fs.rm(directory, { recursive: true, force: true });
      if (previousFile === undefined) delete process.env.SECRET_KEYRING_FILE;
      else process.env.SECRET_KEYRING_FILE = previousFile;
      if (previousKey === undefined) delete process.env.TOTP_ENCRYPTION_KEY;
      else process.env.TOTP_ENCRYPTION_KEY = previousKey;
    }
  }
);
