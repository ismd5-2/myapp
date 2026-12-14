const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const audit = require("../../services/audit");
const engine = require("../../services/permissionEngine");
const flags = require("../../services/featureFlags");
const Audit = require("../../models/AuditLog");
const Role = require("../../models/PermissionRole");
const Flag = require("../../models/FeatureFlag");
const Current = require("../../models/SmtpHealth");
const Samples = require("../../models/SmtpHealthSample");
const smtp = require("../../services/smtpHealth");
const email = require("../../services/email");
const uri = process.env.MONGO_URI || "";
test(
  "NC1/NC15: real transaction rollback and persistent SMTP observations survive races and restart",
  {
    skip: uri !== "mongodb://127.0.0.1:27017/app_ci" && "requires disposable app_ci replica"
  },
  async t => {
    await mongoose.connect(uri.replace(/app_ci$/, "app_ci_nc_upgrade"));
    const settings = {
      host: "private-smtp.invalid",
      from: "sender@example.invalid",
      password: "private-smtp-password",
      port: 587
    };
    const req = {
      user: { _id: new mongoose.Types.ObjectId(), name: "Fixture", role: "admin" },
      get: () => "test",
      id: "nc-fixture"
    };
    try {
      await mongoose.connection.dropDatabase();
      await Promise.all([Audit.init(), Role.init(), Flag.init(), Current.init(), Samples.init()]);
      await require("../../models/User").create({
        ...req.user,
        username: "nc-operator",
        email: "operator@example.invalid",
        passwordHash: "unused"
      });
      await engine.init();
      await flags.init();
      const original = Audit.create;
      Audit.create = async () => {
        throw new Error("simulated_audit_fault");
      };
      try {
        await assert.rejects(
          audit.transaction(req, { action: "nc.role", resource: "permission" }, options =>
            engine.createRole({ key: "nc-review", name: "Review", grants: ["system.read"] }, req.user._id, options)
          ),
          { statusCode: 503 }
        );
        assert.equal(await Role.countDocuments(), 0);
        await assert.rejects(
          audit.transaction(req, { action: "nc.flag", resource: "feature" }, options =>
            flags.save({ key: "nc-feature", name: "Fixture", enabled: true }, req.user._id, options)
          ),
          { statusCode: 503 }
        );
        assert.equal(await Flag.countDocuments(), 0);
        let external = false;
        await assert.rejects(
          audit.operation(req, { action: "nc.external", resource: "migration" }, async () => {
            external = true;
          }),
          { statusCode: 503 }
        );
        assert.equal(external, false);
      } finally {
        Audit.create = original;
      }
      const role = await audit.transaction(
        req,
        item => ({ action: "nc.role", resource: "permission", after: item }),
        options =>
          engine.createRole({ key: "nc-review", name: "Review", grants: ["system.read"] }, req.user._id, options)
      );
      assert.equal(role.key, "nc-review");
      assert.equal(await Audit.countDocuments({ action: "nc.role" }), 1);
      await Flag.collection.insertOne({ key: "nc-legacy-flag", name: "Legacy", enabled: false, rollout: 100 });
      const change = { key: "nc-legacy-flag", name: "Reviewed", enabled: true, rollout: 20 };
      const [firstEdit, secondEdit] = await Promise.allSettled([
        flags.save(change, req.user._id, { expectedRevision: 0 }),
        flags.save({ ...change, rollout: 50 }, req.user._id, { expectedRevision: 0 })
      ]);
      const outcome = [firstEdit, secondEdit];
      const saved = outcome.find(result => result.status === "fulfilled").value;
      const stale = outcome.find(result => result.status === "rejected").reason;
      assert.equal(saved.revision, 1);
      assert.equal(stale.statusCode, 409);
      assert.equal(stale.i18nKey, "admin_roadmap.flag_conflict");
      assert.equal((await Flag.findOne({ key: change.key }).lean()).rollout, saved.rollout);
      await assert.rejects(flags.save(change, req.user._id, { expectedRevision: null }), { statusCode: 409 });
      const created = await flags.save({ ...change, key: "nc-reviewed-create" }, req.user._id, {
        expectedRevision: null
      });
      assert.equal(created.revision, 1);
      assert.equal((await flags.save(change, req.user._id)).revision, 2);
      await assert.rejects(flags.save(change, req.user._id, { expectedRevision: 1 }), { statusCode: 409 });
      await require("../../services/trash").init();
      await flags.save({ key: "nc-delete", name: "Delete fixture", enabled: true }, req.user._id);
      const User = require("../../models/User"),
        user = await User.create({
          name: "Assigned",
          username: "nc-assigned",
          email: "assigned@example.invalid",
          passwordHash: "unused",
          role: "user"
        });
      const originalCreate = Audit.create;
      Audit.create = async () => {
        throw Error("audit outage");
      };
      try {
        await assert.rejects(
          audit.transaction(req, { action: "nc.assign", resource: "permission" }, options =>
            engine.assignUser(user._id, [role.key], req.user._id, options)
          ),
          { statusCode: 503 }
        );
        assert.deepEqual((await User.findById(user._id).lean()).permissions.roles, []);
        await assert.rejects(
          audit.transaction(req, { action: "nc.delete_role", resource: "permission" }, options =>
            engine.removeRole(role.key, options)
          ),
          { statusCode: 503 }
        );
        assert.ok(await Role.exists({ key: role.key }));
        await assert.rejects(
          audit.transaction(req, { action: "nc.delete_flag", resource: "feature" }, options =>
            flags.remove("nc-delete", req, options)
          ),
          { statusCode: 503 }
        );
        assert.ok(await Flag.exists({ key: "nc-delete", _trash: { $exists: false } }));
      } finally {
        Audit.create = originalCreate;
      }

      t.mock.method(email, "smtpSettings", () => ({ ...settings }));
      let verifies = 0;
      t.mock.method(email, "verify", async () => {
        verifies++;
      });
      await Promise.all([smtp.probe({ force: true }), smtp.probe({ force: true })]);
      assert.equal(verifies, 1);
      assert.equal((await smtp.snapshot()).status, "up");
      assert.equal(await Samples.countDocuments({ source: "probe" }), 1);
      const beforeFailure = new Date(Date.now() - 1000);
      await smtp.report({ settings, startedAt: beforeFailure, error: { code: "EAUTH", message: settings.password } });
      assert.equal((await smtp.snapshot()).status, "down");
      smtp.stop();
      assert.equal((await smtp.snapshot()).reason, "authentication_failed");
      await smtp.report({ settings, startedAt: beforeFailure, source: "probe" });
      assert.equal((await smtp.snapshot()).status, "down", "older success cannot clear a newer failure");
      await smtp.probe({ force: true });
      assert.equal((await smtp.snapshot()).status, "up");
      await smtp.report({ settings, correlation: "mail-a", error: { code: "EENVELOPE" } });
      assert.equal((await smtp.snapshot()).status, "warning");
      await smtp.report({ settings, correlation: "mail-b" });
      assert.equal((await smtp.snapshot()).status, "warning", "unrelated mail cannot clear recipient failure");
      await smtp.report({ settings, correlation: "mail-a" });
      assert.equal((await smtp.snapshot()).status, "up");
      await smtp.report({ settings, correlation: "mail-c", error: { code: "EENVELOPE" } });
      await assert.rejects(smtp.acknowledge({ user: { role: "user" } }), { statusCode: 403 });
      const auditCreate = Audit.create;
      Audit.create = async () => {
        throw new Error("ack_audit_outage");
      };
      try {
        await assert.rejects(smtp.acknowledge(req), { statusCode: 503 });
        assert.equal((await smtp.snapshot()).status, "warning", "audit outage must retain the warning");
      } finally {
        Audit.create = auditCreate;
      }
      await smtp.acknowledge(req);
      assert.equal((await smtp.snapshot()).status, "up");
      assert.equal(await Samples.countDocuments({ source: "acknowledge" }), 1);
      await smtp.report({ settings, correlation: "mail-d", error: { code: "EENVELOPE" } });
      await smtp.report({ settings, error: { code: "EAUTH" } });
      await smtp.acknowledge(req);
      assert.equal((await smtp.snapshot()).status, "down", "acknowledgment cannot clear global failure");
      assert.equal((await smtp.snapshot()).reason, "authentication_failed");
      assert.equal((await Current.findById("smtp").lean()).deliveryWarning, "");
      const old = { ...settings };
      settings.password = "new-private-password";
      assert.equal((await smtp.snapshot()).status, "unchecked");
      await smtp.report({ settings: old, error: { code: "EAUTH" } });
      assert.equal((await smtp.snapshot()).status, "unchecked", "old configuration observations are ignored");
      const history = await smtp.history({ limit: 2 });
      assert.equal(history.items.length, 2);
      assert.ok(history.nextCursor);
      assert.doesNotMatch(JSON.stringify(history), /private-smtp|password|fingerprint/);
      assert.ok((await smtp.history({ cursor: history.nextCursor, limit: 2 })).items.length);
    } finally {
      t.mock.restoreAll();
      smtp.stop();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
