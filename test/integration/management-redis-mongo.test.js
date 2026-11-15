const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const mongoose = require("mongoose");
const uri = process.env.QUANGIT_MANAGEMENT_REDIS_URI;
test(
  "Q4: real Redis loss, bounded recovery failures, circuit opening and restored connection",
  { skip: !uri, timeout: 120000 },
  async t => {
    assert.equal(uri, "mongodb://127.0.0.1:27177/app_ci_qmanagement_redis");
    assert.equal(process.env.QIT_TEST_REDIS_CONTAINER, "qit-q1q4-redis-20261115");
    process.env.CACHE_DRIVER = "redis";
    process.env.REDIS_URL = "redis://127.0.0.1:26379";
    process.env.APP_PROCESS_ROLE = "combined";
    await mongoose.connect(uri);
    await mongoose.connection.dropDatabase();
    const cache = require("../../services/cache"),
      rules = require("../../services/automationRules");
    const nodes = require("../../services/managementNodes"),
      identity = require("../../services/runtimeIdentity");
    const recovery = require("../../services/moduleAutoRecovery"),
      State = require("../../models/ModuleRecoveryState");
    try {
      await cache.init();
      assert.equal((await cache.snapshot()).distributed.connected, true);
      const admin = await require("../../models/User").create({
        name: "Redis rule",
        email: "q-redis@example.invalid",
        passwordHash: "unused",
        role: "admin"
      });
      const p = await require("../../models/AutomationPolicy").create({
        _id: rules.policyId("redis_unavailable", identity.nodeId()),
        ruleId: "redis_unavailable",
        targetNode: identity.nodeId(),
        enabled: true,
        actor: admin._id
      });
      execFileSync("docker", ["stop", process.env.QIT_TEST_REDIS_CONTAINER], { stdio: "ignore" });
      assert.equal((await cache.snapshot()).distributed.connected, false);
      for (let failure = 0; failure < 3; failure++) {
        // Seed an elapsed observation gap; the reconnect itself uses the real failed socket.
        await recovery.recordObservation(recovery.POLICIES[0], "redis_unavailable");
        await State.updateOne(
          { _id: recovery.stateId("cache") },
          {
            $set: {
              reason: "redis_unavailable",
              consecutiveFailures: 2,
              lastObservedAt: new Date(Date.now() - 30000),
              cooldownUntil: null,
              leaseUntil: null
            }
          }
        );
        await nodes.heartbeat();
        const node = await require("../../models/ManagementNode").findById(identity.instanceId).lean();
        const id = await rules.emitWindow(p.toObject(), node, 100 + failure);
        const event = await require("../../models/CoreEvent").findById(id).lean();
        await rules.execute(
          { rule: event.jobDeliveries[0].rule, eventId: id },
          { id: new mongoose.Types.ObjectId().toString(), assertLease() {} }
        );
        const state = await State.findById(recovery.stateId("cache")).lean();
        assert.equal(state.failuresInWindow, failure + 1);
        assert.equal(state.state, failure === 2 ? "circuit_open" : "cooldown");
      }
      assert.equal((await recovery.evaluate(recovery.POLICIES[0], { delegated: true })).status, "circuit_open");
      execFileSync("docker", ["start", process.env.QIT_TEST_REDIS_CONTAINER], { stdio: "ignore" });
      const deadline = Date.now() + 15000;
      while (!(await cache.snapshot()).distributed.connected) {
        if (Date.now() > deadline) throw new Error("Redis did not reconnect");
        await new Promise(resolve => setTimeout(resolve, 200));
      }
      await recovery.evaluate(recovery.POLICIES[0], { delegated: true });
      assert.equal((await State.findById(recovery.stateId("cache"))).state, "healthy");
    } finally {
      execFileSync("docker", ["start", process.env.QIT_TEST_REDIS_CONTAINER], { stdio: "ignore" });
      await cache.stop();
      // Incident publishing opens its own Redis bridge independently of the cache client.
      require("../../services/realtime").close();
      await require("../../services/realtimeCluster").stop();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      t.diagnostic("remaining Redis fixture resources: " + JSON.stringify(process.getActiveResourcesInfo()));
    }
  }
);
