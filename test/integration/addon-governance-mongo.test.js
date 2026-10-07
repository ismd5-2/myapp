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
