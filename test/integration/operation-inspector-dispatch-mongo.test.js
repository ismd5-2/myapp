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

test(
  "Change timeline keeps machine evidence separate across two deployments and survives a missing source",
  {
    skip: process.env.MONGO_URI !== "mongodb://127.0.0.1:27017/app_ci" && "disposable replica required"
  },
  async t => {
    const timeline = require("../../services/changeTimeline");
    const updates = require("../../services/systemUpdates");
    const Log = require("../../models/SystemLog");
    const Sample = require("../../models/ClusterCapacitySample");
    const Journey = require("../../models/JourneyState");
    const Flag = require("../../models/FeatureFlag");
    const now = Date.now(),
      before = ms => new Date(now - ms);
    const a = "a".repeat(40),
      b = "b".repeat(40),
      generation = "c".repeat(64);
    const admin = { user: { role: "admin" } },
      scoped = { user: { role: "user", permissions: { admin: ["system.read"] } } };
    const reqId = "req-716";
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_nc_change_timeline" });
    const db = mongoose.connection.db;
    try {
      await db.dropDatabase();
      t.mock.method(updates, "readProduction", async () => ({ generation, repositoryId: 1, runs: [] }));
      const history = [
        { key: "1-1", sha: a, started: now - 300000, end: now - 240000, success: true },
        { key: "2-1", sha: b, started: now - 100000, end: now - 60000, success: true }
      ];
      await db.collection("taskcentersettings").insertMany([
        { _id: "release:" + generation, history },
        { _id: "release:" + "f".repeat(64), history: [{ ...history[0], sha: "d".repeat(40) }] }
      ]);
      await Log.create([
        {
          time: before(42000),
          level: "error",
          message: "private-error",
          nodeId: "east",
          nodeLabel: "east-app",
          releaseSha: a,
          requestId: reqId,
          statusCode: 503,
          details: { token: "secret-data" }
        },
        {
          time: before(41000),
          level: "error",
          message: "private-error",
          nodeId: "west",
          releaseSha: b,
          requestId: "other"
        },
        { time: before(30000), level: "warn", message: "private-error", nodeId: "east", requestId: "no-sha" },
        { time: before(3600001), level: "error", message: "outside", nodeId: "east", requestId: reqId }
      ]);
      await Incident.create({
        title: "private-error",
        fingerprint: "q04",
        lastSeenAt: before(41500),
        host: "east",
        releaseSha: a,
        episode: 2,
        sample: {
          nodeId: "east",
          nodeLabel: "east-app",
          releaseSha: a,
          requestId: reqId,
          token: "secret-data",
          statusCode: 503
        }
      });
      await Audit.create({
        action: "config.update",
        resource: "config",
        target: "secret-data",
        requestId: reqId,
        metadata: { token: "secret-data" },
        changes: [
          { field: "enabled", before: false, after: true },
          { field: "secret-data", before: "private-marker", after: "secret-data" }
        ]
      });
      await Sample.create({
        measuredAt: before(42500),
        instanceId: "one",
        bucket: before(300000),
        summary: {
          nodeId: "east",
          label: "east-app",
          release: { releaseSha: a },
          capacity: { process: { cpuPct: 14.2, rssMb: 125 } }
        }
      });
      await db.collection("admin_operation_history").insertOne({
        stream: 8,
        resolution: "5m",
        at: before(44000),
        expiresAt: new Date(now + 100000),
        identity: "one:boot",
        values: { availableBytes: 1024 }
      });
      await Journey.create({
        _id: "read",
        history: [{ nodeId: "east", finished: before(40000), releaseSha: a, failed: "page", extra: "secret-data" }]
      });
      const source = (data, key) => data.events.filter(row => row.source === key);
      const first = await timeline.snapshot(admin);
      assert.equal(first.enabled, true);
      assert.deepEqual(
        source(first, "deployments").map(r => r.targetSha),
        [b, a]
      );
      assert.ok(first.events.every((r, i, list) => !i || list[i - 1].at >= r.at));
      assert.equal(source(first, "logs").find(r => r.requestId === "no-sha").sha, null);
      assert.equal(source(first, "logs").find(r => r.host === "west").sha, b);
      assert.doesNotMatch(JSON.stringify(first), /private-|secret-data|token|details/);
      const focused = await timeline.snapshot(admin, { host: "east", requestId: reqId });
      assert.deepEqual(
        source(focused, "logs").map(r => [r.host, r.sha, r.http]),
        [["east", a, 503]]
      );
      assert.deepEqual(
        source(focused, "incidents").map(r => [r.host, r.episode, r.sha]),
        [["east", 2, a]]
      );
      assert.equal(source(focused, "capacity")[0].rss, 125);
      assert.equal(source(focused, "disk")[0].free, 1024);
      assert.equal(source(focused, "journey")[0].step, "page");
      assert.deepEqual(source(focused, "config")[0].toggles, [{ field: "enabled", before: false, after: true }]);
      assert.equal(source(focused, "deployments").length, 2);
      assert.equal((await timeline.snapshot(scoped)).enabled, false);
      const flag = await Flag.create({ key: "change_timeline", name: "Timeline", enabled: true, rollout: 100 });
      const restricted = await timeline.snapshot(scoped);
      assert.deepEqual(
        restricted.sources.map(s => s.source),
        ["logs"]
      );
      assert.doesNotMatch(JSON.stringify(restricted), /deployments|changes\.|private-error|episode|toggle/);
      await assert.rejects(timeline.snapshot({ user: { role: "user", permissions: { admin: ["updates.read"] } } }), {
        statusCode: 403
      });
      const logSpy = t.mock.method(Log, "find");
      await Flag.updateOne({ _id: flag._id }, { $set: { rollout: 0 } });
      assert.equal((await timeline.snapshot(admin)).enabled, false);
      assert.equal(logSpy.mock.callCount(), 0);
      logSpy.mock.restore();
      await Flag.updateOne({ _id: flag._id }, { $set: { rollout: 100 } });
      const fail = t.mock.method(Sample, "find", () => {
        throw Error("private-failure");
      });
      const missing = await timeline.snapshot(admin, { host: "east", requestId: reqId });
      assert.equal(missing.sources.find(s => s.source === "capacity").status, "unavailable");
      assert.equal(source(missing, "logs")[0].sha, a);
      assert.doesNotMatch(JSON.stringify(missing), /private-failure|rootCause/);
      fail.mock.restore();
      const logFailure = t.mock.method(Log, "find", () => {
        throw Error("internal");
      });
      const onlyContext = await timeline.snapshot(admin, { host: "east", requestId: "no-sha" });
      assert.equal(onlyContext.sources.find(s => s.source === "logs").status, "unavailable");
      assert.equal(source(onlyContext, "incidents").length, 0);
      assert.ok(source(onlyContext, "deployments").every(s => !Object.hasOwn(s, "sha")));
      logFailure.mock.restore();
      const empty = await timeline.snapshot(admin, { minutes: "15", to: String(now - 7200000) });
      assert.equal(empty.events.length, 0);
      assert.ok(empty.sources.every(s => s.status === "empty"));
      await Flag.updateOne({ _id: flag._id }, { $set: { enabled: false } });
      assert.deepEqual(await timeline.snapshot(admin), { enabled: false, events: [], sources: [] });
      assert.equal(await Log.countDocuments(), 4);
      assert.equal(await Audit.countDocuments(), 1);
      assert.equal(await Sample.countDocuments(), 1);
      assert.equal(await Journey.countDocuments(), 1);
    } finally {
      await db.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
