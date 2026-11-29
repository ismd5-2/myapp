const test = require("node:test"),
  assert = require("node:assert/strict"),
  mongoose = require("mongoose");
const inspector = require("../../services/operationInspector"),
  dispatch = require("../../services/repairDispatch"),
  Audit = require("../../models/AuditLog"),
  Incident = require("../../models/Incident"),
  Task = require("../../models/SystemTask"),
  Run = require("../../models/RepairRun"),
  Attempt = require("../../models/IncidentAttempt"),
  Dispatch = require("../../models/RepairDispatch"),
  User = require("../../models/User");
test(
  "operation projections and remote repair admission preserve grants, identity, restart safety and secrets",
  { skip: process.env.MONGO_URI !== "mongodb://127.0.0.1:27017/app_ci" && "disposable replica required" },
  async () => {
    await mongoose.connect(process.env.MONGO_URI.replace(/app_ci$/, "app_ci_nc_inspector"));
    const priorSha = process.env.RELEASE_SHA;
    process.env.RELEASE_SHA = "e".repeat(40);
    const actor = new mongoose.Types.ObjectId(),
      req = { user: { _id: actor, role: "admin", name: "Fixture" }, get: () => "" };
    try {
      await mongoose.connection.dropDatabase();
      await Promise.all([Audit.init(), Incident.init(), Task.init(), Run.init(), Attempt.init(), Dispatch.init()]);
      await User.collection.insertOne({
        _id: actor,
        name: "Fixture",
        email: "fixture@example.com",
        role: "admin",
        status: "active",
        passwordHash: "not-used"
      });
      const incident = await Incident.create({
        title: "Fixture incident",
        fingerprint: "nc_fixture",
        host: "private-host",
        sample: { password: "must-not-return" }
      });
      const task = await Task.create({
        title: "Fixture task",
        kind: "repair",
        requestId: "nc-request-123",
        metadata: { incidentId: String(incident._id), apiToken: "must-not-return" }
      });
      const attempt = await Attempt.create({
        incident: incident._id,
        runbook: "cache",
        task: String(task._id),
        expiresAt: new Date(Date.now() + 60000)
      });
      await assert.rejects(inspector.detail({ user: { role: "user" } }, "incident", String(incident._id)), {
        statusCode: 403
      });
      await assert.rejects(inspector.search({ user: { role: "user" } }, { q: "Fixture" }), { statusCode: 403 });
      await assert.rejects(inspector.search(req, { q: "Fixture", type: "constructor" }), { statusCode: 404 });
      const result = await inspector.search(req, { q: "Fixture", type: "incident" });
      assert.equal(result.groups[0].items[0].id, String(incident._id));
      assert.doesNotMatch(JSON.stringify(result), /must-not-return/);
      const taskInfo = await inspector.detail(req, "task", String(task._id));
      assert.doesNotMatch(JSON.stringify(taskInfo), /apiToken|must-not-return/);
      assert.equal(taskInfo.links[0].id, String(incident._id));
      await Audit.create({
        action: "fixture.mutation",
        resource: "fixture",
        requestId: "nc-request-123",
        metadata: { token: "must-not-return" }
      });
      const requestSearch = await inspector.search(req, { q: "nc-request-123", type: "audit" });
      assert.equal(requestSearch.groups[0].items.length, 1);
      assert.equal((await inspector.related(req, "task", String(task._id), { type: "audit" })).items.length, 1);
      const scoped = { user: { _id: actor, role: "user", permissions: { admin: ["system.read"] } } };
      assert.equal((await inspector.detail(scoped, "task", String(task._id))).relatedTypes.includes("audit"), false);
      assert.equal(
        (await inspector.search(scoped, { q: "nc-request-123" })).groups.some(group => group.type === "audit"),
        false
      );
      await assert.rejects(inspector.detail(scoped, "audit", requestSearch.groups[0].items[0].id), { statusCode: 403 });
      assert.equal(
        (await inspector.related(req, "incident", String(incident._id), { type: "attempt" })).items[0].id,
        String(attempt._id)
      );
      const target = (await dispatch.targets(req)).items.find(x => x.local);
      await assert.rejects(
        dispatch.enqueue(req, {
          target: target.id,
          sourceSha: target.sourceSha,
          action: "execute",
          runId: String(new mongoose.Types.ObjectId())
        }),
        { statusCode: 400 }
      );
      await assert.rejects(
        dispatch.enqueue(req, {
          target: target.id,
          sourceSha: "a".repeat(40),
          action: "preview",
          tool: "cache_rebuild"
        }),
        { statusCode: 409 }
      );
      const create = Audit.create;
      Audit.create = async () => {
        throw Error("admission_fault");
      };
      try {
        await assert.rejects(
          dispatch.enqueue(req, { target: target.id, sourceSha: target.sourceSha, action: "catalog" }),
          { statusCode: 503 }
        );
      } finally {
        Audit.create = create;
      }
      assert.equal(await Dispatch.countDocuments(), 0);
      const command = await dispatch.enqueue(req, {
        target: target.id,
        sourceSha: target.sourceSha,
        action: "catalog"
      });
      const center = require("../../services/repairCenter"),
        catalog = center.catalog;
      let calls = 0;
      center.catalog = async () => {
        calls++;
        return { items: [], host: "fixture" };
      };
      try {
        await dispatch.tick();
        assert.equal((await dispatch.detail(req, command.id)).status, "completed");
        await dispatch.tick();
        assert.equal(calls, 1);
      } finally {
        center.catalog = catalog;
      }
      const expired = await Dispatch.create({
        target: target.id,
        actor,
        action: "catalog",
        sourceSha: target.sourceSha,
        status: "running",
        leaseUntil: new Date(0),
        expiresAt: new Date(Date.now() + 60000),
        purgeAt: new Date(Date.now() + 86400000)
      });
      await dispatch.tick();
      assert.equal((await Dispatch.findById(expired._id)).status, "unknown");
      const changed = await dispatch.enqueue(req, {
        target: target.id,
        sourceSha: target.sourceSha,
        action: "catalog"
      });
      process.env.RELEASE_SHA = "f".repeat(40);
      await dispatch.tick();
      assert.equal((await dispatch.detail(req, changed.id)).status, "failed");
    } finally {
      await dispatch.stop();
      if (priorSha === undefined) delete process.env.RELEASE_SHA;
      else process.env.RELEASE_SHA = priorSha;
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
