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
