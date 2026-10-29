const { deviceFetch } = require("../helpers/core-client");
("use strict");
const test = require("node:test"),
  assert = require("node:assert/strict"),
  mongoose = require("mongoose");
const createApp = require("../../app"),
  User = require("../../models/User"),
  Script = require("../../models/AndroidAutomationScript"),
  Package = require("../../models/AndroidAutomationPackage"),
  auth = require("../../services/auth");
const isolated = process.env.MONGO_URI === "mongodb://127.0.0.1:27017/app_ci";
test(
  "S6 actual HTTP/Mongo: package versions, scoped sharing/revoke, disabled clones, CAS and pagination",
  { skip: !isolated && "requires disposable app_ci", timeout: 45000 },
  async () => {
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_s6_packages" });
    let server;
    try {
      await mongoose.connection.dropDatabase();
      await Promise.all([Package.init(), Script.init()]);
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false
      });
      const users = await User.create(
        ["owner", "recipient", "reader", "stranger"].map(name => ({
          name: "S6 " + name,
          username: "s6_" + name,
          email: name + "@example.invalid",
          passwordHash: "unused",
          role: "moderator",
          permissions: { admin: name === "reader" ? ["android.read"] : ["android.read", "android.write"] },
          settings: { loginAlerts: false }
        }))
      );
      const tokens = await Promise.all(
        users.map(async user => (await auth.createSession(user, { ip: "127.0.0.1", get: () => "s6" })).token)
      );
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port + "/api/admin/android-automation";
      const request = async (path, method = "GET", body, who = 0) => {
        const r = await deviceFetch(base + path, {
          method,
          headers: { authorization: "Bearer " + tokens[who], "content-type": "application/json" },
          ...(body === undefined ? {} : { body: JSON.stringify(body) })
        });
        return { ...(await r.json()), status: r.status };
      };
      const workflow = {
        formatVersion: 1,
        id: "s6_source",
        title: "Original",
        scopes: ["ui.read"],
        steps: [{ type: "sleep", ms: 0 }]
      };
      assert.equal((await request("/import", "POST", { workflow })).status, 201);
      const published = await request("/packages/library", "POST", { scriptId: workflow.id, scriptRevision: 1 });
      assert.equal(published.status, 201, JSON.stringify(published));
      let row = published.data;
      const path = "/packages/library/" + row.id;
      assert.equal((await request(path, "GET", undefined, 1)).status, 404);
      assert.equal(
        (await request("/packages/library", "POST", { scriptId: workflow.id, scriptRevision: 1 }, 2)).status,
        403
      );
      const csrf = await fetch(base + "/packages/library", {
        method: "POST",
        headers: { cookie: "auth_token=" + tokens[0], "content-type": "application/json" },
        body: JSON.stringify({ scriptId: workflow.id, scriptRevision: 1 })
      });
      assert.equal(csrf.status, 403);
      const shared = await request(path + "/shares", "PATCH", {
        expectedAccessRevision: row.accessRevision,
        recipientIds: [String(users[1]._id), String(users[2]._id)]
      });
      assert.equal(shared.status, 200);
      row = shared.data;
      assert.equal(
        (await request(path + "/shares", "PATCH", { expectedAccessRevision: 1, recipientIds: [] })).status,
        409
      );
      assert.equal(
        (await request(path + "/shares", "PATCH", { expectedAccessRevision: row.accessRevision, recipientIds: [] }, 1))
          .status,
        404
      );
      const reader = await request(path, "GET", undefined, 2);
      assert.equal(reader.status, 200);
      assert.equal(reader.data.sharedWith, undefined);
      assert.equal((await request(path + "/use", "POST", { revision: 1, targetId: "s6_copy" }, 2)).status, 403);
      assert.equal((await request(path + "/use", "POST", { revision: 1, targetId: "s6_copy" }, 1)).status, 201);
      const copy = await Script.findById("s6_copy").lean();
      assert.equal(copy.enabled, false);
      assert.equal(copy.revision, 1);
      assert.equal(String(copy.createdBy), String(users[1]._id));
      assert.equal((await request(path + "/use", "POST", { revision: 1, targetId: "s6_source" }, 1)).status, 409);
      assert.equal(
        (await request("/s6_source", "PUT", { workflow: { ...workflow, title: "Revised" }, expectedRevision: 1 }))
          .status,
        200
      );
      const revised = await request(path, "PUT", {
        scriptId: workflow.id,
        scriptRevision: 2,
        expectedRevision: row.revision,
        expectedAccessRevision: row.accessRevision
      });
      assert.equal(revised.status, 200);
      row = revised.data;
      assert.equal((await request(path + "?revision=1")).data.artifact.workflow.title, "Original");
      assert.equal((await request(path + "?revision=2", "GET", undefined, 1)).data.artifact.workflow.title, "Revised");
      assert.equal(
        (
          await request(path, "PUT", {
            scriptId: workflow.id,
            scriptRevision: 2,
            expectedRevision: 1,
            expectedAccessRevision: 1
          })
        ).status,
        409
      );
      const bundle = (await request("/s6_source/package?revision=1")).data;
      assert.equal(
        (await request("/packages/import", "POST", { package: bundle, targetId: "s6_bundle_copy" })).status,
        201
      );
      assert.equal(
        (
          await request("/packages/import", "POST", {
            package: { ...bundle, workflow: { ...bundle.workflow, title: "Tampered" } }
          })
        ).status,
        400
      );
      const revoked = await request(path + "/shares", "PATCH", {
        expectedAccessRevision: row.accessRevision,
        recipientIds: []
      });
      assert.equal(revoked.status, 200);
      row = revoked.data;
      assert.equal((await request(path, "GET", undefined, 1)).status, 404);
      assert.equal((await request(path + "/use", "POST", { revision: 1, targetId: "s6_revoked" }, 1)).status, 404);
      assert.equal((await request("/packages/library", "GET", undefined, 1)).data.items.length, 0);
      const original = await Package.findById(row.id).lean();
      await Package.insertMany(
        Array.from({ length: 24 }, (_, i) => ({
          title: "Paging " + i,
          createdBy: users[0]._id,
          sharedWith: [],
          versions: original.versions
        }))
      );
      let cursor = null;
      const ids = [];
      do {
        const page = await request("/packages/library" + (cursor ? "?cursor=" + cursor : ""));
        assert.equal(page.status, 200);
        assert(page.data.items.length <= 10);
        ids.push(...page.data.items.map(x => x.id));
        cursor = page.data.cursor;
      } while (cursor);
      assert.equal(ids.length, 25);
      assert.equal(new Set(ids).size, 25);
      assert.equal((await request(path, "DELETE", { expectedAccessRevision: 1 })).status, 409);
      assert.equal((await request(path, "DELETE", { expectedAccessRevision: row.accessRevision })).status, 200);
      assert.equal((await request(path)).status, 404);
    } finally {
      if (server) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
