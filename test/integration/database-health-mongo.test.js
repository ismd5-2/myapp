const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const createApp = require("../../app");
const User = require("../../models/User");
const Sample = require("../../models/DatabaseHealthSample");
const health = require("../../services/databaseHealth");
const services = require("../../services");
const { httpClient, socketClient, until } = require("../helpers/core-client");

test(
  "database health measures MongoDB, retains hourly history and protects API/socket/repair",
  {
    timeout: 90000,
    skip:
      !/^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/.test(process.env.MONGO_URI || "") &&
      "requires disposable app_ci MongoDB"
  },
  async () => {
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_database_health" });
    await mongoose.connection.dropDatabase();
    globalThis.configs = Object.freeze({
      setup_completed: true,
      analytics_enabled: false,
      single_login_session: false
    });
    const server = createApp().listen(0, "127.0.0.1");
    services.realtime.init(server);
    const sockets = [];
    const originalCommand = mongoose.connection.db.command.bind(mongoose.connection.db);
    let testError = null;
    try {
      await new Promise(resolve => server.once("listening", resolve));
      await Sample.init();
      const fixture = mongoose.connection.db.collection("health_fixture");
      await fixture.insertMany([{ text: "private-document-value" }, { text: "another" }]);
      await fixture.createIndex({ text: 1 }, { name: "custom_text_index" });
      const baselineAt = new Date(Date.now() - 25 * 3600000);
      await Sample.create({
        bucket: baselineAt,
        measuredAt: baselineAt,
        expiresAt: new Date(Date.now() + 86400000),
        totals: { documents: 1, dataBytes: 1, storageBytes: 1, indexBytes: 1 }
      });
      const users = await User.create(
        ["reader", "outsider"].map(name => ({
          name,
          username: "database_" + name,
          email: name + "@example.invalid",
          passwordHash: "unused",
          permissions: { admin: name === "reader" ? ["database.read"] : [] },
          settings: { loginAlerts: false }
        }))
      );
      const base = "http://127.0.0.1:" + server.address().port;
      const clients = [];
      for (const user of users) {
        const session = await services.auth.createSession(user, { ip: "127.0.0.1", get: () => "Health test" });
        const client = await httpClient(base, session.token);
        client.live = await socketClient(base, session.token, services.realtime);
        client.scoped = await socketClient(base, session.token, services.realtime, { scopedAdminFeeds: true });
        sockets.push(client.live, client.scoped);
        clients.push(client);
      }
      const [reader, outsider] = clients;
      assert.equal((await outsider.request("/api/admin/core/database-health")).status, 403);
      assert.equal((await reader.request("/api/admin/core/repair/missing_indexes/run", "POST", {})).status, 403);
      const response = await reader.request("/api/admin/core/database-health");
      assert.equal(response.status, 200);
      const state = response.payload.data;
      assert.equal(state.connection.connected, true);
      assert.equal(state.operations.available, true);
      const collection = state.collections.find(c => c.name === "health_fixture");
      assert.equal(collection.documents, 2);
      assert.ok(collection.storageBytes > 0);
      assert.ok(collection.indexes.some(i => i.name === "custom_text_index" && i.bytes > 0));
      assert.ok(state.growth && state.growth.documents > 0);
      assert.ok(state.history.length >= 2);
      assert.doesNotMatch(JSON.stringify(state), /private-document-value/);
      await until(() => reader.live.events.some(([event]) => event === "core:database-health"));
      assert.equal(
        outsider.live.events.some(([event]) => event === "core:database-health"),
        false
      );
      // A marker sent on the same ordered transport proves which broadcasts arrived.
      async function select(live, feed, revision) {
        const processed = new Promise(resolve => live.socket.once("admin:feed", resolve));
        live.send("admin:feed", { feed, revision });
        await processed;
      }
      async function expectScoped(live, marker, expected) {
        services.realtime.emitLocalPermission("database.read", "core:database-health", { marker });
        live.socket.emit("test:barrier", marker);
        await until(() => live.events.some(([name, value]) => name === "test:barrier" && value === marker));
        assert.equal(
          live.events.some(([name, value]) => name === "core:database-health" && value.marker === marker),
          expected
        );
      }
      await expectScoped(reader.scoped, "off-screen", false);
      await select(reader.scoped, "database", 1);
      await select(outsider.scoped, "database", 1);
      await expectScoped(reader.scoped, "active", true);
      await expectScoped(outsider.scoped, "denied", false);
      await select(reader.scoped, null, 3);
      await select(reader.scoped, "database", 2);
      await expectScoped(reader.scoped, "stale", false);
      const before = await Sample.countDocuments();
      services.cache.clear("databaseHealth");
      await health.inspect({ force: true });
      assert.equal(await Sample.countDocuments(), before, "same hour creates no duplicate history row");
      mongoose.connection.db.command = async (value, options) => {
        if (value.serverStatus) throw Object.assign(new Error("sensitive-host-value"), { code: 13 });
        return originalCommand(value, options);
      };
      services.cache.clear("databaseHealth");
      const limited = await health.inspect({ force: true });
      assert.equal(limited.connection.connected, true);
      assert.equal(limited.operations.reason, "permission_denied");
      assert.ok(limited.totals);
      assert.doesNotMatch(JSON.stringify(limited), /sensitive-host-value/);
    } catch (error) {
      testError = error;
      throw error;
    } finally {
      if (mongoose.connection.db) mongoose.connection.db.command = originalCommand;
      sockets.forEach(live => live.ws.close());
      services.realtime.close();
      try {
        await new Promise(resolve => {
          server.close(resolve);
          server.closeAllConnections();
        });
        if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
        else if (!testError) throw new Error("database_health_fixture_disconnected");
      } catch (error) {
        if (!testError) throw error;
        console.warn("Database Health fixture cleanup:", error.message);
      } finally {
        await mongoose.disconnect();
      }
    }
  }
);
