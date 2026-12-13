"use strict";
// Explicit root-only snapshot export. No network, credentials or runtime mutation.
const fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const { execFileSync } = require("node:child_process");
const { normalize } = require("../services/ciCoordinator");
const { repositoryContext } = require("./ci-repository.cjs");
const ROOT = "/var/lib/ismd5-ci-admission";
function json(file, max = 262144) {
  try {
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      const st = fs.fstatSync(fd);
      if (!st.isFile() || st.uid !== 0 || st.mode & 0o077 || st.size > max) throw Error("unsafe source");
      const b = Buffer.alloc(max + 1),
        n = fs.readSync(fd, b, 0, b.length, null);
      if (n > max) throw Error("large source");
      return JSON.parse(b.subarray(0, n));
    } finally {
      fs.closeSync(fd);
    }
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}
function dbRead(file, fn) {
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile() || st.uid !== 0 || st.mode & 0o077) throw Error("unsafe source db");
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec("PRAGMA query_only=ON; PRAGMA busy_timeout=1000;");
    return fn(db);
  } finally {
    db.close();
  }
}
function systemd(name, ...fields) {
  const result = execFileSync("/usr/bin/systemctl", ["show", name, "-p", fields.join(",")], {
    encoding: "utf8",
    timeout: 3000,
    maxBuffer: 8192,
    stdio: ["ignore", "pipe", "ignore"]
  });
  return Object.fromEntries(
    result
      .trim()
      .split("\n")
      .filter(line => line.includes("="))
      .map(line => {
        const index = line.indexOf("=");
        return [line.slice(0, index), line.slice(index + 1)];
      })
  );
}

function collectObserver(root, heartbeat, now, unit, properties) {
  const state = json(path.join(root, "receipts/scheduler-status.json"), 512 * 1024);
  const samePass = state?.pass_id && state.pass_id === heartbeat.pass_id;
  const receipts =
    samePass && state.queue ? { total: state.queue.receipts, pending: 0, running: 0, observed: 0, retired: 0 } : null;
  if (receipts) {
    if (!Array.isArray(state.queue.work)) throw Error("invalid observer work status");
    for (const row of state.queue.work) {
      if (!["pending", "running", "observed", "retired"].includes(row.state)) throw Error("invalid work status");
      receipts[row.state]++;
    }
  }
  const readUnit = (name, ...fields) => {
    try {
      return properties(name, ...fields);
    } catch {
      return {};
    }
  };
  const scheduler = readUnit("ismd5-ci-event-scheduler.service", "ActiveState", "SubState", "Result", "ExecMainStatus");
  const timer = readUnit("ismd5-ci-event-scheduler.timer", "ActiveState", "SubState", "UnitFileState");
  let receiver = "unknown";
  try {
    receiver = unit("ismd5-ci-event-receiver.service");
  } catch {}
  return normalize(
    {
      schema: 2,
      source: "ismd5-ci-coordinator",
      observedAt: now,
      repositoryId: heartbeat.context?.repositoryId ?? null,
      context: heartbeat.context ? { available: true, ...heartbeat.context } : null,
      receiver,
      receipts,
      scheduler: {
        status: heartbeat.status,
        attemptedAt: heartbeat.attempted_at,
        finishedAt: heartbeat.finished_at,
        lastSuccessAt: heartbeat.last_success_at,
        stage: heartbeat.stage,
        reasonCode: heartbeat.reason_code,
        retryAt: heartbeat.retry_at,
        runtimeSha: heartbeat.runtime_sha,
        remaining: heartbeat.delivery?.remaining ?? null,
        quarantined: heartbeat.delivery?.quarantined ?? null,
        historical: heartbeat.delivery?.historical ?? null
      },
      schedulerUnit: {
        active: scheduler.ActiveState || "unknown",
        sub: scheduler.SubState || "unknown",
        result: scheduler.Result || "unknown",
        exit: /^\d+$/.test(scheduler.ExecMainStatus || "") ? Number(scheduler.ExecMainStatus) : null
      },
      timer: {
        active: timer.ActiveState || "unknown",
        sub: timer.SubState || "unknown",
        fileState: timer.UnitFileState || "unknown"
      }
    },
    now
  );
}

function collect(
  root = ROOT,
  now = Math.floor(Date.now() / 1000),
  unit = name => systemd(name, "ActiveState").ActiveState || "unknown",
  properties = systemd
) {
  const heartbeat = json(path.join(root, "receipts/scheduler-heartbeat.json"));
  if (heartbeat && (heartbeat.schema !== 1 || heartbeat.source !== "ci-admission-scheduler"))
    throw Error("invalid heartbeat");
  if (heartbeat?.provider === "github_app") return collectObserver(root, heartbeat, now, unit, properties);
  const { repositoryId } = repositoryContext();
  if (!repositoryId) throw Error("repository scope unavailable");
  const queue = json(path.join(root, "queue/queue.json"));
  const state = json(path.join(root, "lifecycle/state.json"));
  const receipts = dbRead(path.join(root, "receipts/receipts.sqlite"), db => {
    const out = {
      total: db.prepare("SELECT count(*) AS n FROM receipt").get().n,
      pending: 0,
      running: 0,
      observed: 0,
      retired: 0
    };
    for (const r of db.prepare("SELECT state,count(*) AS n FROM work GROUP BY state").all()) {
      if (!["pending", "running", "observed", "retired"].includes(r.state)) throw Error("unknown receipt state");
      out[r.state] = r.n;
    }
    return out;
  });
  const recovery = dbRead(path.join(root, "recovery/plans.sqlite"), db =>
    db
      .prepare("SELECT plan FROM plans ORDER BY rowid DESC LIMIT 20")
      .all()
      .map(r => {
        const p = JSON.parse(r.plan);
        return {
          role: p.role,
          pr: p.pr,
          run: p.run,
          attempt: p.attempt,
          issuedAt: p.issued_at,
          expiresAt: p.expires_at,
          category: p.category
        };
      })
  );
  let vm = null;
  try {
    const status = unit("ismd5-ci-admission.service");
    vm = {
      state:
        status === "active" && state
          ? "active"
          : status === "inactive" && !state && !fs.existsSync(path.join(root, "vm/disk.qcow2"))
            ? "idle"
            : "review",
      role: state?.name?.startsWith("qit-admission-")
        ? "admission"
        : state?.name?.startsWith("qit-ui-")
          ? "ui"
          : state
            ? "unknown"
            : null
    };
  } catch {}
  let receiver = "unknown";
  try {
    const state = unit("ismd5-ci-event-receiver.service");
    if (["active", "inactive"].includes(state)) receiver = state;
  } catch {}
  // Empty queue/recovery is only asserted when the local source exists.
  if (!queue || queue.schema !== 1 || !Array.isArray(queue.entries)) throw Error("queue source unavailable");
  const snapshot = {
    schema: 1,
    repositoryId,
    source: "ismd5-ci-coordinator",
    observedAt: now,
    queue: queue.entries.map(e => ({
      key: e.key,
      role: e.role || "admission",
      pr: e.snapshot.pr,
      run: e.snapshot.run,
      attempt: e.snapshot.attempt + 1,
      phase: e.phase,
      createdAt: e.created,
      lastObservedAt: e.observed_at ?? e.created,
      conclusion: e.ci_conclusion || null
    })),
    recovery,
    receiver,
    vm,
    scheduler: heartbeat
      ? {
          status: heartbeat.status,
          finishedAt: heartbeat.finished_at,
          remaining: heartbeat.delivery?.remaining ?? null,
          quarantined: heartbeat.delivery?.quarantined ?? null
        }
      : null,
    receipts
  };
  return normalize(snapshot, now, repositoryId);
}
function sign(snapshot, key) {
  const privateKey = crypto.createPrivateKey(key);
  if (privateKey.asymmetricKeyType !== "ed25519") throw Error("wrong key type");
  const body = Buffer.from(JSON.stringify(snapshot));
  return {
    schema: 1,
    payload: body.toString("base64"),
    signature: crypto.sign(null, body, privateKey).toString("base64")
  };
}
function main() {
  if (process.getuid() !== 0 || process.argv.length !== 3) throw Error("root and key file required");
  const file = process.argv[2],
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  let key;
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.uid !== 0 || st.mode & 0o077 || st.size > 8192) throw Error("unsafe signing key");
    key = fs.readFileSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  console.log(JSON.stringify(sign(collect(), key)));
}
if (require.main === module) {
  try {
    main();
  } catch {
    console.error("Coordinator export unavailable");
    process.exitCode = 2;
  }
}
module.exports = { collect, sign };
