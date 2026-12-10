"use strict";
// One bounded scheduler pass. Root-side credential never enters HTTP process.
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { randomUUID } = require("node:crypto");
const { performance } = require("node:perf_hooks");
const { parseArgs } = require("node:util");
const { execFileSync } = require("node:child_process");
const receiver = require("./ci-admission-receiver.cjs");
const receipts = require("./ci-admission-receipts.cjs");
const cli = require("./ci-admission-reconcile.cjs");
const { connect, ObserverFailure } = require("./ci-observer-client.cjs");
const REPO = cli.REPO,
  MAX_DRAIN = 4;
const DAY = 86400;
function readEnvelope(file, uid, secret) {
  const e = JSON.parse(receiver.readSpoolFile(file, uid).toString("utf8"));
  if (e.delivery + ".json" !== path.basename(file) || typeof e.body !== "string") throw Error("invalid envelope");
  const raw = Buffer.from(e.body, "base64");
  if (raw.toString("base64") !== e.body) throw Error("invalid envelope encoding");
  return receiver.decode(raw, e.signature, secret);
}
function drain({ spool, uid, secret, api, store, clock, context = null, actions = null, canContinue = () => true }) {
  const complete = (file, disposition) => {
    const action = () => {
      if (disposition) fs.renameSync(file, path.join(spool, "." + disposition + "-" + randomUUID()));
      else fs.unlinkSync(file);
    };
    if (actions) actions.push(action);
    else action();
  };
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
    remaining: names.length,
    ...(context
      ? {
          wrong_repository: 0,
          wrong_installation: 0,
          historical: entries.filter(n => n.startsWith(".context-")).length
        }
      : {})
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
        complete(file, "invalid");
        out.remaining--;
      } catch {}
      out.invalid++;
      continue;
    }
    let result;
    try {
      result = receipts.verifiedReceipt(api, store, payload, clock(), context);
    } catch (error) {
      if (context) throw error;
      out.deferred++;
      break;
    }
    // Receipt transaction committed before removing spool entry. Replay safe
    // if process exits before unlink. Only validated UUID basename is removed.
    const historical = result === "wrong_repository" || result === "wrong_installation";
    complete(file, historical ? "context" : null);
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
function atomicReport(dir, report, name = "scheduler-heartbeat.json") {
  const temp = path.join(dir, ".heartbeat-" + randomUUID());
  const fd = fs.openSync(temp, "wx", 0o600);
  try {
    try {
      fs.writeFileSync(fd, JSON.stringify(report) + "\n");
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temp, path.join(dir, name));
    const d = fs.openSync(dir, "r");
    try {
      fs.fsyncSync(d);
    } finally {
      fs.closeSync(d);
    }
  } finally {
    fs.rmSync(temp, { force: true });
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
function inspect(dir, clock) {
  const read = (name, limit) => {
    try {
      return JSON.parse(cli.privateFile(path.join(dir, name), limit));
    } catch {
      return null;
    }
  };
  const heartbeat = read("scheduler-heartbeat.json", 65536);
  const state = read("scheduler-status.json", 512 * 1024);
  const current = heartbeat?.pass_id && state?.pass_id === heartbeat.pass_id ? state : null;
  return {
    health: health(heartbeat, clock()),
    heartbeat,
    queue: current?.queue ?? null,
    retention: current?.retention ?? null
  };
}

function observerPass({ store, session, spool, uid, secret, clock, report }) {
  const actions = [];
  const { context, api } = session;
  const result = store.tx(() => {
    report.stage = "database";
    report.policy_generation = store.activate(context, clock());
    report.stage = "spool";
    report.delivery = drain({ spool, uid, secret, api, store, clock, context, actions });
    report.stage = "reconciliation";
    report.reconciliation = receipts.reconciliation(api, store, context.repository, clock(), context);
    report.stage = "assessment";
    report.evaluation = receipts.tick(store, task => cli.assess(api, task, context), clock, true);
    if (report.evaluation.state === "superseded") throw new ObserverFailure("assessment", "observer_work_superseded");
    report.stage = "database";
    report.retention = retentionPlan(store, clock());
    const queue = store.status();
    report.stage = "context_finish";
    session.finish();
    report.stage = "database";
    return { queue, retention: report.retention };
  });
  report.stage = "spool_ack";
  for (const action of actions) action();
  return result;
}

function verifySpool(spool, uid) {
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
    throw new ObserverFailure("spool", "spool_unavailable");
}

function successScope(context) {
  return context ? [context.repositoryId, context.sourceRevision, context.policyDigest].join(":") : null;
}

function run(dir, values, clock) {
  const lockDir = cli.stateDirectory(path.join(dir, "scheduler-lock"));
  const lock = new DatabaseSync(path.join(lockDir, "receipts.sqlite"));
  try {
    lock.exec("PRAGMA busy_timeout=0; BEGIN IMMEDIATE;");
  } catch {
    lock.close();
    throw new ObserverFailure("database", "scheduler_pass_already_running");
  }
  const previous = inspect(dir, clock).heartbeat;
  const attempted = clock();
  const report = {
    schema: 1,
    source: "ci-admission-scheduler",
    pass_id: randomUUID(),
    provider: values["observer-config"] ? "github_app" : "legacy",
    started_at: attempted,
    attempted_at: attempted,
    finished_at: null,
    last_success_at: previous?.last_success_at ?? null,
    last_success_scope: previous?.last_success_scope ?? null,
    status: "degraded",
    stage: "init",
    reason_code: null,
    retry_at: null,
    context: null,
    runtime_sha: null,
    delivery: null,
    reconciliation: null,
    evaluation: null,
    retention: null,
    errors: []
  };
  let state = null;
  let store, session;
  try {
    const shaFile = values["runtime-sha-file"];
    if (shaFile) {
      const sha = cli.privateFile(shaFile, 128).trim();
      if (!/^[a-f0-9]{40}$/.test(sha)) throw new ObserverFailure("init", "runtime_sha_invalid");
      report.runtime_sha = sha;
    }
    const uid =
      values["receiver-user"] === "qit-ci-webhook" && !values["receiver-uid"]
        ? Number(execFileSync("/usr/bin/id", ["-u", "qit-ci-webhook"], { encoding: "utf8", timeout: 3000 }).trim())
        : Number(values["receiver-uid"]);
    const observer = values["observer-config"];
    if (
      !Number.isSafeInteger(uid) ||
      uid <= 0 ||
      Boolean(observer) === Boolean(values["credential-file"]) ||
      !values["secret-file"] ||
      (observer && !shaFile)
    )
      throw new ObserverFailure("init", "scheduler_config_invalid");
    report.stage = "spool";
    const { spool } = values;
    verifySpool(spool, uid);
    const secret = cli.privateFile(values["secret-file"], 1024).trim();
    if (secret.length < 32 || secret.length > 256) throw new ObserverFailure("init", "scheduler_secret_invalid");
    if (observer) {
      if (Number.isSafeInteger(previous?.retry_at) && previous.retry_at > attempted)
        throw new ObserverFailure("github", "github_rate_limited", previous.retry_at);
      report.stage = "context";
      session = connect(observer);
      report.context = session.context;
      if (report.last_success_scope !== successScope(session.context)) {
        report.last_success_at = null;
        report.last_success_scope = null;
      }
      report.stage = "database";
      // The schema-1 database remains quarantined with the previous bundle.
      // The repository partition plus the PR key forms the work identity.
      const scoped = cli.stateDirectory(path.join(dir, "observer-" + session.context.repositoryId));
      store = new receipts.Store(path.join(scoped, "receipts.sqlite"), session.context);
      state = observerPass({ store, session, spool, uid, secret, clock, report });
      report.status = "ok";
    } else {
      report.stage = "credential";
      const token = cli.privateFile(values["credential-file"], 16384).replace(/\r?\n$/, "");
      if (!/^[\x21-\x7e]+$/.test(token)) throw new ObserverFailure("credential", "scheduler_credential_invalid");
      const api = cli.apiReader(token, dir);
      report.stage = "database";
      store = new receipts.Store(path.join(dir, "receipts.sqlite"));
      const start = performance.now();
      Object.assign(
        report,
        pass({ store, api, spool, uid, secret, clock, canContinue: () => performance.now() - start < 180000 })
      );
      state = { queue: store.status(), retention: report.retention };
      if (report.status !== "ok") report.reason_code = report.errors[0];
    }
    if (report.status === "ok") report.stage = "complete";
  } catch (error) {
    report.status = "degraded";
    if (error instanceof ObserverFailure) {
      report.stage = error.stage;
      report.reason_code = error.reason;
      report.retry_at = error.retryAt;
    } else
      report.reason_code =
        {
          credential: "scheduler_credential_unavailable",
          context: "observer_context_unavailable",
          database: "observer_database_unavailable",
          spool: "spool_unavailable",
          spool_ack: "spool_ack_failed",
          reconciliation: "reconciliation_unavailable",
          assessment: "assessment_unavailable",
          context_finish: "observer_context_unconfirmed"
        }[report.stage] ?? "scheduler_initialization_failed";
    report.errors.push(report.reason_code);
  } finally {
    session?.close();
    store?.close();
  }
  report.finished_at = clock();
  const lastSuccess = report.last_success_at;
  const lastScope = report.last_success_scope;
  try {
    if (report.status === "ok") {
      report.last_success_at = report.finished_at;
      report.last_success_scope = successScope(report.context);
    }
    if (state) atomicReport(dir, { pass_id: report.pass_id, ...state }, "scheduler-status.json");
    atomicReport(dir, report);
  } catch {
    report.status = "degraded";
    report.stage = "report";
    report.reason_code = "scheduler_report_unavailable";
    report.errors.push(report.reason_code);
    report.last_success_at = lastSuccess;
    report.last_success_scope = lastScope;
    try {
      atomicReport(dir, report);
    } catch {}
    console.error("scheduler_report_unavailable");
  } finally {
    lock?.close();
  }
  return report;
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
      "observer-config": { type: "string" },
      "runtime-sha-file": { type: "string" },
      "secret-file": { type: "string" }
    }
  });
  const [mode] = positionals;
  if (process.getuid() !== 0 || positionals.length !== 1 || !["run", "status", "retention-plan"].includes(mode))
    throw Error("explicit root operation required");
  process.umask(0o077);
  const clock = () => Math.floor(Date.now() / 1000);
  const dir = values["state-dir"];
  if (mode !== "run") {
    if (fs.existsSync(dir)) cli.requirePrivateDirectory(dir);
    const snapshot = fs.existsSync(dir)
      ? inspect(dir, clock)
      : { health: "stale", heartbeat: null, queue: null, retention: null };
    console.log(
      JSON.stringify(mode === "status" ? snapshot : (snapshot.retention ?? { mode: "plan_only", available: false }))
    );
    return;
  }
  const report = run(cli.stateDirectory(dir, !values["observer-config"]), values, clock);
  console.log(JSON.stringify(report));
  if (report.status !== "ok") process.exitCode = 2;
}
if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof ObserverFailure ? error.reason : "scheduler_initialization_failed");
    process.exitCode = 2;
  }
}
module.exports = { readEnvelope, drain, pass, retentionPlan, atomicReport, health, inspect, observerPass };
