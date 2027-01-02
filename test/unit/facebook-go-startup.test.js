"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const cp = require("node:child_process");
const { createHmac, createHash, randomBytes } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { Duplex } = require("node:stream");
const { launch } = require("../../services/facebook/runner");
const { bridge } = require("../../services/facebook/hooks");

function harness(t) {
  const binary = "/bin/true";
  const env = ["FBCHAT_E2EE_BIN", "FBCHAT_E2EE_SHA256"];
  const original = env.map(name => process.env[name]);
  t.after(() => {
    env.forEach((name, i) => {
      if (original[i] === undefined) delete process.env[name];
      else process.env[name] = original[i];
    });
  });
  process.env.FBCHAT_E2EE_BIN = binary;
  process.env.FBCHAT_E2EE_SHA256 = createHash("sha256").update(readFileSync(binary)).digest("hex");
  const children = [];
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(cp, "spawn", () => children.shift());
  return (e2ee = true, probe = true) => {
    const cfg = { account: "123", key: randomBytes(32).toString("hex"), session: { e2ee, peers: [] } };
    const run = randomBytes(18).toString("base64url");
    const started = Promise.withResolvers();
    const accepted = Promise.withResolvers();
    let sequence = 0;
    const socket = new Duplex({
      read() {},
      write(bytes, _, cb) {
        if (bytes.toString() === "null\n") started.resolve();
        cb();
      }
    });
    const child = new (require("node:events").EventEmitter)();
    Object.assign(child, {
      stdio: [null, null, null, socket],
      exitCode: null,
      kill() {
        this.killed = true;
      }
    });
    children.push(child);
    const packets = [];
    const task = launch(cfg, run, probe, message => {
      packets.push(message.action);
      accepted.resolve();
    });
    t.after(task.stop);
    function send(action, fields) {
      const data = JSON.stringify({
        action,
        account: cfg.account,
        nonce: randomBytes(16).toString("hex"),
        at: Date.now(),
        ...fields
      });
      const signature = createHmac("sha256", cfg.key)
        .update(run + "." + ++sequence + "." + data)
        .digest("hex");
      socket.push(signature + " " + data + "\n");
    }
    return { send, task, child, packets, started: started.promise, accepted: accepted.promise };
  };
}

test("Go gets a separate bounded startup window and cannot claim work until fully ready", async t => {
  const worker = harness(t);
  for (const probe of [true, false]) {
    const run = worker(true, probe);
    t.mock.timers.tick(30000);
    run.send("goStartup", { seconds: 395 });
    await run.started;
    t.mock.timers.tick(395000);
    assert.ok(!run.child.killed);
    assert.deepEqual(run.packets, []);
    run.send("claim", { mode: "e2ee" });
    await run.accepted;
    assert.deepEqual(run.packets, ["claim"]);
    if (!probe) t.mock.timers.tick(24000);
    assert.equal(await run.task.done, probe ? undefined : "offline");
  }

  const stalled = worker();
  stalled.send("goStartup", { seconds: 395 });
  await stalled.started;
  t.mock.timers.tick(400000);
  assert.equal(await stalled.task.done, "goTimeout");
  assert.deepEqual(stalled.packets, []);

  const normal = worker(false);
  t.mock.timers.tick(45000);
  assert.equal(await normal.task.done, "timeout");
  const cancelled = worker();
  cancelled.send("goStartup", { seconds: 395 });
  await cancelled.started;
  cancelled.task.stop();
  await cancelled.task.done;
  assert.ok(cancelled.child.killed);
  assert.deepEqual(cancelled.packets, []);
});

test("Go startup cannot be replayed, extend a normal session or bypass the initial claim", async t => {
  const worker = harness(t);
  assert.equal(
    bridge.safeParse({ action: "goStartup", account: "123", at: Date.now(), nonce: "a".repeat(32), seconds: 395 })
      .success,
    false
  );
  for (const seconds of [0, 421, 1.5]) {
    const run = worker();
    run.send("goStartup", { seconds });
    await assert.rejects(run.task.done, { name: "ZodError" });
  }
  const normal = worker(false);
  normal.send("goStartup", { seconds: 395 });
  await assert.rejects(normal.task.done, /invalid_startup/);
  const wrong = worker();
  wrong.send("goStartup", { seconds: 395, account: "456" });
  await assert.rejects(wrong.task.done, /invalid_packet/);
  for (const action of ["goStartup", "receive", "claim"]) {
    const run = worker(true, false);
    run.send("goStartup", { seconds: 395 });
    await run.started;
    if (action === "goStartup") run.send(action, { seconds: 395 });
    if (action === "receive")
      run.send(action, { mode: "e2ee", mid: "m", peer: "444", text: "fixture", timestamp: Date.now(), group: true });
    if (action === "claim") run.send(action, { mode: "standard" });
    await assert.rejects(run.task.done, /invalid_(startup|packet)/);
    assert.deepEqual(run.packets, []);
  }
});

test("Only allowlisted Go phase and cause reach the owner over the signed private pipe", async t => {
  const worker = harness(t);
  const { goDiagnostic } = require("../../services/facebook/config");
  for (const lang of ["vi", "en"]) {
    const labels = require("../../locales")(lang).mcp;
    for (const phase of goDiagnostic.shape.phase.options) assert.ok(labels["fbGoPhase_" + phase], phase);
    for (const code of goDiagnostic.shape.code.options) assert.ok(labels["fbGoCode_" + code], code);
  }
  const detail = { phase: "e2eeReady", code: "device_state_invalid" };
  const failure = { reason: "e2ee", goDiagnostic: detail };
  for (const probe of [true, false]) {
    const run = worker(true, probe);
    run.send("goStartup", { seconds: 395 });
    await run.started;
    run.send("connectionError", failure);
    assert.deepEqual(await run.task.done, failure);
    assert.deepEqual(run.packets, []);
  }
  for (const bad of [{ code: "private" }, { phase: "private" }, { message: "private" }]) {
    const run = worker();
    run.send("connectionError", { reason: "e2ee", goDiagnostic: { ...detail, ...bad } });
    await assert.rejects(run.task.done, { name: "ZodError" });
  }
  const plain = worker(false);
  plain.send("connectionError", failure);
  await assert.rejects(plain.task.done, /invalid_packet/);
  const rejected = worker();
  rejected.send("connectionError", { ...failure, reason: "auth" });
  await assert.rejects(rejected.task.done, /invalid_packet/);
});
