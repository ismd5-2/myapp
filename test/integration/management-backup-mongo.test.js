const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const uri = process.env.QUANGIT_MANAGEMENT_BACKUP_URI;
test(
  "Q4: real code/database backup, same-window dedupe, verification and lost-ack reconciliation",
  { skip: !uri, timeout: 240000 },
  async () => {
    assert.equal(uri, "mongodb://127.0.0.1:27177/app_ci_qmanagement_backup");
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "qit-management-backup-"));
    process.env.BACKUP_ROOT = root;
    process.env.MONGO_URI = uri;
    process.env.APP_PROCESS_ROLE = "combined";
    await mongoose.connect(uri);
    await mongoose.connection.dropDatabase();
    const rules = require("../../services/automationRules"),
      nodes = require("../../services/managementNodes");
    const identity = require("../../services/runtimeIdentity"),
      Run = require("../../models/AutomationRun");
    const queue = require("../../services/jobQueue");
    try {
      await require("../../services/config").set("setup_completed", true, "boolean");
      const admin = await require("../../models/User").create({
        name: "Backup rule",
        email: "q-backup@example.invalid",
        role: "admin",
        passwordHash: "unused"
      });
      await nodes.heartbeat();
      const node = await require("../../models/ManagementNode").findById(identity.instanceId).lean();
      const p = await require("../../models/AutomationPolicy").create({
        _id: rules.policyId("backup_overdue", identity.nodeId()),
        ruleId: "backup_overdue",
        targetNode: identity.nodeId(),
        actor: admin._id,
        enabled: true,
        intervalMinutes: 1440
      });
      const eventId = await rules.emitWindow(p.toObject(), node, 10);
      const event = await require("../../models/CoreEvent").findById(eventId).lean();
      const payload = { rule: event.jobDeliveries[0].rule, eventId };
      rules.register();
      await require("../../services/eventDeliveries").dispatchOne();
      const stored = await require("../../models/CoreEvent").findById(eventId).lean();
      const id = stored.jobDeliveries[0].jobId;
      await queue.init();
      const deadline = Date.now() + 120000;
      while ((await require("../../models/CoreJob").findById(id)).status !== "completed") {
        if (Date.now() > deadline)
          throw new Error("Backup job did not finish: " + JSON.stringify(await Run.findById(id)));
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      queue.stop();
      const first = await Run.findById(id).lean();
      assert.equal(first.status, "succeeded", JSON.stringify(first));
      assert.ok(first.result.backupId);
      assert.equal(first.result.verification.success, true);
      const backup = require("../../services/backup");
      assert.equal((await backup.inspect(first.result.backupId)).restorable, true);
      await backup.create({ reason: payload.rule.operationKey, dedupeReason: true, pruneAfter: false });
      assert.equal((await backup.list()).length, 1);
      // Simulate process loss after the effect was committed, before acknowledgment.
      await Run.updateOne({ _id: id }, { $set: { status: "running", result: null } });
      const retry = await rules.execute(payload, { id, assertLease() {} });
      assert.equal(retry.status, "succeeded");
      assert.equal(retry.result.backupId, first.result.backupId);
      assert.equal((await backup.list()).length, 1);
    } finally {
      queue.stop();
      await queue.drain({ timeoutMs: 1000 });
      await require("../../services/eventDeliveries").stop();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      await fs.rm(root, { recursive: true, force: true });
    }
  }
);
