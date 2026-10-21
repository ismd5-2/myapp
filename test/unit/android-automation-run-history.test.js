"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const DeviceHost = require("../../services/androidAutomationDeviceHost");
let dispatchBehavior = async (_req, _device, _workflow, options) => {
  await options.onEvent({
    runId: options.runId,
    scriptId: "demo_automation",
    index: "0",
    type: "readText",
    status: "completed",
    sensitiveText: "must-not-log"
  });
  return { runId: options.runId, stepCount: 1, outputs: { secret: "must-not-log" } };
};
// Inject only within this isolated Node test worker, before the service reads execute.
DeviceHost.execute = (...args) => dispatchBehavior(...args);

const scripts = require("../../services/androidAutomationScripts");
const Script = require("../../models/AndroidAutomationScript");
const Run = require("../../models/AndroidAutomationRun");
const Permissions = require("../../services/adminPermissions");
const Audit = require("../../services/audit");

const actor = "507f1f77bcf86cd799439012";
const session = "507f1f77bcf86cd799439011";
const device = "507f191e810c19729de860ea";
const req = { user: { _id: actor }, authSessionId: session };
const workflow = {
  formatVersion: 1,
  id: "demo_automation",
  title: "Demo",
  scopes: ["ui.read"],
  steps: [{ type: "readText", selector: { text: "Ready" }, output: "secret" }]
};

function mockDb() {
  const targets = [
    [Script, "findById"],
    [Script, "exists"],
    [Run, "create"],
    [Run, "updateOne"],
    [Run, "updateMany"],
    [Run, "find"],
    [Run, "findOne"],
    [Permissions, "can"],
    [Audit, "record"]
  ];
  const originals = targets.map(([obj, name]) => obj[name]);
  const calls = { writes: [], staleFilters: [], actorQuery: null, historyQuery: null, created: null, audits: [] };
  const row = {
    _id: "demo_automation",
    revision: 1,
    title: "Demo",
    enabled: true,
    scopes: ["ui.read"],
    versions: [{ number: 1, digest: "a".repeat(64), workflow }]
  };
  Script.findById = () => ({ lean: async () => row });
  Script.exists = async () => ({ _id: row._id });
  Run.create = async doc => {
    calls.created = doc;
    return doc;
  };
  Run.updateOne = async (filter, update) => {
    calls.writes.push({ filter, update });
    return { modifiedCount: 1 };
  };
  Run.updateMany = async filter => {
    calls.staleFilters.push(filter);
    return { modifiedCount: 0 };
  };
  Run.find = filter => {
    calls.historyQuery = filter;
    return {
      sort: () => ({
        limit: () => ({
          select: () => ({
            lean: async () => [
              {
                _id: "25b87dd5-e5e3-408b-9ee0-42e58a6d934d",
                scriptId: "demo_automation",
                revision: 1,
                device,
                state: "succeeded",
                lastType: "readText",
                lastStep: "0",
                lastStatus: "completed",
                stepCount: 1,
                outputs: { secret: "should-not-leak" },
                token: "private"
              }
            ]
          })
        })
      })
    };
  };
  Run.findOne = filter => {
    calls.actorQuery = filter;
    return {
      select: () => ({
        lean: async () => ({
          _id: "25b87dd5-e5e3-408b-9ee0-42e58a6d934d",
          scriptId: "demo_automation",
          revision: 1,
          device,
          state: "succeeded",
          reason: "",
          outputs: { secret: "should-not-leak" }
        })
      })
    };
  };
  Permissions.can = () => true;
  Audit.record = async (_req, item) => {
    calls.audits.push(item);
    return true;
  };
  return {
    calls,
    restore() {
      targets.forEach(([obj, name], index) => {
        obj[name] = originals[index];
      });
    }
  };
}

test("S2 creates run receipt but persists no screen text or arbitrary event payload", async () => {
  const m = mockDb();
  try {
    const result = await scripts.run(req, "demo_automation", { deviceId: device, revision: 1 });
    assert.equal(result.outputs.secret, "must-not-log");
    assert.match(m.calls.created._id, /^[a-f0-9-]{36}$/);
    assert.equal(m.calls.created.actor, actor);
    assert.equal(m.calls.created.session, session);
    assert.equal(m.calls.created.state, "running");
    assert.equal(m.calls.writes.length, 2);
    assert.equal(m.calls.writes[0].update.$set.lastType, "readText");
    assert.equal(m.calls.writes[1].update.$set.state, "succeeded");
    for (const change of m.calls.writes) {
      const text = JSON.stringify(change);
      assert(!text.includes("must-not-log"));
      assert(!text.includes("should-not-leak"));
      assert(!text.includes("sensitiveText"));
    }
    assert(!JSON.stringify(m.calls.audits).includes("must-not-log"));
  } finally {
    m.restore();
  }
});

test("S2 classifies uncertain device outcomes without exposing arbitrary failure messages", async () => {
  const m = mockDb();
  const prior = dispatchBehavior;
  try {
    dispatchBehavior = async () => {
      const error = new Error("sensitive device response");
      error.code = "ANDROID_AUTOMATION_OUTCOME_UNKNOWN";
      throw error;
    };
    await assert.rejects(
      () => scripts.run(req, "demo_automation", { deviceId: device, revision: 1 }),
      /sensitive device response/
    );
    assert.equal(m.calls.writes.length, 1);
    assert.equal(m.calls.writes[0].update.$set.state, "unknown");
    assert.equal(m.calls.writes[0].update.$set.reason, "ANDROID_AUTOMATION_OUTCOME_UNKNOWN");
    assert(!JSON.stringify(m.calls.writes).includes("sensitive device response"));
  } finally {
    dispatchBehavior = prior;
    m.restore();
  }
});

test("S2 run history is restricted to matching actor AND login session, redacted on output", async () => {
  const m = mockDb();
  try {
    const list = await scripts.runHistory(req);
    assert.equal(m.calls.historyQuery.actor, actor);
    assert.equal(m.calls.historyQuery.session, session);
    assert.equal(list.items.length, 1);
    assert.equal(m.calls.staleFilters[0].actor, actor);
    assert.equal(m.calls.staleFilters[0].session, session);
    assert.equal(m.calls.staleFilters[0].state, "running");
    assert(!("outputs" in list.items[0]));
    assert(!("token" in list.items[0]));
    const info = await scripts.runInfo(req, "25b87dd5-e5e3-408b-9ee0-42e58a6d934d");
    assert.equal(m.calls.actorQuery.actor, actor);
    assert.equal(m.calls.actorQuery.session, session);
    assert(!("outputs" in info));
    await assert.rejects(() => scripts.runInfo(req, "bad-id"));
  } finally {
    m.restore();
  }
});
