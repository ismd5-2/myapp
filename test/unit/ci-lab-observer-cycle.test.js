"use strict";
require("../helpers/repository-env");
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { generateKeyPairSync } = require("node:crypto");
const h = require("../../scripts/ci-lab-heartbeat.cjs"),
  s = require("../../scripts/ci-lab-observer-cycle.cjs");
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ldr-cycle-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dirs = {};
  for (const n of ["state", "inbox", "collector", "report", "heartbeat", "tls"]) {
    dirs[n] = path.join(root, n);
    fs.mkdirSync(dirs[n], { mode: 0o700 });
  }
  const key = generateKeyPairSync("ed25519").privateKey,
    observer = generateKeyPairSync("ed25519").privateKey,
    restore = generateKeyPairSync("ed25519").privateKey;
  const cfg = {
    schema: 1,
    repositoryId: 78102345,
    labId: "lab1",
    heartbeatPublicKey: h.keyDer(key),
    observerPublicKey: h.keyDer(observer),
    restorePublicKey: h.keyDer(restore),
    backups: []
  };
  const write = (n, b) => {
    const p = path.join(root, n);
    fs.writeFileSync(p, b, { mode: 0o600 });
    return p;
  };
  const c = {
    schema: 1,
    repositoryId: 78102345,
    enabled: true,
    role: "observer",
    stateDir: dirs.state,
    collectorConfig: write("collector.json", JSON.stringify(cfg)),
    inboxFile: path.join(dirs.inbox, "heartbeat.json"),
    collectorDir: dirs.collector,
    observerKey: write("observer.pem", observer.export({ type: "pkcs8", format: "pem" })),
    restorePublicKeyFile: write("restore.pub", cfg.restorePublicKey),
    restoreConfig: "-",
    reportDir: dirs.report
  };
  return { c, cfg, dirs, key, write };
}
test("disabled or plan cycle never calls external operations", async t => {
  const f = fixture(t),
    ops = {};
  assert.equal((await s.cycle(f.c, { ops })).status, "schedule-disabled-or-plan-only");
  assert.equal(
    (await s.cycle({ ...f.c, enabled: false }, { apply: true, ops })).status,
    "schedule-disabled-or-plan-only"
  );
  assert.deepEqual(fs.readdirSync(f.dirs.state), []);
});
test("actual observer cycle publishes unknown when inbox disappears", async t => {
  const f = fixture(t);
  fs.writeFileSync(f.c.inboxFile, h.emit({ labId: "lab1", key: f.key }), { mode: 0o600 });
  const r = await s.cycle(f.c, { apply: true });
  assert.equal(r.labStatus, "online");
  assert.equal(r.health, "warning");
  fs.unlinkSync(f.c.inboxFile);
  await new Promise(resolve => setTimeout(resolve, 5));
  const lost = await s.cycle(f.c, { apply: true });
  assert.equal(lost.labStatus, "unknown");
  assert.equal(lost.readinessAuthorized, false);
  assert.equal(fs.statSync(path.join(f.dirs.report, "report.json")).mode & 0o777, 0o600);
});
test("cycle lock and mismatched signing anchor block", async t => {
  const f = fixture(t),
    lock = path.join(f.dirs.state, ".cycle-lock");
  fs.writeFileSync(lock, "busy", { mode: 0o600 });
  await assert.rejects(s.cycle(f.c, { apply: true }));
  fs.unlinkSync(lock);
  fs.writeFileSync(f.c.restorePublicKeyFile, f.cfg.heartbeatPublicKey);
  await assert.rejects(s.cycle(f.c, { apply: true }), /trust_anchor/);
});
test("lab cycle requires acknowledged transport and never fabricates delivery", async t => {
  const f = fixture(t),
    c = {
      schema: 1,
      repositoryId: 78102345,
      role: "lab",
      enabled: true,
      stateDir: f.dirs.state,
      labId: "lab1",
      heartbeatKey: f.write("lab.pem", f.key.export({ type: "pkcs8", format: "pem" })),
      heartbeatDir: f.dirs.heartbeat,
      transportConfig: f.write("send.json", "{}"),
      tlsDir: f.dirs.tls
    };
  const ops = { heartbeat: h, transport: { main: async () => ({ status: "failed" }) } };
  await assert.rejects(s.cycle(c, { apply: true, ops }), /delivery_unconfirmed/);
  assert.equal(fs.existsSync(path.join(c.heartbeatDir, "heartbeat.json")), true);
  assert.equal(fs.existsSync(path.join(c.stateDir, ".cycle-lock")), false);
});
