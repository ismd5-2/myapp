"use strict";
// Owner-approved lab-only daily/pre-change backup. Local journal is never a complete marker.
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { verifySource } = require("./ci-lab-bootstrap.cjs");
const cli = require("./ci-lab-r2-cli.cjs");
const r2 = require("./ci-lab-r2.cjs");
const {repositoryId: REPO_ID} = require("./ci-repository.cjs").repositoryContext();
function check(ok, code) {
  if (!ok) throw Error(code);
}
function jobId(kind, prechangeId, now) {
  if (kind === "daily") return "daily-" + new Date(now).toISOString().slice(0, 10).replaceAll("-", "");
  check(
    kind === "prechange" && typeof prechangeId === "string" && /^[A-Za-z0-9-]{8,60}$/.test(prechangeId),
    "ldr_job_id_invalid"
  );
  return "prechange-" + prechangeId;
}
function writeState(dir, state) {
  const tmp = path.join(dir, "state.next");
  const fd = fs.openSync(tmp, "wx", 0o600);
  try {
    fs.writeFileSync(fd, JSON.stringify(state));
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, path.join(dir, "state.json"));
  const d = fs.openSync(dir, "r");
  try {
    fs.fsyncSync(d);
  } finally {
    fs.closeSync(d);
  }
}
function usage(root) {
  let count = 0,
    bytes = 0;
  function walk(dir, depth) {
    check(depth <= 3, "ldr_workspace_invalid");
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      check(++count <= 10000, "ldr_workspace_limit");
      const p = path.join(dir, entry.name);
      const st = fs.lstatSync(p);
      check(st.uid === process.geteuid() && !(st.mode & 0o077), "ldr_workspace_permissions");
      if (st.isDirectory()) walk(p, depth + 1);
      else {
        check(st.isFile() && st.nlink === 1, "ldr_workspace_invalid");
        bytes += st.size;
      }
    }
  }
  walk(root, 0);
  return bytes;
}
function defaultPack(c, id, archive) {
  execFileSync(
    "python3",
    [
      path.join(__dirname, "ci-lab-archive.py"),
      "pack",
      "--source",
      c.stageDir,
      "--destination",
      archive,
      "--allowlist",
      c.allowlistFile,
      "--source-sha",
      c.expected.sha,
      "--backup-id",
      id,
      "--recipient",
      c.recipient
    ],
    { stdio: "ignore", timeout: 120000 }
  );
}
async function defaultUpload(c, id, cipher, receipt) {
  const pair = r2.buildPair(cli.config(c.uploadConfig, "upload"), cli.config(c.restoreConfig, "restore"));
  try {
    return await r2.stageUpload({ ...pair, id, cipher, localReceipt: receipt });
  } finally {
    pair.writer.close();
    pair.reader.close();
  }
}
function validate(c) {
  check(
    c?.schema === 1 &&
      c.repositoryId === REPO_ID &&
      c.expected?.repositoryId === REPO_ID &&
      typeof c.expected.sha === "string" &&
      /^[a-f0-9]{40}$/.test(c.expected.sha) &&
      typeof c.recipient === "string" &&
      /^age1[0-9a-z]{58}$/.test(c.recipient) &&
      Number.isSafeInteger(c.maxLocalBytes) &&
      c.maxLocalBytes >= 2 * r2.MAX &&
      c.maxLocalBytes <= 100 * 1024 ** 3,
    "ldr_schedule_config_invalid"
  );
  for (const k of ["checkout", "stageDir", "allowlistFile", "workRoot", "uploadConfig", "restoreConfig"])
    check(typeof c[k] === "string" && path.isAbsolute(c[k]), "ldr_schedule_config_invalid");
}
async function run(c, { kind = "daily", prechangeId, apply = false, now = Date.now() } = {}, deps = {}) {
  validate(c);
  const id = jobId(kind, prechangeId, now);
  if (!apply)
    return { status: "plan-only", backupId: id, readinessAuthorized: false, destructiveRetentionAuthorized: false };
  check(c.enabled === true, "ldr_schedule_disabled");
  const root = cli.privateDir(c.workRoot);
  const stage = cli.privateDir(c.stageDir);
  // A dedicated private root, disjoint from input/source. Never put credentials or live data in it.
  const inside = (a, b) => a === b || a.startsWith(b + path.sep);
  check(
    !inside(root, stage) &&
      !inside(stage, root) &&
      !inside(root, path.resolve(c.checkout)) &&
      !inside(path.resolve(c.checkout), root),
    "ldr_workspace_overlap"
  );
  (deps.verifySource || verifySource)(c.checkout, c.expected);
  const lock = path.join(root, ".backup-lock");
  const lockFd = fs.openSync(lock, "wx", 0o600); // interrupted process leaves a lock; operator must reconcile it.
  let dir, state;
  try {
    dir = path.join(root, id);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { mode: 0o700 });
    cli.privateDir(dir);
    const archive = path.join(dir, "archive");
    if (!fs.existsSync(archive)) fs.mkdirSync(archive, { mode: 0o700 });
    cli.privateDir(archive);
    const file = path.join(dir, "state.json");
    const old = fs.existsSync(file) ? JSON.parse(cli.readPrivate(file, 16384)) : null;
    check(
      !old ||
        (old.repositoryId === REPO_ID &&
          old.backupId === id &&
          old.sourceSha === c.expected.sha &&
          Number.isInteger(old.attempt) &&
          old.attempt >= 1 &&
          old.attempt < 1000),
      "ldr_job_identity_conflict"
    );
    state = {
      schema: 1,
      repositoryId: REPO_ID,
      backupId: id,
      sourceSha: c.expected.sha,
      attempt: (old?.attempt || 0) + 1,
      stage: "preflight",
      status: "running",
      checkedAt: new Date().toISOString(),
      code: "none",
      completeMarker: false
    };
    function save(stage, status, code = "none") {
      state = { ...state, stage, status, code, checkedAt: new Date().toISOString() };
      writeState(dir, state);
    }
    save("preflight", "running");
    const entries = fs.readdirSync(archive).sort().join(",");
    const bytes = usage(root);
    if (!entries) {
      check(bytes + 2 * r2.MAX <= c.maxLocalBytes, "ldr_local_budget_exceeded");
      save("archive", "running");
      (deps.pack || defaultPack)(c, id, archive);
    } else check(entries === "backup.age,receipt.json", "ldr_partial_archive_needs_review");
    check(usage(root) <= c.maxLocalBytes, "ldr_local_budget_exceeded");
    const receipt = cli.readPrivate(path.join(archive, "receipt.json"), 16384);
    const parsed = JSON.parse(receipt);
    const identity = { backupId: id, sourceSha: c.expected.sha, sha256: parsed.sha256 };
    const cipher = cli.readPrivate(path.join(archive, "backup.age"), r2.MAX);
    // Reuse exact ciphertext on retry, never regenerate an existing backup ID.
    r2.identity(identity);
    save("upload", "running");
    const result = await (deps.upload || defaultUpload)(c, identity, cipher, receipt);
    check(result?.status === "uploaded-readback-only" && result.completeMarker === false, "ldr_upload_unverified");
    save("upload", "uploaded-readback-only");
    return { ...state, readinessAuthorized: false, destructiveRetentionAuthorized: false };
  } catch (e) {
    if (state) {
      const code = /^ldr_[a-z_]+$/.test(e?.message || "") ? e.message : "ldr_job_unconfirmed";
      try {
        writeState(dir, { ...state, status: "blocked", code, checkedAt: new Date().toISOString() });
      } catch {}
    }
    throw e;
  } finally {
    fs.closeSync(lockFd);
    fs.unlinkSync(lock);
  }
}
module.exports = { run, jobId };
if (require.main === module) {
  process.umask(0o077);
  const [kind, configFile, ...args] = process.argv.slice(2);
  const apply = args.at(-1) === "--apply";
  const prechangeId = kind === "prechange" ? args[0] : undefined;
  Promise.resolve()
    .then(() => {
      check(
        ["daily", "prechange"].includes(kind) && args.length === (kind === "prechange" ? 1 : 0) + (apply ? 1 : 0),
        "ldr_schedule_usage"
      );
      return run(JSON.parse(cli.readPrivate(configFile, 65536)), { kind, prechangeId, apply });
    })
    .then(result => console.log(JSON.stringify(result)))
    .catch(e => {
      console.error(/^ldr_[a-z_]+$/.test(e?.message || "") ? e.message : "ldr_job_unconfirmed");
      process.exitCode = 2;
    });
}
