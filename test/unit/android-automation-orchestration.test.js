"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { planBatch, classifyDevice } = require("../../services/androidAutomationOrchestration");
const a = "507f191e810c19729de860ea";
test("S7 produces a bounded immutable operator-ordered device plan", () => {
  const plan = planBatch({ scriptId: "demo_script", revision: 1, devices: [a], maxParallel: 3 });
  assert.equal(plan.maxParallel, 1);
  assert.equal(Object.isFrozen(plan.devices), true);
});
test("S7 refuses duplicate devices and unbounded fanout", () => {
  assert.throws(() => planBatch({ scriptId: "demo_script", revision: 1, devices: [a, a], maxParallel: 2 }), /INVALID/);
  assert.throws(() => planBatch({ scriptId: "demo_script", revision: 1, devices: [a], maxParallel: 4 }), /INVALID/);
});
test("S7 does not queue offline, unauthorized or leased devices", () => {
  assert.equal(classifyDevice({ online: false, authorized: true, leaseAvailable: true }), "offline");
  assert.equal(classifyDevice({ online: true, authorized: false, leaseAvailable: true }), "denied");
  assert.equal(classifyDevice({ online: true, authorized: true, leaseAvailable: false }), "busy");
});
