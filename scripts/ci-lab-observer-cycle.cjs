"use strict";
// Explicit one-shot schedules, no installation or enabling of timers.
const fs = require("node:fs"),
  path = require("node:path");
const { createPrivateKey } = require("node:crypto");
const cli = require("./ci-lab-r2-cli.cjs"),
  heartbeat = require("./ci-lab-heartbeat.cjs");
const transport = require("./ci-lab-heartbeat-transport.cjs"),
  publisher = require("./ci-lab-observer-publish.cjs");
const { acquireLock } = require("./ci-lab-observer-lock.cjs");
function check(ok, code) {
  if (!ok) throw Error(code);
}
function exact(o, k) {
  return (
    o &&
    typeof o === "object" &&
    !Array.isArray(o) &&
    Object.keys(o).length === k.length &&
    k.every(x => Object.hasOwn(o, x))
  );
}
function abs(s) {
  return typeof s === "string" && /^\/[A-Za-z0-9_./-]+$/.test(s) && path.resolve(s) === s;
}
function disjoint(a, b) {
  return a !== b && !a.startsWith(b + path.sep) && !b.startsWith(a + path.sep);
}
function config(c) {
  check(
    c &&
      c.schema === 1 &&
      c.repositoryId === require("./ci-repository.cjs").repositoryContext().repositoryId &&
      typeof c.enabled === "boolean" &&
      ["lab", "observer"].includes(c.role),
    "ldr_schedule_config"
  );
  const base = ["schema", "repositoryId", "enabled", "role", "stateDir"];
  const extra =
    c.role === "lab"
      ? ["labId", "heartbeatKey", "heartbeatDir", "transportConfig", "tlsDir"]
      : [
          "collectorConfig",
          "inboxFile",
          "collectorDir",
          "observerKey",
          "restorePublicKeyFile",
          "restoreConfig",
          "reportDir"
        ];
  check(exact(c, [...base, ...extra]), "ldr_schedule_config");
  for (const k of [...base.slice(4), ...extra]) {
    if (k === "labId") {
      check(typeof c[k] === "string" && /^[A-Za-z0-9-]{1,80}$/.test(c[k]), "ldr_schedule_config");
      continue;
    }
    if (k === "restoreConfig" && c[k] === "-") continue;
    check(abs(c[k]), "ldr_schedule_path");
  }
  const dirs =
    c.role === "lab"
      ? [c.stateDir, c.heartbeatDir, c.tlsDir]
      : [c.stateDir, c.collectorDir, c.reportDir, path.dirname(c.inboxFile)];
  for (let i = 0; i < dirs.length; i++)
    for (let j = i + 1; j < dirs.length; j++) check(disjoint(dirs[i], dirs[j]), "ldr_schedule_overlap");
  return c;
}
async function cycle(c, { apply = false, ops = { heartbeat, transport, publisher } } = {}) {
  config(c);
  if (!apply || !c.enabled)
    return { status: "schedule-disabled-or-plan-only", role: c.role, readinessAuthorized: false };
  const root = cli.privateDir(c.stateDir);
  const fd = acquireLock(root, ".cycle-lock");
  try {
    if (c.role === "lab") {
      await ops.heartbeat.main(["emit", c.labId, c.heartbeatKey, c.heartbeatDir, "--apply"]);
      const delivered = await ops.transport.main([
        "send",
        c.transportConfig,
        c.tlsDir,
        path.join(c.heartbeatDir, "heartbeat.json"),
        "--apply"
      ]);
      check(delivered.status === "heartbeat-delivered", "ldr_schedule_delivery_unconfirmed");
      return { status: "lab-cycle-delivered", readinessAuthorized: false };
    }
    // Compare trust anchors before publishing. Collector must not be able to
    // substitute observer/restore keys via transport-delivered input.
    const cfg = JSON.parse(cli.readPrivate(c.collectorConfig, 32768));
    const key = createPrivateKey(cli.readPrivate(c.observerKey, 16384));
    const restore = cli.readPrivate(c.restorePublicKeyFile, 1024).toString("ascii").trim();
    check(
      heartbeat.keyDer(key) === cfg.observerPublicKey && restore === cfg.restorePublicKey,
      "ldr_schedule_trust_anchor"
    );
    const collected = await ops.heartbeat.main(["collect", c.collectorConfig, c.inboxFile, c.collectorDir, "--apply"]);
    const published = await ops.publisher.main([
      path.join(c.collectorDir, "input.json"),
      c.observerKey,
      c.restorePublicKeyFile,
      c.restoreConfig,
      c.reportDir,
      "--apply"
    ]);
    check(published.publication === "report-published", "ldr_schedule_publish_unconfirmed");
    return {
      status: "observer-cycle-published",
      labStatus: collected.status,
      health: published.status,
      readinessAuthorized: false
    };
  } finally {
    fs.closeSync(fd);
  }
}
async function main(args) {
  check(args.length === 1 || (args.length === 2 && args[1] === "--apply"), "ldr_schedule_arguments");
  return cycle(JSON.parse(cli.readPrivate(args[0], 32768)), { apply: args[1] === "--apply" });
}
module.exports = { cycle, main };
if (require.main === module) {
  process.umask(0o077);
  main(process.argv.slice(2))
    .then(x => console.log(JSON.stringify(x)))
    .catch(e => {
      console.error(/^ldr_[a-z_]+$/.test(e?.message || "") ? e.message : "ldr_schedule_failed");
      process.exitCode = 2;
    });
}
