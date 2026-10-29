const { deviceFetch } = require("../helpers/core-client");
("use strict");
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const createApp = require("../../app");
const User = require("../../models/User");
const Session = require("../../models/AuthSession");
const Trigger = require("../../models/AndroidAutomationTrigger");
const Receipt = require("../../models/AndroidAutomationTriggerReceipt");
const Script = require("../../models/AndroidAutomationScript");
const Run = require("../../models/AndroidAutomationRun");
const Device = require("../../models/AndroidDevice");
const Command = require("../../models/AndroidCommand");
const Lease = require("../../models/AndroidAutomationLease");
const auth = require("../../services/auth");
const devices = require("../../services/androidDevices");
const manager = require("../../services/androidAutomationTriggerManager");
const { until } = require("../helpers/core-client");
const isolated = process.env.MONGO_URI === "mongodb://127.0.0.1:27017/app_ci";

async function agentClient(base, token) {
  const ws = new WebSocket(base.replace(/^http/, "ws") + "/socket.io/?EIO=4&transport=websocket");
  const calls = [];
  let beforeResult = null,
    unknown = false;
  const send = (event, data) => ws.send("42/android-agent," + JSON.stringify([event, data]));
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("agent timeout")), 5000);
    ws.addEventListener("message", async event => {
      const packet = String(event.data);
      if (packet.startsWith("0")) ws.send("40/android-agent," + JSON.stringify({ token }));
      else if (packet.startsWith("40/android-agent,")) {
        send("ready", { model: "S5 fixture", androidSdk: 35 });
        clearTimeout(timer);
        resolve();
      } else if (packet === "2") ws.send("3");
      else if (packet.startsWith("42/android-agent,")) {
        const [event, cmd] = JSON.parse(packet.slice("42/android-agent,".length));
        if (event !== "command") return;
        calls.push(cmd);
        if (beforeResult) await beforeResult();
        send("result", {
          requestId: cmd.requestId,
          ok: !unknown,
          unknown,
          ...(cmd.name === "inspect" && !unknown
            ? {
                data: {
                  snapshotId: crypto.randomUUID(),
                  timestampMs: Date.now(),
                  elements: [
                    { id: "e1", text: "private-trigger-output", bounds: [0, 0, 10, 10], enabled: true, clickable: true }
                  ]
                }
              }
            : {})
        });
      }
    });
    ws.addEventListener("error", reject, { once: true });
  });
  return {
    ws,
    calls,
    setBeforeResult(fn) {
      beforeResult = fn;
    },
    setUnknown(value) {
      unknown = value;
    }
  };
}
test(
  "S5 real Mongo/HTTP/Socket: disabled defaults, ownership/CAS, signed replay fencing, scheduling and live cancellation",
  { skip: !isolated && "requires disposable app_ci", timeout: 60000 },
  async () => {
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_s5_triggers" });
    let server, io, agent;
    try {
      await mongoose.connection.dropDatabase();
      await Promise.all([Trigger.init(), Receipt.init(), Script.init(), Run.init(), Lease.init(), Command.init()]);
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false
      });
      const [owner, other, reader] = await User.create(
        ["owner", "other", "reader"].map(name => ({
          name: "S5 " + name,
          username: "s5_" + name,
          email: "s5_" + name + "@example.invalid",
          passwordHash: "unused",
          role: "moderator",
          permissions: { admin: name === "reader" ? ["android.read"] : ["android.read", "android.write"] },
          settings: { loginAlerts: false }
        }))
      );
      const token = (await auth.createSession(owner, { ip: "127.0.0.1", get: () => "s5" })).token;
      const otherToken = (await auth.createSession(other, { ip: "127.0.0.1", get: () => "s5" })).token;
      const readerToken = (await auth.createSession(reader, { ip: "127.0.0.1", get: () => "s5" })).token;
      const verified = await auth.verifySession(token);
      server = require("node:http").createServer(createApp());
      io = new (require("socket.io").Server)(server);
      devices.init(io);
      await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      const request = async (path, method = "GET", body, credential = token) => {
        const r = await deviceFetch(base + "/api/admin/android-automation" + path, {
          method,
          headers: { authorization: "Bearer " + credential, "content-type": "application/json" },
          ...(body === undefined ? {} : { body: JSON.stringify(body) })
        });
        return { ...(await r.json()), status: r.status };
      };
      const secret = crypto.randomBytes(32).toString("hex"),
        device = await Device.create({
          name: "S5 device",
          tokenHash: crypto.createHash("sha256").update(secret).digest("hex"),
          createdBy: owner._id
        });
      agent = await agentClient(base, String(device._id) + "." + secret);
      await until(async () => !!(await Device.findById(device._id).lean()).connectionId);
      const workflow = {
        formatVersion: 1,
        id: "trigger_demo",
        title: "Trigger demo",
        scopes: ["ui.read"],
        javascript: 'api.command("ui.inspect"); api.command("ui.inspect");'
      };
      assert.equal((await request("/import", "POST", { workflow })).status, 201);
      assert.equal(
        (await request("/trigger_demo/enabled", "POST", { expectedRevision: 1, enabled: true })).status,
        200
      );
      const payload = { type: "webhook", scriptId: "trigger_demo", deviceId: String(device._id), enabled: false };
      assert.equal((await request("/triggers", "POST", { ...payload, enabled: true })).status, 400);
      assert.equal((await request("/triggers", "POST", payload, readerToken)).status, 403);
      const created = await request("/triggers", "POST", payload);
      assert.equal(created.status, 201, JSON.stringify(created));
      let row = created.data;
      assert.equal(row.enabled, false);
      assert.equal(row.secret.length, 64);
      assert(!JSON.stringify((await request("/triggers")).data).includes(row.secret));
      assert(!JSON.stringify(await Trigger.find().select("+secretCipher").lean()).includes(row.secret));
      assert.equal((await request("/triggers", "GET", undefined, otherToken)).data.items.length, 0);
      assert.equal(
        (await request("/triggers/" + row.id, "PATCH", { expectedRevision: 1, enabled: true }, otherToken)).status,
        404
      );
      const noCsrf = await fetch(base + "/api/admin/android-automation/triggers", {
        method: "POST",
        headers: { cookie: "auth_token=" + token, "content-type": "application/json" },
        body: JSON.stringify(payload)
      });
      assert.equal(noCsrf.status, 403);
      const armed = await request("/triggers/" + row.id, "PATCH", { expectedRevision: 1, enabled: true });
      assert.equal(armed.status, 200);
      row = { ...row, ...armed.data };
      assert.equal(
        (await request("/triggers/" + row.id, "PATCH", { expectedRevision: 1, enabled: false })).status,
        409
      );
      const deliver = async (secret, body = { timestamp: Date.now(), nonce: crypto.randomUUID() }, signature) => {
        const raw = JSON.stringify(body);
        const r = await fetch(base + row.webhookPath, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-automation-signature":
              signature || "sha256=" + crypto.createHmac("sha256", secret).update(raw).digest("hex")
          },
          body: raw
        });
        return { ...(await r.json()), status: r.status };
      };
      assert.equal((await deliver(row.secret, undefined, "sha256=" + "0".repeat(64))).status, 401);
      assert.equal(
        (await deliver(row.secret, { timestamp: Date.now() - 600000, nonce: crypto.randomUUID() })).status,
        401
      );
      const body = { timestamp: Date.now(), nonce: crypto.randomUUID() };
      const results = await Promise.all([deliver(row.secret, body), deliver(row.secret, body)]);
      assert.deepEqual(results.map(x => x.status).sort(), [200, 409]);
      assert.deepEqual(
        agent.calls.map(call => call.name),
        ["automation_begin", "inspect", "inspect", "automation_end"]
      );
      assert.equal(results.find(x => x.status === 200).data.state, "ok");
      assert(!JSON.stringify(results).includes("private-trigger-output"));
      const rotated = await request("/triggers/" + row.id, "PATCH", {
        expectedRevision: row.revision,
        rotateSecret: true
      });
      assert.equal(rotated.status, 200);
      assert.equal(rotated.data.enabled, false);
      const oldSecret = row.secret;
      row = { ...row, ...rotated.data };
      const rearmed = await request("/triggers/" + row.id, "PATCH", { expectedRevision: row.revision, enabled: true });
      row = { ...row, ...rearmed.data };
      assert.equal((await deliver(oldSecret)).status, 401);
      // Turning off during the first receipt fences the second command.
      agent.setBeforeResult(async () => {
        await Trigger.updateOne({ _id: row.id }, { $set: { enabled: false }, $inc: { revision: 1 } });
      });
      const count = agent.calls.length;
      const stopped = await deliver(row.secret);
      assert.equal(stopped.status, 200);
      assert.notEqual(stopped.data.state, "ok");
      assert.deepEqual(
        agent.calls.slice(count).map(call => call.name),
        ["automation_begin", "automation_end"],
        "disabled workflow must release its device lock without executing UI actions"
      );
      agent.setBeforeResult(null);
      await Lease.updateOne({ _id: String(device._id) }, { $set: { expiresAt: new Date(0) } });
      // Interval claims advance before execution and skip a missed backlog.
      const interval = await request("/triggers", "POST", { ...payload, type: "interval", intervalMs: 3600000 });
      assert.equal(interval.status, 201);
      const enabledInterval = await request("/triggers/" + interval.data.id, "PATCH", {
        expectedRevision: 1,
        enabled: true
      });
      assert.equal(enabledInterval.status, 200);
      const editedInterval = await request("/triggers/" + interval.data.id, "PATCH", {
        expectedRevision: enabledInterval.data.revision,
        intervalMs: 7200000
      });
      assert.equal(editedInterval.status, 200);
      assert.equal(editedInterval.data.enabled, false);
      assert.equal(editedInterval.data.intervalMs, 7200000);
      assert.equal(
        (
          await request("/triggers/" + interval.data.id, "PATCH", {
            expectedRevision: editedInterval.data.revision,
            enabled: true
          })
        ).status,
        200
      );
      await Trigger.updateOne({ _id: interval.data.id }, { $set: { nextRunAt: new Date(Date.now() - 5 * 3600000) } });
      const runCount = await Run.countDocuments();
      const workers = [0, 1].map(() =>
        require("node:child_process").fork(
          require("node:path").join(__dirname, "../helpers/android-automation-trigger-worker.js"),
          [],
          { env: process.env, stdio: ["ignore", "ignore", "pipe", "ipc"] }
        )
      );
      try {
        await Promise.all(
          workers.map(
            worker =>
              new Promise((resolve, reject) => {
                worker.once("message", resolve);
                worker.once("error", reject);
              })
          )
        );
        const finished = workers.map(
          worker =>
            new Promise((resolve, reject) => {
              worker.once("message", resolve);
              worker.once("error", reject);
            })
        );
        workers.forEach(worker => worker.send({ tick: true }));
        await Promise.all(finished);
        assert.equal(await Run.countDocuments(), runCount + 1, "two processes must claim a due occurrence only once");
      } finally {
        workers.forEach(worker => worker.kill());
      }
      await Trigger.updateOne({ _id: interval.data.id }, { $set: { nextRunAt: new Date(Date.now() - 5 * 3600000) } });
      // Worker processes deliberately have no Android transport; expire only this isolated test lease before the live fixture run.
      await Lease.updateOne({ _id: String(device._id) }, { $set: { expiresAt: new Date(0) } });
      const before = agent.calls.length;
      await Promise.all([manager.tick(), manager.tick()]);
      assert.equal(agent.calls.length, before + 4);
      const scheduled = await Trigger.findById(interval.data.id).lean();
      assert(scheduled.nextRunAt > new Date());
      assert.equal(scheduled.lastResult, "ok");
      await manager.tick();
      assert.equal(agent.calls.length, before + 4);
      const currentWebhook = (await request("/triggers")).data.items.find(item => item.id === row.id);
      const enabledWebhook = await request("/triggers/" + row.id, "PATCH", {
        expectedRevision: currentWebhook.revision,
        enabled: true
      });
      assert.equal(enabledWebhook.status, 200);
      agent.setUnknown(true);
      const uncertainBody = { timestamp: Date.now(), nonce: crypto.randomUUID() };
      const unknown = await deliver(row.secret, uncertainBody);
      assert.equal(unknown.data.state, "unknown");
      assert((await Lease.findById(String(device._id)).lean()).expiresAt > new Date());
      const afterUnknown = agent.calls.length;
      assert.equal((await deliver(row.secret, uncertainBody)).status, 409);
      assert.equal(agent.calls.length, afterUnknown);
      const revised = await request("/trigger_demo", "PUT", {
        workflow: { ...workflow, title: "Revised trigger" },
        expectedRevision: 1
      });
      assert.equal(revised.status, 200);
      assert.equal(
        (await request("/trigger_demo/enabled", "POST", { expectedRevision: 2, enabled: true })).status,
        200
      );
      await Trigger.updateOne({ _id: interval.data.id }, { $set: { nextRunAt: new Date(0) } });
      await manager.tick();
      const revisionBlocked = await Trigger.findById(interval.data.id).lean();
      assert.equal(revisionBlocked.enabled, false);
      assert.equal(revisionBlocked.reason, "SCRIPT_REVISION_CHANGED");
      assert.equal(agent.calls.length, afterUnknown);
      assert.equal(
        (
          await request("/triggers/" + interval.data.id, "PATCH", {
            expectedRevision: revisionBlocked.revision,
            enabled: true
          })
        ).status,
        200
      );
      await Trigger.insertMany(
        Array.from({ length: 23 }, (_, index) => ({
          scriptId: "paging_" + index,
          scriptRevision: 1,
          deviceId: device._id,
          type: "interval",
          intervalMs: 3600000,
          enabled: false,
          session: verified.sessionId,
          createdBy: owner._id,
          updatedBy: owner._id
        }))
      );
      let pageCursor = null;
      const ids = [];
      do {
        const page = await request("/triggers" + (pageCursor ? "?cursor=" + pageCursor : ""));
        assert.equal(page.status, 200);
        assert(page.data.items.length <= 10);
        ids.push(...page.data.items.map(row => row.id));
        pageCursor = page.data.cursor;
      } while (pageCursor);
      assert.equal(ids.length, 25);
      assert.equal(new Set(ids).size, 25);
      // Revoked sessions disable future background execution.
      await Session.updateOne({ _id: verified.sessionId }, { $set: { revokedAt: new Date() } });
      await Trigger.updateOne({ _id: interval.data.id }, { $set: { nextRunAt: new Date(0) } });
      await manager.tick();
      assert.equal(agent.calls.length, afterUnknown);
      assert.equal((await Trigger.findById(interval.data.id).lean()).enabled, false);
      assert(!JSON.stringify(await Run.find().lean()).includes("private-trigger-output"));
    } finally {
      await manager.stop();
      agent?.ws.close();
      devices.close();
      if (io) await new Promise(resolve => io.close(resolve));
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
