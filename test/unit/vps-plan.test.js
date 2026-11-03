"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  plan = require("../../services/vpsPlan");
test("new and persisted enrollment plans install the verified helper before configuring storage", () => {
  for (const action of ["add", "rebuild", "resume"]) {
    const fresh = plan.plan(action);
    assert.ok(fresh.findIndex(x => x.id === "artifact") < fresh.findIndex(x => x.id === "network"));
    const old = fresh.filter(x => x.id !== "artifact");
    old.splice(old.findIndex(x => x.id === "network") + 1, 0, { id: "artifact", weight: 20, state: "pending" });
    old[0].state = "done";
    const migrated = plan.executionSteps(action, old);
    assert.equal(migrated[0].state, "done");
    assert.ok(migrated.findIndex(x => x.id === "artifact") < migrated.findIndex(x => x.id === "network"));
    assert.equal(plan.progress(migrated), old[0].weight);
  }
  const oldRemove = plan.plan("remove").filter(x => x.id !== "artifact");
  oldRemove.find(x => x.id === "drain").weight = 20;
  oldRemove.find(x => x.id === "cleanup").weight = 25;
  assert.deepEqual(plan.executionSteps("remove", oldRemove), plan.plan("remove"));
  for (const step of oldRemove) step.state = "done";
  assert.equal(
    plan.executionSteps("remove", oldRemove).some(x => x.id === "artifact"),
    false
  );
});
test("VPS lifecycle plans have complete weights and never declare failed partial work complete", () => {
  for (const action of ["add", "rebuild", "remove", "inspect", "drain", "resume", "rollout"]) {
    const steps = plan.plan(action);
    assert.equal(
      steps.reduce((n, s) => n + s.weight, 0),
      100
    );
    assert.equal(new Set(steps.map(s => s.id)).size, steps.length);
    assert.equal(plan.progress(steps), 0);
    steps[0].state = "done";
    steps[1].state = "failed";
    assert.equal(plan.progress(steps), steps[0].weight);
    for (const step of steps) step.state = "done";
    assert.equal(plan.progress(steps), 99);
  }
  assert.throws(() => plan.plan("shell"));
});
test("VPS SSH configuration rejects command/path injection and requires pinned identity", () => {
  const good = { address: "192.0.2.5", port: 22, username: "root", fingerprint: "SHA256:" + "a".repeat(43) };
  assert.deepEqual(plan.connection(good), good);
  for (const change of [
    { address: "host; id" },
    { username: "root -oProxyCommand=id" },
    { port: 0 },
    { port: 65536 },
    { fingerprint: "" },
    { address: "-option" }
  ])
    assert.throws(() => plan.connection({ ...good, ...change }));
  assert.equal(plan.sha("a".repeat(40)), true);
  assert.equal(plan.sha("main"), false);
});
test("VPS idempotency keys are actor/action scoped and malformed keys are refused", () => {
  const a = plan.requestKey("user-a", "add", "request_1234567890");
  assert.equal(a, plan.requestKey("user-a", "add", "request_1234567890"));
  assert.notEqual(a, plan.requestKey("user-b", "add", "request_1234567890"));
  assert.notEqual(a, plan.requestKey("user-a", "remove", "request_1234567890"));
  assert.throws(() => plan.requestKey("a", "add", "x"));
});
test("VPS logs remove private keys, credentials, bearer headers, cookies and known bootstrap secrets", () => {
  const source =
    "Authorization: Bearer super-token\nCookie: auth_token=jwt; admin_device=proof\npassword=hunter2\nmongodb://alice:db-password@localhost/private\n-----BEGIN OPENSSH PRIVATE KEY-----\nkey-material\n-----END OPENSSH PRIVATE KEY-----\ncustom my-bootstrap-secret";
  const clean = plan.redact(source, ["my-bootstrap-secret"]);
  for (const secret of [
    "super-token",
    "auth_token=jwt",
    "hunter2",
    "db-password",
    "key-material",
    "my-bootstrap-secret"
  ])
    assert.ok(!clean.includes(secret), secret);
  assert.ok(clean.includes("[REDACTED]"));
  assert.ok(plan.redact("x".repeat(10000)).length <= 4096);
});
test("VPS ETA remains unknown until sufficient successful observations exist", () => {
  const job = { action: "add", state: "running", startedAt: new Date(1000) };
  assert.equal(plan.eta(job, [], 2000).remainingMs, null);
  const history = [10000, 20000, 30000].map(duration => ({
    action: "add",
    state: "succeeded",
    startedAt: new Date(0),
    finishedAt: new Date(duration)
  }));
  const result = plan.eta(job, history, 6000);
  assert.equal(result.elapsedMs, 5000);
  assert.ok(result.remainingMs.low >= 0);
  assert.ok(result.remainingMs.high >= result.remainingMs.low);
  assert.equal(plan.eta({ ...job, state: "failed" }, history, 6000).remainingMs, null);
});
test("tunnel readiness requires MongoDB, Redis and storage listeners together", () => {
  assert.equal(plan.tunnelReady({ mongo: true, redis: true, storage: true }), true);
  for (const listeners of [
    { mongo: false, redis: true, storage: true },
    { mongo: true, redis: false, storage: true },
    { mongo: true, redis: true, storage: false },
    { mongo: true, redis: true },
    {},
    null,
    undefined
  ])
    assert.equal(plan.tunnelReady(listeners), false);
});
