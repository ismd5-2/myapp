"use strict";
// One bounded scheduler pass. Root-side credential never enters HTTP process.
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { performance } = require("node:perf_hooks");
const { parseArgs } = require("node:util");
const { execFileSync } = require("node:child_process");
const receiver = require("./ci-admission-receiver.cjs");
const receipts = require("./ci-admission-receipts.cjs");
const cli = require("./ci-admission-reconcile.cjs");
const REPO = "issbase64/myapp",
  MAX_DRAIN = 4,
  MAX_ENVELOPE = 384 * 1024;
const DAY = 86400;
function readEnvelope(file, uid, secret) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const s = fs.fstatSync(fd);
    if (!s.isFile() || s.uid !== uid || s.nlink !== 1 || s.mode & 0o027 || s.size > MAX_ENVELOPE)
      throw Error("unsafe envelope");
    const data = Buffer.alloc(MAX_ENVELOPE + 1);
    const n = fs.readSync(fd, data, 0, data.length, null);
    if (n > MAX_ENVELOPE) throw Error("oversize envelope");
    const e = JSON.parse(data.subarray(0, n).toString("utf8"));
    if (e.delivery + ".json" !== path.basename(file) || typeof e.body !== "string") throw Error("invalid envelope");
    const raw = Buffer.from(e.body, "base64");
    if (raw.toString("base64") !== e.body) throw Error("invalid envelope encoding");
    return receiver.decode(raw, e.signature, secret);
  } finally {
    fs.closeSync(fd);
  }
}
function drain({ spool, uid, secret, api, store, clock, canContinue = () => true }) {
  const entries = fs.readdirSync(spool);
  if (entries.length > receiver.MAX_FILES) throw Error("spool capacity exceeded");
  const names = entries.filter(n => n.endsWith(".json") && receiver.DELIVERY.test(n.slice(0, -5))).sort();
  const out = {
    accepted: 0,
    duplicate: 0,
    ignored: 0,
    stale: 0,
    invalid: 0,
    deferred: 0,
    quarantined: entries.filter(n => n.startsWith(".invalid-")).length,
    orphaned: entries.filter(n => n.startsWith(".tmp-")).length,
    remaining: names.length
  };
  for (const name of names.slice(0, MAX_DRAIN)) {
    if (!canContinue()) break;
    const file = path.join(spool, name);
    let payload;
    try {
      payload = readEnvelope(file, uid, secret);
    } catch {
      // Preserve invalid bytes under a non-delivery name, so poison input
      // does not indefinitely starve valid work. Still counts toward quota.
      try {
        fs.renameSync(file, path.join(spool, ".invalid-" + randomUUID()));
        out.remaining--;
      } catch {}
      out.invalid++;
      continue;
    }
    let result;
    try {
      result = receipts.verifiedReceipt(api, store, payload, clock());
    } catch {
      out.deferred++;
      break;
    }
    // Receipt transaction committed before removing spool entry. Replay safe
    // if process exits before unlink. Only validated UUID basename is removed.
    fs.unlinkSync(file);
    out[result]++;
    out.remaining--;
  }
  return out;
}
function retentionPlan(store, now) {
  // Dry-run only. No automatic deletion or expiry of dedup identities.
  const cutoff = now - 30 * DAY;
  return {
    mode: "plan_only",
    cutoff,
    agedReceipts: store.db.prepare("SELECT count(*) AS n FROM receipt WHERE received<?").get(cutoff).n,
    retiredWork: store.db.prepare("SELECT count(*) AS n FROM work WHERE state='retired'").get().n
  };
}
function pass({ store, api, spool, uid, secret, clock, canContinue = () => true }) {
  const started = clock();
  const result = {
    schema: 1,
    source: "ci-admission-scheduler",
    started_at: started,
    finished_at: null,
    status: "degraded",
    delivery: null,
    reconciliation: null,
    evaluation: null,
    retention: null,
    errors: []
  };
  try {
    result.delivery = drain({ spool, uid, secret, api, store, clock, canContinue });
    if (result.delivery.invalid || result.delivery.deferred || result.delivery.quarantined || result.delivery.orphaned)
      result.errors.push("delivery_review");
  } catch {
    result.errors.push("spool_unavailable");
  }
  try {
    if (!canContinue()) throw Error("budget");
    result.reconciliation = receipts.reconciliation(api, store, REPO, clock());
  } catch {
    result.errors.push("reconciliation_unavailable");
  }
  try {
    if (!canContinue()) throw Error("budget");
    result.evaluation = receipts.tick(store, task => cli.assess(api, task), clock);
    if (["retry", "superseded"].includes(result.evaluation.state)) result.errors.push("evaluation_pending");
  } catch {
    result.errors.push("evaluation_unavailable");
  }
  result.retention = retentionPlan(store, clock());
  result.finished_at = clock();
  result.status = result.errors.length ? "degraded" : "ok";
  return result;
}
function atomicReport(dir, report) {
  const temp = path.join(dir, ".heartbeat-" + randomUUID());
  const fd = fs.openSync(temp, "wx", 0o600);
  try {
    fs.writeFileSync(fd, JSON.stringify(report) + "\n");
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.renameSync(temp, path.join(dir, "scheduler-heartbeat.json"));
    const d = fs.openSync(dir, "r");
    try {
      fs.fsyncSync(d);
    } finally {
      fs.closeSync(d);
    }
  } catch (e) {
    fs.unlinkSync(temp);
    throw e;
  }
}
function health(report, now) {
  if (
    !report ||
    report.schema !== 1 ||
    report.source !== "ci-admission-scheduler" ||
    !Number.isSafeInteger(report.finished_at) ||
    report.finished_at > now ||
    now - report.finished_at > 300
  )
    return "stale";
  return report.status === "ok" ? "ok" : "degraded";
}
function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      "state-dir": { type: "string", default: "/var/lib/quangit-ci-admission/receipts" },
      spool: { type: "string", default: "/var/lib/quangit-ci-webhook/spool" },
      "receiver-uid": { type: "string" },
      "receiver-user": { type: "string" },
      "credential-file": { type: "string" },
      "secret-file": { type: "string" }
    }
  });
  if (
    process.getuid() !== 0 ||
    positionals.length !== 1 ||
    !["run", "status", "retention-plan"].includes(positionals[0])
  )
    throw Error("explicit root operation required");
  process.umask(0o077);
  const dir = cli.stateDirectory(values["state-dir"]),
    clock = () => Math.floor(Date.now() / 1000);
  const store = new receipts.Store(path.join(dir, "receipts.sqlite"));
  try {
    if (positionals[0] === "status") {
      let report = null;
      try {
        report = JSON.parse(cli.privateFile(path.join(dir, "scheduler-heartbeat.json"), 65536));
      } catch {}
      console.log(JSON.stringify({ health: health(report, clock()), heartbeat: report, queue: store.status() }));
      return;
    }
    if (positionals[0] === "retention-plan") {
      console.log(JSON.stringify(retentionPlan(store, clock())));
      return;
    }
    const uid =
        values["receiver-user"] === "qit-ci-webhook" && !values["receiver-uid"]
          ? Number(execFileSync("/usr/bin/id", ["-u", "qit-ci-webhook"], { encoding: "utf8", timeout: 3000 }).trim())
          : Number(values["receiver-uid"]),
      spool = values.spool;
    if (!Number.isSafeInteger(uid) || uid <= 0 || !values["credential-file"] || !values["secret-file"])
      throw Error("missing scheduler configuration");
    const parent = fs.lstatSync(path.dirname(spool)),
      st = fs.lstatSync(spool);
    if (
      !parent.isDirectory() ||
      parent.uid !== 0 ||
      parent.mode & 0o022 ||
      !st.isDirectory() ||
      st.uid !== uid ||
      st.mode & 0o027 ||
      fs.realpathSync(spool) !== spool
    )
      throw Error("unsafe spool");
    const token = cli.privateFile(values["credential-file"], 1024).trim();
    const secret = cli.privateFile(values["secret-file"], 1024).trim();
    if (!/^[A-Za-z0-9_]{20,512}$/.test(token) || secret.length < 32 || secret.length > 256)
      throw Error("invalid scheduler credentials");
    const start = performance.now();
    const report = pass({
      store,
      api: cli.apiReader(token, dir),
      spool,
      uid,
      secret,
      clock,
      canContinue: () => performance.now() - start < 180000
    });
    atomicReport(dir, report);
    console.log(JSON.stringify(report));
    if (report.status !== "ok") process.exitCode = 2;
  } finally {
    store.close();
  }
}
if (require.main === module) {
  try {
    main();
  } catch {
    console.error("Scheduler denied or unavailable");
    process.exitCode = 2;
  }
}
module.exports = { readEnvelope, drain, pass, retentionPlan, atomicReport, health };
