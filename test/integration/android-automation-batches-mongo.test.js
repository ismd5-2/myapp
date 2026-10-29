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
const manager = require("../../services/androidAutomationBatchManager");
const Batch = require("../../models/AndroidAutomationBatch");
const { fork } = require("node:child_process");
const path = require("node:path");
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
  "S7 Mongo/HTTP/Socket: claims, replay, continuous Stop, offline/reconnect and authorization",
  { skip: !isolated && "requires disposable app_ci", timeout: 90000 },
  async () => {
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_s7_batches" });
    let server, io;
    const agents = [];
    try {
      await mongoose.connection.dropDatabase();
      await Promise.all([Batch.init(), Script.init(), Run.init(), Lease.init(), Command.init()]);
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false
      });
      const [owner, other, reader] = await User.create(
        ["owner", "other", "reader"].map(name => ({
          name: "S7 " + name,
          username: "s7_" + name,
          email: "s7_" + name + "@example.invalid",
          passwordHash: "unused",
          role: "moderator",
          permissions: { admin: name === "reader" ? ["android.read"] : ["android.read", "android.write"] },
          settings: { loginAlerts: false }
        }))
      );
      const credentials = await Promise.all(
        [owner, other, reader].map(async u => (await auth.createSession(u, { ip: "127.0.0.1", get: () => "s7" })).token)
      );
      const [token, otherToken, readerToken] = credentials,
        verified = await auth.verifySession(token);
      server = require("node:http").createServer(createApp());
      io = new (require("socket.io").Server)(server);
      devices.init(io);
      await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      const request = async (p, method = "GET", body, credential = token) => {
        const r = await deviceFetch(base + "/api/admin/android-automation" + p, {
          method,
          headers: { authorization: "Bearer " + credential, "content-type": "application/json" },
          ...(body === undefined ? {} : { body: JSON.stringify(body) })
        });
        return { ...(await r.json()), status: r.status };
      };
      const secrets = [0, 1, 2].map(() => crypto.randomBytes(32).toString("hex"));
      const rows = await Device.create(
        secrets.map((secret, i) => ({
          name: "S7 fixture " + i,
          tokenHash: crypto.createHash("sha256").update(secret).digest("hex"),
          createdBy: owner._id
        }))
      );
      const connect = async i => {
        const a = await agentClient(base, String(rows[i]._id) + "." + secrets[i]);
        agents.push(a);
        await until(async () => devices.automationOnline(String(rows[i]._id)));
        return a;
      };
      const [a, b] = await Promise.all([connect(0), connect(1)]);
      const workflow = {
        formatVersion: 1,
        id: "batch_demo",
        title: "Batch demo",
        scopes: ["ui.read"],
        steps: [{ type: "command", operation: "ui.inspect" }]
      };
      assert.equal((await request("/import", "POST", { workflow })).status, 201);
      assert.equal((await request("/batch_demo/enabled", "POST", { expectedRevision: 1, enabled: true })).status, 200);
      const plan = (ids = [rows[0]._id], extra = {}) => ({
        scriptId: "batch_demo",
        revision: 1,
        devices: ids.map(String),
        maxParallel: 1,
        continuous: false,
        requestId: crypto.randomUUID(),
        ...extra
      });
      const create = async payload => {
        const r = await request("/batches", "POST", payload);
        assert.equal(r.status, 201, JSON.stringify(r));
        return r.data;
      };
      // Device-side acquire/release makes each iteration a little longer; the
      // integration probe must not flood its own rate limiter with 10ms polling.
      const info = async id => {
        await new Promise(resolve => setTimeout(resolve, 180));
        const response = await request("/batches/" + id);
        assert.equal(response.status, 200, "batch detail must remain readable");
        return response.data;
      };
      const settle = async (id, state, timeoutMs = 20000) =>
        until(async () => {
          const r = await info(id);
          return r.items.every(j => j.state === state) && r;
        }, timeoutMs);
      const payload = plan();
      assert.equal((await request("/batches", "POST", payload, readerToken)).status, 403);
      const noCsrf = await fetch(base + "/api/admin/android-automation/batches", {
        method: "POST",
        headers: { cookie: "auth_token=" + token, "content-type": "application/json" },
        body: JSON.stringify(payload)
      });
      assert.equal(noCsrf.status, 403);
      const duplicate = await Promise.all([create(payload), create(payload)]);
      assert.equal(duplicate[0].id, duplicate[1].id);
      assert.equal(await Batch.countDocuments({ _id: payload.requestId }), 1);
      assert.equal((await request("/batches", "POST", { ...payload, continuous: true })).status, 409);
      assert.equal((await request("/batches/" + payload.requestId, "GET", undefined, otherToken)).status, 404);
      assert.equal(
        (await request("/batches/" + payload.requestId + "/cancel", "POST", { expectedRevision: 1 }, otherToken))
          .status,
        409
      );
      const race = async deviceIds => {
        const batch = await create(plan([...new Set(deviceIds.map(String))], { maxParallel: 1 }));
        const results = await Promise.all(
          deviceIds.map(
            deviceId =>
              new Promise((resolve, reject) => {
                const child = fork(
                  path.join(__dirname, "../helpers/android-automation-batch-worker.js"),
                  [batch.id, String(deviceId)],
                  { stdio: ["ignore", "ignore", "pipe", "ipc"] }
                );
                let result;
                let errors = "";
                child.stderr.on("data", d => (errors += d));
                child.on("message", m => (result = m));
                child.on("error", reject);
                child.on("exit", code => (code === 0 ? resolve(result) : reject(Error(errors || "child failed"))));
              })
          )
        );
        assert.equal(results.filter(Boolean).length, 1);
        await Batch.updateOne(
          { _id: batch.id },
          { $set: { "jobs.$[j].leaseUntil": new Date(0) } },
          { arrayFilters: [{ "j.state": "running" }] }
        );
        const recovered = await info(batch.id);
        assert.equal(recovered.items.filter(j => j.state === "unknown").length, 1);
        await request("/batches/" + batch.id + "/cancel", "POST", { expectedRevision: 1 });
      };
      await race([rows[0]._id, rows[0]._id]);
      await race([rows[0]._id, rows[1]._id]);
      let release;
      const gate = new Promise(resolve => (release = resolve));
      a.setBeforeResult(() => gate);
      b.setBeforeResult(() => gate);
      await request("/batches/" + payload.requestId + "/cancel", "POST", { expectedRevision: 1 });
      const parallel = await create(plan([rows[0]._id, rows[1]._id], { maxParallel: 2 }));
      await manager.init();
      await until(async () => (await info(parallel.id)).counts.running === 2);
      assert.equal((await Batch.findById(parallel.id).lean()).expiresAt, null);
      release();
      await settle(parallel.id, "succeeded");
      a.setBeforeResult(null);
      b.setBeforeResult(null);
      assert(!JSON.stringify(await Run.find().lean()).includes("private-trigger-output"));
      const offline = await create(plan([rows[2]._id], { offlinePolicy: "skip" }));
      await settle(offline.id, "skipped");
      const waiting = await create(plan([rows[2]._id]));
      await settle(waiting.id, "waiting");
      const c = await connect(2);
      await settle(waiting.id, "succeeded");
      const next = await create(plan([rows[2]._id], { startWhen: "next_online" }));
      await settle(next.id, "waiting");
      const oldCalls = c.calls.length;
      await manager.tick();
      assert.equal(c.calls.length, oldCalls);
      c.ws.close();
      await until(async () => !devices.automationOnline(String(rows[2]._id)));
      await connect(2);
      await settle(next.id, "succeeded");
      const continuous = await create(plan([rows[0]._id], { continuous: true }));
      await until(async () => (await info(continuous.id)).items[0].completed >= 3, 15000);
      assert.equal(
        (await request("/batches/" + continuous.id + "/cancel", "POST", { expectedRevision: 1 })).status,
        200
      );
      // Continuous batches may need longer to propagate cancellation under CI load
      await settle(continuous.id, "cancelled", 40000);
      const stopped = a.calls.length;
      await manager.tick();
      assert.equal(a.calls.length, stopped);
      // The cancelled continuous job keeps the device lease when its abort
      // lands mid-command (an uncertain outcome retains the lease until TTL).
      // Without clearing it, the next batch hits DEVICE_BUSY and lands in
      // "skipped", so it can never settle to "unknown".
      await Lease.updateOne({ _id: String(rows[0]._id) }, { $set: { expiresAt: new Date(0) } });
      a.setUnknown(true);
      const unknown = await create(plan());
      await settle(unknown.id, "unknown");
      const afterUnknown = a.calls.length;
      await manager.tick();
      assert.equal(a.calls.length, afterUnknown);
      assert(new Date((await Lease.findById(String(rows[0]._id)).lean()).expiresAt) > new Date());

      const busyPreview = await request("/batches/preview", "POST", plan());
      assert.equal(busyPreview.data.devices[0].state, "busy");
      const forever = {
        formatVersion: 1,
        id: "batch_forever",
        title: "Forever",
        executionMode: "continuous",
        scopes: ["ui.read"],
        steps: [{ type: "repeat", times: "forever", steps: [{ type: "sleep", ms: 5 }] }]
      };
      assert.equal((await request("/import", "POST", { workflow: forever })).status, 201);
      assert.equal(
        (await request("/batch_forever/enabled", "POST", { expectedRevision: 1, enabled: true })).status,
        200
      );
      const long = await create({ ...plan([rows[1]._id]), scriptId: "batch_forever" });
      await until(async () => !!(await Batch.findById(long.id).lean()).jobs[0].runId);
      const runId = (await Batch.findById(long.id).lean()).jobs[0].runId;
      await Run.updateOne({ _id: runId }, { $set: { createdAt: new Date(Date.now() - 200000) } });
      await request("/runs");
      const liveRun = await Run.findById(runId).lean();
      assert.equal(liveRun.state, "running");
      assert.equal(liveRun.expiresAt, null);
      assert.equal((await request("/batches/" + long.id + "/cancel", "POST", { expectedRevision: 1 })).status, 200);
      await settle(long.id, "cancelled");
      const stale = await create(plan([rows[1]._id], { startWhen: "next_online" }));
      await settle(stale.id, "waiting");
      await Script.updateOne({ _id: "batch_demo" }, { $set: { enabled: false } });
      await Batch.updateOne({ _id: stale.id }, { $set: { "jobs.0.nextAt": new Date(0) } });
      // tick is intentionally nonblocking when another scan is active. Observe
      // the persisted outcome instead of assuming this call owned the scan.
      await until(async () => {
        await manager.tick();
        return (await Batch.findById(stale.id).lean()).jobs[0].reason === "SCRIPT_REVISION_CHANGED";
      });
      assert.equal((await Batch.findById(stale.id).lean()).jobs[0].reason, "SCRIPT_REVISION_CHANGED");
      await Script.updateOne({ _id: "batch_demo" }, { $set: { enabled: true } });
      // Multiple real cursor pages, including the per-device detail list.
      const manyJobs = Array.from({ length: 25 }, () => ({
        deviceId: new mongoose.Types.ObjectId(),
        state: "cancelled"
      }));
      const many = await Batch.create({
        _id: crypto.randomUUID(),
        scriptId: "batch_demo",
        scriptRevision: 1,
        maxParallel: 1,
        session: String(verified.sessionId),
        digest: "fixture",
        createdBy: owner._id,
        cancelled: true,
        jobs: manyJobs
      });
      let cursor = null,
        all = [];
      do {
        const page = await request("/batches/" + many._id + (cursor ? "?cursor=" + cursor : ""));
        assert.equal(page.status, 200);
        all.push(...page.data.items.map(j => j.deviceId));
        cursor = page.data.cursor;
      } while (cursor);
      assert.equal(new Set(all).size, 25);
      cursor = null;
      all = [];
      do {
        const page = await request("/batches" + (cursor ? "?cursor=" + cursor : ""));
        assert.equal(page.status, 200);
        all.push(...page.data.items.map(j => j.id));
        cursor = page.data.cursor;
      } while (cursor);
      assert.equal(new Set(all).size, await Batch.countDocuments({ createdBy: owner._id }));
      const revoked = await create(plan([rows[2]._id], { startWhen: "next_online" }));
      await settle(revoked.id, "waiting");
      await Session.updateOne({ _id: verified.sessionId }, { $set: { revokedAt: new Date() } });
      await Batch.updateOne({ _id: revoked.id }, { $set: { "jobs.0.nextAt": new Date(0) } });
      await manager.tick();
      assert.equal((await Batch.findById(revoked.id).lean()).jobs[0].reason, "AUTHORIZATION_EXPIRED");
      assert.equal(a.calls.length, afterUnknown);
    } finally {
      await manager.stop();
      for (const a of agents) a.ws.close();
      devices.close();
      if (io) await new Promise(resolve => io.close(resolve));
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
