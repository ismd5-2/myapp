"use strict";
// Run only on the independent control plane. No signing of restore proof, upload,
// deletion, runner management or automatic readiness. Report signing is separate.
const fs = require("node:fs");
const path = require("node:path");
const { createPrivateKey, createPublicKey, sign, randomUUID } = require("node:crypto");
const ldr = require("../services/labDisasterRecovery");
const r2 = require("./ci-lab-r2.cjs");
const cli = require("./ci-lab-r2-cli.cjs");
const { catalogPlan } = require("./ci-lab-policy.cjs");
const { acquireLock } = require("./ci-lab-observer-lock.cjs");
const {repositoryId: REPO} = require("./ci-repository.cjs").repositoryContext();
const MAX_AGE = 5 * 60 * 1000;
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
function timestamp(s) {
  if (typeof s !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(s)) return NaN;
  const n = Date.parse(s);
  return Number.isFinite(n) && new Date(n).toISOString() === s ? n : NaN;
}
function publicKey(key) {
  check(key.asymmetricKeyType === "ed25519", "ldr_observer_key_invalid");
  return createPublicKey(key).export({ type: "spki", format: "der" }).toString("base64");
}
function validateInput(input, now) {
  check(
    exact(input, ["schema", "repositoryId", "observedAt", "labStatus", "backups", "tasks"]) &&
      input.schema === 1 &&
      input.repositoryId === REPO &&
      ["online", "offline", "unknown"].includes(input.labStatus) &&
      Array.isArray(input.backups) &&
      input.backups.length <= 10 &&
      Array.isArray(input.tasks) &&
      input.tasks.length <= 90,
    "ldr_observer_input_invalid"
  );
  const observed = timestamp(input.observedAt);
  check(Number.isFinite(observed) && observed <= now, "ldr_observation_time_invalid");
  for (const id of input.backups) {
    check(exact(id, ["backupId", "sourceSha", "sha256"]), "ldr_backup_identity_invalid");
    r2.identity(id);
  }
  check(new Set(input.backups.map(x => x.backupId)).size === input.backups.length, "ldr_duplicate_backup");
  // No caller-provided success or points. Actual readback is the only source of
  // backup success. Other operation success needs its own independent verifier.
  check(
    input.tasks.every(
      t =>
        t &&
        t.status !== "success" &&
        t.result === "unverified" &&
        Number.isFinite(timestamp(t.updatedAt)) &&
        timestamp(t.updatedAt) <= observed
    ),
    "ldr_unverified_task_required"
  );
  return observed;
}
function envelope(payload, key) {
  const bytes = Buffer.from(JSON.stringify(payload));
  check(bytes.length <= 128 * 1024, "ldr_report_too_large");
  return Buffer.from(
    JSON.stringify({
      schema: 1,
      payload: bytes.toString("base64"),
      signature: sign(null, bytes, key).toString("base64")
    })
  );
}
async function buildReport({ input, key, restorePublicKey, reader, now = Date.now(), catalogDeadlineMs = 45000 }) {
  const observed = validateInput(input, now);
  const pub = publicKey(key);
  const restoreKey = createPublicKey({ key: Buffer.from(restorePublicKey, "base64"), type: "spki", format: "der" });
  check(
    restoreKey.asymmetricKeyType === "ed25519" &&
      restoreKey.export({ type: "spki", format: "der" }).toString("base64") === restorePublicKey &&
      pub !== restorePublicKey,
    "ldr_independent_keys_required"
  );
  check(!input.backups.length || reader, "ldr_restore_reader_required");
  check(
    Number.isInteger(catalogDeadlineMs) && catalogDeadlineMs > 0 && catalogDeadlineMs <= 45000,
    "ldr_catalog_budget"
  );
  const controller = new AbortController();
  const start = performance.now();
  let timer;
  // Sequential, bounded reads; no list/delete access. Failure prevents publishing
  // a freshly signed optimistic report; previous report expires normally.
  async function readCatalog() {
    const points = [];
    for (const id of input.backups) {
      controller.signal.throwIfAborted();
      const result = await r2.fetchComplete({
        reader,
        id,
        publicKey: restorePublicKey,
        now,
        signal: controller.signal
      });
      points.push(result.point);
    }
    return points;
  }
  let points;
  try {
    points = await Promise.race([
      readCatalog(),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          const error = Error("ldr_catalog_timeout");
          controller.abort(error);
          reject(error);
        }, catalogDeadlineMs);
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
  const plan = catalogPlan(points, now);
  check(plan.verifiedRecordCount === points.length, "ldr_catalog_unverified");
  const payload = {
    schema: 1,
    repositoryId: REPO,
    generatedAt: new Date(now).toISOString(),
    labStatus: now + (performance.now() - start) - observed > MAX_AGE ? "unknown" : input.labStatus,
    points,
    tasks: input.tasks
  };
  const raw = envelope(payload, key);
  const report = ldr.verifyReport(raw, pub, now);
  return { raw, publicKey: pub, health: ldr.healthFrom(report) };
}
function publishAtomic(dir, raw, pub, now = Date.now()) {
  const root = cli.privateDir(dir);
  const output = path.join(root, "report.json");
  // Dedicated single-writer directory. Reject stale/replayed output and links.
  const fd = acquireLock(root, ".observer-lock");
  let tmp;
  try {
    const next = ldr.verifyReport(raw, pub, now);
    if (fs.existsSync(output) || fs.lstatSync(output, { throwIfNoEntry: false })) {
      const previous = cli.readPrivate(output, 256 * 1024);
      const old = ldr.openEnvelope(previous, pub);
      check(timestamp(old.generatedAt) < timestamp(next.generatedAt), "ldr_report_not_newer");
    }
    const candidate = path.join(root, ".report-" + randomUUID());
    const out = fs.openSync(candidate, "wx", 0o600);
    tmp = candidate;
    try {
      fs.writeFileSync(out, raw);
      fs.fsyncSync(out);
    } finally {
      fs.closeSync(out);
    }
    fs.renameSync(tmp, output);
    tmp = undefined;
    const directory = fs.openSync(root, "r");
    try {
      fs.fsyncSync(directory);
    } finally {
      fs.closeSync(directory);
    }
  } finally {
    try {
      if (tmp) fs.unlinkSync(tmp);
    } finally {
      fs.closeSync(fd);
    }
  }
}
async function main(args) {
  const [inputFile, keyFile, restoreKeyFile, restoreConfig, outputDir, apply] = args;
  check(args.length === 6 && apply === "--apply", "ldr_explicit_apply_required");
  const input = JSON.parse(cli.readPrivate(inputFile, 128 * 1024));
  const key = createPrivateKey(cli.readPrivate(keyFile, 16384));
  const restorePublicKey = cli.readPrivate(restoreKeyFile, 1024).toString("ascii").trim();
  const output = cli.privateDir(outputDir);
  validateInput(input, Date.now());
  check(input.backups.length ? restoreConfig !== "-" : true, "ldr_restore_reader_required");
  for (const f of [inputFile, keyFile, restoreKeyFile, ...(restoreConfig === "-" ? [] : [restoreConfig])]) {
    const resolved = fs.realpathSync(f);
    check(!resolved.startsWith(output + path.sep), "ldr_observer_inputs_overlap_output");
  }
  let reader;
  try {
    if (input.backups?.length) reader = r2.buildR2(cli.config(restoreConfig, "restore"));
    const result = await buildReport({ input, key, restorePublicKey, reader });
    publishAtomic(output, result.raw, result.publicKey);
    return { publication: "report-published", ...result.health, readinessAuthorized: false };
  } finally {
    reader?.close();
  }
}
module.exports = { buildReport, publishAtomic, main };
if (require.main === module) {
  process.umask(0o077);
  main(process.argv.slice(2))
    .then(x => console.log(JSON.stringify(x)))
    .catch(e => {
      console.error(/^ldr_[a-z_]+$/.test(e?.message || "") ? e.message : "ldr_observer_publish_failed");
      process.exitCode = 2;
    });
}
