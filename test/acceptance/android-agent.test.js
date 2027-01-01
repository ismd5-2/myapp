const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const http = require("node:http");
const crypto = require("node:crypto");
const { createRequire } = require("node:module");
const mongoose = require("mongoose");
const { Server } = require("socket.io");

// Explicit isolated Mongo required; never silently fall back to application DB.
const uri = process.env.ANDROID_AGENT_TEST_MONGO;
if (!uri || !/^mongodb:\/\/127\.0\.0\.1:27137\/android_agent_test$/.test(uri)) {
  throw Error(
    "Set ANDROID_AGENT_TEST_MONGO=mongodb://127.0.0.1:27137/android_agent_test (isolated test container only)"
  );
}
const Device = require("../../models/AndroidDevice");
const Command = require("../../models/AndroidCommand");
const NetworkFlow = require("../../models/AndroidNetworkFlow");
const Notification = require("../../models/AndroidNotification");
const notificationFilename = path.resolve(__dirname, "../../services/androidNotifications.js");
const notificationModule = { exports: {} };
vm.runInNewContext(
  fs.readFileSync(notificationFilename, "utf8"),
  {
    require: name =>
      name === "./adminPermissions"
        ? { can: (user, grant) => user?.grants?.includes(grant) }
        : createRequire(notificationFilename)(name),
    module: notificationModule,
    exports: notificationModule.exports,
    Date
  },
  { filename: notificationFilename }
);
const notifications = notificationModule.exports;
const filename = path.resolve(__dirname, "../../services/androidDevices.js");
const baseRequire = createRequire(filename);
const moduleObject = { exports: {} };
let auditOk = true;
vm.runInNewContext(
  fs.readFileSync(filename, "utf8"),
  {
    require: name =>
      name === "./androidNotifications"
        ? notifications
        : name === "./audit"
          ? { record: async () => (auditOk ? { id: "audit" } : null) }
          : name === "./adminPermissions"
            ? { can: (user, grant) => user?.grants?.includes(grant) }
            : name === "./realtime"
              ? { emitLocalPermission() {} }
              : baseRequire(name),
    module: moduleObject,
    exports: moduleObject.exports,
    Buffer,
    console,
    setTimeout,
    clearTimeout,
    Date
  },
  { filename }
);
const service = moduleObject.exports;
const actor = new mongoose.Types.ObjectId();
const req = (session = "admin-session-a", grants = ["android.read", "android.write"], body = {}) => ({
  user: { _id: actor, grants },
  authSessionId: session,
  body,
  query: {}
});
function waitFor(predicate, timeout = 5000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = async () => {
      try {
        const value = await predicate();
        if (value) return resolve(value);
        if (Date.now() - started > timeout) return reject(Error("wait timeout"));
        setTimeout(tick, 20);
      } catch (e) {
        reject(e);
      }
    };
    tick();
  });
}
async function connect(port, token) {
  const messages = [],
    ws = new WebSocket(`ws://127.0.0.1:${port}/socket.io/?EIO=4&transport=websocket`);
  const acknowledgements = new Map();
  let ackId = 0;
  let connected = false,
    denied = false;
  ws.addEventListener("message", event => {
    const packet = String(event.data);
    if (packet.startsWith("0")) ws.send("40/android-agent," + JSON.stringify({ token }));
    else if (packet === "2") ws.send("3");
    else if (packet.startsWith("40/android-agent,")) connected = true;
    else if (packet.startsWith("44/android-agent,")) denied = true;
    else if (packet.startsWith("43/android-agent,")) {
      const match = packet.match(/^43\/android-agent,(\d+)(.*)$/);
      if (match) acknowledgements.set(Number(match[1]), JSON.parse(match[2])[0]);
    } else if (packet.startsWith("42/android-agent,"))
      messages.push(JSON.parse(packet.slice("42/android-agent,".length)));
  });
  await waitFor(() => connected || denied);
  return {
    ws,
    messages,
    denied,
    sendAcknowledged: async (name, data) => {
      const id = ++ackId;
      ws.send("42/android-agent," + id + JSON.stringify([name, data]));
      return waitFor(() => acknowledgements.get(id));
    },
    send: (name, data) => ws.send("42/android-agent," + JSON.stringify([name, data]))
  };
}

test("isolated Mongo + real Socket.IO: enrollment, ownership, execution, replay, late/stale results, redaction and revoke", async () => {
  await mongoose.connect(uri);
  await mongoose.connection.dropDatabase();
  await Promise.all([Device.init(), Command.init(), NetworkFlow.init(), Notification.init()]);
  const server = http.createServer(),
    io = new Server(server, { maxHttpBufferSize: 1000000 });
  service.init(io);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port,
    clients = [];
  try {
    await assert.rejects(service.enroll(req("reader", ["android.read"], { name: "blocked" })), /forbidden/);
    const paired = await service.enroll(req(undefined, undefined, { name: "<img src=x onerror=alert(1)>" }));
    assert.match(paired.token, /^[a-f0-9]{24}\.[a-f0-9]{64}$/);
    const stored = await Device.findById(paired.id).select("+tokenHash").lean();
    assert.notEqual(stored.tokenHash, paired.token.split(".")[1]);
    assert.equal((await service.list(req())).items[0].tokenHash, undefined);
    const denied = await connect(port, paired.id + "." + "0".repeat(64));
    clients.push(denied);
    assert.equal(denied.denied, true);
    const agent = await connect(port, paired.token);
    clients.push(agent);
    agent.send("ready", { model: "fixture", androidSdk: 35 });
    await waitFor(async () => (await service.list(req())).items[0].online);
    await service.claim(req(), paired.id);
    await assert.rejects(service.claim(req("admin-session-b"), paired.id), /locked/);
    const command = { requestId: crypto.randomUUID(), name: "text", args: { text: "Tiếng Việt 👋" } };
    await service.dispatch(req(undefined, undefined, command), paired.id);
    await waitFor(() => agent.messages.find(m => m[0] === "command"));
    assert.equal(agent.messages.find(m => m[0] === "command")[1].args.text, command.args.text);
    const duplicate = await service.dispatch(req(undefined, undefined, command), paired.id);
    assert.equal(duplicate.state, "running");
    assert.equal(agent.messages.filter(m => m[0] === "command").length, 1);
    await assert.rejects(
      service.dispatch(req(undefined, undefined, { ...command, args: { text: "changed" } }), paired.id),
      /replay/
    );
    await assert.rejects(service.dispatch(req("admin-session-b", undefined, command), paired.id), /replay/);
    await assert.rejects(
      service.dispatch(req(undefined, undefined, { requestId: crypto.randomUUID(), name: "home" }), paired.id),
      /locked/
    );
    // Simulate timeout without waiting: late result may settle UNKNOWN, never re-dispatch.
    await Command.updateOne({ requestId: command.requestId }, { $set: { state: "unknown" } });
    agent.send("result", { requestId: command.requestId, ok: true, data: {} });
    await waitFor(async () => (await Command.findOne({ requestId: command.requestId }).lean()).state === "succeeded");
    const history = await service.history(req(), paired.id);
    assert.equal(JSON.stringify(history).includes("Tiếng"), false);
    auditOk = false;
    const auditCommand = { requestId: crypto.randomUUID(), name: "home" };
    await assert.rejects(service.dispatch(req(undefined, undefined, auditCommand), paired.id), /unavailable/);
    assert.equal(agent.messages.filter(m => m[0] === "command").length, 1);
    auditOk = true;
    const events = [],
      watcher = {
        connected: true,
        id: "viewer-1",
        volatile: {
          timeout() {
            return {
              emit(name, data, reply) {
                events.push([name, data]);
                reply(null, true);
              }
            };
          }
        },
        data: {
          authSessionId: req().authSessionId,
          userId: String(actor),
          expiresAt: Date.now() + 60000,
          user: { grants: ["android.read", "android.write"] }
        },
        emit: (name, data) => events.push([name, data])
      };
    await service.watch(watcher, paired.id);
    const seq = 123;
    agent.send("frame", { seq, jpeg: "YWJj", width: 10, height: 20, screenWidth: 100, screenHeight: 200 });
    await waitFor(() => agent.messages.some(([name, value]) => name === "frame_ack" && value.seq === seq && value.ok));
    events.length = 0;
    const recordId = crypto.randomUUID();
    const begin = { name: "record_begin", requestId: crypto.randomUUID(), recordId, viewerId: watcher.id };
    await assert.rejects(
      service.dispatch(req(undefined, undefined, { ...begin, viewerId: "other" }), paired.id),
      /locked/
    );
    await service.dispatch(req(undefined, undefined, begin), paired.id);
    agent.send("result", { requestId: begin.requestId, ok: true, data: {} });
    const settled = cmd =>
      waitFor(() =>
        events.some(
          ([name, value]) =>
            name === "android:progress" && value.requestId === cmd.requestId && value.state === "succeeded"
        )
      );
    await settled(begin);
    const move = { requestId: crypto.randomUUID(), name: "back", recordId };
    await assert.rejects(
      service.dispatch(req(undefined, undefined, { ...move, recordId: crypto.randomUUID() }), paired.id),
      /locked/
    );
    await assert.rejects(service.dispatch(req("admin-session-b", undefined, move), paired.id), /locked/);
    await service.dispatch(req(undefined, undefined, move), paired.id);
    agent.send("result", { requestId: move.requestId, ok: true, data: {} });
    await settled(move);
    assert.equal((await service.dispatch(req(undefined, undefined, move), paired.id)).state, "succeeded");
    assert.equal(
      agent.messages.filter(([name, value]) => name === "command" && value.requestId === move.requestId).length,
      1
    );
    service.unwatch(watcher);
    await waitFor(() => agent.messages.some(([name, value]) => name === "recorder_end" && value === recordId));
    await assert.rejects(
      service.dispatch(req(undefined, undefined, { ...move, requestId: crypto.randomUUID() }), paired.id),
      /locked/
    );
    await service.watch(watcher, paired.id);
    events.length = 0;
    const inspect = { requestId: crypto.randomUUID(), name: "inspect" };
    await service.dispatch(req(undefined, undefined, inspect), paired.id);
    agent.send("result", {
      requestId: inspect.requestId,
      ok: true,
      data: {
        snapshotId: crypto.randomUUID(),
        elements: [{ id: "e1", bounds: [0, 0, 50, 50], password: true, text: "secret", contentDescription: "secret" }]
      }
    });
    await waitFor(() => events.some(e => e[0] === "android:snapshot" && e[1].count === 1));
    assert.equal(events.find(e => e[0] === "android:snapshot" && e[1].count === 1)[1].elements[0].text, "");
    const network = {
      sessionId: crypto.randomUUID(),
      seq: 1,
      state: "running",
      packageName: "com.example.target",
      flows: [
        {
          flowId: crypto.randomUUID(),
          packageName: "com.example.target",
          ip: "203.0.113.10",
          port: 443,
          transport: "TCP",
          hostname: "api.example.com",
          hostnameSource: "sni",
          tlsOffered: "TLS1.3",
          tlsSelected: "",
          handshake: "client_hello",
          state: "open",
          sentBytes: 100,
          receivedBytes: 200,
          startedAt: Date.now(),
          updatedAt: Date.now(),
          requestId: inspect.requestId,
          body: "must-not-store"
        }
      ]
    };
    agent.send("network", network);
    await waitFor(() => events.some(e => e[0] === "android:network"));
    const netHistory = await service.networkHistory(req(), paired.id);
    assert.equal(netHistory.items.length, 1);
    assert.equal(netHistory.items[0].hostname, "api.example.com");
    assert.equal(JSON.stringify(netHistory).includes("must-not-store"), false);
    assert.equal(
      (await service.networkHistory(req("reader", ["android.read"]), new mongoose.Types.ObjectId().toString())).items
        .length,
      0
    );
    await assert.rejects(service.networkHistory(req("denied", []), paired.id), /forbidden/);
    const searchReq = req();
    searchReq.query = { q: "not-found" };
    assert.equal((await service.networkHistory(searchReq, paired.id)).items.length, 0);
    assert.equal((await service.networkExport(req(), paired.id)).items.length, 1);
    const notificationBatch = {
      packages: ["com.example.target"],
      events: [
        {
          eventId: crypto.randomUUID(),
          packageName: "com.example.target",
          appName: "Ví dụ",
          postedAt: Date.now(),
          title: "Nội dung riêng tư",
          text: "Tiếng Việt 👋"
        }
      ]
    };
    const notificationAck = await agent.sendAcknowledged("notifications", notificationBatch);
    assert.equal(notificationAck.ok, true);
    assert.deepEqual(notificationAck.accepted, [notificationBatch.events[0].eventId]);
    await waitFor(() => events.some(e => e[0] === "android:notifications"));
    const notificationHistory = await notifications.history(req(), paired.id);
    assert.equal(notificationHistory.items[0].text, "Tiếng Việt 👋");
    const storedNotification = await Notification.findOne({ device: paired.id }).select("+ciphertext").lean();
    assert.equal(storedNotification.title, undefined);
    assert.equal(storedNotification.text, undefined);
    assert.equal(storedNotification.ciphertext.includes("Tiếng Việt"), false);
    const replayed = await notifications.ingest(paired.id, notificationBatch);
    assert.equal(replayed.items.length, 0);
    assert.deepEqual(Array.from(replayed.accepted), [notificationBatch.events[0].eventId]);
    assert.equal(await Notification.countDocuments({ device: paired.id }), 1);
    await assert.rejects(notifications.history(req("denied", []), paired.id), /forbidden/);
    assert.equal((await notifications.history(req(), new mongoose.Types.ObjectId().toString())).items.length, 0);
    const notificationSearch = req();
    notificationSearch.query = { q: "[.*" };
    assert.equal((await notifications.history(notificationSearch, paired.id)).items.length, 0);
    await Notification.insertMany(
      Array.from({ length: 22 }, (_, i) => ({
        device: paired.id,
        eventId: crypto.randomUUID(),
        packageName: "com.example.target",
        appName: "Page",
        postedAt: i,
        ciphertext: storedNotification.ciphertext,
        expiresAt: new Date(Date.now() + 60000)
      }))
    );
    const firstPage = await notifications.history(req(), paired.id);
    assert.equal(firstPage.items.length, 20);
    assert.equal(firstPage.hasMore, true);
    const nextPageReq = req();
    nextPageReq.query = { cursor: firstPage.cursor };
    const nextPage = await notifications.history(nextPageReq, paired.id);
    assert.equal(nextPage.items.length, 3);
    assert.equal(
      firstPage.items.some(a => nextPage.items.some(b => String(a._id) === String(b._id))),
      false
    );
    const clearReq = kind => Object.assign(req(), { params: { kind } });
    await assert.rejects(
      service.clearLogs(Object.assign(req("reader", ["android.read"]), { params: { kind: "all" } }), paired.id),
      /forbidden/
    );
    await assert.rejects(service.clearLogs(clearReq("invalid"), paired.id), /invalid/);
    const historyBeforeClear = (await service.history(req(), paired.id)).items.length;
    auditOk = false;
    await assert.rejects(service.clearLogs(clearReq("all"), paired.id), /unavailable/);
    assert.equal((await service.history(req(), paired.id)).items.length, historyBeforeClear);
    assert.equal((await service.networkHistory(req(), paired.id)).items.length, 1);
    assert.equal((await notifications.history(req(), paired.id)).items.length, 20);
    assert.equal((await Device.findById(paired.id).lean()).busy, null);
    auditOk = true;
    const beforeDispatch = agent.messages.filter(m => m[0] === "command").length;
    await service.clearLogs(clearReq("all"), paired.id);
    assert.equal((await service.history(req(), paired.id)).items.length, 0);
    assert.equal((await service.networkHistory(req(), paired.id)).items.length, 0);
    assert.equal((await notifications.history(req(), paired.id)).items.length, 0);
    const receipt = await Command.findOne({ requestId: command.requestId }).select("+digest").lean();
    assert.equal(receipt.actor, undefined);
    assert.equal(receipt.action, undefined);
    assert.equal(receipt.createdAt, undefined);
    assert.ok(receipt.digest);
    assert.equal(receipt.historyCleared, true);
    assert.equal((await service.dispatch(req(undefined, undefined, command), paired.id)).state, "succeeded");
    assert.equal(agent.messages.filter(m => m[0] === "command").length, beforeDispatch);
    const tombstone = await Notification.findOne({ eventId: notificationBatch.events[0].eventId })
      .select("+ciphertext")
      .lean();
    assert.equal(tombstone.ciphertext, undefined);
    assert.equal(tombstone.packageName, undefined);
    await new Promise(resolve => setTimeout(resolve, 550));
    const replayAck = await agent.sendAcknowledged("notifications", notificationBatch);
    assert.equal(replayAck.ok, true);
    assert.equal((await notifications.history(req(), paired.id)).items.length, 0);
    const clearedFlow = await NetworkFlow.findOne({ device: paired.id }).lean();
    assert.equal(clearedFlow.hostname, undefined);
    assert.equal(clearedFlow.ip, undefined);
    await new Promise(resolve => setTimeout(resolve, 550));
    agent.send("network", { ...network, seq: 2 });
    await waitFor(async () => (await NetworkFlow.findOne({ device: paired.id }).lean()).cleared === true);
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal((await service.networkHistory(req(), paired.id)).items.length, 0);
    const failure = { requestId: crypto.randomUUID(), name: "text", args: { text: "secret" } };
    await service.dispatch(req(undefined, undefined, failure), paired.id);
    agent.send("result", { requestId: failure.requestId, ok: false, errorCode: "INPUT_RESULT_UNKNOWN", unknown: true });
    await waitFor(async () => (await Command.findOne({ requestId: failure.requestId }).lean()).state === "unknown");
    assert.equal((await service.history(req(), paired.id)).items[0].errorCode, "INPUT_RESULT_UNKNOWN");
    for (const errorCode of ["INPUT_ACCESS_REQUIRED", "INPUT_UNSUPPORTED"]) {
      const rejected = { requestId: crypto.randomUUID(), name: "text", args: { text: "not logged" } };
      await service.dispatch(req(undefined, undefined, rejected), paired.id);
      agent.send("result", { requestId: rejected.requestId, ok: false, errorCode });
      await waitFor(async () => (await Command.findOne({ requestId: rejected.requestId }).lean()).state === "failed");
      assert.equal((await Command.findOne({ requestId: rejected.requestId }).lean()).errorCode, errorCode);
    }
    // Grant revocation removes watchers before a frame is emitted.
    events.length = 0;
    watcher.data.user.grants = [];
    agent.send("frame", { jpeg: "YWJj", width: 10, height: 20, screenWidth: 100, screenHeight: 200 });
    await new Promise(resolve => setTimeout(resolve, 80));
    assert.equal(
      events.some(e => e[0] === "android:frame"),
      false
    );
    const pending = { requestId: crypto.randomUUID(), name: "home" };
    await service.dispatch(req(undefined, undefined, pending), paired.id);
    await assert.rejects(
      service.clearLogs(Object.assign(req(), { params: { kind: "commands" } }), paired.id),
      /locked/
    );
    const replacement = await connect(port, paired.token);
    clients.push(replacement);
    replacement.send("ready", { model: "replacement", androidSdk: 35 });
    await waitFor(async () => (await Device.findById(paired.id).lean()).model === "replacement");
    await waitFor(async () => (await Command.findOne({ requestId: pending.requestId }).lean()).state === "unknown");
    // New connection must not settle a command from the replaced connection.
    replacement.send("result", { requestId: pending.requestId, ok: true });
    await new Promise(resolve => setTimeout(resolve, 80));
    assert.equal((await Command.findOne({ requestId: pending.requestId }).lean()).state, "unknown");
    await service.revoke(req(), paired.id);
    const revoked = await connect(port, paired.token);
    clients.push(revoked);
    assert.equal(revoked.denied, true);
    assert.equal((await service.list(req())).items[0].revoked, true);
    auditOk = false;
    await assert.rejects(service.remove(req(), paired.id), /unavailable/);
    assert.ok(await Device.exists({ _id: paired.id }));
    auditOk = true;
    await assert.rejects(service.remove(req("reader", ["android.read"]), paired.id), /forbidden/);
    await service.remove(req(), paired.id);
    assert.equal((await service.list(req())).items.length, 0);
    assert.equal(await NetworkFlow.countDocuments({ device: paired.id }), 0);
    assert.equal(await Notification.countDocuments({ device: paired.id }), 0);
    assert.equal((await service.remove(req(), paired.id)).deleted, true);
    const deleted = await connect(port, paired.token);
    clients.push(deleted);
    assert.equal(deleted.denied, true);
  } finally {
    for (const client of clients) client.ws.close();
    service.close();
    await new Promise(resolve => io.close(resolve));
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
