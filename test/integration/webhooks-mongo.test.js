const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const createApp = require("../../app");
const services = require("../../services");
const User = require("../../models/User");
const Endpoint = require("../../models/WebhookEndpoint");
const Delivery = require("../../models/WebhookDelivery");
const CoreEvent = require("../../models/CoreEvent");
const CoreJob = require("../../models/CoreJob");
const AuditLog = require("../../models/AuditLog");
const transport = require("../../services/cronHttp");
const { httpClient, until, socketClient } = require("../helpers/core-client");
const uri = process.env.MONGO_URI || "";
test(
  "webhook API, durable fanout, signed delivery, retries, replay, permissions and recovery",
  {
    skip: !/^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/.test(uri) && "requires disposable app_ci MongoDB"
  },
  async () => {
    await mongoose.connect(uri.replace(/app_ci$/, "app_ci_webhooks"));
    await mongoose.connection.dropDatabase();
    globalThis.configs = Object.freeze({
      setup_completed: true,
      analytics_enabled: false,
      single_login_session: false
    });
    const people = await User.create(
      ["admin", "reader", "outsider"].map(name => ({
        name,
        username: "webhook_" + name,
        email: name + "@example.invalid",
        passwordHash: "unused",
        role: name === "admin" ? "admin" : "user",
        settings: { loginAlerts: false },
        permissions: { admin: name === "reader" ? ["webhooks.read"] : [] }
      }))
    );
    const server = createApp().listen(0, "127.0.0.1");
    const original = transport.runHttp;
    const sockets = [];
    let calls = [];
    let fail = false;
    transport.runHttp = async request => {
      calls.push(request);
      if (fail) {
        const error = new Error("HTTP 503");
        error.statusCode = 503;
        error.responseBody = '{"token":"do-not-show"}';
        throw error;
      }
      return { statusCode: 204, durationMs: 1, response: "" };
    };
    try {
      await new Promise(resolve => server.once("listening", resolve));
      services.realtime.init(server);
      await services.webhooks.init();
      const base = "http://127.0.0.1:" + server.address().port;
      const clients = [];
      for (const user of people) {
        const session = await services.auth.createSession(user, { ip: "127.0.0.1", get: () => "Webhook CI" });
        clients.push(await httpClient(base, session.token));
        const live = await socketClient(base, session.token, services.realtime);
        sockets.push(live);
      }
      const [admin, reader, outsider] = clients;
      const path = "/api/admin/core/webhooks";
      assert.equal((await outsider.request(path)).status, 403);
      assert.equal((await reader.request(path)).status, 200);
      assert.equal((await reader.request(path, "POST", {})).status, 403);
      assert.equal(
        (await admin.request(path, "POST", { name: "Invalid", url: "http://127.0.0.1", events: ["user.created"] }))
          .status,
        400
      );
      const created = await admin.request(path, "POST", {
        name: "CI receiver",
        url: "https://receiver.example.com/hooks",
        events: ["ci.created"],
        maxAttempts: 2
      });
      assert.equal(created.status, 201);
      const { endpoint, secret } = created.payload.data;
      assert.ok(secret.length >= 32);
      assert.equal(endpoint.secretEncrypted, undefined);
      const stored = await Endpoint.findById(endpoint._id).select("+secretEncrypted");
      assert.notEqual(stored.secretEncrypted, secret);
      assert.equal(require("../../services/secretCrypto").decrypt(stored.secretEncrypted), secret);
      const listed = await reader.request(path);
      assert.equal(listed.payload.data.items[0].secretEncrypted, undefined);
      assert.equal(JSON.stringify(listed).includes(secret), false);
      const page = await reader.request(path + "?limit=10");
      assert.equal(page.status, 200);
      assert.equal(page.payload.data.items.length, 1);
      assert.equal(page.payload.data.nextCursor, null);
      assert.equal(page.payload.data.items[0].secretEncrypted, undefined);
      const names = await reader.request(path + "/options?search=CI%20rec&limit=20");
      assert.equal(names.status, 200);
      assert.deepEqual(
        names.payload.data.items.map(item => item.name),
        ["CI receiver"]
      );
      assert.deepEqual(Object.keys(names.payload.data.items[0]).sort(), ["_id", "name"]);
      assert.equal((await reader.request(path + "/events")).status, 200);
      assert.equal((await reader.request(path + "?limit=10&cursor=invalid")).status, 400);
      assert.equal((await outsider.request(path + "/options?search=CI")).status, 403);
      assert.equal((await reader.request(path + "/" + endpoint._id + "/rotate", "POST")).status, 403);
      await until(() => sockets[1].events.some(([name]) => name === "core:webhooks"));
      assert.equal(
        sockets[2].events.some(([name]) => name === "core:webhooks"),
        false
      );
      const event = await services.eventBus.emit("ci.created", { name: "Quang", password: "hidden" });
      const entry = await CoreEvent.findById(event.id);
      assert.equal(entry.webhookPending, false);
      await Promise.all([services.webhooks.dispatch(entry), services.webhooks.dispatch(entry)]);
      assert.equal(await Delivery.countDocuments({ eventId: event.id }), 1);
      assert.equal(await CoreJob.countDocuments({ name: "webhook.deliver" }), 1, "concurrent fanout is idempotent");
      let delivery = await Delivery.findOne({ eventId: event.id });
      await services.jobQueue.init();
      await until(async () => (await Delivery.findById(delivery._id)).status === "delivered");
      services.jobQueue.stop();
      assert.equal(calls.length, 1);
      const request = calls[0];
      assert.equal(JSON.parse(request.body).data.password, "[redacted]");
      const timestamp = request.headers["X-Webhook-Timestamp"];
      assert.equal(
        request.headers["X-Webhook-Signature"],
        "sha256=" +
          crypto
            .createHmac("sha256", secret)
            .update(timestamp + "." + request.body)
            .digest("hex")
      );
      assert.equal(request.redirectSuccess, false);
      assert.equal((await reader.request(path + "/deliveries/" + delivery._id)).status, 200);
      const testResult = await admin.request(path + "/" + endpoint._id + "/test", "POST");
      assert.equal(testResult.status, 202);
      assert.equal(testResult.payload.data.event, "webhook.test");
      assert.ok(await CoreEvent.findById(testResult.payload.data.eventId));
      fail = true;
      await services.jobQueue.init();
      await until(async () => (await Delivery.findById(testResult.payload.data._id)).status === "failed", 10000);
      services.jobQueue.stop();
      const failed = await Delivery.findById(testResult.payload.data._id);
      assert.equal(failed.attempts, 2);
      assert.equal(failed.history.length, 2);
      assert.equal(failed.history[0].statusCode, 503);
      assert.equal(JSON.stringify(failed.history).includes("do-not-show"), false);
      fail = false;
      const replay = await admin.request(path + "/deliveries/" + failed._id + "/retry", "POST");
      assert.equal(replay.status, 202);
      assert.notEqual(replay.payload.data._id, String(failed._id));
      assert.equal(replay.payload.data.eventId, failed.eventId);
      await services.jobQueue.init();
      await until(async () => (await Delivery.findById(replay.payload.data._id)).status === "delivered");
      services.jobQueue.stop();
      const recovered = await CoreEvent.create({
        name: "ci.created",
        payload: { recovery: true },
        webhookPending: true
      });
      await services.webhooks.recover();
      assert.equal(await Delivery.countDocuments({ eventId: String(recovered._id) }), 1);
      assert.equal((await CoreEvent.findById(recovered._id)).webhookPending, false);
      delivery = await Delivery.findOne({ eventId: String(recovered._id) });
      await admin.request(path + "/" + endpoint._id, "PATCH", { enabled: false });
      await services.jobQueue.init();
      await until(async () => (await Delivery.findById(delivery._id)).status === "cancelled");
      services.jobQueue.stop();
      assert.equal((await admin.request(path + "/" + endpoint._id + "/test", "POST")).status, 409);
      await services.eventBus.emit("ci.created", { disabled: true });
      assert.equal(await Delivery.countDocuments({ event: "ci.created" }), 2);
      await admin.request(path + "/" + endpoint._id, "PATCH", { enabled: true });
      const rotated = await admin.request(path + "/" + endpoint._id + "/rotate", "POST");
      assert.equal(rotated.status, 200);
      assert.notEqual(rotated.payload.data.secret, secret);
      const oversize = await services.eventBus.emit("ci.created", {
        values: Array.from({ length: 20 }, () => "x".repeat(1000))
      });
      assert.equal((await Delivery.findOne({ eventId: oversize.id })).status, "failed");
      assert.equal((await reader.request(path + "/deliveries?status=invalid")).status, 400);
      assert.equal((await reader.request(path + "/deliveries/not-an-id")).status, 400);
      assert.equal((await admin.request(path + "/" + endpoint._id, "DELETE")).status, 200);
      assert.ok(await Delivery.findById(failed._id), "deleting endpoints retains delivery history");
      assert.ok((await AuditLog.countDocuments({ action: /^webhook\./ })) >= 5);
      assert.equal(JSON.stringify(await AuditLog.find({ action: /^webhook\./ }).lean()).includes(secret), false);
    } finally {
      services.webhooks.stop();
      services.jobQueue.stop();
      transport.runHttp = original;
      sockets.forEach(live => live.ws.close());
      services.realtime.close();
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      delete globalThis.configs;
    }
  }
);
