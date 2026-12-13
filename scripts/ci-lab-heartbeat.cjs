"use strict";
// Independent receiver for a lab-signed heartbeat. No network listener, remote
// shell, automatic scheduling, or authority to certify backup/runner readiness.
const fs = require("node:fs");
const path = require("node:path");
const { createPrivateKey, createPublicKey, sign, randomUUID } = require("node:crypto");
const { openEnvelope } = require("../services/labDisasterRecovery");
const { identity } = require("./ci-lab-r2.cjs");
const { readPrivate, privateDir } = require("./ci-lab-r2-cli.cjs");
const { acquireLock } = require("./ci-lab-observer-lock.cjs");
const {repositoryId: REPO} = require("./ci-repository.cjs").repositoryContext();
const MAX_AGE = 5 * 60 * 1000;
const EPOCH = "1970-01-01T00:00:00.000Z";
function check(ok, code) {
  if (!ok) throw Error(code);
}
function exact(o, keys) {
  return (
    o &&
    typeof o === "object" &&
    !Array.isArray(o) &&
    Object.keys(o).length === keys.length &&
    keys.every(k => Object.hasOwn(o, k))
  );
}
function time(s) {
  if (typeof s !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(s)) return NaN;
  const n = Date.parse(s);
  return Number.isFinite(n) && new Date(n).toISOString() === s ? n : NaN;
}
function hostId(s) {
  return typeof s === "string" && /^[a-zA-Z0-9-]{1,80}$/.test(s);
}
function keyDer(key) {
  const k = createPublicKey(key);
  check(k.asymmetricKeyType === "ed25519", "ldr_heartbeat_key_invalid");
  return k.export({ type: "spki", format: "der" }).toString("base64");
}
function publicDer(s) {
  check(typeof s === "string" && s.length <= 128, "ldr_heartbeat_key_invalid");
  const k = createPublicKey({ key: Buffer.from(s, "base64"), type: "spki", format: "der" });
  check(
    k.asymmetricKeyType === "ed25519" && k.export({ type: "spki", format: "der" }).toString("base64") === s,
    "ldr_heartbeat_key_invalid"
  );
  return s;
}
function emit({ labId, key, now = Date.now() }) {
  check(hostId(labId) && Number.isFinite(now), "ldr_heartbeat_identity_invalid");
  keyDer(key);
  const payload = Buffer.from(
    JSON.stringify({
      schema: 1,
      type: "lab-dr-heartbeat",
      repositoryId: REPO,
      labId,
      observedAt: new Date(now).toISOString()
    })
  );
  return Buffer.from(
    JSON.stringify({
      schema: 1,
      payload: payload.toString("base64"),
      signature: sign(null, payload, key).toString("base64")
    })
  );
}
function validateConfig(c) {
  check(
    exact(c, [
      "schema",
      "repositoryId",
      "labId",
      "heartbeatPublicKey",
      "observerPublicKey",
      "restorePublicKey",
      "backups"
    ]) &&
      c.schema === 1 &&
      c.repositoryId === REPO &&
      hostId(c.labId) &&
      Array.isArray(c.backups) &&
      c.backups.length <= 10,
    "ldr_heartbeat_config_invalid"
  );
  const keys = [c.heartbeatPublicKey, c.observerPublicKey, c.restorePublicKey].map(publicDer);
  check(new Set(keys).size === 3, "ldr_heartbeat_key_separation");
  for (const b of c.backups) {
    check(exact(b, ["backupId", "sourceSha", "sha256"]), "ldr_heartbeat_backup_identity");
    identity(b);
  }
  check(new Set(c.backups.map(b => b.backupId)).size === c.backups.length, "ldr_heartbeat_duplicate_backup");
}
function collect({ config, raw, previous = null, now = Date.now() }) {
  validateConfig(config);
  check(Number.isFinite(now), "ldr_heartbeat_time_invalid");
  let last = EPOCH;
  if (previous !== null) {
    check(
      exact(previous, ["schema", "repositoryId", "observedAt", "labStatus", "backups", "tasks"]) &&
        previous.schema === 1 &&
        previous.repositoryId === REPO &&
        Number.isFinite(time(previous.observedAt)) &&
        time(previous.observedAt) <= now,
      "ldr_heartbeat_state_invalid"
    );
    last = previous.observedAt;
  }
  let status = "unknown",
    reason = "heartbeat_missing";
  if (raw !== null && raw !== undefined) {
    try {
      check(Buffer.isBuffer(raw) && raw.length <= 8192, "ldr_heartbeat_size_invalid");
      const h = openEnvelope(raw, config.heartbeatPublicKey);
      check(
        exact(h, ["schema", "type", "repositoryId", "labId", "observedAt"]) &&
          h.schema === 1 &&
          h.type === "lab-dr-heartbeat" &&
          h.repositoryId === REPO &&
          h.labId === config.labId,
        "ldr_heartbeat_identity_invalid"
      );
      const at = time(h.observedAt);
      check(Number.isFinite(at) && at <= now, "ldr_heartbeat_time_invalid");
      if (at < time(last)) reason = "heartbeat_replay";
      else {
        last = h.observedAt;
        if (now - at <= MAX_AGE) {
          status = "online";
          reason = "heartbeat_fresh";
        } else reason = "heartbeat_stale";
      }
    } catch {
      reason = "heartbeat_invalid";
    }
  }
  // Missing/stale means independent receiver cannot prove liveness, not that the
  // VPS is physically off. No fabricated runner or restore success.
  return {
    input: { schema: 1, repositoryId: REPO, observedAt: last, labStatus: status, backups: config.backups, tasks: [] },
    reason,
    readinessAuthorized: false
  };
}
function atomic(root, name, data) {
  const target = path.join(root, name);
  const old = fs.lstatSync(target, { throwIfNoEntry: false });
  check(
    !old || (old.isFile() && !old.isSymbolicLink() && old.nlink === 1 && !(old.mode & 0o077)),
    "ldr_heartbeat_target_invalid"
  );
  const tmp = path.join(root, ".tmp-" + randomUUID());
  const fd = fs.openSync(tmp, "wx", 0o600);
  try {
    fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fs.renameSync(tmp, target);
    const dir = fs.openSync(root, "r");
    try {
      fs.fsyncSync(dir);
    } finally {
      fs.closeSync(dir);
    }
  } catch (e) {
    try {
      fs.closeSync(fd);
    } catch {}
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    throw e;
  }
}
function locked(root, fn) {
  const fd = acquireLock(root, ".heartbeat-lock");
  try {
    return fn();
  } finally {
    fs.closeSync(fd);
  }
}
function main(args) {
  const [op, a, b, c, apply] = args;
  check(args.length === 5 && apply === "--apply" && ["emit", "collect"].includes(op), "ldr_heartbeat_apply_required");
  const root = privateDir(c);
  if (op === "emit") {
    const key = createPrivateKey(readPrivate(b, 16384));
    check(!fs.realpathSync(b).startsWith(root + path.sep), "ldr_heartbeat_inputs_overlap");
    return locked(root, () => {
      atomic(root, "heartbeat.json", emit({ labId: a, key }));
      return { status: "heartbeat-emitted", readinessAuthorized: false };
    });
  }
  const config = JSON.parse(readPrivate(a, 32768));
  validateConfig(config);
  check(!fs.realpathSync(a).startsWith(root + path.sep), "ldr_heartbeat_inputs_overlap");
  check(path.resolve(b) !== path.join(root, "input.json"), "ldr_heartbeat_inputs_overlap");
  return locked(root, () => {
    const dest = path.join(root, "input.json");
    const previous = fs.lstatSync(dest, { throwIfNoEntry: false }) ? JSON.parse(readPrivate(dest, 32768)) : null;
    let raw;
    try {
      raw = readPrivate(b, 8192);
    } catch (e) {
      raw = e?.code === "ENOENT" ? null : Buffer.alloc(0);
    }
    const result = collect({ config, raw, previous });
    atomic(root, "input.json", Buffer.from(JSON.stringify(result.input)));
    return { status: result.input.labStatus, reason: result.reason, readinessAuthorized: false };
  });
}
module.exports = { emit, collect, main, keyDer };
if (require.main === module) {
  process.umask(0o077);
  try {
    console.log(JSON.stringify(main(process.argv.slice(2))));
  } catch (e) {
    console.error(/^ldr_[a-z_]+$/.test(e?.message || "") ? e.message : "ldr_heartbeat_failed");
    process.exitCode = 2;
  }
}
