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
      assert.equal((await outsider.request(path + "/summary")).status, 403);
      const empty = await reader.request(path + "/summary");
      assert.equal(empty.status, 200);
      assert.deepEqual(empty.payload.data.counts, {
        delivered: 0,
        failed: 0,
        queued: 0,
        running: 0,
        retry: 0,
        cancelled: 0
      });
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
      const old = new Date(Date.now() - 25 * 3600000);
      await Delivery.collection.updateOne({ _id: failed._id }, { $set: { createdAt: old } });
      const daily = await reader.request(path + "/summary");
      assert.equal(daily.status, 200);
      assert.deepEqual(daily.payload.data.counts, {
        delivered: 2,
        failed: 1,
        queued: 0,
        running: 0,
        retry: 0,
        cancelled: 1
      });
      assert.deepEqual(Object.keys(daily.payload.data).sort(), ["asOf", "counts"]);
      const recent = await reader.request(path + "/deliveries?period=24h&status=failed&page=1");
      assert.equal(recent.payload.data.total, 1);
      assert.equal(recent.payload.data.items[0].eventId, oversize.id);
      const byEvent = await reader.request(path + "/deliveries?q=" + failed.eventId);
      assert.equal(byEvent.payload.data.total, 2);
      const byDelivery = await reader.request(path + "/deliveries?paged=1&q=" + failed._id);
      assert.equal(byDelivery.payload.data.items.length, 1);
      assert.equal(byDelivery.payload.data.items[0]._id, String(failed._id));
      assert.equal((await reader.request(path + "/deliveries?period=all")).status, 400);
      assert.equal((await reader.request(path + "/deliveries?status=invalid")).status, 400);
      assert.equal((await reader.request(path + "/deliveries/not-an-id")).status, 400);
      const batch = { ids: [String(failed._id), String(delivery._id)], confirm: true, batchId: crypto.randomUUID() };
      await assert.rejects(services.webhooks.batch({ ...batch, confirm: false }, people[0]._id), { statusCode: 400 });
      await assert.rejects(services.webhooks.batch({ ...batch, ids: [batch.ids[0], batch.ids[0]] }, people[0]._id), {
        statusCode: 400
      });
      const batchPath = path + "/deliveries/replay";
      assert.equal((await reader.request(batchPath, "POST", batch)).status, 403);
      const replayBatch = await admin.request(batchPath, "POST", batch);
      assert.equal(replayBatch.status, 202, JSON.stringify(replayBatch.payload));
      const replayIds = replayBatch.payload.data.queued.map(row => row.deliveryId);
      assert.equal(replayIds.length, 2);
      const delayed = await Delivery.findById(replayIds[1]);
      assert.ok(delayed.sendAfter - delayed.createdAt >= 1500);
      assert.deepEqual((await admin.request(batchPath, "POST", batch)).payload.data, replayBatch.payload.data);
      assert.equal((await admin.request(batchPath, "POST", batch)).status, 429);
      const stats = await reader.request(path + "/trends?days=7");
      assert.equal(stats.payload.data.days.length, 7);
      assert.equal(
        stats.payload.data.days.reduce((n, row) => n + row.total, 0),
        4
      );
      assert.equal((await reader.request(path + "/trends?days=31")).status, 400);
      const advanced = await admin.request(path, "POST", {
        name: "Bridge",
        url: "https://receiver.example.com/private-hook-path",
        events: ["ci.order"],
        maxAttempts: 1,
        automation: {
          preset: "n8n",
          alertAfter: 1,
          pauseAfter: 1,
          probeMinutes: 1,
          headers: { "X-Team": "ops" },
          conditions: [{ field: "data.total", op: "gt", value: 20 }],
          template: { amount: "{{data.total}}", id: "{{id}}" }
        }
      });
      assert.equal(advanced.status, 201);
      assert.ok(!JSON.stringify(advanced.payload).includes("private-hook-path"));
      const bridge = advanced.payload.data.endpoint._id;
      const route = path + "/" + bridge + "/inbound";
      assert.equal((await reader.request(route, "POST", { action: "forward" })).status, 403);
      const inbound = await admin.request(route, "POST", { action: "forward" });
      assert.equal(inbound.status, 200);
      const incomingKey = inbound.payload.data.secret;
      assert.notEqual(incomingKey, advanced.payload.data.secret);
      const snapshot = await Endpoint.findById(bridge)
        .select("+secretEncrypted +urlEncrypted +inboundEncrypted")
        .lean();
      const counters = { encrypted: 0 };
      require("../../services/backupVerification").checkSecrets(snapshot, counters, "webhookendpoints");
      assert.equal(
        counters.encrypted,
        3,
        "the existing backup verifier decrypts both keys and the private callback URL"
      );
      assert.ok(!JSON.stringify(await reader.request(path)).includes(incomingKey));
      const post = async (eventId, total, secret = incomingKey, offset = 0) => {
        const stamp = Math.floor(Date.now() / 1000) + offset;
        const body = JSON.stringify({ id: eventId, data: { total } }, null, 2);
        const reply = await fetch(base + "/api/integrations/webhooks/" + bridge, {
          method: "POST",
          headers: services.webhooks.headers(secret, "d", stamp, body),
          body
        });
        return reply.status;
      };
      assert.equal(await post("wrong", 30, secret), 403);
      assert.equal(await post("old", 30, incomingKey, -600), 403);
      assert.equal(await post("filtered", 2), 202);
      await services.eventBus.emit("ci.order", { total: 1 });
      assert.equal(await Delivery.countDocuments({ endpoint: bridge }), 0);
      assert.deepEqual(await Promise.all([post("in01", 33), post("in01", 33)]), [202, 202]);
      assert.equal(await Delivery.countDocuments({ endpoint: bridge }), 1);
      const incoming = await Delivery.findOne({ endpoint: bridge });
      assert.equal(incoming.event, "webhook.inbound");
      assert.deepEqual(JSON.parse(incoming.body), { amount: 33, id: "in01" });
      assert.ok(!incoming.url.includes("private-hook-path"));
      const runOne = async row => services.webhooks.deliver({ deliveryId: row._id }, { attempt: 1, maxAttempts: 1 });
      fail = true;
      await assert.rejects(runOne(incoming));
      fail = false;
      assert.equal(calls.at(-1).headers["X-Team"], "ops");
      assert.equal(calls.at(-1).url, "https://receiver.example.com/private-hook-path");
      const paused = await Endpoint.findById(bridge);
      assert.ok(paused.pausedUntil);
      assert.equal(paused.failureCount, 1);
      const notices = require("../../models/Notification");
      assert.equal(
        await notices.countDocuments({ messageKey: "frontend.webhooks.failure_note", user: people[0]._id }),
        1
      );
      assert.equal(await post("paused", 42), 409);
      await Endpoint.updateOne({ _id: bridge }, { $set: { pausedUntil: new Date(Date.now() - 1000) } });
      await services.webhooks.recover();
      await services.webhooks.recover();
      const probes = await Delivery.find({ endpoint: bridge, event: "webhook.test" });
      assert.equal(probes.length, 1);
      await runOne(probes[0]);
      assert.equal((await Endpoint.findById(bridge)).pausedUntil, null);
      assert.equal(await notices.countDocuments({ messageKey: "frontend.webhooks.restored_note" }), 1);
      const retryCustom = await services.webhooks.retry(incoming._id);
      assert.equal(retryCustom.body, incoming.body);
      const nextKey = (await admin.request(route, "POST", { action: "notify" })).payload.data.secret;
      assert.equal(await post("old_key", 32), 403);
      assert.equal(await post("notify", 39, nextKey), 202);
      assert.equal(await post("notify", 39, nextKey), 202);
      assert.equal(await notices.countDocuments({ messageKey: "frontend.webhooks.incoming_note" }), 1);
      await User.updateOne({ _id: people[0]._id }, { $set: { role: "user" } });
      assert.equal(await post("revoked", 39, nextKey), 403);
      await User.updateOne({ _id: people[0]._id }, { $set: { role: "admin" } });
      await admin.request(path + "/" + bridge, "PATCH", { enabled: false });
      assert.equal(await post("disabled", 33, nextKey), 403);
      assert.equal((await admin.request(route, "POST", { action: "off" })).payload.data.secret, null);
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
