const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const State = require("../../models/ModuleRecoveryState");
const Task = require("../../models/SystemTask");
const Audit = require("../../models/AuditLog");
const Incident = require("../../models/Incident");
const services = require("../../services");

test(
  "module auto-recovery waits for repeated health failure then records task, audit, incident and cooldown",
  {
    timeout: 60000,
    skip: !/^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/.test(process.env.MONGO_URI || "") && "requires disposable app_ci"
  },
  async () => {
    const previousEnabled = process.env.MODULE_AUTO_RECOVERY_ENABLED;
    const previousDriver = process.env.CACHE_DRIVER;
    process.env.MODULE_AUTO_RECOVERY_ENABLED = "true";
    process.env.CACHE_DRIVER = "memory";

    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_module_auto_recovery" });
    await mongoose.connection.dropDatabase();
    services.moduleAutoRecovery.stop();
    delete globalThis.configs;

    try {
      const originalCheck = services.moduleRegistry.check;
      services.moduleRegistry.check = async id => {
        if (id === "config") return { status: "degraded", reason: "config_not_loaded" };
        if (id === "database") return { status: "degraded", reason: "database_disconnected" };
        return { status: "healthy", reason: "" };
      };
      try {
        const blocked = await services.moduleAutoRecovery.evaluate(
          services.moduleAutoRecovery.POLICIES.find(item => item.moduleId === "config")
        );
        assert.equal(blocked.status, "blocked");
        const blockedState = await State.findById(services.moduleAutoRecovery.stateId("config")).lean();
        assert.equal(blockedState.consecutiveFailures, 0);
        assert.equal(blockedState.state, "blocked");
      } finally {
        services.moduleRegistry.check = originalCheck;
        await State.deleteMany({});
      }

      const first = await services.moduleAutoRecovery.tick();
      const firstConfig = first.find(item => item.moduleId === "config");
      assert.equal(firstConfig.status, "observing");
      assert.equal(firstConfig.action, "none");

      let state = await State.findById(services.moduleAutoRecovery.stateId("config")).lean();
      assert.equal(state.consecutiveFailures, 1);
      assert.equal(state.state, "observing");
      assert.equal(await Task.countDocuments({ kind: "module_auto_recovery" }), 0);

      await State.updateOne(
        { _id: services.moduleAutoRecovery.stateId("config") },
        { $set: { lastObservedAt: new Date(Date.now() - services.moduleAutoRecovery.OBSERVATION_GAP_MS - 1000) } }
      );

      const second = await services.moduleAutoRecovery.tick();
      const secondConfig = second.find(item => item.moduleId === "config");
      assert.equal(secondConfig.status, "recovered");
      assert.equal(secondConfig.action, "cache_rebuild");

      state = await State.findById(services.moduleAutoRecovery.stateId("config")).lean();
      assert.equal(state.state, "cooldown");
      assert.equal(state.consecutiveFailures, 0);
      assert.ok(state.lastSuccessAt);
      assert.ok(state.cooldownUntil > new Date());
      assert.equal(state.leaseOwner, "");
      assert.equal(state.leaseUntil, null);
      assert.ok(globalThis.configs && typeof globalThis.configs === "object");

      const task = await Task.findOne({ kind: "module_auto_recovery", "metadata.module": "config" }).lean();
      assert.equal(task.status, "success");
      assert.equal(task.metadata.tool, "cache_rebuild");

      const audit = await Audit.findOne({ action: "module.auto_recovery.success", target: "config" }).lean();
      assert.ok(audit);
      assert.equal(audit.metadata.tool, "cache_rebuild");

      const incident = await Incident.findOne({ title: "module.auto_recovery_triggered" }).lean();
      assert.ok(incident);
      assert.equal(incident.status, "resolved");

      const third = await services.moduleAutoRecovery.tick();
      const thirdConfig = third.find(item => item.moduleId === "config");
      assert.equal(thirdConfig.status, "healthy");
      assert.equal(thirdConfig.action, "none");
      assert.equal(await Task.countDocuments({ kind: "module_auto_recovery" }), 1);
    } finally {
      services.moduleAutoRecovery.stop();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      delete globalThis.configs;
      if (previousEnabled === undefined) delete process.env.MODULE_AUTO_RECOVERY_ENABLED;
      else process.env.MODULE_AUTO_RECOVERY_ENABLED = previousEnabled;
      if (previousDriver === undefined) delete process.env.CACHE_DRIVER;
      else process.env.CACHE_DRIVER = previousDriver;
    }
  }
);
