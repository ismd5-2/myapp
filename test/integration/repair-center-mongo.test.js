const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const services = require("../../services");
const center = require("../../services/repairCenter");
const Run = require("../../models/RepairRun");
const Lock = require("../../models/OperationLock");
const User = require("../../models/User");
const Config = require("../../models/Config");
const AuthToken = require("../../models/AuthToken");
const SystemTask = require("../../models/SystemTask");
const audit = require("../../services/audit");
const createApp = require("../../app");
const { httpClient, until } = require("../helpers/core-client");
test(
  "repair plans and async execution preserve approval, shared locks and actual outcomes",
  { skip: !process.env.REPAIR_MONGO_URI, timeout: 120000 },
  async t => {
    assert.match(process.env.REPAIR_MONGO_URI, /^mongodb:\/\/127\.0\.0\.1:37089\/app_ci$/);
    await mongoose.connect(process.env.REPAIR_MONGO_URI, { dbName: "app_ci_repair_center", autoIndex: false });
    await mongoose.connection.dropDatabase();
    const originalRun = services.repairTools.run,
      originalPreview = services.repairTools.preview,
      originalCheck = services.moduleRegistry.check,
      originalAudit = audit.record;
    let server;
    try {
      await Promise.all([Run.init(), Lock.init()]);
      const migration = require("../../migrations/20261112_003_repair_center");
      await migration.up({ db: mongoose.connection.db });
      await migration.up({ db: mongoose.connection.db });
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" }
      ]);
      await services.config.load();
      const actor = await User.create({
        name: "Repair Admin",
        email: "repair-admin@example.invalid",
        passwordHash: "unused",
        role: "admin",
        emailVerification: { verified: true },
        settings: { loginAlerts: false }
      });
      const req = { user: actor, get: () => "repair fixture", ip: "127.0.0.1" };
      const complete = async id => {
        await until(async () => !["preview", "queued", "running"].includes((await Run.findById(id)).status), 60000);
        await center.close();
        return Run.findById(id).lean();
      };
      await t.test("actual Config repair is verified and repeat execution is idempotent", async () => {
        await Config.create({ key: "smtp_password", value: "fixture-only", type: "string", public: true });
        const plan = await center.preview(req, "config_repair");
        assert.equal(plan.before.unsafePublic.includes("smtp_password"), true);
        assert.equal(JSON.stringify(plan).includes("fixture-only"), false);
        await Promise.all([
          center.execute(req, plan.id, { confirmed: true }),
          center.execute(req, plan.id, { confirmed: true })
        ]);
        const result = await complete(plan.id);
        assert.equal(result.status, "success");
        assert.equal(result.result.repaired, 1);
        assert.equal((await Config.findOne({ key: "smtp_password" })).public, false);
        await center.execute(req, plan.id, { confirmed: true });
        assert.equal(await SystemTask.countDocuments({ "metadata.runId": plan.id }), 1);
        const task = await SystemTask.findOne({ "metadata.runId": plan.id }).lean();
        assert.equal(task.stage, "repair_verify");
        assert.equal(task.progressMode, "indeterminate");
      });
      await t.test("actual index repair preserves extra indexes and changes TTL without dropping", async () => {
        const schema = new mongoose.Schema({ expiresAt: Date, value: String, title: String });
        schema.index({ expiresAt: 1 }, { expireAfterSeconds: 60 });
        schema.index({ title: 1 }, { collation: { locale: "vi", strength: 2 } });
        const Fixture = mongoose.model("RepairFixture", schema);
        await Fixture.createCollection();
        await Fixture.collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 10 });
        await Fixture.collection.createIndex({ value: 1 }, { name: "operator_extra" });
        const plan = await center.preview(req, "missing_indexes");
        await center.execute(req, plan.id, { confirmed: true });
        const result = await complete(plan.id);
        assert.equal(result.status, "success", JSON.stringify(result.result));
        const indexes = await Fixture.collection.indexes();
        assert.equal(indexes.find(x => x.key.expiresAt).expireAfterSeconds, 60);
        assert.ok(indexes.some(x => x.name === "operator_extra"));
        const title = indexes.find(x => x.key.title);
        assert.equal(title.collation.locale, "vi");
        assert.equal(title.collation.strength, 2);
        const verified = await services.repairTools.indexPlan(Fixture);
        assert.deepEqual(verified.conflicts, []);
        assert.deepEqual(verified.missing, []);
        const changed = await services.repairTools.indexPlan({
          db: Fixture.db,
          collection: Fixture.collection,
          schema: { indexes: () => [[{ title: 1 }, { collation: { locale: "vi" } }]] }
        });
        assert.deepEqual(changed.conflicts, [{ name: title.name, keys: { title: 1 }, option: "collation" }]);
      });
      await t.test("new Config exposure during execution is not silently added to approval", async () => {
        const plan = await center.preview(req, "config_repair");
        services.repairTools.run = async (id, options) => {
          await Config.create({ key: "scope_race_secret", value: "fixture", type: "string", public: true });
          return originalRun(id, options);
        };
        try {
          await center.execute(req, plan.id, { confirmed: true });
          assert.equal((await complete(plan.id)).status, "partial");
          assert.equal((await Config.findOne({ key: "scope_race_secret" })).public, true);
        } finally {
          services.repairTools.run = originalRun;
          await Config.deleteOne({ key: "scope_race_secret" });
        }
      });
      await t.test("fixed auth scope excludes newly expired and renewed records", async () => {
        const old = new Date(Date.now() - 60000);
        const ids = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
        await AuthToken.collection.insertMany([
          { _id: ids[0], tokenHash: "fixture-one", expiresAt: old },
          { _id: ids[1], tokenHash: "fixture-two", expiresAt: old }
        ]);
        const plan = await center.preview(req, "expired_auth_cleanup");
        await AuthToken.collection.insertOne({ _id: ids[2], tokenHash: "fixture-three", expiresAt: old });
        await AuthToken.updateOne({ _id: ids[1] }, { $set: { expiresAt: new Date(Date.now() + 60000) } });
        await center.execute(req, plan.id, { confirmed: true });
        assert.equal((await complete(plan.id)).status, "success");
        assert.equal(await AuthToken.countDocuments({ _id: ids[0] }), 0);
        assert.equal(await AuthToken.countDocuments({ _id: { $in: ids.slice(1) } }), 2);
      });
      await t.test("actor, expiry, release, host and confirmation bind approval", async () => {
        const other = { ...req, user: { _id: new mongoose.Types.ObjectId(), role: "admin" } };
        const plan = await center.preview(req, "config_repair");
        await assert.rejects(center.execute(other, plan.id, { confirmed: true }), e => e.statusCode === 404);
        await assert.rejects(center.execute(req, plan.id, {}), e => e.statusCode === 400);
        for (const patch of [
          { expiresAt: new Date(0) },
          { sourceSha: "f".repeat(40) },
          { "plan.host": "another-host" }
        ]) {
          const fresh = await center.preview(req, "config_repair");
          await Run.updateOne({ _id: fresh.id }, { $set: patch });
          await assert.rejects(center.execute(req, fresh.id, { confirmed: true }), e => e.statusCode === 409);
        }
      });
      await t.test("changed Config scope is blocked before writes", async () => {
        const plan = await center.preview(req, "config_repair");
        await Config.create({ key: "api_secret", value: "fixture", type: "string", public: true });
        await center.execute(req, plan.id, { confirmed: true });
        assert.equal((await complete(plan.id)).status, "failed");
        assert.equal((await Config.findOne({ key: "api_secret" })).public, true);
        await Config.deleteOne({ key: "api_secret" });
      });
      await t.test("a banned admin cannot execute background repair mutations", async () => {
        await Config.create({ key: "banned_actor_secret", value: "fixture", type: "string", public: true });
        const plan = await center.preview(req, "config_repair");
        await User.updateOne({ _id: actor._id }, { $set: { status: "banned" } });
        try {
          await center.execute(req, plan.id, { confirmed: true });
          const result = await complete(plan.id);
          assert.equal(result.status, "failed");
          assert.equal(result.error, "errors.forbidden");
          assert.equal((await Config.findOne({ key: "banned_actor_secret" })).public, true);
        } finally {
          await User.updateOne({ _id: actor._id }, { $set: { status: "active" } });
          await Config.deleteOne({ key: "banned_actor_secret" });
        }
      });
      await t.test("audit failure denies admission and creates no task", async () => {
        const plan = await center.preview(req, "config_repair");
        audit.record = async () => null;
        await assert.rejects(center.execute(req, plan.id, { confirmed: true }), e => e.statusCode === 503);
        audit.record = originalAudit;
        assert.equal((await Run.findById(plan.id)).status, "preview");
        assert.equal(await SystemTask.countDocuments({ "metadata.runId": plan.id }), 0);
      });
      await t.test("backup and Incident runtime leases prevent competing repair", async () => {
        const plan = await center.preview(req, "config_repair");
        await Lock.create({ _id: "backup", owner: "fixture", kind: "backup", expiresAt: new Date(Date.now() + 60000) });
        await center.execute(req, plan.id, { confirmed: true });
        assert.equal((await complete(plan.id)).status, "failed");
        await Lock.deleteMany({});
        services.moduleRegistry.check = async () => ({ status: "healthy" });
        const cachePlan = await center.preview(req, "cache_rebuild");
        await Lock.create({
          _id: "incident:runtime-cache",
          owner: "fixture",
          kind: "incident",
          expiresAt: new Date(Date.now() + 60000)
        });
        await center.execute(req, cachePlan.id, { confirmed: true });
        assert.equal((await complete(cachePlan.id)).status, "failed");
        await Lock.deleteMany({});
        services.moduleRegistry.check = originalCheck;
      });
      await t.test("interrupted side effects are Unknown and never replayed", async () => {
        let calls = 0;
        services.repairTools.run = async () => {
          calls++;
          throw new Error("lost worker response");
        };
        const plan = await center.preview(req, "config_repair");
        await center.execute(req, plan.id, { confirmed: true });
        assert.equal((await complete(plan.id)).status, "unknown");
        await center.execute(req, plan.id, { confirmed: true });
        assert.equal(calls, 1);
        services.repairTools.run = originalRun;
        const stale = await Run.create({
          tool: "config_repair",
          actor: actor._id,
          status: "running",
          expiresAt: new Date(),
          updatedAt: new Date(0)
        });
        await Run.collection.updateOne({ _id: stale._id }, { $set: { updatedAt: new Date(0) } });
        await center.recoverExpired();
        assert.equal((await Run.findById(stale._id)).status, "unknown");
      });
      await t.test("partial results and incomplete index scans cannot be labelled healthy", async () => {
        assert.equal(
          center.outcome("missing_indexes", { candidateCount: 0, models: [{ error: "timeout" }] }),
          "unavailable"
        );
        await Config.collection.insertOne({ key: "fixture_invalid", type: "number", value: "invalid", public: false });
        const plan = await center.preview(req, "config_repair");
        await center.execute(req, plan.id, { confirmed: true });
        assert.equal((await complete(plan.id)).status, "partial");
        await Config.deleteOne({ key: "fixture_invalid" });
        await assert.rejects(center.preview(req, "orphan_media_cleanup"), e => e.statusCode === 409);
      });
      await t.test("repair snapshots independently scope process diagnostics and global policies", async () => {
        for (const grants of [[], ["modules.read"], ["incidents.read"], ["modules.read", "incidents.read"]]) {
          const view = await center.snapshot({
            user: { role: "user", permissions: { admin: ["repair.read", ...grants] } }
          });
          assert.equal(Boolean(view.automatic), grants.includes("modules.read"));
          assert.equal(Boolean(view.policy), grants.includes("incidents.read"));
          if (view.policy) {
            assert.equal(view.policy.paused, false);
            assert.equal(view.policy.revision, 0);
            assert.deepEqual(
              view.policy.definitions.filter(d => d.auto).map(d => d.module),
              ["cache", "config", "permissions"]
            );
          }
        }
      });
      await t.test("HTTP readers see history but cannot execute, legacy bare POST and CSRF are rejected", async () => {
        const reader = await User.create({
          name: "Repair Reader",
          email: "repair-reader@example.invalid",
          role: "user",
          passwordHash: "unused",
          permissions: { admin: ["repair.read"] },
          emailVerification: { verified: true }
        });
        server = createApp().listen(0, "127.0.0.1");
        await new Promise(resolve => server.once("listening", resolve));
        const session = await services.auth.createSession(reader, { ip: "127.0.0.1", get: () => "fixture" });
        const client = await httpClient("http://127.0.0.1:" + server.address().port, session.token);
        assert.equal((await client.request("/api/admin/core/repair/history")).status, 200);
        assert.equal((await client.request("/api/admin/core/repair/config_repair/preview", "POST", {})).status, 403);
        assert.equal((await client.request("/api/admin/core/repair/config_repair/run", "POST", {})).status, 403);
        const adminSession = await services.auth.createSession(actor, { ip: "127.0.0.1", get: () => "fixture" });
        const adminClient = await httpClient("http://127.0.0.1:" + server.address().port, adminSession.token);
        const response = await adminClient.request("/api/admin/core/repair/config_repair/run", "POST", {});
        assert.ok([400, 404].includes(response.status));
        const denied = await fetch(
          "http://127.0.0.1:" + server.address().port + "/api/admin/core/repair/config_repair/preview",
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-csrf-token": "mismatch",
              cookie: Object.entries(adminClient.jar)
                .map(([key, value]) => key + "=" + value)
                .join("; ")
            },
            body: "{}"
          }
        );
        assert.equal(denied.status, 403);
        const page = await center.history(req),
          next = await center.history(req, { cursor: page.nextCursor });
        if (page.nextCursor)
          assert.equal(
            new Set([...page.items, ...next.items].map(x => x.id)).size,
            page.items.length + next.items.length
          );
      });
    } finally {
      audit.record = originalAudit;
      services.repairTools.run = originalRun;
      services.repairTools.preview = originalPreview;
      services.moduleRegistry.check = originalCheck;
      await center.close();
      await services.systemTasks.stop();
      if (server) await new Promise(resolve => server.close(resolve));
      await services.realtimeCluster.stop();
      await services.cache.stop();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      delete globalThis.configs;
    }
  }
);
