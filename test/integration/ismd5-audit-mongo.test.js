const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const { EJSON } = require("bson");
const createApp = require("../../app");
const services = require("../../services");
const User = require("../../models/User");
const AuthSession = require("../../models/AuthSession");
const AddonLock = require("../../models/AddonLock");
const Lock = require("../../models/OperationLock");
const { httpClient } = require("../helpers/core-client");
const uri = process.env.ISMD5_AUDIT_MONGO_URI || "";

test(
  "ISMD5 audit: actual HTTP ACL, credential changes, raw DB protection and writer locks",
  {
    skip: !uri && "requires disposable ISMD5_AUDIT_MONGO_URI",
    timeout: 90000
  },
  async t => {
    assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:37429\/ismd5_audit\?replicaSet=audit-rs&directConnection=true$/);
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
    const server = createApp().listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    const base = "http://127.0.0.1:" + server.address().port;
    const previous = globalThis.configs;
    const manager = require("../../services/addons/manager");
    try {
      await mongoose.connection.dropDatabase();
      globalThis.configs = {
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false,
        security_defense_enabled: false
      };
      await Promise.all([User.init(), AuthSession.init(), AddonLock.init(), Lock.init()]);
      const makeUser = (name, role, grants = []) =>
        User.create({
          name,
          username: name,
          email: name + "@example.invalid",
          passwordHash: "$fixture-not-used",
          role,
          permissions: { login: true, admin: grants },
          settings: { loginAlerts: false }
        });
      const admin = await makeUser("audit_admin", "admin");
      admin.settings.f2a = {
        active: true,
        secret: require("../../services/secretCrypto").encrypt(require("../../services/totp").generateSecret())
      };
      await admin.save();
      const delegate = await makeUser("audit_delegate", "user", ["users.write"]);
      const system = await makeUser("audit_system", "user", ["system.write"]);
      const dbUser = await makeUser("audit_db", "user", ["database.write"]);
      const target = await makeUser("audit_target", "user");
      const client = async user => {
        const session = await services.auth.createSession(user, {
          cookies: {},
          ip: "127.0.0.1",
          get: () => "audit-fixture"
        });
        return httpClient(base, session.token);
      };
      const delegateClient = await client(delegate);
      const systemClient = await client(system);
      const dbClient = await client(dbUser);
      for (const suffix of ["/password", "/PASSWORD"])
        assert.equal(
          (
            await delegateClient.request("/api/admin/users/" + admin._id + suffix, "POST", {
              password: "Audit-password-2026"
            })
          ).status,
          403
        );
      assert.equal(
        (await delegateClient.request("/api/admin/users/" + admin._id + "/2fa", "PATCH", { active: false })).status,
        403
      );
      assert.equal(
        (
          await systemClient.request("/api/admin/USERS/" + target._id + "/password", "POST", {
            password: "Audit-password-2026"
          })
        ).status,
        403
      );
      assert.equal(
        (
          await dbClient.request("/api/admin/core/database-explorer/document/update", "POST", {
            database: "ismd5_audit",
            collection: "users",
            id: EJSON.stringify(delegate._id),
            revision: "a".repeat(64),
            set: { role: "admin" }
          })
        ).status,
        403
      );
      assert.equal((await User.findById(admin._id)).settings.f2a.active, true);
      assert.equal((await User.findById(delegate._id)).role, "user");
      await require("../../services/adminDeviceTrust").revokeAll(delegate._id);
      const passwordUrl = "/api/admin/users/" + target._id + "/password";
      const stale = await delegateClient.request(passwordUrl, "POST", { password: "Audit-password-2026" });
      assert.equal(stale.status, 403);
      // Use a fresh enrolled fixture device. Revocation of the old one is permanent.
      const freshClient = await client(delegate);
      assert.equal((await freshClient.request(passwordUrl, "POST", { password: "Audit-password-2026" })).status, 200);
      assert.equal(
        await bcrypt.compare(
          "Audit-password-2026",
          (await User.findById(target._id).select("+passwordHash")).passwordHash
        ),
        true
      );

      const ownerGate = Promise.withResolvers();
      const events = [];
      const owner1 = manager.withDataLock("file-manager", String(delegate._id), async () => {
        events.push("owner1-start");
        await ownerGate.promise;
        events.push("owner1-end");
      });
      let lifecycle;
      // Observe early rejections while waiting for the other participant.
      owner1.catch(() => {});
      try {
        await t.waitFor(() => assert.equal(events[0], "owner1-start"), { interval: 10, timeout: 5000 });
        await manager.withDataLock("file-manager", String(target._id), async () => events.push("owner2"));
        assert.equal(await AddonLock.exists({ _id: "file-manager" }), null);
        lifecycle = manager.withLock("file-manager", async () => events.push("lifecycle"));
        lifecycle.catch(() => {});
        await t.waitFor(
          async () => assert.ok(await AddonLock.exists({ _id: "file-manager" }), "waiting for lifecycle lock"),
          { interval: 10, timeout: 5000 }
        );
        await assert.rejects(
          manager.withDataLock("file-manager", String(system._id), async () => {
            throw new Error("must not execute");
          }),
          { statusCode: 409 }
        );
      } finally {
        ownerGate.resolve();
        await Promise.all([owner1, lifecycle]);
      }
      assert.deepEqual(events, ["owner1-start", "owner2", "owner1-end", "lifecycle"]);
      assert.equal(await AddonLock.countDocuments(), 0);

      const writerGate = Promise.withResolvers();
      let writing = false;
      const writer = require("../../services/backgroundWrites").run(async () => {
        writing = true;
        await writerGate.promise;
      });
      writer.catch(() => {});
      try {
        await t.waitFor(() => assert.ok(writing, "waiting for background writer"), { interval: 10, timeout: 5000 });
        await require("../../services/operationLock").run("backup", async lease => {
          await assert.rejects(
            require("../../services/backgroundWrites").drain({ timeoutMs: 60, assertLease: lease.assert }),
            { statusCode: 409 }
          );
          let called = false;
          await assert.rejects(
            require("../../services/backgroundWrites").run(async () => {
              called = true;
            }),
            { statusCode: 409 }
          );
          assert.equal(called, false);
          writerGate.resolve();
          await writer;
          await require("../../services/backgroundWrites").drain({ timeoutMs: 1000, assertLease: lease.assert });
        });
      } finally {
        writerGate.resolve();
        await writer;
      }
      assert.equal(await Lock.countDocuments({ kind: "background-writer" }), 0);
    } finally {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      globalThis.configs = previous;
      services.cache.clear("users");
    }
  }
);
