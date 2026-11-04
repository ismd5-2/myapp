const { deviceFetch } = require("../helpers/core-client");
("use strict");
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const path = require("node:path");
const { fork } = require("node:child_process");
const mongoose = require("mongoose");
const createApp = require("../../app");
const User = require("../../models/User");
const Session = require("../../models/AuthSession");
const Script = require("../../models/AndroidAutomationScript");
const Lease = require("../../models/AndroidAutomationLease");
const Run = require("../../models/AndroidAutomationRun");
const Device = require("../../models/AndroidDevice");
const Command = require("../../models/AndroidCommand");
const auth = require("../../services/auth");
const devices = require("../../services/androidDevices");
const { reserve, release } = require("../../services/androidAutomationDeviceHost");
const { until, httpClient } = require("../helpers/core-client");
const uri = process.env.MONGO_URI || "";
const isolated = uri === "mongodb://127.0.0.1:27017/app_ci";

function leaseWorker(dbUri) {
  const child = fork(path.join(__dirname, "../helpers/android-automation-lease-worker.js"), [], {
    env: { ...process.env, MONGO_URI: dbUri },
    stdio: ["ignore", "ignore", "pipe", "ipc"]
  });
  const queue = [];
  child.on("message", message => queue.push(message));
  return {
    child,
    async receive() {
      await until(() => queue.length);
      return queue.shift();
    }
  };
}
async function agentClient(base, token) {
  const ws = new WebSocket(base.replace(/^http/, "ws") + "/socket.io/?EIO=4&transport=websocket");
  const calls = [];
  let unknown = false;
  let beforeResult;
  const send = (event, data) => ws.send("42/android-agent," + JSON.stringify([event, data]));
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("agent handshake timeout")), 5000);
    ws.addEventListener("error", reject, { once: true });
    ws.addEventListener("message", async event => {
      const packet = String(event.data);
      if (packet.startsWith("0")) ws.send("40/android-agent," + JSON.stringify({ token }));
      else if (packet.startsWith("40/android-agent,")) {
        send("ready", { model: "S2 protocol fixture", androidSdk: 35 });
        clearTimeout(timer);
        resolve();
      } else if (packet === "2") ws.send("3");
      else if (packet.startsWith("42/android-agent,")) {
        const [name, command] = JSON.parse(packet.slice("42/android-agent,".length));
        if (name !== "command") return;
        calls.push(command);
        if (beforeResult) await beforeResult();
        send("result", {
          requestId: command.requestId,
          ok: !unknown,
          unknown,
          ...(command.name === "inspect" && !unknown
            ? {
                data: {
                  snapshotId: crypto.randomUUID(),
                  timestampMs: Date.now(),
                  elements: [
                    { id: "e1", text: "S2 private sample", bounds: [0, 0, 10, 10], clickable: true, enabled: true }
                  ]
                }
              }
            : {})
        });
      }
    });
  });
  return {
    ws,
    calls,
    setBeforeResult(callback) {
      beforeResult = callback;
    },
    setUnknown(value) {
      unknown = value;
    }
  };
}

test(
  "S2 Mongo cross-process leases exclude competitors and fence stale release tokens",
  { skip: !isolated && "requires disposable app_ci MongoDB", timeout: 30000 },
  async () => {
    const dbUri = uri.replace(/app_ci$/, "app_ci_s2_lease");
    const children = [];
    await mongoose.connect(dbUri);
    try {
      await mongoose.connection.dropDatabase();
      await Lease.init();
      const a = leaseWorker(dbUri),
        b = leaseWorker(dbUri);
      children.push(a.child, b.child);
      assert.equal((await a.receive()).type, "ready");
      assert.equal((await b.receive()).type, "ready");
      const deviceId = new mongoose.Types.ObjectId().toString();
      a.child.send({ type: "reserve", deviceId, session: "session-a" });
      b.child.send({ type: "reserve", deviceId, session: "session-b" });
      const results = await Promise.all([a.receive(), b.receive()]);
      assert.equal(results.filter(x => x.type === "reserved").length, 1);
      assert.equal(results.filter(x => x.code === "ANDROID_AUTOMATION_DEVICE_LOCKED").length, 1);
      const token = results.find(x => x.type === "reserved").token;
      await release(deviceId, crypto.randomUUID());
      assert.equal((await Lease.findById(deviceId).lean()).token, token);
      assert((await Lease.findById(deviceId).lean()).expiresAt > new Date());
      await Lease.updateOne({ _id: deviceId }, { $set: { expiresAt: new Date(0) } });
      const replacement = await reserve(deviceId, "replacement");
      await release(deviceId, token);
      const current = await Lease.findById(deviceId).lean();
      assert.equal(current.token, replacement);
      assert(current.expiresAt > new Date());
      await release(deviceId, replacement);
      assert((await Lease.findById(deviceId).lean()).expiresAt <= new Date());
    } finally {
      for (const child of children) child.kill();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);

test(
  "S2 real HTTP/auth/Mongo/Socket transport handles revisions, JS runs, unknown outcomes and privacy",
  { skip: !isolated && "requires disposable app_ci MongoDB", timeout: 60000 },
  async () => {
    await mongoose.connect(uri.replace(/app_ci$/, "app_ci_s2_api"));
    let server, io, agent;
    try {
      await mongoose.connection.dropDatabase();
      await Promise.all([Lease.init(), Script.init(), Run.init(), Command.init()]);
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false
      });
      const password = "s2-admin-device-fixture-password";
      const admin = await User.create({
        name: "S2 Admin",
        username: "s2admin",
        email: "s2@example.invalid",
        passwordHash: require("bcrypt").hashSync(password, 8),
        role: "admin",
        settings: { loginAlerts: false }
      });
      const ordinary = await User.create({
        name: "S2 User",
        username: "s2user",
        email: "s2user@example.invalid",
        passwordHash: "unused",
        role: "user",
        settings: { loginAlerts: false }
      });
      const scoped = await User.create({
        name: "S2 operator",
        username: "s2operator",
        email: "s2operator@example.invalid",
        passwordHash: "unused",
        role: "moderator",
        permissions: { admin: ["android.read", "android.write"] },
        settings: { loginAlerts: false }
      });
      const sessionRequest = { ip: "127.0.0.1", get: () => "s2-test" };
      const token = (await auth.createSession(admin, sessionRequest)).token;
      const secondToken = (await auth.createSession(admin, sessionRequest)).token;
      const userToken = (await auth.createSession(ordinary, sessionRequest)).token;
      const scopedToken = (await auth.createSession(scoped, sessionRequest)).token;
      const verified = await auth.verifySession(token);
      server = require("node:http").createServer(createApp());
      io = new (require("socket.io").Server)(server);
      devices.init(io);
      await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      const request = async (route, method = "GET", body, credential = token) => {
        const response = await deviceFetch(base + "/api/admin/android-automation" + route, {
          method,
          headers: {
            ...(credential ? { authorization: "Bearer " + credential } : {}),
            "content-type": "application/json"
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) })
        });
        return { ...(await response.json()), status: response.status };
      };
      assert.equal((await request("/capabilities", "GET", undefined, null)).status, 401);
      assert.equal((await request("/capabilities", "GET", undefined, userToken)).status, 403);
      assert.equal((await request("/capabilities")).data.javascriptRuntime, "quickjs-wasm");
      assert.equal((await request("/capabilities", "GET", undefined, scopedToken)).status, 200);
      const scopedImport = await request(
        "/import",
        "POST",
        {
          workflow: {
            formatVersion: 1,
            id: "scoped_demo",
            title: "Scoped test",
            scopes: ["ui.read"],
            steps: [{ type: "sleep", ms: 0 }]
          }
        },
        scopedToken
      );
      assert.equal(scopedImport.status, 201, "Android grants must not require unrelated system grants");
      const cookies = await httpClient(base, token);
      const csrf = await fetch(base + "/api/admin/android-automation/import", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: "auth_token=" + token },
        body: "{}"
      });
      assert.equal(csrf.status, 403);
      const workflow = {
        formatVersion: 1,
        id: "s2_api_demo",
        title: "S2 API demo",
        scopes: ["ui.read", "ui.control"],
        javascript: 'if(api.readText({text:"S2 private sample"})) api.click({text:"S2 private sample"});'
      };
      const imported = await cookies.request("/api/admin/android-automation/import", "POST", { workflow });
      assert.equal(imported.status, 201, JSON.stringify(imported.payload));
      assert.equal(imported.payload.data.enabled, false);
      const revised = { ...workflow, title: "Revised" };
      const race = await Promise.all([
        request("/s2_api_demo", "PUT", { workflow: revised, expectedRevision: 1 }),
        request("/s2_api_demo", "PUT", { workflow: revised, expectedRevision: 1 })
      ]);
      assert.deepEqual(race.map(x => x.status).sort(), [200, 409]);
      assert.equal((await request("/s2_api_demo?revision=1")).data.workflow.title, "S2 API demo");
      assert.equal((await request("/s2_api_demo/export?format=js")).status, 200);
      await require("../../services/adminDeviceTrust").revokeAll((await Session.findById(verified.sessionId)).user);
      assert.equal((await request("/s2_api_demo/enabled", "POST", { expectedRevision: 2, enabled: true })).status, 403);
      await Session.updateMany(
        { user: admin._id },
        { $set: { reauthenticatedAt: new Date(), adminDevice: null, credentialVerifiedAt: new Date() } }
      );
      const entry = await deviceFetch(base + "/api/auth/admin-access/status", {
        headers: { authorization: "Bearer " + token }
      });
      assert.equal((await entry.json()).data.verified, false, "fresh session timestamps cannot restore revoked trust");
      assert.equal(
        (await cookies.request("/api/auth/admin-access/password", "POST", { currentPassword: password })).status,
        200,
        "explicit Admin verification restores access on this browser"
      );
      assert.equal((await request("/s2_api_demo/enabled", "POST", { expectedRevision: 2, enabled: true })).status, 200);
      const secret = crypto.randomBytes(32).toString("hex");
      const device = await Device.create({
        name: "S2 fixture",
        tokenHash: crypto.createHash("sha256").update(secret).digest("hex"),
        createdBy: admin._id
      });
      agent = await agentClient(base, String(device._id) + "." + secret);
      await until(async () => !!(await Device.findById(device._id).lean()).connectionId);
      const run = await request("/s2_api_demo/run", "POST", { deviceId: String(device._id), revision: 2 });
      assert.equal(run.status, 200, JSON.stringify(run));
      assert.equal(run.data.outputs.value, "S2 private sample");
      assert.deepEqual(
        agent.calls.map(x => x.name),
        ["automation_begin", "inspect", "inspect", "tap_element", "automation_end"]
      );
      const receipt = await request("/runs/" + run.data.runId);
      assert.equal(receipt.data.state, "succeeded");
      assert(!JSON.stringify(receipt).includes("S2 private sample"));
      assert.equal((await request("/runs/" + run.data.runId, "GET", undefined, secondToken)).status, 404);
      assert.equal((await request("/runs", "GET", undefined, secondToken)).data.items.length, 0);
      agent.setBeforeResult(async () => {
        await User.updateOne({ _id: admin._id }, { $set: { role: "user" } });
      });
      const revoked = await request("/s2_api_demo/run", "POST", { deviceId: String(device._id), revision: 2 });
      assert.equal(revoked.status, 500);
      assert.equal(agent.calls.length, 6, "revoked grants must prevent tap after initial lock acquisition");
      await User.updateOne({ _id: admin._id }, { $set: { role: "admin" } });
      await Lease.updateOne({ _id: String(device._id) }, { $set: { expiresAt: new Date(0) } });
      agent.setBeforeResult(null);
      agent.setUnknown(true);
      const uncertain = await request("/s2_api_demo/run", "POST", { deviceId: String(device._id), revision: 2 });
      assert.equal(uncertain.status, 500);
      assert.equal(agent.calls.length, 7);
      assert((await Lease.findById(String(device._id)).lean()).expiresAt > new Date());
      const history = await request("/runs");
      assert(history.data.items.some(x => x.state === "unknown"));
      assert(!JSON.stringify(await Run.find().lean()).includes("S2 private sample"));
      const manual = await deviceFetch(base + "/api/admin/android-devices/" + device._id + "/commands", {
        method: "POST",
        headers: { authorization: "Bearer " + token, "content-type": "application/json" },
        body: JSON.stringify({ requestId: crypto.randomUUID(), name: "inspect", args: {} })
      });
      // The manual endpoint is asserted below through the real service if its route changes.
      assert.equal(manual.status, 409);
      await assert.rejects(() =>
        devices.dispatch(
          {
            user: admin,
            authSessionId: verified.sessionId,
            body: { requestId: crypto.randomUUID(), name: "inspect", args: {} },
            get: () => ""
          },
          String(device._id)
        )
      );
      assert.equal(agent.calls.length, 7);
      await Session.updateOne({ _id: verified.sessionId }, { $set: { revokedAt: new Date() } });
      assert.equal((await request("/capabilities")).status, 401);
    } finally {
      agent?.ws.close();
      if (io) await new Promise(resolve => io.close(resolve));
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);

test(
  "S3 history cursor preserves actor/session privacy and equal-time ordering across pages",
  { skip: !isolated && "requires disposable app_ci MongoDB", timeout: 20000 },
  async () => {
    await mongoose.connect(uri.replace(/app_ci$/, "app_ci_s3_pagination"));
    try {
      await mongoose.connection.dropDatabase();
      await Run.init();
      const actor = new mongoose.Types.ObjectId(),
        device = new mongoose.Types.ObjectId();
      const req = { user: { _id: actor, role: "admin" }, authSessionId: "s3-session", query: { limit: "10" } };
      const scripts = require("../../services/androidAutomationScripts");
      const createdAt = new Date("2026-01-01T00:00:00Z");
      const rows = Array.from({ length: 27 }, () => ({
        _id: crypto.randomUUID(),
        scriptId: "s3_pagination",
        revision: 1,
        device,
        actor,
        session: "s3-session",
        state: "succeeded",
        createdAt,
        expiresAt: new Date(Date.now() + 86400000)
      }));
      await Run.insertMany([...rows, { ...rows[0], _id: crypto.randomUUID(), session: "other-session" }]);
      const first = await scripts.runHistory(req);
      assert.equal(first.items.length, 10);
      assert.equal(first.hasMore, true);
      await Run.create({ ...rows[0], _id: crypto.randomUUID(), createdAt: new Date() });
      const seen = first.items.map(x => x.id);
      let cursor = first.cursor;
      while (cursor) {
        const page = await scripts.runHistory({ ...req, query: { limit: "10", cursor } });
        seen.push(...page.items.map(x => x.id));
        cursor = page.cursor;
      }
      assert.deepEqual(
        seen,
        rows
          .map(x => x._id)
          .sort()
          .reverse()
      );
      assert.equal(new Set(seen).size, 27);
      assert.equal((await scripts.runHistory({ ...req, authSessionId: "unrelated" })).items.length, 0);
      await assert.rejects(() => scripts.runHistory({ ...req, query: { cursor: "bad" } }));
      await assert.rejects(() => scripts.runHistory({ ...req, query: { limit: "100" } }));
    } finally {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
