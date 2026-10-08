const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const mongoose = require("mongoose");
const { ZipFile } = require("yazl");
const Addon = require("../../models/Addon");
const AddonData = require("../../models/AddonData");
const AddonNode = require("../../models/AddonNode");
const AddonPackage = require("../../models/AddonPackage");
const manager = require("../../services/addons/manager");
const native = require("../../services/addons/native");
const replicas = require("../../services/addons/replicas");
const reconcile = require("../../services/addons/reconcile");
const governance = require("../../services/addons/governance");
const pkg = require("../../services/addons/package");
const example = require("../../services/addons/example");
const uri = process.env.MONGO_URI || "";
const isolated = /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/.test(uri);
async function zip(files) {
  const archive = new ZipFile();
  for (const [name, value] of files) archive.addBuffer(Buffer.from(value), name);
  const result = new Promise((resolve, reject) => {
    const chunks = [];
    archive.outputStream.on("data", chunk => chunks.push(chunk));
    archive.outputStream.on("error", reject);
    archive.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
  });
  archive.end();
  return result;
}
async function install(buffer) {
  const parsed = await pkg.inspect(buffer);
  await governance.approve(parsed, null, { allowNative: true });
  const policy = await manager.inspect(buffer.toString("base64"));
  return manager.install(
    {
      archive: buffer.toString("base64"),
      digest: parsed.digest,
      capabilityApproval: policy.capabilityDiff.fingerprint
    },
    null
  );
}
test(
  "R6 separate node roots converge on digest, update/migration failure/rollback/disable/quarantine and block bad replicas",
  { skip: !isolated && "requires disposable app_ci MongoDB", timeout: 90000 },
  async () => {
    const previous = {
      root: process.env.ADDON_ROOT,
      nodes: process.env.CLUSTER_EXPECTED_NODES,
      shared: process.env.ADDON_SHARED_STORAGE
    };
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "r6-addon-nodes-"));
    const rootA = path.join(root, "a"),
      rootB = path.join(root, "b");
    process.env.ADDON_ROOT = rootA;
    process.env.CLUSTER_EXPECTED_NODES = "2";
    process.env.ADDON_SHARED_STORAGE = "false";
    await mongoose.connect(uri);
    await mongoose.connection.dropDatabase();
    const code = `const m=require("mongoose"),ready=m.connect(process.env.MONGO_URI);process.on("message",async cmd=>{try{await ready;if(cmd==="stop"){await require("./services/addons/native").stop();await m.disconnect();process.disconnect();return}require("./services/addons/replicas").clear();const items=await require("./services/addons/reconcile").tick();process.send({items,sessions:require("./services/addons/native").sessionIds()})}catch(e){process.send({error:e.message})}})`;
    const peer = spawn(process.execPath, ["--max-old-space-size=128", "-e", code], {
      cwd: path.resolve(__dirname, "../.."),
      env: { ...process.env, ADDON_ROOT: rootB },
      stdio: ["ignore", "ignore", "ignore", "ipc"]
    });
    let peerSessions = [];
    const nodeB = () =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          peer.kill("SIGKILL");
          reject(new Error("node reconcile timeout"));
        }, 20000);
        peer.once("message", reply => {
          clearTimeout(timer);
          peerSessions = reply.sessions || [];
          reply.error ? reject(new Error(reply.error)) : resolve(reply.items);
        });
        peer.send("tick");
      });
    try {
      await Promise.all([
        Addon.init(),
        AddonData.init(),
        AddonNode.init(),
        AddonPackage.init(),
        require("../../models/AddonTrust").init(),
        require("../../models/AddonLock").init()
      ]);
      const buffer = await example("process-probe");
      const parsed = await pkg.inspect(buffer);
      await install(buffer);
      await manager.enabled("process-probe", true);
      const request = { user: { id: "r6-user-a", role: "admin" }, body: { message: "private" }, method: "POST" };
      assert.deepEqual(await manager.execute("process-probe", request), { message: "private", process: true });
      assert.deepEqual(
        await manager.execute("process-probe", { ...request, method: "GET", user: { id: "r6-user-b", role: "admin" } }),
        { message: null, process: true }
      );
      assert.equal((await nodeB()).find(x => x.id === "process-probe").state, "ready");
      assert.ok(await fs.stat(path.join(rootB, "packages", parsed.manifest.id, parsed.digest, "native.js")));
      const files = new Map(parsed.files);
      const v11 = { ...parsed.manifest, version: "1.1.0" };
      files.set("addon.json", Buffer.from(JSON.stringify(v11)));
      await install(await zip(files));
      assert.equal(
        (await nodeB()).find(x => x.id === "process-probe").digest,
        (await manager.get("process-probe")).digest
      );
      const broken = { ...v11, version: "1.2.0", dataVersion: 2, dataCompatibility: [2] };
      files.set("addon.json", Buffer.from(JSON.stringify(broken)));
      files.set(
        "native.js",
        Buffer.from("module.exports=()=>({api:async()=>({}),migrate:async()=>{throw new Error('migration failure')}});")
      );
      await assert.rejects(install(await zip(files)));
      assert.equal((await manager.get("process-probe")).manifest.version, "1.1.0");
      assert.equal((await nodeB()).find(x => x.id === "process-probe").state, "ready");
      await manager.rollback("process-probe");
      assert.equal((await manager.get("process-probe")).manifest.version, "1.0.0");
      assert.equal((await nodeB()).find(x => x.id === "process-probe").digest, parsed.digest);
      // Corrupt a node-local file: it must block only that node, never quarantine the shared registry.
      await fs.writeFile(path.join(rootB, "packages", "process-probe", parsed.digest, "native.js"), "corrupted");
      assert.equal((await nodeB()).find(x => x.id === "process-probe").state, "blocked");
      assert.equal((await manager.get("process-probe")).enabled, true);
      assert.deepEqual(await manager.execute("process-probe", { ...request, method: "GET" }), {
        message: "private",
        process: true
      });
      await fs.rm(path.join(rootB, "packages"), { recursive: true });
      assert.equal((await nodeB()).find(x => x.id === "process-probe").state, "ready");
      await AddonPackage.deleteOne({ _id: parsed.digest });
      await fs.rm(path.join(rootB, "packages"), { recursive: true });
      assert.equal((await nodeB()).find(x => x.id === "process-probe").reason, "addons.package_missing");
      assert.equal((await manager.get("process-probe")).health.status, "healthy");
      await replicas.ensure(await manager.get("process-probe"), { force: true }); // Retain from healthy node.
      await manager.enabled("process-probe", false);
      assert.equal((await nodeB()).find(x => x.id === "process-probe").state, "disabled");
      assert.ok(!peerSessions.includes("process-probe"));
      await manager.enabled("process-probe", true);
      await Addon.updateOne({ _id: "process-probe" }, { $set: { "health.status": "quarantined" } });
      assert.equal((await nodeB()).find(x => x.id === "process-probe").state, "quarantined");
      assert.ok(!peerSessions.includes("process-probe"));
      await assert.rejects(manager.execute("process-probe", request), e => e.statusCode === 404);
      await manager.recover("process-probe");
      await manager.enabled("process-probe", true);
      await reconcile.tick();
      await AddonNode.create({
        _id: "stale-fixture",
        checkedAt: new Date(Date.now() - replicas.FRESH_MS - 1000),
        items: [{ id: "process-probe", digest: parsed.digest, state: "ready" }]
      });
      const report = await replicas.report();
      assert.equal(report.installed[0].mode, "process");
      assert.equal(report.installed[0].nodes.find(n => n.node === "stale-fixture").state, "stale");
      assert.equal(report.missingNodes, 0);
      await AddonNode.updateMany(
        { _id: { $ne: require("../../services/realtimeCluster").instanceId } },
        { $set: { checkedAt: new Date(Date.now() - replicas.FRESH_MS - 1000) } }
      );
      assert.equal((await replicas.report()).missingNodes, 1);
      await nodeB();
      assert.ok(report.examples.length >= 14 && report.examples.every(e => e.compatible && e.contentDigest));
      const inProcess = (await pkg.inspect(await example("url-shortener"))).manifest;
      assert.equal(replicas.storagePolicy(inProcess), "blocked");
      await assert.rejects(
        replicas.ensure({ _id: inProcess.id, manifest: inProcess }),
        e => e.i18nKey === "addons.shared_storage_required"
      );
      // Priority official packages: install/enable/disable/uninstall without modifying production versions/data.
      process.env.CLUSTER_EXPECTED_NODES = "1";
      for (const id of ["url-shortener", "quick-share", "personal-profile"]) {
        const original = await pkg.inspect(await example(id));
        await install(original.archive);
        await manager.enabled(id, true);
        assert.ok(native.sessionIds().includes(id));
        const upgradeFiles = new Map(original.files);
        const upgrade = { ...original.manifest, version: require("semver").inc(original.manifest.version, "patch") };
        upgradeFiles.set("addon.json", Buffer.from(JSON.stringify(upgrade)));
        await install(await zip(upgradeFiles));
        assert.equal((await manager.get(id)).manifest.version, upgrade.version);
        const failed = {
          ...upgrade,
          version: require("semver").inc(upgrade.version, "patch"),
          dataVersion: 999,
          dataCompatibility: [999]
        };
        upgradeFiles.set("addon.json", Buffer.from(JSON.stringify(failed)));
        const exports = [...new Set(failed.native.routes.map(r => r.export))];
        upgradeFiles.set(
          failed.native.entry,
          Buffer.from(
            "module.exports=()=>({" +
              exports.map(name => JSON.stringify(name) + ":()=>{}").join(",") +
              ",migrate:async()=>{throw new Error('native migration failure')}});"
          )
        );
        await assert.rejects(install(await zip(upgradeFiles)));
        assert.equal((await manager.get(id)).manifest.version, upgrade.version);
        await manager.rollback(id);
        assert.equal((await manager.get(id)).manifest.version, original.manifest.version);
        assert.ok(await fs.stat(path.join(rootA, "backups", (await manager.get(id)).lastBackup)));

        await manager.enabled(id, false);
        assert.ok(!native.sessionIds().includes(id));
        assert.equal((await manager.uninstall(id, { confirmation: id })).deleted, true);
      }
      await manager.enabled("process-probe", false);
      const removed = await manager.uninstall("process-probe", { confirmation: "process-probe" });
      assert.equal(removed.dataRetained, true);
      assert.ok(await AddonData.exists({ _id: "process-probe:r6-user-a" }));
      assert.ok(!(await nodeB()).some(x => x.id === "process-probe"));
    } finally {
      if (peer.connected) {
        const exited = new Promise(resolve => peer.once("exit", resolve));
        peer.send("stop");
        const timer = setTimeout(() => peer.kill("SIGKILL"), 5000);
        await exited;
        clearTimeout(timer);
      }
      await native.stop().catch(() => {});
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
      process.env.ADDON_ROOT = previous.root;
      process.env.CLUSTER_EXPECTED_NODES = previous.nodes;
      process.env.ADDON_SHARED_STORAGE = previous.shared;
      await fs.rm(root, { recursive: true, force: true });
    }
  }
);
