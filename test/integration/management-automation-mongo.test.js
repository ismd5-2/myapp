const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const crypto = require("node:crypto");
const uri = process.env.ISMD5_MANAGEMENT_MONGO_URI;
test(
  "Q1-Q4: scoped leases, durable dispatch, stale targets, immutable rules and uncertain effects",
  { skip: !uri, timeout: 180000 },
  async t => {
    assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:27177\/app_ci_qmanagement$/);
    await mongoose.connect(uri);
    await mongoose.connection.dropDatabase();
    const recovery = require("../../services/moduleAutoRecovery");
    const State = require("../../models/ModuleRecoveryState");
    const Event = require("../../models/CoreEvent");
    const Job = require("../../models/CoreJob");
    const queue = require("../../services/jobQueue");
    const delivery = require("../../services/eventDeliveries");
    const nodes = require("../../services/managementNodes");
    const Node = require("../../models/ManagementNode");
    const Run = require("../../models/AutomationRun");
    const Policy = require("../../models/AutomationPolicy");
    const AuditLog = require("../../models/AuditLog");
    const rules = require("../../services/automationRules");
    const identity = require("../../services/runtimeIdentity");
    const oldNode = process.env.VPS_NODE_ID,
      oldRole = process.env.APP_PROCESS_ROLE;
    try {
      // Finish creating the audit collection and its indexes before the first transactional policy write.
      await Promise.all([
        State.init(),
        Event.init(),
        Job.init(),
        Node.init(),
        Policy.init(),
        Run.init(),
        AuditLog.init()
      ]);
      await t.test(
        "two nodes cannot reset each other's live recovery lease; expired and old tokens cannot finish",
        async () => {
          const policy = recovery.POLICIES[0];
          process.env.VPS_NODE_ID = "lab-a";
          const key = recovery.stateId("cache");
          await State.create({ _id: key, moduleId: "cache", nodeId: "lab-a", consecutiveFailures: 2 });
          const claimed = await recovery.claim(policy);
          assert.ok(claimed.runToken);
          process.env.VPS_NODE_ID = "lab-b";
          await recovery.setHealthy("cache");
          assert.equal((await State.findById(key)).runToken, claimed.runToken);
          process.env.VPS_NODE_ID = "lab-a";
          assert.equal(await recovery.setHealthy("cache"), null, "healthy observer cannot clear an active lease");
          assert.equal(await recovery.finishSuccess(policy, { ...claimed, runToken: crypto.randomUUID() }), null);
          await State.updateOne({ _id: key }, { $set: { leaseUntil: new Date(Date.now() - 1) } });
          assert.equal(await recovery.finishSuccess(policy, claimed), null);
          const second = await recovery.claim(policy);
          assert.notEqual(second.runToken, claimed.runToken);
          assert.equal(await recovery.finishFailure(policy, claimed, new Error("late")), null);
          assert.equal((await recovery.finishSuccess(policy, second)).state, "cooldown");
        }
      );
      await t.test(
        "a recovery lease claimed after an observation read still fences the observation write",
        async () => {
          process.env.VPS_NODE_ID = "lab-observation-race";
          const policy = recovery.POLICIES[0],
            key = recovery.stateId("cache");
          await State.create({
            _id: key,
            moduleId: "cache",
            reason: policy.reason,
            consecutiveFailures: 2,
            lastObservedAt: new Date(0),
            state: "observing"
          });
          const originalFind = State.findById;
          let claim;
          State.findById = function (...args) {
            return {
              lean: async () => {
                const snapshot = await originalFind.apply(this, args).lean();
                State.findById = originalFind;
                claim = await recovery.claim(policy);
                return snapshot;
              }
            };
          };
          try {
            assert.equal(await recovery.recordObservation(policy, policy.reason), null);
            const current = await originalFind.call(State, key).lean();
            assert.ok(claim.runToken);
            assert.equal(current.runToken, claim.runToken);
            assert.equal(current.state, "recovering");
            assert.equal(current.consecutiveFailures, 2);
          } finally {
            State.findById = originalFind;
          }
        }
      );
      await t.test(
        "event and delivery are one write; restart without registry, competing dispatchers and lost acknowledgment produce one job",
        async () => {
          const handler = async () => ({ done: true });
          queue.register("qit.receipt", handler);
          const snapshots = delivery.snapshots([
            { jobName: "qit.receipt", ruleId: "example", version: 1, target: "lab-a", rule: { version: 1 } }
          ]);
          assert.equal(delivery.snapshots([...snapshots, ...snapshots]).length, 1);
          const event = await Event.create({ name: "qit.restart", payload: {}, jobDeliveries: snapshots });
          queue.unregister("qit.receipt", handler);
          await Promise.all([delivery.dispatchOne(), delivery.dispatchOne()]);
          assert.equal(await Job.countDocuments({ name: "qit.receipt" }), 1);
          let stored = await Event.findById(event._id).lean();
          const firstId = stored.jobDeliveries[0].jobId;
          assert.equal(stored.jobDeliveries[0].status, "delivered", JSON.stringify(stored.jobDeliveries[0]));
          await Event.updateOne(
            { _id: event._id },
            {
              $set: {
                "jobDeliveries.0.status": "delivering",
                "jobDeliveries.0.leaseUntil": new Date(0),
                "jobDeliveries.0.nextAt": new Date(0)
              }
            }
          );
          await delivery.dispatchOne();
          stored = await Event.findById(event._id).lean();
          assert.equal(stored.jobDeliveries[0].jobId, firstId);
          assert.equal(await Job.countDocuments({ name: "qit.receipt" }), 1);
          assert.equal(stored.jobDeliveries[0].rule.version, 1);
        }
      );
      await t.test(
        "real queue heartbeat reports stopped despite installed handlers; designated web worker and stale sample agree",
        async t => {
          process.env.VPS_NODE_ID = "lab-a";
          process.env.APP_PROCESS_ROLE = "combined";
          await queue.init();
          await t.waitFor(() => assert.equal(queue.health().state, "up", "waiting for first queue heartbeat"), {
            interval: 20,
            timeout: 3000
          });
          await nodes.heartbeat();
          assert.equal((await nodes.queueHealth()).state, "up");
          queue.stop();
          assert.ok(queue.registered().length);
          await nodes.heartbeat();
          assert.equal((await nodes.queueHealth()).state, "stopped");
          process.env.APP_PROCESS_ROLE = "web";
          assert.equal((await nodes.queueHealth()).state, "stopped");
          assert.equal(nodes.fresh({ lastSeenAt: new Date(Date.now() - 30000) }), false);
          assert.equal(nodes.fresh({ lastSeenAt: new Date(), draining: true }), false);
        }
      );
      await t.test(
        "duplicate rule triggers share event and immutable version; uncertain external effect never runs again",
        async () => {
          process.env.APP_PROCESS_ROLE = "combined";
          const admin = await require("../../models/User").create({
            name: "Management test",
            email: "qit-mgmt@example.invalid",
            passwordHash: "unused",
            role: "admin"
          });
          await nodes.heartbeat();
          const node = await Node.findById(identity.instanceId).lean();
          const p = await Policy.create({
            _id: rules.policyId("fleet_release_drift", "lab-a"),
            ruleId: "fleet_release_drift",
            targetNode: "lab-a",
            enabled: true,
            actor: admin._id
          });
          const ids = await Promise.all([
            rules.emitWindow(p.toObject(), node, 1),
            rules.emitWindow(p.toObject(), node, 1)
          ]);
          assert.equal(ids[0], ids[1]);
          assert.equal(await Event.countDocuments({ _id: ids[0] }), 1);
          await p.updateOne({ $set: { version: 2 } });
          const frozen = await Event.findById(ids[0]).lean();
          assert.equal(frozen.jobDeliveries[0].rule.version, 1);
          const ctx = { id: new mongoose.Types.ObjectId().toString(), assertLease() {} };
          await Run.create({ _id: ctx.id, rule: frozen.jobDeliveries[0].rule, status: "running" });
          const outcome = await rules.execute({ rule: frozen.jobDeliveries[0].rule, eventId: ids[0] }, ctx);
          assert.equal(outcome.status, "unknown");
          const again = await rules.execute({ rule: frozen.jobDeliveries[0].rule, eventId: ids[0] }, ctx);
          assert.equal(again.status, "unknown");
          assert.equal(await Run.countDocuments({ _id: ctx.id }), 1);
          await assert.rejects(
            rules.execute({ rule: { ...frozen.jobDeliveries[0].rule, targetNode: "wrong" } }, ctx),
            /target_mismatch/
          );
        }
      );
      await t.test("dry run does not write receipts or policies; read-only accounts cannot change rules", async () => {
        const req = { user: { role: "admin" } };
        const before = [await Policy.countDocuments(), await Run.countDocuments()];
        const check = await rules.dryRun(req, { ruleId: "redis_unavailable", targetNode: "lab-a" });
        assert.equal(typeof check.ready, "boolean");
        assert.deepEqual([await Policy.countDocuments(), await Run.countDocuments()], before);
        await assert.rejects(rules.save({ user: { role: "user" } }, {}), e => e.statusCode === 403);
      });
      await t.test(
        "primary Fleet drift is diagnostic-only and carries expected/observed release evidence",
        async () => {
          const lb = require("../../services/loadBalancer"),
            original = lb.snapshot;
          try {
            lb.snapshot = async () => ({ controller: { primarySha: "b".repeat(40), reason: "release_sha_mismatch" } });
            const evidence = await rules.inspect(
              { ruleId: "fleet_release_drift", targetNode: "primary:fixture" },
              { _id: identity.instanceId, lastSeenAt: new Date(), sourceSha: process.env.RELEASE_SHA }
            );
            assert.equal(evidence.ready, true);
            assert.equal(evidence.evidence.expected, "b".repeat(40));
            assert.equal(evidence.evidence.observed, process.env.RELEASE_SHA);
            assert.equal(evidence.evidence.readiness, "release_sha_mismatch");
          } finally {
            lb.snapshot = original;
          }
        }
      );
      await t.test(
        "policy edits use audit transactions and CAS; disabling Redis restores the legacy owner",
        async () => {
          const user = await require("../../models/User").findOne({ role: "admin" }).lean();
          const input = {
            ruleId: "redis_unavailable",
            targetNode: "lab-a",
            revision: 0,
            intervalMinutes: 1440,
            enabled: true,
            paused: false
          };
          const first = await rules.save({ user }, input);
          assert.equal(await rules.ownsRedis(), true);
          await assert.rejects(rules.save({ user }, input), e => e.statusCode === 409);
          const paused = { ...input, revision: first.revision, paused: true };
          await assert.rejects(rules.save({ user }, paused), { statusCode: 409 });
          const scope = await rules.previewScope({ user }, paused);
          await rules.save({ user }, { ...paused, scopeReceipt: scope.receipt, reason: "Fixture pause" });
          assert.equal(await rules.ownsRedis(), false);
        }
      );
      await t.test("management isolates liveness transitions from heartbeat timestamps and run updates", async t => {
        const realtime = require("../../services/realtime");
        let watching = false;
        const events = [];
        t.mock.method(realtime, "managementWatching", () => watching);
        t.mock.method(realtime, "managementChanged", change => events.push(change));
        const reads = t.mock.method(Node, "find").mock;
        const runReads = t.mock.method(Run, "findOne").mock;
        await nodes.heartbeat();
        assert.equal(reads.callCount(), 0);
        assert.equal(runReads.callCount(), 0);
        const id = crypto.randomUUID();
        await Node.create({ _id: id, nodeId: "peer", lastSeenAt: new Date() });
        watching = true;
        await nodes.observeManagement(true);
        await Node.updateOne({ _id: id }, { lastSeenAt: new Date(Date.now() - 10000) });
        await nodes.heartbeat();
        await nodes.heartbeat();
        assert.deepEqual(events, [], "fresh heartbeats should keep the management feed silent");
        const nodeChange = { nodes: true, runs: false };
        for (const update of [
          { lastSeenAt: new Date(Date.now() - 21000) },
          { lastSeenAt: new Date() },
          { draining: true },
          { sourceSha: "c".repeat(40) }
        ]) {
          await Node.updateOne({ _id: id }, update);
          await nodes.heartbeat();
          await nodes.heartbeat();
          assert.deepEqual(events.splice(0), [nodeChange]);
        }
        const run = await Run.create({ _id: crypto.randomUUID(), status: "running" });
        await nodes.heartbeat();
        assert.deepEqual(events.splice(0), [{ nodes: false, runs: true }]);
        await Run.updateOne({ _id: run._id }, { status: "succeeded" });
        await Node.deleteOne({ _id: id });
        await nodes.heartbeat();
        await nodes.heartbeat();
        assert.deepEqual(events, [{ nodes: true, runs: true }]);
      });
    } finally {
      queue.stop();
      await queue.drain({ timeoutMs: 1000 });
      await delivery.stop();
      if (oldNode === undefined) delete process.env.VPS_NODE_ID;
      else process.env.VPS_NODE_ID = oldNode;
      if (oldRole === undefined) delete process.env.APP_PROCESS_ROLE;
      else process.env.APP_PROCESS_ROLE = oldRole;
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
