"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const bcrypt = require("bcrypt");
const mongoose = require("mongoose");
const root = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "admin-credential-policy-"));
process.env.BACKUP_ROOT = root;
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const createApp = require("../../app");
const services = require("../../services");
const User = require("../../models/User");
const Role = require("../../models/PermissionRole");
const Session = require("../../models/AuthSession");
const Audit = require("../../models/AuditLog");
const Key = require("../../models/ApiKey");
const { httpClient } = require("../helpers/core-client");

test(
  "Admin authorization and fresh credentials",
  {
    skip: process.env.MONGO_URI !== "mongodb://127.0.0.1:27017/app_ci" && "requires disposable app_ci replica",
    timeout: 90000
  },
  async t => {
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_admin_credential_policy" });
    await mongoose.connection.dropDatabase();
    // Index creation must finish before the first role and audit transaction.
    await Promise.all([Audit.init(), Role.init()]);
    globalThis.configs = Object.freeze({
      setup_completed: true,
      analytics_enabled: false,
      single_login_session: false
    });
    const server = createApp().listen(0, "127.0.0.1");
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      const password = "fixture-only-password";
      const passwordHash = await bcrypt.hash(password, 4);
      const fixture = async (username, grants, roles = [], role = "user") => {
        const user = await User.create({
          name: username,
          username,
          email: username + "@example.invalid",
          passwordHash,
          role,
          permissions: { admin: grants, roles },
          settings: { loginAlerts: false }
        });
        const { token, sessionId } = await services.auth.createSession(user, { ip: "127.0.0.1", get: () => "fixture" });
        const { request } = await httpClient(base, token);
        return { request, sessionId, id: String(user._id) };
      };
      await Role.create([
        { key: "operators", name: "Operators", grants: ["permissions.write", "users.write"] },
        { key: "restricted", name: "Restricted", grants: ["security.write"] },
        { key: "changed", name: "Changed", grants: ["users.read"] }
      ]);
      await services.permissionEngine.init();
      const manager = await fixture("manager", ["api.write", "backups.read", "addons.manage"], ["operators"]);
      const admin = await fixture("administrator", [], [], "admin");
      const target = await fixture("recipient", []);
      const roles = "/api/admin/core/permissions/roles";
      const users = "/api/admin/core/permissions/users/";
      const keys = "/api/admin/core/api-management";
      const backupId = "2030-01-01T00-00-00-000Z";
      const download = "/api/admin/backups/" + backupId + "/download";
      const role = { key: "delegated", name: "Delegated", grants: ["users.read"] };

      await t.test("role grants must be held directly or by inheritance and self changes are denied", async () => {
        const request = manager.request;
        assert.equal((await request(roles, "POST", { ...role, grants: ["security.write"] })).status, 403);
        assert.equal((await request(roles, "POST", { ...role, grants: ["mcp.write"] })).status, 403);
        assert.equal(await Role.countDocuments({ key: role.key }), 0);
        assert.equal((await request(roles, "POST", role)).status, 201);
        assert.equal((await request(roles + "/operators", "PATCH", { name: "Rename" })).status, 403);
        assert.equal((await request(roles + "/" + role.key, "PATCH", { grants: ["security.write"] })).status, 403);
        assert.equal((await request(roles + "/" + role.key, "PATCH", { grants: ["mcp.write"] })).status, 403);
        assert.deepEqual((await Role.findOne({ key: role.key }).lean()).grants, role.grants);
        assert.equal((await request(roles + "/" + role.key, "PATCH", { grants: ["users.write"] })).status, 200);
        assert.equal((await request(users + manager.id.toUpperCase(), "PATCH", { roles: [] })).status, 403);
        assert.equal((await admin.request(users + admin.id, "PATCH", { roles: [role.key] })).status, 403);
        assert.equal((await request(users + target.id, "PATCH", { roles: ["restricted"] })).status, 403);
        // A cached assignment candidate may have changed on a different worker.
        await Role.updateOne({ key: "changed" }, { $set: { grants: ["security.write"] } });
        assert.equal((await request(users + target.id, "PATCH", { roles: ["changed"] })).status, 403);
        assert.deepEqual((await User.findById(target.id).lean()).permissions.roles, []);
        assert.equal((await request(users + target.id, "PATCH", { roles: [role.key] })).status, 200);
        assert.deepEqual((await User.findById(target.id).lean()).permissions.roles, [role.key]);
      });

      const issued = await admin.request(keys, "POST", { name: "Personal" });
      assert.equal(issued.status, 201);
      const rotate = keys + "/" + issued.payload.data.id + "/rotate";
      await t.test("key issuance and rotation stay owner-only, including administrator keys", async () => {
        for (const [actor, owner] of [
          [manager, admin],
          [admin, manager]
        ]) {
          const result = await actor.request(keys, "POST", { user: owner.id });
          assert.equal(result.status, 403);
          assert.equal(result.payload.data?.key, undefined);
        }
        const result = await manager.request(rotate, "POST", {});
        assert.equal(result.status, 404);
        assert.equal(result.payload.data?.key, undefined);
        assert.equal(await Key.countDocuments(), 1);
      });

      await t.test(
        "a trusted device alone cannot authorize role, key or addon lifecycle changes or downloads",
        async () => {
          await Session.updateOne(
            { _id: admin.sessionId },
            { $set: { credentialVerifiedAt: null, reauthenticatedAt: null } }
          );
          assert.equal((await admin.request("/api/auth/admin-access/status")).payload.data.verified, true);
          assert.equal((await admin.request("/api/auth/reauth-status")).payload.data.recent, false);
          const routes = [
            ["POST", roles, role],
            ["PATCH", roles + "/delegated", role],
            ["PATCH", users + target.id, { roles: [] }],
            ["POST", keys],
            ["POST", rotate],
            ["POST", "/api/auth/api-keys"],
            ["POST", "/api/auth/api-keys/" + issued.payload.data.id + "/rotate"],
            ["GET", download],
            ...[
              "trust/approve",
              "install",
              "examples/fixture/install",
              "fixture/enabled",
              "fixture/rollback",
              "fixture/uninstall"
            ].map(path => ["POST", "/api/admin/addons/" + path])
          ];
          for (const [method, url, body] of routes) {
            const result = await admin.request(url, method, method === "GET" ? undefined : body || {});
            assert.equal(result.status, 403, url);
            assert.equal(result.payload.messageKey, "auth.reauthentication_required", url);
          }
          assert.equal(await Audit.countDocuments({ action: "backup.download" }), 0);
          assert.equal(
            (await admin.request("/api/auth/reauthenticate", "POST", { currentPassword: password })).status,
            200
          );
          assert.equal((await admin.request("/api/auth/reauth-status")).payload.data.recent, true);
          assert.equal((await admin.request(rotate, "POST", {})).status, 201);
        }
      );
      await t.test(
        "backup admission requires explicit access, durable audit, cleanup and a per-user limit even for admins",
        async () => {
          const dir = path.join(root, backupId);
          fs.mkdirSync(dir);
          fs.writeFileSync(
            path.join(dir, "backup.json"),
            JSON.stringify({ id: backupId, database: { collections: [] } })
          );
          const writer = await fixture("writer", ["backups.write"]);
          const downloader = await fixture("downloader", ["backups.read", "backups.download"]);
          for (const actor of [manager, writer]) assert.equal((await actor.request(download)).status, 403);
          const fault = t.mock.method(Audit, "create", async () => {
            throw new Error("fixture audit unavailable");
          });
          try {
            assert.equal((await downloader.request(download)).status, 503);
          } finally {
            fault.mock.restore();
          }
          assert.equal((await downloader.request(download)).status, 200);
          const entry = await Audit.findOne({ action: "backup.download", target: backupId }).lean();
          assert.equal(String(entry.actor), downloader.id);
          assert.equal(entry.metadata.outcome, "admitted");
          const remaining = 60000 - (Date.now() % 60000);
          if (remaining < 3000) await new Promise(resolve => setTimeout(resolve, remaining + 10));
          for (let i = 0; i < 3; i++) assert.equal((await admin.request(download)).status, 200);
          assert.equal((await admin.request(download)).status, 429);
          assert.equal(await Audit.countDocuments({ action: "backup.download", actor: admin.id }), 3);
          assert.equal(
            fs.readdirSync(root).some(name => name.includes(".download.")),
            false
          );
        }
      );
    } finally {
      services.apiManagement.stop();
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
