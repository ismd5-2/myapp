"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { validateWorkflow, runWorkflow } = require("../../services/androidAutomationWorkflow");

const runId = crypto.randomUUID();
const snapshotId = crypto.randomUUID();
const base = () => ({
  formatVersion: 1,
  id: "demo_agent",
  title: "Demo workflow",
  scopes: ["ui.read", "ui.control"],
  steps: [
    { type: "readText", selector: { resourceId: "abc.xyz:id/state" }, output: "state" },
    { type: "tapElement", selector: { resourceId: "abc.xyz:id/details" } },
    { type: "sleep", ms: 1 }
  ]
});
function host(overrides = {}) {
  const calls = [];
  const events = [];
  const sample = {
    snapshotId,
    elements: [
      { id: "e1", bounds: [0, 0, 100, 100], resourceId: "abc.xyz:id/state", text: "Active", enabled: true },
      {
        id: "e2",
        bounds: [0, 100, 100, 200],
        resourceId: "abc.xyz:id/details",
        text: "Details",
        clickable: true,
        enabled: true
      },
      {
        id: "e3",
        bounds: [0, 200, 100, 300],
        resourceId: "abc.xyz:id/secret",
        text: "secret",
        password: true,
        clickable: true,
        enabled: true
      }
    ]
  };
  return {
    calls,
    events,
    runId,
    authorize: async () => true,
    dispatch: async command => {
      calls.push(command);
      return command.name === "inspect" ? { snapshot: sample } : { ok: true };
    },
    onEvent: event => events.push(event),
    ...overrides
  };
}

test("S2 validates and copies a declarative workflow", () => {
  const source = base();
  const workflow = validateWorkflow(source);
  source.steps[0].selector.resourceId = "other";
  assert.equal(workflow.steps[0].selector.resourceId, "abc.xyz:id/state");
  assert.equal(workflow.formatVersion, 1);
  assert.equal(workflow.steps.length, 3);
});

test("S2 runs read, fresh-snapshot tap, and sleep with explicit authorization", async () => {
  const h = host();
  const result = await runWorkflow(base(), h);
  assert.equal(result.status, "completed");
  assert.deepEqual(result.outputs, { state: "Active" });
  assert.deepEqual(
    h.calls.map(call => call.name),
    ["inspect", "inspect", "tap_element"]
  );
  assert.equal(h.calls[2].args.snapshotId, snapshotId);
  assert.equal(h.calls[2].args.elementId, "e2");
  assert.equal(h.events.length, 6);
  assert(h.events.every(event => !JSON.stringify(event).includes("Active")));
});

test("S2 rejects requests outside declared scopes or supported protocol", () => {
  const noControl = base();
  noControl.scopes = ["ui.read"];
  assert.throws(() => validateWorkflow(noControl), /MISSING_SCOPE_OR_SELECTOR/);
  const shell = base();
  shell.steps = [{ type: "command", operation: "shell", args: { command: "id" } }];
  assert.throws(() => validateWorkflow(shell), /INVALID_STEP/);
  const planned = base();
  planned.steps = [{ type: "command", operation: "app.launch", args: { packageName: "abc.xyz" } }];
  assert.throws(() => validateWorkflow(planned), /INVALID_STEP/);
  const unknown = base();
  unknown.steps = [{ type: "javascript", code: "process.exit(1)" }];
  assert.throws(() => validateWorkflow(unknown), /INVALID_SCHEMA/);
});

test("S2 enforces import size, schema, bounded sleep, and unique outputs", () => {
  const tooMany = base();
  tooMany.steps = Array.from({ length: 61 }, () => ({ type: "sleep", ms: 1 }));
  assert.throws(() => validateWorkflow(tooMany), /INVALID_SCHEMA/);
  const tooSlow = base();
  tooSlow.steps = Array.from({ length: 4 }, () => ({ type: "sleep", ms: 10000 }));
  assert.throws(() => validateWorkflow(tooSlow), /SLEEP_BUDGET/);
  const duplicate = base();
  duplicate.steps = [duplicate.steps[0], duplicate.steps[0]];
  assert.throws(() => validateWorkflow(duplicate), /INVALID_STEP/);
  const forged = base();
  forged.__proto__ = { evil: true };
  assert.throws(() => validateWorkflow(forged), /INVALID_SCHEMA/);
  const badSelector = base();
  badSelector.steps[0].selector = { text: ".*", match: "regex" };
  assert.throws(() => validateWorkflow(badSelector), /INVALID_SELECTOR/);
});

test("S2 fails closed if the host denies authorization; no command is sent", async () => {
  const h = host({ authorize: async () => false });
  await assert.rejects(() => runWorkflow(base(), h), /NOT_AUTHORIZED/);
  assert.equal(h.calls.length, 0);
});

test("S2 excludes password nodes and refuses ambiguous selectors", async () => {
  const password = base();
  password.steps = [{ type: "readText", selector: { resourceId: "abc.xyz:id/secret" }, output: "secret" }];
  const h = host();
  await assert.rejects(() => runWorkflow(password, h), /ELEMENT_NOT_FOUND/);
  const ambiguous = base();
  ambiguous.steps = [{ type: "readText", selector: { text: "e", match: "contains" }, output: "value" }];
  await assert.rejects(() => runWorkflow(ambiguous, host()), /AMBIGUOUS_ELEMENT/);
});

test("S2 cancellation blocks a new action and provides no automatic retries", async () => {
  const controller = new AbortController();
  controller.abort();
  const h = host({ signal: controller.signal });
  await assert.rejects(() => runWorkflow(base(), h), /CANCELLED/);
  assert.equal(h.calls.length, 0);
  let sent = 0;
  const failed = host({
    dispatch: async () => {
      sent++;
      return { ok: false };
    }
  });
  await assert.rejects(() => runWorkflow(base(), failed), /DEVICE_COMMAND_FAILED/);
  assert.equal(sent, 1);
});

test("S2 checks operator authorization before every command", async () => {
  let granted = 0;
  const h = host({ authorize: async () => ++granted === 1 });
  await assert.rejects(() => runWorkflow(base(), h), /NOT_AUTHORIZED/);
  assert.equal(granted, 2);
  assert.equal(h.calls.length, 1);
});

test("S2 needs trusted host callbacks and bounded execution time", async () => {
  await assert.rejects(() => runWorkflow(base(), { runId }), /HOST_REQUIRED/);
  await assert.rejects(() => runWorkflow(base(), host({ timeoutMs: 120001 })), /INVALID_TIMEOUT/);
  const h = host({ dispatch: async () => new Promise(() => {}), timeoutMs: 10 });
  await assert.rejects(() => runWorkflow(base(), h), /TIMEOUT_UNKNOWN/);
});

test("S2 conditions choose one branch from fresh UI text", async () => {
  const plan = base();
  plan.steps = [
    {
      type: "ifText",
      selector: { resourceId: "abc.xyz:id/state" },
      operator: "equals",
      value: "Active",
      then: [{ type: "readText", selector: { resourceId: "abc.xyz:id/state" }, output: "active" }],
      else: [{ type: "sleep", ms: 1 }]
    }
  ];
  const h = host();
  const result = await runWorkflow(plan, h);
  assert.deepEqual(result.outputs, { active: "Active" });
  assert.deepEqual(
    h.calls.map(call => call.name),
    ["inspect", "inspect"]
  );
  assert(h.events.every(event => !JSON.stringify(event).includes("Active")));
});

test("S2 repeat performs only a bounded number of authorized device operations", async () => {
  const plan = base();
  plan.steps = [
    {
      type: "repeat",
      times: 2,
      steps: [{ type: "tapElement", selector: { resourceId: "abc.xyz:id/details" } }]
    }
  ];
  const h = host();
  const result = await runWorkflow(plan, h);
  assert.equal(result.status, "completed");
  assert.deepEqual(
    h.calls.map(command => command.name),
    ["inspect", "tap_element", "inspect", "tap_element"]
  );
});

test("S2 rejects loops and conditionals that exceed worst-case budget", () => {
  const plan = base();
  plan.steps = [
    {
      type: "repeat",
      times: 10,
      steps: [{ type: "sleep", ms: 5000 }]
    }
  ];
  assert.throws(() => validateWorkflow(plan), /SLEEP_BUDGET/);
  plan.steps = [{ type: "repeat", times: 11, steps: [{ type: "sleep", ms: 1 }] }];
  assert.throws(() => validateWorkflow(plan), /INVALID_STEP/);
  plan.steps = [
    {
      type: "ifText",
      selector: { text: "Active" },
      operator: "equals",
      value: "Active",
      then: [{ type: "command", operation: "shell", args: {} }]
    }
  ];
  assert.throws(() => validateWorkflow(plan), /INVALID_STEP/);
  plan.steps = [
    {
      type: "repeat",
      times: 10,
      steps: [{ type: "repeat", times: 10, steps: [{ type: "sleep", ms: 1 }] }]
    }
  ];
  assert.throws(() => validateWorkflow(plan), /WORKFLOW_BUDGET/);
});

test("S2 saved/imported ifText without else remains executable after validation round-trip", async () => {
  const source = {
    ...base(),
    steps: [
      {
        type: "ifText",
        selector: { resourceId: "abc.xyz:id/state" },
        operator: "equals",
        value: "Other",
        then: [{ type: "sleep", ms: 0 }]
      }
    ]
  };
  const stored = validateWorkflow(source);
  assert.deepEqual(validateWorkflow(stored), stored);
  const h = host();
  const result = await runWorkflow(stored, h);
  assert.equal(result.status, "completed");
  assert.equal(result.stepCount, 1);
  assert.equal(h.calls.length, 1);
});

test("OCR runs offline as a screen.read-only workflow and returns Vietnamese text", async () => {
  const flow = {
    formatVersion: 1,
    id: "offline_ocr",
    title: "OCR",
    scopes: ["screen.read"],
    steps: [{ type: "readOcr", output: "visible" }]
  };
  const calls = [];
  const h = host({
    authorize: async ({ scope }) => scope === "screen.read",
    dispatch: async cmd => {
      calls.push(cmd.name);
      return {
        ok: true,
        ocr: { text: "Đã đặt hàng", lines: [], screenWidth: 1080, screenHeight: 2400, truncated: false }
      };
    }
  });
  const result = await runWorkflow(flow, h);
  assert.deepEqual(calls, ["ocr"]);
  assert.deepEqual(result.outputs, { visible: "Đã đặt hàng" });
  assert.throws(() => validateWorkflow({ ...flow, scopes: ["ui.read"] }), /INVALID_STEP/);
  assert.throws(() => validateWorkflow({ ...flow, steps: [flow.steps[0], flow.steps[0]] }), /INVALID_STEP/);
});
