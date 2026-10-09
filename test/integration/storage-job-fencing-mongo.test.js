const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const mongoose = require("mongoose");
const root = path.join(os.tmpdir(), "r7-fencing-" + process.pid);
process.env.STORAGE_ROOT = root;
const services = require("../../services");
const config = services.config;
const storage = services.storage;
const s3 = require("../../services/storageS3");
const lifecycle = require("../../services/storageLifecycle");
const Plan = require("../../models/StorageMigration");
const Observation = require("../../models/StorageObservation");
const Lock = require("../../models/OperationLock");
const User = require("../../models/User");
const Config = require("../../models/Config");
const fixture = require("../helpers/storage-s3-server");
test(
  "queue abort stops copy, pointer activation and purge; approved manifests resume",
  {
    skip: process.env.MONGO_URI !== "mongodb://127.0.0.1:27017/app_ci",
    timeout: 60000
  },
  async () => {
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_storage_job_fencing" });
    await mongoose.connection.dropDatabase();
    const remote = await fixture.start();
    const originalSave = Plan.prototype.save;
    const stopped = Object.assign(new Error("worker_shutdown"), { code: "worker_shutdown" });
    try {
      await Promise.all([Plan.init(), Lock.init(), Observation.init(), User.init(), Config.init()]);
      await config.load();
      const actor = await User.create({
        name: "R7",
        email: "fencing@example.invalid",
        passwordHash: "unused",
        role: "admin"
      });
      const req = { user: actor, ip: "127.0.0.1", get: () => "r7-fencing" };
      const payload = id => ({ id, actor: String(actor._id) });
      const confirm = p => ({ confirmation: p.id, manifestHash: p.manifestHash });
      const make = (kind, target) => lifecycle.prepare(req, { kind, target, version: s3.settings().version });
      await services.storageManagement.update(req, {
        version: s3.settings().version,
        endpoint: remote.endpoint,
        bucket: "media-test",
        prefix: "fenced/",
        accessKey: "fixture-access",
        secretKey: "fixture-secret"
      });
      for (const name of ["a.bin", "b.bin", "c.bin"]) await storage.save("site", Buffer.from(name), { name });
      const plan = await make("migration", { driver: "s3" });
      const controller = new AbortController();
      remote.setAfterPut(() => controller.abort(stopped));
      await assert.rejects(lifecycle.execute(payload(plan.id), { signal: controller.signal }), /worker_shutdown/);
      assert.equal(remote.objects.size, 1);
      assert.equal((await Plan.findById(plan.id)).status, "failed");
      assert.equal(await fs.readFile(path.join(root, "site/c.bin"), "utf8"), "c.bin");
      remote.setAfterPut(() => {});
      let copied = await lifecycle.execute(payload(plan.id));
      assert.equal(copied.status, "copied");
      assert.equal(remote.objects.size, 3);
      await assert.rejects(
        lifecycle.execute(payload(plan.id), {
          assertLease() {
            throw stopped;
          }
        }),
        /worker_shutdown/
      );
      const transitionAbort = new AbortController();
      Plan.prototype.save = async function (...args) {
        const result = await originalSave.apply(this, args);
        if (this._id === plan.id && this.status === "committing") transitionAbort.abort(stopped);
        return result;
      };
      await assert.rejects(
        lifecycle.executeTransition({ ...payload(plan.id), ...confirm(copied) }, { signal: transitionAbort.signal }),
        /worker_shutdown/
      );
      assert.equal(storage.driver(), "local");
      assert.equal((await Plan.findById(plan.id)).status, "committing");
      await assert.rejects(
        storage.save("site", Buffer.from("blocked"), { name: "blocked.bin" }),
        e => e.i18nKey === "storage.transition_pending"
      );
      Plan.prototype.save = originalSave;
      assert.equal(
        (await lifecycle.executeTransition({ ...payload(plan.id), ...confirm(copied) })).status,
        "committed"
      );
      await config.set(
        "site_keep_files",
        ["/uploads/site/a.bin", "/uploads/site/b.bin", "/uploads/site/c.bin"],
        "array"
      );
      for (const name of ["orphan-a.bin", "orphan-b.bin"]) await storage.save("site", Buffer.from(name), { name });
      const scan = async () => lifecycle.execute(payload((await make("scan")).id));
      await scan();
      await Observation.updateMany({}, { $set: { firstSeenAt: new Date(Date.now() - lifecycle.GRACE_MS - 1000) } });
      await scan();
      const purge = await lifecycle.preparePurge(req, { version: s3.settings().version });
      assert.equal(purge.files, 2);
      const purgeAbort = new AbortController();
      remote.setBeforeDelete(() => purgeAbort.abort(stopped));
      await assert.rejects(
        lifecycle.execute({ ...payload(purge.id), ...confirm(purge) }, { signal: purgeAbort.signal }),
        /worker_shutdown/
      );
      assert.equal([...remote.objects.keys()].filter(k => k.includes("orphan-")).length, 1);
      remote.setBeforeDelete(() => {});
      assert.equal((await lifecycle.execute({ ...payload(purge.id), ...confirm(purge) })).status, "purged");
      assert.equal(remote.objects.size, 3);
      assert.equal(await fs.readFile(path.join(root, "site/a.bin"), "utf8"), "a.bin");
    } finally {
      Plan.prototype.save = originalSave;
      await remote.close();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      await fs.rm(root, { recursive: true, force: true });
    }
  }
);
