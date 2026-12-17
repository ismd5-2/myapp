"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID, randomBytes } = require("node:crypto");
const mongoose = require("mongoose");
const Device = require("../../models/AndroidDevice");
const Lease = require("../../models/AndroidAutomationLease");
const Task = require("../../models/SystemTask");
const { Connection, Run, Proposal, Schedule } = require("../../models/Mika");
const jobs = require("../../services/mika/jobs");
const transport = require("../../services/mika/transport");
const p = require("../../services/mika/policy");
const delegation = require("../../services/mika/delegation");
const mongo = process.env.MONGO_URI;
const oid = () => new mongoose.Types.ObjectId();
test(
  "Mika • real replica set, mocked handset, lost receipt, cross-owner, shared locks and stop acknowledgement",
  {
    skip:
      !/^mongodb:\/\/127\.0\.0\.1:(27017|27841)\/app_ci(\?directConnection=true)?$/.test(mongo || "") &&
      "requires disposable local replica set",
    timeout: 60000
  },
  async t => {
    await mongoose.connect(mongo, { dbName: "app_ci_mika_" + randomBytes(8).toString("hex") });
    t.after(async () => {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    });
    const original = { ...process.env };
    t.after(() => {
      for (const k of ["MIKA_ENABLED", "MIKA_MCP_INBOUND", "MIKA_SCHEDULES", "TOTP_ENCRYPTION_KEY"])
        if (original[k] === undefined) delete process.env[k];
        else process.env[k] = original[k];
    });
    Object.assign(process.env, {
      MIKA_ENABLED: "1",
      MIKA_MCP_INBOUND: "1",
      MIKA_SCHEDULES: "1",
      TOTP_ENCRYPTION_KEY: randomBytes(32).toString("hex")
    });
    await Promise.all(
      [Connection, Device, Lease, Run, Proposal, Schedule, Task, require("../../models/AuditLog")].map(m => m.init())
    );
    const owner = oid(),
      ctx = { user: { role: "admin", _id: owner } },
      other = { user: { role: "admin", _id: oid() } };
    async function phone(name) {
      const d = await Device.create({ name, createdBy: owner, tokenHash: randomUUID() });
      return (
        await Connection.create({
          owner,
          device: d._id,
          revision: randomUUID(),
          pin: randomUUID(),
          confirmed: true,
          expected: "0.6.21",
          verifiedAt: new Date(),
          capabilities: ["tasks", "task_recovery", "task_steer"]
        })
      ).toObject();
    }
    const a = await phone("lab-A"),
      b = await phone("lab-B");
    let sent = 0,
      status = "running",
      lost = true;
    t.mock.method(transport, "api", () => ({
      start: async id => {
        sent++;
        if (lost) throw Error("receipt lost");
        return { task_id: id, status: "running" };
      },
      read: async id => ({ task_id: id, status, answer: "0.6.21", step: 2 }),
      action: async id => ({ task_id: id, accepted: true })
    }));
    const opts = { request: randomUUID() };
    await assert.rejects(jobs.launch(other, a, opts));
    const first = await Promise.all([jobs.launch(ctx, a, opts), jobs.launch(ctx, a, opts)]);
    assert.equal(first[0].id, first[1].id);
    assert.equal(sent, 1);
    const run = await Run.findById(first[0].id).lean();
    assert.equal(run.status, "unknown");
    assert.ok(await Lease.exists({ _id: String(a.device), token: run.uuid }));
    await assert.rejects(jobs.launch(ctx, a, { request: randomUUID() }));
    await assert.rejects(jobs.operate(other, run._id, "cancel"));
    await assert.rejects(
      require("../../services/androidAutomationLeaseGuard").assertDispatchAllowed({}, String(a.device), "other")
    );
    lost = false;
    const second = await jobs.launch(ctx, b, { request: randomUUID() });
    assert.equal(second.status, "running");
    const restored = await jobs.operate(ctx, run._id, "read");
    assert.equal(restored.status, "running");
    assert.equal(sent, 2);
    const actions = require("../../services/tasks/nativeActions");
    const activeTask = await Task.findOne({ sourceNamespace: "mika", sourceId: String(run._id) }).lean();
    assert.equal(actions.adapter(activeTask), actions.adapter({ ...activeTask }));
    assert.equal(actions.control(activeTask, ctx.user).cancel, true);
    const stopping = await jobs.operate(ctx, run._id, "cancel");
    assert.equal(stopping.stop, true);
    assert.equal(stopping.status, "running");
    status = "cancelled";
    await jobs.poll(await Run.findById(run._id).lean());
    assert.equal((await Run.findById(run._id)).status, "cancelled");
    assert.ok(!(await Lease.exists({ _id: String(a.device), expiresAt: { $gt: new Date() } })));
    status = "done";
    const completed = await jobs.operate(ctx, second.id, "read");
    assert.equal(completed.verified, true);
    const projected = await Task.findOne({ sourceNamespace: "mika", sourceId: second.id }).lean();
    assert.equal(projected?.status, "success");
    assert.equal(require("../../services/tasks/access").canReadTask(other.user, projected), false);
    assert.equal(require("../../services/tasks/access").canReadTask(ctx.user, projected), true);
    const client = {
      _id: "mcpc_" + randomUUID(),
      tool: "mika_task_propose",
      owner,
      mikaDevice: a.device,
      binding: p.binding(a),
      generation: randomUUID(),
      grant: { revision: "r1" }
    };
    const event = { eventId: randomUUID() };
    const proposal = await delegation.call(ctx.user, client, "mika_task_propose", event);
    assert.equal(proposal.state, "pending");
    assert.equal((await delegation.call(ctx.user, client, "mika_task_propose", event)).id, proposal.id);
    await assert.rejects(delegation.call(other.user, client, "mika_task_status", proposal));
    await assert.rejects(delegation.call(ctx.user, { ...client, _id: "other" }, "mika_task_status", proposal));
    await assert.rejects(delegation.decide(ctx, proposal.id, true));
    assert.equal(sent, 2);
    const rule = (
      await Schedule.create({
        ...jobs.scope(a),
        digest: p.binding(a),
        adminDevice: oid(),
        nonce: randomUUID(),
        hour: 8,
        enabled: true,
        until: new Date(Date.now() + 60000),
        next: new Date(Date.now() - 1000),
        origin: "https://lab.invalid"
      })
    ).toObject();
    const access = require("../../services/mcp/policy");
    t.mock.method(access, "origin", () => rule.origin);
    t.mock.method(access, "backgroundActor", async () => ctx.user);
    const worker = require("../../services/mika/worker");
    await Promise.all([worker.schedule(rule, { assertLease() {} }), worker.schedule(rule, { assertLease() {} })]);
    assert.equal(sent, 3);
    assert.equal(await Run.countDocuments({ source: "schedule" }), 1);
  }
);
