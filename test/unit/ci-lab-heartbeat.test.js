"use strict";
require("../helpers/repository-env");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { generateKeyPairSync } = require("node:crypto");
const h = require("../../scripts/ci-lab-heartbeat.cjs");
const now = Date.parse("2026-11-27T12:00:00.000Z");
function f() {
  const lab = generateKeyPairSync("ed25519").privateKey;
  const config = {
    schema: 1,
    repositoryId: 78102345,
    labId: "lab-replacement-1",
    heartbeatPublicKey: h.keyDer(lab),
    observerPublicKey: h.keyDer(generateKeyPairSync("ed25519").privateKey),
    restorePublicKey: h.keyDer(generateKeyPairSync("ed25519").privateKey),
    backups: []
  };
  const raw = h.emit({ labId: config.labId, key: lab, now: now - 1000 });
  return { config, raw, lab, now };
}
test("valid heartbeat gives bounded online observation without readiness", () => {
  const r = h.collect(f());
  assert.equal(r.input.labStatus, "online");
  assert.equal(r.reason, "heartbeat_fresh");
  assert.equal(r.readinessAuthorized, false);
  assert.deepEqual(r.input.tasks, []);
});
test("missing or stale heartbeat is unknown, never renewed", () => {
  const x = f(),
    first = h.collect(x);
  const stale = h.collect({ ...x, previous: first.input, now: now + 360000 });
  assert.equal(stale.input.labStatus, "unknown");
  assert.equal(stale.input.observedAt, first.input.observedAt);
  const missing = h.collect({ ...x, raw: null, previous: first.input });
  assert.equal(missing.input.labStatus, "unknown");
  assert.equal(missing.input.observedAt, first.input.observedAt);
});
test("wrong host, key, malformed and future are invalid", () => {
  const x = f();
  for (const raw of [
    h.emit({ labId: "old-lab", key: x.lab, now }),
    h.emit({ labId: x.config.labId, key: generateKeyPairSync("ed25519").privateKey, now }),
    Buffer.from("bad"),
    h.emit({ labId: x.config.labId, key: x.lab, now: now + 1000 })
  ]) {
    assert.equal(h.collect({ ...x, raw }).reason, "heartbeat_invalid");
  }
});
test("older signed replay cannot regress watermark", () => {
  const x = f(),
    first = h.collect(x),
    older = h.emit({ labId: x.config.labId, key: x.lab, now: now - 2000 });
  const r = h.collect({ ...x, raw: older, previous: first.input });
  assert.equal(r.reason, "heartbeat_replay");
  assert.equal(r.input.labStatus, "unknown");
  assert.equal(r.input.observedAt, first.input.observedAt);
});
test("key separation and arbitrary config rejection", () => {
  const x = f();
  assert.throws(
    () => h.collect({ ...x, config: { ...x.config, observerPublicKey: x.config.heartbeatPublicKey } }),
    /key_separation/
  );
  assert.throws(() => h.collect({ ...x, config: { ...x.config, command: "anything" } }), /config_invalid/);
});
test("CLI atomic receiver works with independent synthetic directories", t => {
  const x = f(),
    root = fs.mkdtempSync(path.join(os.tmpdir(), "ldr-heartbeat-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const out = path.join(root, "output"),
    inbox = path.join(root, "inbox");
  fs.mkdirSync(out, { mode: 0o700 });
  fs.mkdirSync(inbox, { mode: 0o700 });
  const key = path.join(root, "lab.pem"),
    config = path.join(root, "config.json");
  fs.writeFileSync(key, x.lab.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  fs.writeFileSync(config, JSON.stringify(x.config), { mode: 0o600 });
  assert.equal(h.main(["emit", x.config.labId, key, inbox, "--apply"]).status, "heartbeat-emitted");
  const input = path.join(inbox, "heartbeat.json");
  assert.equal(h.main(["collect", config, input, out, "--apply"]).status, "online");
  const report = path.join(out, "input.json");
  assert.equal(fs.statSync(report).mode & 0o777, 0o600);
  fs.unlinkSync(input);
  assert.equal(h.main(["collect", config, input, out, "--apply"]).status, "unknown");
  fs.unlinkSync(report);
  fs.symlinkSync("/dev/null", report);
  assert.throws(() => h.main(["collect", config, input, out, "--apply"]));
  assert.equal(fs.lstatSync(report).isSymbolicLink(), true);
});

test("collector input drives independently signed observer without renewing lost heartbeat", async () => {
  const x = f(),
    observer = generateKeyPairSync("ed25519").privateKey,
    restore = generateKeyPairSync("ed25519").privateKey;
  x.config.observerPublicKey = h.keyDer(observer);
  x.config.restorePublicKey = h.keyDer(restore);
  const publisher = require("../../scripts/ci-lab-observer-publish.cjs");
  const first = h.collect(x);
  const report = await publisher.buildReport({
    input: first.input,
    key: observer,
    restorePublicKey: x.config.restorePublicKey,
    now
  });
  assert.equal(report.health.labStatus, "online");
  assert.equal(report.health.status, "warning");
  const lost = h.collect({ ...x, raw: null, previous: first.input, now: now + 360000 });
  const report2 = await publisher.buildReport({
    input: lost.input,
    key: observer,
    restorePublicKey: x.config.restorePublicKey,
    now: now + 360000
  });
  assert.equal(report2.health.labStatus, "unknown");
  assert.equal(report2.health.readinessAuthorized, false);
});
