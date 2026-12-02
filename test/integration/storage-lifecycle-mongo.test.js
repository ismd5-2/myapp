const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const mongoose = require("mongoose");
const root = path.join(os.tmpdir(), "r7-storage-" + process.pid);
process.env.STORAGE_ROOT = root;
const createApp = require("../../app");
const services = require("../../services");
const config = services.config;
const storage = services.storage;
const s3 = require("../../services/storageS3");
const lifecycle = require("../../services/storageLifecycle");
const io = require("../../services/storageMediaIO");
const Plan = require("../../models/StorageMigration");
const Observation = require("../../models/StorageObservation");
const SystemTask = require("../../models/SystemTask");
const Lock = require("../../models/OperationLock");
const User = require("../../models/User");
const Config = require("../../models/Config");
const fixture = require("../helpers/storage-s3-server");
const { httpClient, until } = require("../helpers/core-client");
const DB = "app_ci_storage_lifecycle";
test(
  "R7 interrupted resume, retention, checksum, target recovery, multi-node URLs, reverse migration and guarded purge",
  { skip: !/^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/.test(process.env.MONGO_URI || ""), timeout: 120000 },
  async () => {
    await mongoose.connect(process.env.MONGO_URI, { dbName: DB });
    await mongoose.connection.dropDatabase();
    const remote = await fixture.start(),
      server = createApp().listen(0, "127.0.0.1");
    let child, originalSet;
    try {
      await Promise.all([Plan.init(), Lock.init(), Observation.init(), User.init(), Config.init()]);
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" }
      ]);
      await config.load();
      const actor = await User.create({
        name: "Storage admin",
        email: "r7@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      const reader = await User.create({
        name: "Reader",
        email: "reader@example.invalid",
        passwordHash: "unused",
        role: "user",
        permissions: { admin: ["storage.read"] },
        settings: { loginAlerts: false }
      });
      const req = { user: actor, ip: "127.0.0.1", get: () => "r7" };
      const payload = id => ({ id, actor: String(actor._id) });
      const confirm = plan => ({ confirmation: plan.id, manifestHash: plan.manifestHash });
      const make = (kind, target) => lifecycle.prepare(req, { kind, version: s3.settings().version, target });
      const scan = async () => lifecycle.execute(payload((await make("scan")).id));
      await services.storageManagement.update(req, {
        version: s3.settings().version,
        endpoint: remote.endpoint,
        bucket: "media-test",
        prefix: "r7/",
        accessKey: "fixture-access",
        secretKey: "fixture-secret"
      });
      await storage.save("avatars", Buffer.from("avatar-source"), { name: "one.bin" });
      await storage.save("site", Buffer.from("logo-source"), { name: "logo.bin" });
      await storage.save("site", Buffer.from("orphan-source"), { name: "orphan.bin" });
      await User.updateOne({ _id: actor._id }, { $set: { avatar: "/uploads/avatars/one.bin" } });
      await config.set("site_logo", "/uploads/site/logo.bin");
      let scanned = await scan();
      assert.equal(scanned.counts.referenced, 2);
      assert.equal(scanned.counts.orphan, 1);
      const scanTask = await SystemTask.findOne({ kind: "storage.scan", "metadata.manifest": scanned.id }).lean();
      assert.equal(scanTask.stage, "storage_verifying");
      assert.equal(scanTask.progressUnit, "files");
      assert.equal(scanTask.progressCompleted, 3);
      assert.equal(scanTask.progressTotal, 3);
      assert.equal(scanned.sample.find(f => f.url.endsWith("orphan.bin")).eligible, false);
      await config.set("site_missing", "/uploads/site/missing.bin");
      assert.equal((await scan()).counts.missing, 1);
      let plan = await make("migration", { driver: "s3" });
      await assert.rejects(lifecycle.execute(payload(plan.id)), e => e.i18nKey === "storage.references_missing");
      await Config.deleteOne({ key: "site_missing" });
      await config.load();
      await storage.save("other", Buffer.from("unknown"), { name: "extra.bin" });
      assert.equal((await scan()).counts.unclassified, 1);
      plan = await make("migration", { driver: "s3" });
      await assert.rejects(lifecycle.execute(payload(plan.id)), e => e.i18nKey === "storage.unclassified");
      await storage.remove("/uploads/other/extra.bin");
      plan = await make("migration", { driver: "s3" });
      remote.setFailure(403);
      await assert.rejects(lifecycle.execute(payload(plan.id)), e => e.statusCode === 503);
      assert.equal(await fs.readFile(path.join(root, "site/logo.bin"), "utf8"), "logo-source");
      assert.equal(storage.driver(), "local");
      remote.setFailure(0);
      const cwd = path.resolve(__dirname, "../..");
      child = spawn(
        process.execPath,
        [
          "-e",
          'const m=require("mongoose");(async()=>{await m.connect(process.env.MONGO_URI,{dbName:process.env.R7_DB});await require("./services/config").load();await require("./services/storageLifecycle").execute({id:process.env.R7_PLAN,actor:process.env.R7_ACTOR});await m.disconnect()})().catch(e=>{console.error(e.i18nKey||e.message);process.exit(1)})'
        ],
        {
          cwd,
          env: { ...process.env, R7_DB: DB, R7_PLAN: plan.id, R7_ACTOR: String(actor._id) },
          stdio: ["ignore", "pipe", "pipe"]
        }
      );
      let childError = "";
      child.stderr.on("data", b => {
        childError += b;
      });
      const exited = new Promise(resolve => child.once("exit", (code, signal) => resolve({ code, signal })));
      remote.setAfterPut(() => {
        remote.setAfterPut(() => {});
        child.kill("SIGKILL");
      });
      assert.equal((await exited).signal, "SIGKILL", childError);
      assert.equal(remote.objects.size, 1);
      const interrupted = await Plan.findById(plan.id).lean();
      assert.equal(interrupted.files.length, 3);
      assert.ok(interrupted.manifestHash);
      assert.equal(interrupted.status, "running");
      await assert.rejects(lifecycle.execute(payload(plan.id)), e => e.statusCode === 409);
      // Expire only the abandoned test lease instead of waiting 120 seconds.
      await Lock.updateOne({ _id: "storage" }, { $set: { expiresAt: new Date(0) } });
      let copied = await lifecycle.execute(payload(plan.id));
      assert.equal(copied.status, "copied");
      assert.equal(copied.verified, 3);
      assert.equal(remote.objects.size, 3);
      assert.equal(await fs.readFile(path.join(root, "site/logo.bin"), "utf8"), "logo-source");
      assert.ok(!JSON.stringify(await lifecycle.snapshot()).includes("fixture-secret"));
      assert.match((await Plan.findById(plan.id).lean()).target.secretKey, /^v1\./);
      const original = remote.objects.get("r7/site/logo.bin");
      remote.objects.set("r7/site/logo.bin", { body: Buffer.from("tampered"), etag: '"different"' });
      await assert.rejects(
        lifecycle.transition(req, plan.id, confirm(copied)),
        e => e.i18nKey === "storage.source_changed"
      );
      assert.equal(storage.driver(), "local");
      remote.objects.set("r7/site/logo.bin", original);
      originalSet = config.set;
      config.set = async () => {
        throw new Error("stopped before pointer");
      };
      await assert.rejects(lifecycle.transition(req, plan.id, confirm(copied)), /stopped before pointer/);
      assert.equal((await Plan.findById(plan.id).lean()).status, "committing");
      assert.equal(storage.driver(), "local");
      config.set = async (...args) => {
        await originalSet(...args);
        if (args[0] === "storage_active_target") throw new Error("stopped after pointer");
      };
      await assert.rejects(lifecycle.transition(req, plan.id, confirm(copied)), /stopped after pointer/);
      config.set = originalSet;
      const pending = await Plan.findById(plan.id).lean();
      assert.equal(pending.status, "committing");
      assert.equal(s3.settings().version, pending.committedVersion);
      await assert.rejects(
        storage.save("site", Buffer.from("blocked"), { name: "blocked.bin" }),
        e => e.i18nKey === "storage.transition_pending"
      );
      const transitionJob = await lifecycle.enqueueTransition(req, plan.id, confirm(copied));
      assert.equal(transitionJob.name, "storage.transition");
      let committed = await lifecycle.executeTransition(transitionJob.payload);
      assert.equal(committed.status, "committed");
      await config.set("storage_s3_secret_key", "obsolete-legacy-fixture");
      assert.equal(s3.settings(true).secretKey, "fixture-secret");
      const credentials = require("../../services/credentials");
      const activeKey = (await credentials.list(req, { provider: "Object Storage" })).items.find(
        item => item.id === "storage_s3_secret_key"
      );
      assert.equal(activeKey.editable, false);
      assert.equal(activeKey.configured, true);
      assert.equal((await credentials.validate(req, activeKey.id, { version: activeKey.version })).status, "valid");
      await assert.rejects(
        credentials.update(req, activeKey.id, { version: activeKey.version, value: "wrong-target-key" }),
        e => e.i18nKey === "storage.credentials_managed"
      );
      assert.equal(s3.settings(true).secretKey, "fixture-secret");
      if (!server.listening) await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      assert.equal(await (await fetch(base + "/uploads/site/logo.bin")).text(), "logo-source");
      assert.equal((await lifecycle.transition(req, plan.id, confirm(committed), true)).status, "rolled_back");
      assert.equal(storage.driver(), "local");
      assert.equal(await (await fetch(base + "/uploads/site/logo.bin")).text(), "logo-source");
      plan = await make("migration", { driver: "s3", prefix: "r7-v2/" });
      committed = await lifecycle.execute(payload(plan.id));
      await lifecycle.transition(req, plan.id, confirm(committed));
      plan = await make("migration", { driver: "s3", prefix: "r7-v3/" });
      committed = await lifecycle.execute(payload(plan.id));
      await lifecycle.transition(req, plan.id, confirm(committed));
      const secondRoot = root + "-node-b";
      const nodeB = spawn(
        process.execPath,
        [
          "-e",
          'const m=require("mongoose");(async()=>{await m.connect(process.env.MONGO_URI,{dbName:process.env.R7_DB});await require("./services/config").load();const app=require("./app")().listen(0,"127.0.0.1",()=>console.log("PORT="+app.address().port));process.on("SIGTERM",async()=>{app.closeAllConnections();app.close();await m.disconnect();process.exit(0)})})().catch(e=>{console.error(e.message);process.exit(1)})'
        ],
        {
          cwd,
          env: { ...process.env, R7_DB: DB, STORAGE_ROOT: secondRoot, CLUSTER_EXPECTED_NODES: "2" },
          stdio: ["ignore", "pipe", "pipe"]
        }
      );
      try {
        let port = "";
        nodeB.stdout.on("data", b => {
          const m = /PORT=(\d+)/.exec(String(b));
          if (m) port = m[1];
        });
        await until(() => Boolean(port), 10000);
        await storage.save("site", Buffer.from("uploaded-on-node-a"), { name: "from-a.bin" });
        assert.equal(
          await (await fetch("http://127.0.0.1:" + port + "/uploads/site/from-a.bin")).text(),
          "uploaded-on-node-a"
        );
        await assert.rejects(fs.access(secondRoot), e => e.code === "ENOENT");
      } finally {
        const stopped = new Promise(resolve => nodeB.once("exit", resolve));
        nodeB.kill("SIGTERM");
        await stopped;
        await fs.rm(secondRoot, { recursive: true, force: true });
      }
      // Prove the SDK transmits conditional deletion: mutate ETag after verification, before DELETE.
      await config.set("site_keep_orphan", "/uploads/site/orphan.bin");
      await config.set("site_keep_node_a", "/uploads/site/from-a.bin");
      await storage.save("site", Buffer.from("conditional-purge"), { name: "s3-purge.bin" });
      await scan();
      await Observation.updateMany({}, { $set: { firstSeenAt: new Date(Date.now() - lifecycle.GRACE_MS - 1000) } });
      await scan();
      let remotePurge = await lifecycle.preparePurge(req, { version: s3.settings().version });
      assert.equal(remotePurge.files, 1);
      let matched = "";
      remote.setBeforeDelete((key, etag) => {
        matched = etag;
        remote.objects.get(key).etag = '"changed-after-head"';
      });
      await assert.rejects(
        lifecycle.execute({ ...payload(remotePurge.id), ...confirm(remotePurge) }),
        e => e.i18nKey === "storage.conflict"
      );
      assert.ok(matched);
      assert.equal(remote.objects.get("r7-v3/site/s3-purge.bin").body.toString(), "conditional-purge");
      remote.setBeforeDelete(() => {});
      await scan();
      remotePurge = await lifecycle.preparePurge(req, { version: s3.settings().version });
      assert.equal((await lifecycle.execute({ ...payload(remotePurge.id), ...confirm(remotePurge) })).status, "purged");
      assert.equal(remote.objects.has("r7-v3/site/s3-purge.bin"), false);
      await Config.deleteMany({ key: { $in: ["site_keep_orphan", "site_keep_node_a"] } });
      await config.load();
      await assert.rejects(
        lifecycle.transition(req, plan.id, confirm(committed), true),
        e => e.i18nKey === "storage.source_changed"
      );
      plan = await make("migration", { driver: "local" });
      committed = await lifecycle.execute(payload(plan.id));
      await lifecycle.transition(req, plan.id, confirm(committed));
      assert.equal(storage.driver(), "local");
      assert.ok(storage.localRoot().includes("/.r7/"));
      assert.equal(await (await fetch(base + "/uploads/site/from-a.bin")).text(), "uploaded-on-node-a");
      assert.equal(remote.objects.get("r7-v3/site/from-a.bin").body.toString(), "uploaded-on-node-a");
      assert.equal((await fetch(base + "/uploads/.r7/" + plan.id + "/site/logo.bin")).status, 404);
      process.env.CLUSTER_EXPECTED_NODES = "2";
      assert.throws(
        () => storage.assertTopology(),
        e => e.i18nKey === "storage.shared_local_required"
      );
      assert.equal(lifecycle.classifications()[0].state, "blocked");
      delete process.env.CLUSTER_EXPECTED_NODES;
      await scan();
      await Observation.updateMany({}, { $set: { firstSeenAt: new Date(Date.now() - lifecycle.GRACE_MS - 1000) } });
      for (const f of await io.localRows(s3.settings(true)))
        await fs.utimes(io.filePath(s3.settings(true), f), new Date(0), new Date(0));
      scanned = await scan();
      assert.equal(scanned.counts.orphan, 2);
      let purge = await lifecycle.preparePurge(req, { version: s3.settings().version });
      assert.equal(purge.files, 2);
      await assert.rejects(lifecycle.enqueue(req, purge.id, {}), e => e.i18nKey === "storage.confirm_manifest");
      await config.set("site_new_reference", "/uploads/site/orphan.bin");
      await assert.rejects(
        lifecycle.execute({ ...payload(purge.id), ...confirm(purge) }),
        e => e.i18nKey === "storage.reference_changed"
      );
      assert.equal(await (await fetch(base + "/uploads/site/orphan.bin")).text(), "orphan-source");
      await Config.deleteOne({ key: "site_new_reference" });
      await config.load();
      await scan();
      purge = await lifecycle.preparePurge(req, { version: s3.settings().version });
      await fs.writeFile(storage.filePath("site", "orphan.bin"), "changed");
      await assert.rejects(
        lifecycle.execute({ ...payload(purge.id), ...confirm(purge) }),
        e => e.i18nKey === "storage.source_changed"
      );
      await fs.writeFile(storage.filePath("site", "orphan.bin"), "orphan-source");
      await fs.utimes(storage.filePath("site", "orphan.bin"), new Date(0), new Date(0));
      await scan();
      purge = await lifecycle.preparePurge(req, { version: s3.settings().version });
      assert.equal((await lifecycle.execute({ ...payload(purge.id), ...confirm(purge) })).status, "purged");
      assert.equal((await fetch(base + "/uploads/site/orphan.bin")).status, 404);
      assert.equal(await (await fetch(base + "/uploads/site/logo.bin")).text(), "logo-source");
      await assert.rejects(
        require("../../services/repairTools").run("orphan_media_cleanup"),
        e => e.i18nKey === "storage.manifest_required"
      );
      const ro = await httpClient(
        base,
        (await services.auth.createSession(reader, { ip: "127.0.0.1", get: () => "r7" })).token
      );
      assert.equal((await ro.request("/api/admin/core/storage/lifecycle")).status, 200);
      for (const url of [
        "/plans",
        "/purge-preview",
        "/" + plan.id + "/run",
        "/" + plan.id + "/commit",
        "/" + plan.id + "/rollback"
      ])
        assert.equal((await ro.request("/api/admin/core/storage/lifecycle" + url, "POST", {})).status, 403);
    } finally {
      if (originalSet) config.set = originalSet;
      child?.kill("SIGKILL");
      delete process.env.CLUSTER_EXPECTED_NODES;
      await new Promise(resolve => {
        server.close(resolve);
        server.closeAllConnections();
      });
      await remote.close();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      await fs.rm(root, { recursive: true, force: true });
    }
  }
);
