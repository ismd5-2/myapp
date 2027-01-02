const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const mongoose = require("mongoose");
const { ZipFile } = require("yazl");
const Addon = require("../../models/Addon");
const AddonTrust = require("../../models/AddonTrust");
const manager = require("../../services/addons/manager");
const governance = require("../../services/addons/governance");
const moduleRegistry = require("../../services/moduleRegistry");
const pkg = require("../../services/addons/package");

const uri = process.env.MONGO_URI || "";
const isolated = /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/.test(uri);

async function zip(files) {
  const archive = new ZipFile();
  for (const [name, value] of Object.entries(files)) archive.addBuffer(Buffer.from(value), name);
  const result = new Promise((resolve, reject) => {
    const chunks = [];
    archive.outputStream.on("data", chunk => chunks.push(chunk));
    archive.outputStream.on("error", reject);
    archive.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
  });
  archive.end();
  return result;
}

function manifest(id, version = "1.0.0") {
  return {
    apiVersion: 1,
    id,
    name: id,
    version,
    core: ">=1.0.0 <2.0.0",
    description: "P6 lifecycle fixture",
    entry: "server.js",
    ui: "ui.js",
    access: "user",
    permissions: [],
    settings: []
  };
}

async function archive(id, version, source) {
  return zip({
    "addon.json": JSON.stringify(manifest(id, version)),
    "server.js": source,
    "ui.js": ""
  });
}

async function approveAndInstall(buffer) {
  const parsed = await pkg.inspect(buffer);
  await governance.approve(parsed, null);
  return manager.install({ archive: buffer.toString("base64"), digest: parsed.digest }, null, {
    source: "integration-test"
  });
}

test(
  "P6 quarantines a failing addon without taking healthy addons or core down",
  { skip: !isolated && "requires disposable app_ci MongoDB", timeout: 60000 },
  async () => {
    const previousRoot = process.env.ADDON_ROOT;
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "p6-addon-governance-"));
    process.env.ADDON_ROOT = root;
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
    await mongoose.connection.dropDatabase();
    try {
      await Promise.all([Addon.init(), AddonTrust.init(), require("../../models/AddonLock").init()]);

      const healthyArchive = await archive(
        "healthy-probe",
        "1.0.0",
        "exports.handle=async req=>({ok:true,value:req.body?.value||null});"
      );
      const failingArchive = await archive(
        "failing-probe",
        "1.0.0",
        "exports.handle=async()=>{throw new Error('fixture crash')};"
      );

      await approveAndInstall(healthyArchive);
      await approveAndInstall(failingArchive);
      await manager.enabled("healthy-probe", true);
      await manager.enabled("failing-probe", true);

      assert.deepEqual(
        await manager.execute("healthy-probe", {
          user: { id: "user-one", role: "user" },
          body: { value: "before" }
        }),
        { ok: true, value: "before" }
      );

      for (let attempt = 1; attempt <= governance.QUARANTINE_AFTER; attempt++)
        await assert.rejects(
          manager.execute("failing-probe", {
            user: { id: "user-one", role: "user" },
            body: {}
          }),
          error => error.statusCode === 500
        );

      const failed = await Addon.findById("failing-probe").lean();
      assert.equal(failed.health.status, "quarantined");
      assert.equal(failed.health.consecutiveFailures, governance.QUARANTINE_AFTER);
      assert.equal(manager.allowed(failed, { role: "user" }), false);

      assert.deepEqual(
        await manager.execute("healthy-probe", {
          user: { id: "user-one", role: "user" },
          body: { value: "after" }
        }),
        { ok: true, value: "after" }
      );

      moduleRegistry.clear();
      const registry = await moduleRegistry.snapshot({ force: true });
      assert.equal(registry.items.find(item => item.id === "addon:failing-probe").reason, "addon_quarantined");
      assert.notEqual(registry.items.find(item => item.id === "addon:healthy-probe").reason, "addon_quarantined");
      assert.equal(registry.items.find(item => item.id === "addons").status, "degraded");
      assert.equal(registry.items.find(item => item.id === "addons").details.quarantined, 1);
    } finally {
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
      process.env.ADDON_ROOT = previousRoot;
      await fs.rm(root, { recursive: true, force: true });
    }
  }
);

test(
  "P6 trust revocation, failed update and rollback preserve the last known-good addon",
  { skip: !isolated && "requires disposable app_ci MongoDB", timeout: 60000 },
  async () => {
    const previousRoot = process.env.ADDON_ROOT;
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "p6-addon-lifecycle-"));
    process.env.ADDON_ROOT = root;
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
    await mongoose.connection.dropDatabase();
    try {
      await Promise.all([Addon.init(), AddonTrust.init(), require("../../models/AddonLock").init()]);

      const v1 = await archive("rollback-probe", "1.0.0", "exports.handle=async()=>({version:'1.0.0'});");
      await approveAndInstall(v1);
      await manager.enabled("rollback-probe", true);

      const broken = await archive("rollback-probe", "1.1.0", "module.exports={};");
      const brokenParsed = await pkg.inspect(broken);
      await governance.approve(brokenParsed, null);
      await assert.rejects(
        manager.install({ archive: broken.toString("base64"), digest: brokenParsed.digest }, null, {
          source: "integration-test"
        })
      );
      assert.equal((await manager.get("rollback-probe")).manifest.version, "1.0.0");
      await assert.rejects(
        fs.access(manager.directory("rollback-probe", brokenParsed.digest)),
        error => error.code === "ENOENT"
      );
      assert.deepEqual(await manager.execute("rollback-probe", { user: { id: "u", role: "user" }, body: {} }), {
        version: "1.0.0"
      });

      const v11 = await archive("rollback-probe", "1.1.0", "exports.handle=async()=>({version:'1.1.0'});");
      const installed = await approveAndInstall(v11);
      assert.equal(installed.manifest.version, "1.1.0");
      assert.deepEqual(await manager.execute("rollback-probe", { user: { id: "u", role: "user" }, body: {} }), {
        version: "1.1.0"
      });

      const rolled = await manager.rollback("rollback-probe");
      assert.equal(rolled.manifest.version, "1.0.0");
      assert.deepEqual(await manager.execute("rollback-probe", { user: { id: "u", role: "user" }, body: {} }), {
        version: "1.0.0"
      });

      const v1Parsed = await pkg.inspect(v1);
      const revoked = await manager.revokeTrust(v1Parsed.contentDigest);
      assert.deepEqual(revoked.quarantined, ["rollback-probe"]);
      const quarantined = await manager.get("rollback-probe");
      assert.equal(quarantined.enabled, false);
      assert.equal(quarantined.health.status, "quarantined");
      await assert.rejects(manager.recover("rollback-probe"), error => error.i18nKey === "addons.trust_required");

      await governance.approve(v1Parsed, null);
      const recovered = await manager.recover("rollback-probe");
      assert.equal(recovered.health.status, "healthy");
    } finally {
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
      process.env.ADDON_ROOT = previousRoot;
      await fs.rm(root, { recursive: true, force: true });
    }
  }
);

test(
  "P6 startup reconciliation quarantines legacy addons without durable trust",
  { skip: !isolated && "requires disposable app_ci MongoDB", timeout: 60000 },
  async () => {
    const previousRoot = process.env.ADDON_ROOT;
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "p6-addon-legacy-"));
    process.env.ADDON_ROOT = root;
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
    await mongoose.connection.dropDatabase();
    try {
      await Promise.all([Addon.init(), AddonTrust.init(), require("../../models/AddonLock").init()]);
      const buffer = await archive("legacy-probe", "1.0.0", "exports.handle=async()=>({ok:true});");
      const parsed = await pkg.inspect(buffer);
      const directory = manager.directory(parsed.manifest.id, parsed.digest);
      await fs.mkdir(directory, { recursive: true });
      for (const [name, content] of parsed.files) {
        const target = path.join(directory, name);
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, content);
      }
      await fs.writeFile(path.join(directory, ".archive.zip"), buffer);
      await Addon.create({
        _id: parsed.manifest.id,
        manifest: parsed.manifest,
        digest: parsed.digest,
        enabled: true,
        settings: {}
      });

      await manager.reconcileGovernance();
      const doc = await Addon.findById(parsed.manifest.id).lean();
      assert.equal(doc.enabled, false);
      assert.equal(doc.homepage, false);
      assert.equal(doc.lastError, "addons.trust_required");
      assert.equal(doc.health.status, "quarantined");
      assert.equal(doc.health.lastReason, "trust:legacy_unverified");
    } finally {
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
      process.env.ADDON_ROOT = previousRoot;
      await fs.rm(root, { recursive: true, force: true });
    }
  }
);

test(
  "Worker leases keep native sessions ready, isolate owners and drain before disable without counting capacity as a crash",
  { skip: !isolated && "requires disposable app_ci MongoDB", timeout: 60000 },
  async t => {
    const Data = require("../../models/AddonData");
    const Lock = require("../../models/AddonLock");
    const Policy = require("../../models/AddonLimitPolicy");
    const native = require("../../services/addons/native");
    const reconcile = require("../../services/addons/reconcile");
    const limits = require("../../services/addons/limits");
    const metrics = require("../../services/addons/performance");
    const previousRoot = process.env.ADDON_ROOT;
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "addon-leases-"));
    process.env.ADDON_ROOT = root;
    await mongoose.connect(uri, { dbName: "addon_leases_" + process.pid, serverSelectionTimeoutMS: 15000 });
    const id = "active-probe",
      other = "waiting-probe";
    const user = { id: "a".repeat(24), role: "admin" };
    const second = { user: { ...user, id: "b".repeat(24) }, body: {} };
    const entered = Promise.withResolvers(),
      release = Promise.withResolvers();
    let first, disabling;
    try {
      const buffer = await zip({
        "addon.json": JSON.stringify({
          ...manifest(id),
          permissions: ["storage:own"],
          native: { entry: "host.js", routes: [] }
        }),
        "host.js": "module.exports=()=>({});",
        "server.js": 'exports.handle=async (req,api)=>({value:await api.data.get("value")});',
        "ui.js": ""
      });
      const parsed = await pkg.inspect(buffer);
      await governance.approve(parsed, null, { allowNative: true });
      await manager.install({ archive: buffer.toString("base64"), digest: parsed.digest }, null);
      await manager.enabled(id, true);
      await approveAndInstall(await archive(other, "1.0.0", "exports.handle=async()=>({ok:true});"));
      await manager.enabled(other, true);
      await Policy.create({ _id: other, admin: { nodeConcurrency: 1 } });
      await limits.refresh();

      const find = Data.findById;
      t.mock.method(Data, "findById", function (key, ...args) {
        if (key !== id + ":" + user.id) return find.call(this, key, ...args);
        return {
          lean: async () => {
            entered.resolve();
            await release.promise;
            return null;
          }
        };
      });
      first = manager.execute(id, { user, body: {} });
      await Promise.race([
        entered.promise,
        first.then(() => assert.fail("worker finished before reaching its storage call"))
      ]);
      await reconcile.tick();
      assert.equal(reconcile.readiness().ready, true);
      assert.ok(native.sessionIds().includes(id));
      assert.deepEqual(await manager.execute(id, second), { value: null });
      const busy = error => error.statusCode === 409 && error.i18nKey === "addons.busy";
      await assert.rejects(manager.execute(id, { user, body: {} }), busy);
      for (let index = 0; index < 3; index++)
        await assert.rejects(
          manager.execute(other, second),
          error => error.statusCode === 429 && error.i18nKey === "addons.busy"
        );
      const doc = await manager.get(other);
      assert.equal(doc.health.status, "healthy");
      assert.equal(doc.health.failureCount, 0);
      const record = (await metrics.snapshot()).items.find(item => item.id === other);
      assert.deepEqual([record.capacityRejected, record.calls, record.errors, record.p95Ms], [3, 0, 0, null]);

      disabling = manager.enabled(id, false);
      await t.waitFor(async () => assert.ok(await Lock.exists({ _id: id })), { interval: 10, timeout: 5000 });
      await assert.rejects(manager.execute(id, second), busy);
      await reconcile.tick();
      assert.ok(native.sessionIds().includes(id));
      assert.equal((await manager.get(id)).enabled, true);
      release.resolve();
      assert.deepEqual(await first, { value: null });
      await disabling;
      assert.equal((await manager.get(id)).enabled, false);
      assert.equal(await Lock.countDocuments(), 0);
      assert.deepEqual(await manager.execute(other, second), { ok: true });
    } finally {
      release.resolve();
      await Promise.allSettled([first, disabling]);
      await native.stop();
      await reconcile.stop();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      if (previousRoot === undefined) delete process.env.ADDON_ROOT;
      else process.env.ADDON_ROOT = previousRoot;
      await fs.rm(root, { recursive: true, force: true });
    }
  }
);

test(
  "Snapshots stop fetching oversized owner data, clean partial files and preserve v2 JSON and ZIP on retry",
  { skip: !isolated && "requires disposable app_ci MongoDB", timeout: 60000 },
  async () => {
    const Data = require("../../models/AddonData");
    const previousRoot = process.env.ADDON_ROOT;
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "addon-backup-"));
    const backups = path.join(root, "backups");
    process.env.ADDON_ROOT = root;
    await mongoose.connect(uri, {
      dbName: "addon_snapshot_" + process.pid,
      monitorCommands: true,
      serverSelectionTimeoutMS: 15000
    });
    const id = "snapshot-probe";
    try {
      const buffer = await archive(id, "1.0.0", "exports.handle=async()=>({ok:true});");
      await approveAndInstall(buffer);
      // UTF-8 byte length exceeds the limit before the JS string length does.
      const sample = "đ".repeat(5 * 1024 * 512);
      for (let i = 0; i < 6; i++)
        await Data.create({ _id: id + ":" + i, owner: String(i), addon: id, values: { sample } });
      let fetched = 0;
      const collect = event => {
        const cursor = event.reply?.cursor;
        if (cursor?.ns?.endsWith("." + Data.collection.name))
          fetched += (cursor.firstBatch || cursor.nextBatch || []).length;
      };
      const client = mongoose.connection.getClient();
      client.on("commandSucceeded", collect);
      const uninstall = () => manager.uninstall(id, { confirmation: id, deleteData: true });
      await assert.rejects(
        uninstall(),
        error => error.statusCode === 409 && error.i18nKey === "addons.backup_too_large"
      );
      client.off("commandSucceeded", collect);
      assert.equal(fetched, 4);
      assert.deepEqual(await fs.readdir(backups), []);
      assert.ok(await Addon.exists({ _id: id }));
      assert.equal(await Data.countDocuments({ addon: id }), 6);
      await Data.updateMany({ addon: id }, { $set: { "values.sample": 'ghi chú "mới"' } });
      const result = await uninstall();
      const saved = JSON.parse(await fs.readFile(path.join(backups, result.backup), "utf8"));
      assert.equal(saved.format, 2);
      assert.equal(saved.addon._id, id);
      assert.equal(saved.archive, result.archive);
      assert.deepEqual(saved.data.map(row => row.owner).sort(), ["0", "1", "2", "3", "4", "5"]);
      assert.ok(saved.data.every(row => row.values.sample === 'ghi chú "mới"'));
      assert.deepEqual(await fs.readFile(path.join(backups, saved.archive)), buffer);
      assert.equal(await Data.countDocuments({ addon: id }), 0);
    } finally {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      if (previousRoot === undefined) delete process.env.ADDON_ROOT;
      else process.env.ADDON_ROOT = previousRoot;
      await fs.rm(root, { recursive: true, force: true });
    }
  }
);
