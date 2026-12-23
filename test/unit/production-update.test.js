"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const express = require("express");
const update = require("../../services/productionUpdate");
const policy = require("../../services/maintenancePolicy");
const lifecycle = require("../../services/nodeLifecycle");

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "update-test-"));
  const marker = path.join(directory, ".managed-production-update");
  const configs = globalThis.configs;
  globalThis.configs = { maintenance: false, setup_completed: true };
  t.after(() => {
    update.stop();
    globalThis.configs = configs;
    fs.rmSync(directory, { force: true, recursive: true });
  });
  const events = [];
  const io = { to: room => ({ emit: (...data) => events.push([room, ...data]) }) };
  return { directory, marker, events, io };
}

test("production maintenance survives restart and does not overwrite manual maintenance", async t => {
  const { directory, marker, events, io } = fixture(t);
  fs.writeFileSync(marker, "");
  await update.start(io, directory);
  assert.equal(policy.enabled(), true);
  assert.equal(globalThis.configs.maintenance, false);
  assert.deepEqual(events, [["production-viewers", "release:update", true]]);
  for (const role of ["guest", "user", "admin"]) {
    const rooms = [];
    const messages = [];
    update.connected({ data: { role }, join: name => rooms.push(name), emit: (...data) => messages.push(data) });
    assert.deepEqual(rooms, ["production-viewers"]);
    assert.deepEqual(messages, [["release:update", true]]);
  }
  update.stop();
  await update.start(io, directory);
  assert.equal(update.active(), true);
  globalThis.configs.maintenance = true;
  fs.unlinkSync(marker);
  await t.waitFor(() => assert.equal(update.active(), false), { timeout: 5000 });
  assert.equal(policy.enabled(), true);
  assert.deepEqual(events.at(-1), ["production-viewers", "release:update", false]);
  globalThis.configs.maintenance = false;
  assert.equal(policy.enabled(), false);
});

test("gate, cancellation and host handover keep one maintenance interval per deployment", async t => {
  const { directory, marker, events, io } = fixture(t);
  await update.start(io, directory);
  const run = { sha: "b".repeat(40), runId: 123, attempt: 2 };
  update.signal(run, true);
  assert.equal(policy.enabled(), true);
  assert.equal(fs.existsSync(marker), false);
  update.signal({ ...run, attempt: 1 }, false);
  assert.equal(update.active(), true);
  update.signal(run, false);
  await t.waitFor(() => assert.equal(update.active(), false), { timeout: 5000 });
  update.signal(run, true);
  assert.equal(update.active(), false);

  const next = { ...run, attempt: 3 };
  update.signal(next, true);
  const read = t.mock.method(fs.promises, "lstat");
  fs.writeFileSync(marker, "");
  // Withdraw in the same turn, before the asynchronous watch callback.
  update.signal(next, false);
  assert.equal(update.active(), true);
  const call = read.mock.calls.find(entry => entry.arguments[0] === marker);
  assert.ok(call);
  assert.equal((await call.result).isFile(), true);
  assert.equal(update.active(), true);
  fs.unlinkSync(marker);
  await t.waitFor(() => assert.equal(update.active(), false), { timeout: 5000 });
  assert.deepEqual(
    events.map(event => event[2]),
    [true, false, true, false]
  );
});

test("only current trusted deployment observations start the gate and failures clear it", async t => {
  const { directory, io } = fixture(t);
  await update.start(io, directory);
  const source = { repository: "example/app", repositoryId: 42 };
  const run = { ...source, sha: "c".repeat(40), runId: 123, attempt: 1, status: "in_progress" };
  t.mock.timers.enable({ apis: ["Date"], now: 1800000000000 });
  const snapshot = { ...source, historyObservedAt: 1800000000, runs: [run] };
  update.observe({ ...snapshot, historyObservedAt: 1 });
  update.observe({ ...snapshot, repositoryId: 1 });
  update.observe({ ...snapshot, transportError: {} });
  assert.equal(update.active(), false);
  update.observe(snapshot);
  assert.equal(update.active(), true);
  update.observe({ ...snapshot, runs: [{ ...run, status: "completed", conclusion: "failure" }] });
  await t.waitFor(() => assert.equal(update.active(), false), { timeout: 5000 });
});

test("a dead controller expires even if the file remains and no filesystem event arrives", async t => {
  const { directory, marker, io, events } = fixture(t);
  fs.writeFileSync(marker, "");
  const now = fs.statSync(marker).mtimeMs;
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: Math.floor(now) });
  await update.start(io, directory);
  assert.equal(update.active(), true);
  t.mock.timers.tick(92000);
  await t.waitFor(() => assert.equal(update.active(), false), { timeout: 5000 });
  assert.equal(events.length, 2);
  assert.equal(fs.existsSync(marker), true);
});

test("update serves maintenance on reload, keeps APIs JSON, and retains admin and probe access", async t => {
  const { directory, marker, io } = fixture(t);
  const app = express();
  app.use(lifecycle.middleware);
  app.use(require("../../middleware/i18n"));
  app.use(require("../../middleware/response"));
  app.use((req, res, next) => {
    if (req.path === "/admin") req.user = { role: "admin" };
    next();
  });
  app.use(require("../../middleware/maintenance"));
  app.use((_req, res) => res.send("serving"));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise(resolve => server.once("listening", resolve));
  const get = (url, options) => fetch("http://127.0.0.1:" + server.address().port + url, options);
  await update.start(io, directory);
  assert.equal(await (await get("/")).text(), "serving");
  fs.writeFileSync(marker, "");
  await t.waitFor(() => assert.equal(update.active(), true), { timeout: 5000 });
  for (const url of ["/api/system/ready", "/api/system/health", "/admin", "/login?admin=1"])
    assert.equal((await get(url)).status, 200, url);
  const page = await get("/profile", { headers: { Accept: "text/html" } });
  assert.equal(page.status, 503);
  assert.equal(page.headers.get("X-Production-Update"), "1");
  assert.match(page.headers.get("Cache-Control"), /no-store/);
  assert.match(await page.text(), /data-maintenance-retry/);
  for (const method of ["POST", "GET"]) {
    const api = await get("/api/example", { method });
    assert.equal(api.status, 503);
    assert.equal((await api.json()).messageKey, "request_failure.maintenance");
  }
  lifecycle.beginDrain();
  const during = await get("/profile", { headers: { Accept: "text/html" } });
  assert.equal(during.status, 503);
  assert.match(await during.text(), /System maintenance/);
  assert.equal((await (await get("/api/example")).json()).error.code, "node_draining");
  assert.equal((await get("/api/system/ready")).status, 200);
});
