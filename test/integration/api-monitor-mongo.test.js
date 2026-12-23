const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const mongoose = require("mongoose");
const Config = require("../../models/Config");
const Event = require("../../models/ApiMonitorEvent");
const monitor = require("../../services/apiMonitor");

const uri = process.env.API_MONITOR_TEST_MONGO_URI;
const isolated = uri === "mongodb://127.0.0.1:27017/app_ci_api_monitor_20261031";
test(
  "API monitor Mongo: opt-in retention, route switch 503, enabled retry, protected route",
  {
    timeout: 45000,
    skip: !isolated && "requires isolated app_ci_api_monitor_20261031 MongoDB"
  },
  async t => {
    let server;
    // Preserve the real Mongo writes and await the promises started on response finish.
    const writes = t.mock.method(Event, "create").mock;
    let sequence = 0;
    const fixture = "api-monitor-fixture-" + require("node:crypto").randomUUID();
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
    try {
      assert.equal(mongoose.connection.db.databaseName, "app_ci_api_monitor_20261031");
      await Promise.all([Config.init(), Event.init()]);
      require("../../app")();
      assert.equal((await monitor.settings()).record, false);
      const route = monitor.routes().find(x => x.id === "GET /api/shop/products");
      assert.ok(route);
      await assert.rejects(() => monitor.toggle("GET /api/admin/core/api-monitor/overview", false), {
        statusCode: 403
      });

      const app = express();
      app.use(
        (req, res, next) => {
          req.id = fixture + "-" + ++sequence;
          req.user = { _id: "507f1f77bcf86cd799439011", name: "Fixture" };
          res.apiError = (code, message) => res.status(code).json({ status: false, code, message, data: null });
          next();
        },
        monitor.middleware,
        monitor.gate
      );
      app.get("/api/shop/products", (_req, res) =>
        res.json({
          status: true,
          code: 200,
          message: "OK",
          data: { items: [{ password: "private", id: "safe" }] }
        })
      );
      server = app.listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const url = "http://127.0.0.1:" + server.address().port + "/api/shop/products";

      assert.equal((await fetch(url)).status, 200);
      assert.equal(writes.callCount(), 0);
      assert.equal(await Event.countDocuments({ requestId: { $regex: "^" + fixture } }), 0);

      await monitor.toggle(route.id, false);
      assert.equal((await fetch(url)).status, 503, "disabled endpoint should reject requests");
      await monitor.toggle(route.id, true);
      assert.equal((await fetch(url)).status, 200, "reenabling endpoint should restore 200");

      assert.equal(writes.callCount(), 0);
      await monitor.updateSettings({ record: true });
      assert.equal((await fetch(url)).status, 200);
      assert.equal(writes.callCount(), 1);
      await writes.calls[0].result;
      const record = await Event.findOne({ requestId: fixture + "-" + sequence }).lean();
      assert.ok(record);
      assert.equal(record.requestId, fixture + "-" + sequence);
      assert.equal(record.response.data.items[0].password, "private");
      assert.ok(record.durationMs >= 0);
      assert.equal((await monitor.history({ limit: "10" })).recording, true);
      const indexes = await Event.collection.listIndexes().toArray();
      assert.ok(indexes.some(i => i.expireAfterSeconds === 7 * 86400));

      await monitor.updateSettings({ record: false });
      const before = await Event.countDocuments({ requestId: { $regex: "^" + fixture } });
      assert.equal((await fetch(url)).status, 200);
      assert.equal(writes.callCount(), 1);
      assert.equal(await Event.countDocuments({ requestId: { $regex: "^" + fixture } }), before);
      assert.ok((await monitor.history()).items.length > 0, "retained history remains readable while recording is off");
      const inserts = await Event.insertMany(
        Array.from({ length: 23 }, (_, n) => ({
          requestId: fixture + "-page-" + n,
          at: new Date(),
          method: n % 2 ? "POST" : "GET",
          route: n % 2 ? "/api/shop/checkout" : "/api/admin/wallets/example",
          success: n % 2 === 0,
          statusCode: n % 2 ? 409 : 200,
          response: { data: { value: "actual" } }
        }))
      );
      const seen = [];
      let cursor;
      do {
        const page = await monitor.history({ limit: "10", q: fixture + "-page-", ...(cursor ? { cursor } : {}) });
        seen.push(...page.items.map(item => String(item._id)));
        cursor = page.nextCursor;
      } while (cursor);
      assert.equal(new Set(seen).size, 23);
      assert.equal(seen.length, 23);
      const wallet = await monitor.history({
        category: "wallet",
        q: fixture + "-page-",
        result: "success",
        limit: "100"
      });
      assert.equal(wallet.items.length, 12);
      assert.ok(wallet.items.every(item => item.category === "wallet"));
      const admin = await monitor.history({ category: "admin", q: fixture + "-page-" });
      assert.equal(admin.items.length, 0, "legacy category fallback must respect category precedence");
      for (const query of [
        { cursor: "bad" },
        { category: "bad" },
        { method: "BAD" },
        { result: "bad" },
        { from: "not-a-date" }
      ])
        await assert.rejects(() => monitor.history(query), { statusCode: 400 });
    } finally {
      if (server) await new Promise(resolve => server.close(resolve));
      if (
        mongoose.connection.readyState === 1 &&
        mongoose.connection.db.databaseName === "app_ci_api_monitor_20261031"
      ) {
        await Event.deleteMany({ requestId: { $regex: "^" + fixture } });
        await Config.deleteOne({ key: "api_monitor_policy" });
      }
      await mongoose.disconnect();
    }
  }
);
