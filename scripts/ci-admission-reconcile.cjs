"use strict";
// Operator-invoked host CLI. No network listener, GitHub writes, timer or merge.
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { parseArgs } = require("node:util");
const { performance } = require("node:perf_hooks");
const { createHash } = require("node:crypto");
const receipts = require("./ci-admission-receipts.cjs");
const shadow = require("./ci-admission-shadow.cjs");
const required = require("./ci-required-suites.cjs");
const REPO = "issrsa/myapp";
const REPO_ID = 1414460988;
const OWNER_ID = 361655344;
const GH = "/opt/quangit-ci/toolchains/gh/bin/gh";
const GH_SHA256 = "8b9e0e460b7373a42296b83d2683b12af7f2c6e0c7007d01252fc066acbf83cb";

function privateFile(file, max) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.uid !== 0 || st.mode & 0o077 || st.size > max) throw Error("private file required");
    const buffer = Buffer.alloc(max + 1);
    const n = fs.readSync(fd, buffer, 0, buffer.length, null);
    if (n > max) throw Error("file exceeds limit");
    return buffer.subarray(0, n).toString("utf8");
  } finally {
    fs.closeSync(fd);
  }
}
function privateDirectory(dir) {
  if (!path.isAbsolute(dir) || path.resolve(dir) !== dir) throw Error("absolute canonical state directory required");
  const parent = fs.lstatSync(path.dirname(dir));
  if (!parent.isDirectory() || parent.uid !== 0 || parent.mode & 0o022) throw Error("untrusted state parent");
  fs.mkdirSync(dir, { mode: 0o700, recursive: false });
}
function requirePrivateDirectory(dir) {
  const st = fs.lstatSync(dir);
  if (!path.isAbsolute(dir) || fs.realpathSync(dir) !== dir || !st.isDirectory() || st.uid !== 0 || st.mode & 0o077)
    throw Error("private state directory required");
}
function stateDirectory(dir) {
  try {
    privateDirectory(dir);
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  }
  requirePrivateDirectory(dir);
  for (const name of ["receipts.sqlite", "receipts.sqlite-wal", "receipts.sqlite-shm"]) {
    const f = path.join(dir, name);
    try {
      const s = fs.lstatSync(f);
      if (!s.isFile() || s.uid !== 0 || s.mode & 0o077 || s.nlink !== 1) throw Error("unsafe receipt database");
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
  }
  return dir;
}
function canonicalIdentity(row) {
  if (
    row?.id !== REPO_ID ||
    row?.private !== true ||
    row?.full_name !== REPO ||
    row?.default_branch !== "main" ||
    row?.owner?.id !== OWNER_ID
  )
    throw Error("canonical private repository required");
  return row;
}
function verifyGh() {
  for (let dir = path.dirname(GH); ; dir = path.dirname(dir)) {
    const st = fs.lstatSync(dir);
    if (!st.isDirectory() || st.uid !== 0 || st.mode & 0o022) throw Error("untrusted gh path");
    if (dir === "/") break;
  }
  const fd = fs.openSync(GH, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const st = fs.fstatSync(fd);
    if (
      !st.isFile() ||
      st.uid !== 0 ||
      st.nlink !== 1 ||
      st.mode & 0o7022 ||
      !(st.mode & 0o100) ||
      st.size < 1 ||
      st.size > 128 * 1024 * 1024
    )
      throw Error("unsafe gh executable");
    const hash = createHash("sha256");
    const chunk = Buffer.alloc(1024 * 1024);
    let bytes = 0;
    for (let count; (count = fs.readSync(fd, chunk, 0, chunk.length, null));) {
      bytes += count;
      if (bytes > st.size) throw Error("gh executable changed");
      hash.update(chunk.subarray(0, count));
    }
    if (bytes !== st.size || hash.digest("hex") !== GH_SHA256) throw Error("unexpected gh executable checksum");
  } finally {
    fs.closeSync(fd);
  }
}
function apiReader(token, dir) {
  verifyGh();
  const started = performance.now();
  let calls = 0;
  const read = (route, paginate = false) => {
    if (++calls > 120 || performance.now() - started > 180000) throw Error("read budget exhausted");
    if (
      typeof route !== "string" ||
      route.startsWith("/") ||
      /[\r\n\x00]/.test(route) ||
      route
        .split("?", 1)[0]
        .split("/")
        .some(part => part === ".." || part === ".")
    )
      throw Error("invalid API route");
    try {
      return JSON.parse(
        execFileSync(
          GH,
          [
            "api",
            "--method",
            "GET",
            ...(paginate ? ["--paginate", "--slurp"] : []),
            "repos/" + REPO + (route ? "/" + route : "")
          ],
          {
            encoding: "utf8",
            timeout: 10000,
            maxBuffer: 16 * 1024 * 1024,
            stdio: ["ignore", "pipe", "pipe"],
            env: {
              PATH: "/usr/local/bin:/usr/bin:/bin",
              HOME: dir,
              GH_CONFIG_DIR: dir,
              GH_TOKEN: token,
              GH_HOST: "github.com",
              GH_PROMPT_DISABLED: "1",
              GH_NO_UPDATE_NOTIFIER: "1"
            }
          }
        )
      );
    } catch {
      throw Error("GitHub read unavailable");
    }
  };
  canonicalIdentity(read(""));
  return (route, paginate) => (route === "" ? canonicalIdentity(read(route, paginate)) : read(route, paginate));
}
function verifyAccess(api) {
  canonicalIdentity(api(""));
  const catalogs = [
    ["actions/runs?per_page=1", "workflow_runs"],
    ["actions/runners?per_page=1", "runners"],
    ["actions/variables?per_page=1", "variables"]
  ];
  for (const [route, field] of catalogs) {
    const data = api(route);
    if (
      !Number.isSafeInteger(data?.total_count) ||
      data.total_count < 0 ||
      !Array.isArray(data[field]) ||
      data[field].length !== Math.min(data.total_count, 1)
    )
      throw Error("permission catalog unavailable");
  }
  const prs = api("pulls?state=open&per_page=1");
  if (!Array.isArray(prs) || prs.length > 1) throw Error("PR catalog unavailable");
  return {
    repository: REPO,
    repositoryId: REPO_ID,
    ownerId: OWNER_ID,
    readAccess: ["metadata", "actions", "runners", "variables", "pull-requests"],
    readinessAuthorized: false
  };
}
function assess(api, task) {
  const identity = canonicalIdentity(api("")),
    pr = api("pulls/" + task.pr);
  if (!shadow.eligible(REPO, identity, pr) || receipts.policy(pr) !== task.policy)
    throw Error("PR policy changed; reconcile");
  const old = process.env.REPO;
  try {
    process.env.REPO = REPO;
    const report = shadow.run({
      env: { REPO, PR_NUMBER: String(task.pr) },
      apiOverride: api,
      requiredCheck: opts => required.main({ ...opts, apiOverride: api })
    });
    const fresh = api("pulls/" + task.pr);
    if (
      !shadow.eligible(REPO, identity, fresh) ||
      receipts.policy(fresh) !== task.policy ||
      (report.ready && report.sha !== pr.head.sha)
    )
      throw Error("PR policy changed; reconcile");
    return report;
  } finally {
    if (old === undefined) delete process.env.REPO;
    else process.env.REPO = old;
  }
}
function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      "state-dir": { type: "string", default: "/var/lib/quangit-ci-admission/receipts" },
      "credential-file": { type: "string" },
      "event-file": { type: "string" }
    }
  });
  if (
    process.getuid() !== 0 ||
    positionals.length !== 1 ||
    !["status", "ingest", "reconcile", "tick", "verify-access"].includes(positionals[0])
  )
    throw Error("root and explicit status/ingest/reconcile/tick required");
  process.umask(0o077);
  const mode = positionals[0];
  if (mode === "verify-access") {
    requirePrivateDirectory(values["state-dir"]);
    const token = privateFile(values["credential-file"], 1024).trim();
    if (!/^[A-Za-z0-9_]{20,512}$/.test(token)) throw Error("invalid credential");
    console.log(JSON.stringify(verifyAccess(apiReader(token, values["state-dir"]))));
    return;
  }
  const dir = stateDirectory(values["state-dir"]);
  const store = new receipts.Store(path.join(dir, "receipts.sqlite"));
  const clock = () => Math.floor(Date.now() / 1000);
  try {
    if (mode === "status") {
      console.log(JSON.stringify(store.status()));
      return;
    }
    if (!values["credential-file"]) throw Error("dedicated read-only credential required");
    const token = privateFile(values["credential-file"], 1024).trim();
    if (!/^[A-Za-z0-9_]{20,512}$/.test(token)) throw Error("invalid credential");
    const api = apiReader(token, dir);
    if (mode === "ingest") {
      if (!values["event-file"]) throw Error("private local event file required");
      console.log(
        JSON.stringify({
          receipt: receipts.verifiedReceipt(
            api,
            store,
            JSON.parse(privateFile(values["event-file"], 1024 * 1024)),
            clock()
          )
        })
      );
    } else if (mode === "reconcile") {
      console.log(JSON.stringify(receipts.reconciliation(api, store, REPO, clock())));
    } else {
      console.log(JSON.stringify(receipts.tick(store, task => assess(api, task), clock)));
    }
  } finally {
    store.close();
  }
}
if (require.main === module) {
  try {
    main();
  } catch {
    console.error("Receipt operation denied or evidence unavailable; inspect configuration and retry");
    process.exitCode = 2;
  }
}
module.exports = { REPO, assess, apiReader, privateFile, stateDirectory, verifyAccess };
