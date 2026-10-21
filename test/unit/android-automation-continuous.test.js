"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  crypto = require("node:crypto");
const { validateWorkflow, runWorkflow } = require("../../services/androidAutomationWorkflow");
const { toVisual, toWorkflow } = require("../../services/androidAutomationVisualBuilder");
const { planBatch } = require("../../services/androidAutomationOrchestration");
const base = { formatVersion: 1, id: "continuous_demo", title: "Continuous", scopes: ["ui.read"] };
function host(controller, extra = {}) {
  return {
    runId: crypto.randomUUID(),
    signal: controller.signal,
    unbounded: true,
    authorize: async () => true,
    dispatch: async () => ({ ok: true }),
    ...extra
  };
}
test("continuous mode accepts and executes beyond old step/runtime/sleep quotas", async () => {
  const controller = new AbortController();
  const workflow = {
    ...base,
    executionMode: "continuous",
    steps: Array.from({ length: 120 }, () => ({ type: "sleep", ms: 0 }))
  };
  assert.equal(validateWorkflow(workflow).steps.length, 120);
  assert.deepEqual(toWorkflow(toVisual(workflow)), validateWorkflow(workflow));
  const result = await runWorkflow(workflow, host(controller, { timeoutMs: 1 }));
  assert.equal(result.stepCount, 120);
  assert.throws(() => validateWorkflow({ ...workflow, executionMode: "once" }));
  const long = { ...base, executionMode: "continuous", steps: [{ type: "sleep", ms: 864000000 }] };
  validateWorkflow(long);
  setTimeout(() => controller.abort(), 25);
  await assert.rejects(runWorkflow(long, host(controller)), /CANCELLED|Abort/);
});
test("continuous infinite JSON loop remains cancellable and rechecks authorization", async () => {
  const controller = new AbortController();
  let checks = 0;
  const workflow = {
    ...base,
    executionMode: "continuous",
    steps: [{ type: "repeat", times: "forever", steps: [{ type: "command", operation: "ui.inspect", args: {} }] }]
  };
  await assert.rejects(
    runWorkflow(workflow, host(controller, { authorize: async () => ++checks <= 125 })),
    /NOT_AUTHORIZED/
  );
  assert.equal(checks, 126);
});
test("unbounded QuickJS crosses old CPU deadline and more than sixty bridge steps", async () => {
  const controller = new AbortController();
  const workflow = {
    ...base,
    javascript: "const until=Date.now()+2200; while(Date.now()<until){}; for(let i=0;i<125;i++)api.sleep(0);"
  };
  const result = await runWorkflow(workflow, host(controller, { timeoutMs: 10 }));
  assert.equal(result.stepCount, 125);
  const never = { ...base, javascript: "while(true){}" };
  setTimeout(() => controller.abort(), 150);
  await assert.rejects(runWorkflow(never, host(controller)), /CANCELLED/);
});
test("continuous plans accept multiple pages of devices while preserving duplicate fences", () => {
  const ids = Array.from({ length: 50 }, (_, i) => i.toString(16).padStart(24, "0"));
  const plan = planBatch({ scriptId: base.id, revision: 1, devices: ids, maxParallel: 3 });
  assert.equal(plan.devices.length, 50);
  assert.equal(plan.continuous, true);
  assert.throws(() => planBatch({ scriptId: base.id, revision: 1, devices: [ids[0], ids[0]], maxParallel: 1 }));
});
