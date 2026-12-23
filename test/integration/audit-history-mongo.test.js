const { deviceFetch, socketClient } = require("../helpers/core-client");
const test = require("node:test"),
  assert = require("node:assert/strict");
const mongoose = require("mongoose");
const createApp = require("../../app"),
  User = require("../../models/User"),
  AuditLog = require("../../models/AuditLog");
const auth = require("../../services/auth"),
  audit = require("../../services/audit"),
  realtime = require("../../services/realtime");
const uri = process.env.MONGO_URI || "";
const isolated = /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/.test(uri);
test(
  "admin history stores redacted changes, filters/paginates and restricts HTTP/socket data",
  { skip: !isolated && "requires disposable app_ci MongoDB" },
  async () => {
    await mongoose.connect(uri.replace(/app_ci$/, "app_ci_audit_history"));
    const server = require("node:http").createServer(createApp());
    const clients = [];
    const temporaryRoot = await require("node:fs/promises").mkdtemp(
      require("node:path").join(require("node:os").tmpdir(), "audit-addon-")
    );
    process.env.ADDON_ROOT = temporaryRoot;
    try {
      await mongoose.connection.dropDatabase();
      await Promise.all([
        AuditLog.init(),
        ...["Config", "ConfigPlan", "ConfigChange"].map(name => require("../../models/" + name).init())
      ]);
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false
      });
      const tokens = [],
        people = [];
      for (const [index, role] of ["admin", "moderator", "user"].entries()) {
        const person = await User.create({
          name: role,
          username: "audit" + index,
          email: "audit" + index + "@example.invalid",
          passwordHash: "unused",
          role,
          settings: { loginAlerts: false }
        });
        people.push(person);
        tokens.push((await auth.createSession(person, { ip: "127.0.0.1", get: () => "test" })).token);
      }
      await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
      realtime.init(server);
      const base = "http://127.0.0.1:" + server.address().port;
      const request = async (path, token = tokens[0], method = "GET", body) => {
        const response = await deviceFetch(base + path, {
          method,
          headers: { ...(token ? { authorization: "Bearer " + token } : {}), "content-type": "application/json" },
          ...(body ? { body: JSON.stringify(body) } : {})
        });
        return { httpStatus: response.status, ...(await response.json()) };
      };
      assert.equal((await request("/api/admin/audit", null)).httpStatus, 401);
      for (const token of tokens.slice(1)) assert.equal((await request("/api/admin/audit", token)).httpStatus, 403);
      for (const token of [...tokens, undefined]) clients.push(await socketClient(base, token, realtime));
      const key = "audit_test_password";
      assert.equal(
        (await request("/api/admin/configs", tokens[0], "POST", { key, value: "secret-before", type: "string" })).code,
        201
      );
      const created = (await request("/api/admin/configs/" + key)).data;
      assert.equal(
        (
          await request("/api/admin/configs/" + key, tokens[0], "PUT", {
            value: "secret-after",
            revision: created.revision
          })
        ).code,
        200
      );
      const group = await AuditLog.findOne({ action: "config.group_apply", "metadata.keys": key })
        .sort({ _id: -1 })
        .lean();
      assert.ok(group.metadata.historyId);
      assert.doesNotMatch(JSON.stringify(group), /secret-before|secret-after/);
      // Retained historical single-key records still use the generic audit redactor.
      const update = await audit.record(
        { user: people[0] },
        {
          action: "config.update",
          resource: "config",
          target: key,
          before: { key, value: "secret-before" },
          after: { key, value: "secret-after" }
        }
      );
      assert.equal(update.before.value, audit.REDACTED);
      assert.equal(update.after.value, audit.REDACTED);
      assert.equal(update.changes.find(change => change.field === "value").before, audit.REDACTED);
      assert.doesNotMatch(JSON.stringify(update), /secret-before|secret-after/);
      assert.equal(
        (await request("/api/admin/users/" + people[2]._id, tokens[0], "PATCH", { role: "moderator" })).code,
        200
      );
      const role = await AuditLog.findOne({ action: "user.update" }).lean();
      assert.equal(role.before.role, "user");
      assert.equal(role.after.role, "moderator");
      const installed = await request("/api/admin/addons/examples/personal-notes/install", tokens[0], "POST", {});
      assert.equal(installed.code, 200);
      const installation = await AuditLog.findOne({ action: "addon.install", target: "personal-notes" }).lean();
      assert.equal(installation.before, null);
      assert.ok(installation.after.version);
      assert.equal(
        (await request("/api/admin/addons/personal-notes/access", tokens[0], "POST", { access: "moderator" })).code,
        200
      );
      const access = await AuditLog.findOne({ action: "addon.access" }).lean();
      assert.equal(access.after.access, "moderator");
      assert.equal(
        (
          await request("/api/admin/addons/personal-notes/uninstall", tokens[0], "POST", {
            confirmation: "personal-notes",
            deleteData: false
          })
        ).code,
        200
      );
      const uninstall = await AuditLog.findOne({ action: "addon.uninstall" }).lean();
      assert.equal(uninstall.after, null);
      assert.ok(uninstall.before.version);
      // Read-time sanitization also protects legacy key/value metadata.
      const legacy = await AuditLog.create({
        actor: people[0]._id,
        action: "legacy.update",
        resource: "config",
        metadata: { key: "smtp_password", value: "legacy-secret" },
        before: { key: "smtp_password", value: "legacy-before" },
        after: { key: "smtp_password", value: "legacy-after" },
        actorSnapshot: { username: "historical-operator", email: "historical@example.invalid" },
        ip: "203.0.113.17",
        changes: [
          { field: "smtp.password", before: "legacy-before", after: "legacy-after" },
          { field: "value", before: "legacy-before", after: "legacy-after" },
          { field: "enabled", before: false, after: true }
        ]
      });
      const detail = await request("/api/admin/audit/" + legacy._id);
      assert.equal(detail.data.metadata.value, audit.REDACTED);
      assert.equal(detail.data.actor.name, "admin");
      assert.doesNotMatch(JSON.stringify(detail.data), /legacy-before|legacy-after|legacy-secret/);
      assert.equal(detail.data.changes[1].before, audit.REDACTED);
      assert.equal(detail.data.changes[2].before, false);
      for (const q of ["historical-operator", "historical@example.invalid", "203.0.113.17"]) {
        const summary = await request("/api/admin/audit?view=summary&page=1&q=" + encodeURIComponent(q));
        assert.equal(summary.data.total, 1);
        const [row] = summary.data.items;
        assert.equal(row._id, String(legacy._id));
        for (const key of ["changes", "before", "after", "metadata", "ip"]) assert.equal(key in row, false);
      }
      assert.equal((await request("/api/admin/audit/" + legacy._id, tokens[1])).httpStatus, 403);
      const first = await request("/api/admin/audit?limit=1&resource=config");
      assert.equal(first.data.items.length, 1);
      assert.ok(first.data.nextCursor);
      const second = await request("/api/admin/audit?limit=1&resource=config&cursor=" + first.data.nextCursor);
      assert.notEqual(second.data.items[0]._id, first.data.items[0]._id);
      assert.equal((await request("/api/admin/audit?from=invalid")).httpStatus, 400);
      assert.equal((await request("/api/admin/audit?actor=invalid")).httpStatus, 400);
      assert.equal(
        (await request("/api/admin/audit?after=" + first.data.items[0]._id + "&cursor=" + first.data.items[0]._id))
          .httpStatus,
        400
      );
      const filtered = await request(
        "/api/admin/audit?action=config.update&target=" +
          key +
          "&actor=" +
          people[0]._id +
          "&from=2020-01-01&to=2099-01-01"
      );
      assert.equal(filtered.data.items.length, 1);
      assert.equal(filtered.data.items[0]._id, String(update._id));
      const current = (await request("/api/admin/configs/" + key)).data;
      assert.equal(
        (await request("/api/admin/configs/" + key, tokens[0], "DELETE", { revision: current.revision })).code,
        200
      );
      const deletion = await audit.record(
        { user: people[0] },
        {
          action: "config.delete",
          resource: "config",
          target: key,
          before: { key, value: "secret-after" },
          after: null
        }
      );
      assert.equal(deletion.after, null);
      assert.equal(deletion.before.value, audit.REDACTED);
      const retired = await User.create({
        name: "Former Admin",
        username: "retired-audit",
        email: "retired@example.invalid",
        passwordHash: "unused",
        role: "admin"
      });
      const retained = await audit.record({ user: retired }, { action: "history.identity", resource: "history" });
      await User.deleteOne({ _id: retired._id });
      const historical = await request("/api/admin/audit/" + retained._id);
      assert.equal(historical.data.actor, null);
      assert.equal(historical.data.actorSnapshot.name, "Former Admin");
      const newer = await request("/api/admin/audit?after=" + legacy._id);
      assert.ok(newer.data.items.some(item => item.action === "config.delete"));
      const deadline = Date.now() + 3000;
      while (!clients[0].events.some(([event]) => event === "admin:audit") && Date.now() < deadline)
        await new Promise(resolve => setTimeout(resolve, 20));
      assert.ok(clients[0].events.some(([event]) => event === "admin:audit"));
      for (const client of clients.slice(1))
        assert.equal(client.events.filter(([event]) => event === "admin:audit").length, 0);
      for (const [, payload] of clients[0].events.filter(([event]) => event === "admin:audit"))
        assert.deepEqual(Object.keys(payload), ["id"]);
    } finally {
      for (const client of clients) client.ws.close();
      realtime.close();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      await require("node:fs/promises").rm(temporaryRoot, { recursive: true, force: true });
    }
  }
);

test(
  "system log history pages preserve distinct events, filter by correlation and protect details",
  { skip: !isolated && "requires disposable app_ci MongoDB" },
  async () => {
    const SystemLog = require("../../models/SystemLog");
    await mongoose.connect(uri.replace(/app_ci$/, "app_ci_system_log_history"));
    const server = require("node:http").createServer(createApp());
    try {
      await mongoose.connection.dropDatabase();
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false
      });
      const session = async role => {
        const person = await User.create({
          name: role,
          username: "log_history_" + role,
          email: role + "@system-log-history.example.invalid",
          passwordHash: "unused",
          role,
          settings: { loginAlerts: false }
        });
        return (await auth.createSession(person, { ip: "127.0.0.1", get: () => "test" })).token;
      };
      const admin = await session("admin");
      const outsider = await session("user");
      await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
      const request = async (query, token = admin) => {
        const response = await deviceFetch(
          "http://127.0.0.1:" + server.address().port + "/api/admin/system/logs" + query,
          {
            headers: token ? { authorization: "Bearer " + token } : {}
          }
        );
        return { status: response.status, data: (await response.json()).data };
      };
      const traceId = "a".repeat(32);
      const [duplicateA, duplicateB] = await SystemLog.insertMany(
        Array.from({ length: 3101 }, () => ({
          time: new Date("2026-11-28T05:10:00Z"),
          level: "warn",
          message: "journal.fixture duplicates",
          path: "/example/journal",
          requestId: "request-fixture",
          statusCode: 422,
          details: { traceId, password: "legacy-only", level: "error", error: { stack: "trace details" } }
        }))
      );
      const page = await request("?page=62&limit=50&level=warn&status=4xx&traceId=" + traceId.toUpperCase());
      assert.equal(page.data.total, 3101);
      const final = await request("?page=63&limit=50&requestId=request-fixture&q=%2Fexample%2Fjournal");
      assert.deepEqual(
        final.data.items.map(entry => entry._id),
        [String(duplicateA._id)]
      );
      assert.ok(page.data.items.some(entry => entry._id === String(duplicateB._id)));
      assert.equal(page.data.items[0].error, undefined);
      const firstBatch = await request("?cursor=&limit=10&requestId=request-fixture");
      const secondBatch = await request("?limit=10&cursor=" + firstBatch.data.nextCursor);
      assert.equal(firstBatch.data.items.length, 10);
      assert.equal(secondBatch.data.items.length, 10);
      assert.ok(secondBatch.data.items.every(row => row._id < firstBatch.data.nextCursor));
      assert.equal((await request("?page=1&after=" + duplicateA._id)).status, 400);
      assert.equal((await request("?traceId=not-a-trace")).status, 400);
      const legacy = await request("?after=" + duplicateA._id + "&limit=1");
      assert.equal(legacy.data[0]._id, String(duplicateB._id));
      const health = await request("/health");
      assert.equal(health.status, 200);
      assert.equal(health.data.connected, true);
      assert.equal((await request("/health", null)).status, 401);
      assert.equal((await request("/health", outsider)).status, 403);
      assert.equal((await request("/invalid-id")).status, 400);
      assert.equal((await request("/" + new mongoose.Types.ObjectId())).status, 404);
      assert.equal((await request("?after=" + duplicateA._id + "&cursor=" + duplicateB._id)).status, 400);
      const detailPath = "/" + duplicateA._id;
      assert.equal((await request(detailPath, null)).status, 401);
      assert.equal((await request(detailPath, outsider)).status, 403);
      const detail = await request(detailPath);
      assert.equal(detail.data.level, "warn");
      assert.equal(detail.data.traceId, traceId);
      assert.equal(detail.data.error.stack, "trace details");
      assert.doesNotMatch(JSON.stringify(detail.data), /legacy-only/);
    } finally {
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);

test(
  "phase 2 verifies task evidence, groups releases, retains incident records and restricts audit alerts",
  { skip: !isolated && "requires disposable app_ci MongoDB" },
  async () => {
    const SystemLog = require("../../models/SystemLog");
    const Task = require("../../models/SystemTask");
    const Incident = require("../../models/Incident");
    const Evidence = require("../../models/IncidentEvidence");
    const AlertPolicy = require("../../models/JournalAlertPolicy");
    const Notification = require("../../models/Notification");
    const safePermissions = require("../../services/notification");
    const journalAlerts = require("../../services/journalAlerts");
    const retention = require("../../services/retention");
    await mongoose.connect(uri.replace(/app_ci$/, "app_ci_journal_phase2"), { autoIndex: false, autoCreate: false });
    const server = require("node:http").createServer(createApp());
    try {
      await mongoose.connection.dropDatabase();
      // Finish index creation before the fixture starts writing transactions.
      await Promise.all(
        [AuditLog, Task, SystemLog, Incident, Evidence, AlertPolicy, Notification, User].map(model =>
          model.createIndexes()
        )
      );
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false
      });
      const person = async (role, name = role, grants = []) =>
        User.create({
          name,
          username: "phase2_" + name,
          email: name + "@journal-phase2.example.invalid",
          permissions: { admin: grants },
          passwordHash: "unused",
          role,
          settings: { loginAlerts: false }
        });
      const admin = await person("admin");
      const outsider = await person("user");
      const session = actor => auth.createSession(actor, { ip: "127.0.0.1", get: () => "test" });
      const reader = await person("user", "reader", ["system.read"]);
      const tokens = [await session(admin), await session(outsider), await session(reader)];
      await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
      const request = async (path, { method = "GET", body, actor = 0 } = {}) => {
        const response = await deviceFetch("http://127.0.0.1:" + server.address().port + "/api/admin" + path, {
          method,
          headers: { authorization: "Bearer " + tokens[actor].token, "content-type": "application/json" },
          ...(body ? { body: JSON.stringify(body) } : {})
        });
        return { ...(await response.json()), httpStatus: response.status };
      };
      const ago = minutes => new Date(Date.now() - minutes * 60000);
      const beforeSha = "a".repeat(40);
      const afterSha = "b".repeat(40);
      const causeKey = "c".repeat(64);
      const otherCause = "d".repeat(64);
      const incidentGroupKey = "e".repeat(64);
      const [previous, current, effectB, errorElsewhere, legacy] = await SystemLog.create([
        {
          time: ago(40),
          level: "error",
          message: "Request error",
          causeKey,
          nodeId: "node-a",
          serviceRole: "web",
          releaseSha: beforeSha
        },
        {
          time: ago(14),
          level: "warn",
          message: "Request error",
          causeKey,
          nodeId: "node-a",
          serviceRole: "web",
          releaseSha: afterSha
        },
        {
          time: ago(13),
          level: "error",
          message: "Request error",
          causeKey,
          incidentGroupKey,
          nodeId: "node-b",
          serviceRole: "worker",
          releaseSha: afterSha
        },
        {
          time: ago(12),
          level: "error",
          message: "Other cause",
          causeKey: otherCause,
          nodeId: "node-a",
          serviceRole: "web",
          releaseSha: afterSha
        },
        { time: ago(11), level: "warn", message: "Old event" }
      ]);
      // Restrict fixture assertions to the historical window. Requests to the
      // journal can themselves add current log entries with no release SHA.
      const windowQuery = "&to=" + encodeURIComponent(ago(5).toISOString());
      const exact = await request("/system/logs?page=1&nodeId=node-b&serviceRole=worker&releaseSha=" + afterSha);
      assert.deepEqual(
        exact.data.items.map(row => row._id),
        [String(effectB._id)]
      );
      assert.deepEqual(
        (await request("/system/logs?page=1&releaseSha=unknown" + windowQuery)).data.items.map(row => row._id),
        [String(legacy._id)]
      );
      const groups = await request("/system/logs/groups?page=1" + windowQuery);
      assert.equal(groups.data.total, 2);
      assert.equal(groups.data.ungrouped, 1);
      assert.equal(groups.data.items.find(row => row.group === causeKey).incidentGroupKey, incidentGroupKey);
      const restricted = await request("/system/logs/groups?page=1" + windowQuery, { actor: 2 });
      assert.equal(restricted.httpStatus, 200);
      assert.equal(restricted.data.total, groups.data.total);
      assert.ok(restricted.data.items.every(row => !Object.hasOwn(row, "incidentGroupKey")));
      assert.equal(groups.data.items.find(row => row.group === causeKey).nodeCount, 2);
      assert.equal(groups.data.items.find(row => row.group === causeKey).count, 3);
      assert.equal(
        (await request("/system/logs/groups?page=1&releaseSha=" + afterSha)).data.items.find(
          row => row.group === causeKey
        ).count,
        2
      );
      const body = {
        before: { releaseSha: beforeSha, from: ago(50), to: ago(20) },
        after: { releaseSha: afterSha, from: ago(20), to: ago(5) }
      };
      const compared = await request("/system/logs/compare", { method: "POST", body });
      assert.equal(compared.httpStatus, 200);
      const readOnly = await request("/system/logs/compare", { method: "POST", body, actor: 2 });
      assert.equal(readOnly.httpStatus, 200);
      assert.deepEqual(readOnly.data.items, compared.data.items);
      assert.equal(compared.data.items.find(row => row.group === causeKey).delta, 1);
      assert.equal(compared.data.items.find(row => row.group === otherCause).beforeCount, 0);
      assert.equal((await request("/system/logs/compare", { method: "POST", body, actor: 1 })).httpStatus, 403);

      const confirm = await AuditLog.create({
        actor: admin._id,
        action: "system.deploy_confirmed",
        resource: "system",
        target: afterSha,
        metadata: { baselineSha: beforeSha }
      });
      await AuditLog.create({
        actor: admin._id,
        action: "system.deploy_requested",
        resource: "system",
        target: afterSha,
        metadata: { admissionId: String(confirm._id), correlationId: "e".repeat(24), jobId: "101", started: true }
      });
      const deploy = await Task.create({
        kind: "update.deploy.manual",
        title: "Deploy",
        category: "update",
        resourceId: "101",
        correlationId: "e".repeat(24),
        sourceNamespace: "updates",
        sourceId: "deploy:101:1",
        status: "success",
        metadata: { dispatchSource: "admin", runId: 101, sha: afterSha }
      });
      assert.equal((await request("/audit/" + confirm._id)).data.operation.status, "unverified");
      await Task.updateOne({ _id: deploy._id }, { $set: { "metadata.observedSha": afterSha } });
      assert.equal((await request("/audit/" + confirm._id)).data.operation.taskId, String(deploy._id));
      assert.equal((await request("/audit/" + confirm._id)).data.operation.status, "success");
      const rollback = require("../../services/tasks/adapters/updates").rollbackObservation({
        id: "abc-a1b2c3d4",
        action: "rollback",
        status: "success",
        target: beforeSha,
        runtimeSha: afterSha,
        startedAt: ago(3).toISOString()
      });
      assert.equal(rollback.status, "blocked");
      assert.equal(rollback.nativeStatus, "success_unverified");

      const incident = await Incident.create({
        title: "Journal incident",
        fingerprint: "evidence-test",
        severity: "error"
      });
      const evidenceService = require("../../services/incidentEvidence");
      const values = {
        recordType: "system",
        recordId: String(previous._id),
        note: "fixture",
        reason: "keep for review",
        revision: 0,
        holdUntil: new Date(Date.now() + 86400000).toISOString()
      };
      assert.equal((await request("/core/incidents/" + incident._id + "/evidence", { actor: 1 })).httpStatus, 403);
      // The real transaction is called directly so this fixture does not bypass the route's recent-auth guard.
      const held = await evidenceService.save({ user: admin }, String(incident._id), values);
      assert.equal(held.revision, 1);
      await assert.rejects(
        evidenceService.save({ user: admin }, String(incident._id), values),
        error => error.statusCode === 409
      );
      const scoped = await request("/core/incidents/" + incident._id + "/evidence?page=1");
      assert.equal(scoped.data.items[0].available, true);
      const cutoff = ago(30);
      const preview = await retention.estimate("systemLogs", cutoff);
      assert.equal(preview.heldCount, 1);
      const retentionExecution = require("../../services/retentionExecution");
      const group = retention.DEFINITIONS.systemLogs;
      assert.equal((await retentionExecution.clean(group, cutoff, () => {})).deleted, 0);
      const released = await evidenceService.save({ user: admin }, String(incident._id), {
        ...values,
        revision: 1,
        holdUntil: null
      });
      assert.equal(released.holdUntil, null);
      assert.equal((await retentionExecution.clean(group, cutoff, () => {})).deleted, 1);
      assert.ok(await SystemLog.exists({ _id: current._id }));
      assert.ok(await SystemLog.exists({ _id: errorElsewhere._id }));

      const configAudit = await AuditLog.create({
        actor: admin._id,
        action: "config.group_apply",
        resource: "config",
        target: "operation-xyz",
        metadata: { keys: ["site_name", "announcement"] }
      });
      const resourceResult = await request("/audit?page=1&journalResource=config&journalTarget=site_name");
      assert.equal(resourceResult.data.items[0]._id, String(configAudit._id));

      const rules = await journalAlerts.save(
        { user: admin },
        {
          revision: 0,
          enabled: true,
          events: ["credential_change"],
          recipients: [String(admin._id), String(outsider._id)]
        }
      );
      assert.equal(rules.revision, 1);
      const tested = await journalAlerts.test({ user: admin }, { event: "credential_change" });
      assert.equal(tested.sent, 1);
      const normal = { action: "credential.update", _id: new mongoose.Types.ObjectId(), createdAt: new Date() };
      journalAlerts.afterAudit(normal);
      journalAlerts.afterAudit(normal);
      const deadline = Date.now() + 5000;
      while (
        !(await Notification.exists({ dedupeKey: "journal:" + normal._id + ":credential_change" })) &&
        Date.now() < deadline
      )
        await new Promise(resolve => setTimeout(resolve, 25));
      assert.equal(await Notification.countDocuments({ dedupeKey: "journal:" + normal._id + ":credential_change" }), 1);
      assert.equal(
        (await safePermissions.list(admin._id, "vi", {}, { ...admin.toObject(), role: "user" })).filter(item =>
          item.data?.url?.includes("auditId=")
        ).length,
        0
      );
    } finally {
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
