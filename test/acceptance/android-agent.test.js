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
const filename = path.resolve(__dirname, "../../services/androidDevices.js");
const baseRequire = createRequire(filename);
const moduleObject = { exports: {} };
let auditOk = true;
vm.runInNewContext(
  fs.readFileSync(filename, "utf8"),
  {
    require: name =>
      name === "./audit"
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
  let connected = false,
    denied = false;
  ws.addEventListener("message", event => {
    const packet = String(event.data);
    if (packet.startsWith("0")) ws.send("40/android-agent," + JSON.stringify({ token }));
    else if (packet === "2") ws.send("3");
    else if (packet.startsWith("40/android-agent,")) connected = true;
    else if (packet.startsWith("44/android-agent,")) denied = true;
    else if (packet.startsWith("42/android-agent,"))
      messages.push(JSON.parse(packet.slice("42/android-agent,".length)));
  });
  await waitFor(() => connected || denied);
  return { ws, messages, denied, send: (name, data) => ws.send("42/android-agent," + JSON.stringify([name, data])) };
}

test("isolated Mongo + real Socket.IO: enrollment, ownership, execution, replay, late/stale results, redaction and revoke", async () => {
  await mongoose.connect(uri);
  await mongoose.connection.dropDatabase();
  await Promise.all([Device.init(), Command.init(), NetworkFlow.init()]);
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
        data: { userId: String(actor), expiresAt: Date.now() + 60000, user: { grants: ["android.read"] } },
        emit: (name, data) => events.push([name, data])
      };
    await service.watch(watcher, paired.id);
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
    // Grant revocation removes watchers before a frame is emitted.
    watcher.data.user.grants = [];
    agent.send("frame", { jpeg: "YWJj", width: 10, height: 20, screenWidth: 100, screenHeight: 200 });
    await new Promise(resolve => setTimeout(resolve, 80));
    assert.equal(
      events.some(e => e[0] === "android:frame"),
      false
    );
    const pending = { requestId: crypto.randomUUID(), name: "home" };
    await service.dispatch(req(undefined, undefined, pending), paired.id);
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
    assert.equal((await service.list(req())).items.length, 0);
  } finally {
    for (const client of clients) client.ws.close();
    service.close();
    await new Promise(resolve => io.close(resolve));
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
