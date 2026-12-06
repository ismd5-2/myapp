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
const OWNER = "ismd5-1";
const REPO = OWNER + "/myapp";
const REPO_ID = 1414460988;
const OWNER_ID = 362346202;
const GH = "/opt/quangit-ci/toolchains/gh/bin/gh";
const GH_SHA256 = "8b9e0e460b7373a42296b83d2683b12af7f2c6e0c7007d01252fc066acbf83cb";
const CUTOVER_BRANCH = "ci/joint-ci-ldr-candidate";
const CUTOVER_FLAGS = [
  "QUANGIT_LAB_DR_READY",
  "QUANGIT_ADMISSION_RUNNER_READY",
  "QUANGIT_ADMISSION_SHADOW_READY",
  "QUANGIT_UI_LAB_READY",
  "QUANGIT_ISOLATED_FULL_CI_READY"
];
const SHA = /^[a-f0-9]{40}$/;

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
function stateDirectory(dir, checkDatabase = true) {
  try {
    privateDirectory(dir);
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  }
  requirePrivateDirectory(dir);
  if (!checkDatabase) return dir;
  for (const name of ["receipts.sqlite", "receipts.sqlite-wal", "receipts.sqlite-shm", "receipts.sqlite-journal"]) {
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
function cutoverPreflight(api, expectedMain, expectedCandidate) {
  if (!SHA.test(expectedMain || "") || !SHA.test(expectedCandidate || "")) throw Error("exact cutover SHAs required");
  canonicalIdentity(api(""));
  const ref = (branch, expected) => {
    const result = api("branches/" + encodeURIComponent(branch));
    if (result?.name !== branch || result.commit?.sha !== expected) throw Error("cutover ref changed");
  };
  ref("main", expectedMain);
  ref(CUTOVER_BRANCH, expectedCandidate);
  const comparison = api("compare/" + expectedMain + "..." + expectedCandidate + "?per_page=1");
  if (
    comparison?.base_commit?.sha !== expectedMain ||
    !SHA.test(comparison.merge_base_commit?.sha || "") ||
    !["identical", "ahead", "behind", "diverged"].includes(comparison.status) ||
    !Number.isSafeInteger(comparison.behind_by) ||
    comparison.behind_by < 0
  )
    throw Error("cutover comparison unavailable");
  const includesMain = comparison.merge_base_commit.sha === expectedMain;
  if (
    includesMain !== (comparison.behind_by === 0 && ["identical", "ahead"].includes(comparison.status)) ||
    (comparison.status === "identical") !== (expectedMain === expectedCandidate)
  )
    throw Error("inconsistent cutover comparison");

  const pages = api("actions/variables?per_page=100", true);
  if (
    !Array.isArray(pages) ||
    !pages.length ||
    pages.some(page => !Array.isArray(page?.variables) || page.total_count !== pages[0].total_count)
  )
    throw Error("cutover variable catalog unavailable");
  const variables = pages.flatMap(page => page.variables);
  const entries = new Map();
  for (const variable of variables) {
    if (typeof variable?.name !== "string" || entries.has(variable.name) || typeof variable.value !== "string")
      throw Error("cutover variable catalog invalid");
    entries.set(variable.name, variable.value);
  }
  if (entries.size !== pages[0].total_count) throw Error("incomplete cutover variable catalog");
  const flagState = new Map([
    ["true", "enabled"],
    ["false", "disabled"]
  ]);
  const repositoryReadinessFlags = Object.fromEntries(
    CUTOVER_FLAGS.map(name => {
      const value = entries.get(name)?.toLowerCase();
      return [name, value === undefined ? "absent" : flagState.get(value) || "unexpected"];
    })
  );

  const prs = api("pulls?state=open&base=main&head=" + encodeURIComponent(OWNER + ":" + CUTOVER_BRANCH) + "&per_page=2");
  if (!Array.isArray(prs) || prs.length > 1) throw Error("candidate PR catalog ambiguous");
  const pr = prs[0];
  if (
    prs.length &&
    (!Number.isSafeInteger(pr?.number) ||
      pr.number < 1 ||
      typeof pr.draft !== "boolean" ||
      pr.state !== "open" ||
      pr.head?.repo?.id !== REPO_ID ||
      pr.head.ref !== CUTOVER_BRANCH ||
      pr.head.sha !== expectedCandidate ||
      pr.base?.repo?.id !== REPO_ID ||
      pr.base.ref !== "main" ||
      pr.base.sha !== expectedMain)
  )
    throw Error("candidate PR identity changed");
  ref(CUTOVER_BRANCH, expectedCandidate);
  ref("main", expectedMain);
  return {
    schema: 1,
    repository: REPO,
    repositoryId: REPO_ID,
    observedAt: new Date().toISOString(),
    mainSha: expectedMain,
    candidateSha: expectedCandidate,
    includesMain,
    candidatePr: pr ? { number: pr.number, draft: pr.draft } : null,
    repositoryReadinessFlags,
    readinessAuthorized: false
  };
}
function assess(api, task, context = null) {
  const repo = context?.repository ?? REPO;
  const identity = context ? api("") : canonicalIdentity(api("")),
    pr = api("pulls/" + task.pr);
  if (!shadow.eligible(repo, identity, pr, context) || receipts.policy(pr) !== task.policy)
    throw Error("PR policy changed; reconcile");
  const old = process.env.REPO;
  try {
    process.env.REPO = repo;
    const report = shadow.run({
      env: { REPO: repo, PR_NUMBER: String(task.pr) },
      context,
      apiOverride: api,
      requiredCheck: opts => required.main({ ...opts, apiOverride: api })
    });
    const fresh = api("pulls/" + task.pr);
    if (
      !shadow.eligible(repo, identity, fresh, context) ||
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
      "event-file": { type: "string" },
      "expected-main": { type: "string" },
      "expected-candidate": { type: "string" }
    }
  });
  if (
    process.getuid() !== 0 ||
    positionals.length !== 1 ||
    !["status", "ingest", "reconcile", "tick", "verify-access", "cutover-preflight"].includes(positionals[0])
  )
    throw Error("root and an explicit supported mode required");
  process.umask(0o077);
  const mode = positionals[0];
  if (mode === "verify-access" || mode === "cutover-preflight") {
    requirePrivateDirectory(values["state-dir"]);
    const token = privateFile(values["credential-file"], 16384).replace(/\r?\n$/, "");
    if (!/^[\x21-\x7e]+$/.test(token)) throw Error("invalid credential");
    const api = apiReader(token, values["state-dir"]);
    const result =
      mode === "verify-access"
        ? verifyAccess(api)
        : cutoverPreflight(api, values["expected-main"], values["expected-candidate"]);
    console.log(JSON.stringify(result));
    return;
  }
  if (mode === "status") {
    const dir = values["state-dir"];
    if (!fs.existsSync(dir)) {
      console.log(JSON.stringify({ receipts: null, work: null }));
      return;
    }
    requirePrivateDirectory(dir);
    const { queue } = require("./ci-admission-scheduler.cjs").inspect(dir, () => Math.floor(Date.now() / 1000));
    console.log(JSON.stringify(queue ?? { receipts: null, work: null }));
    return;
  }
  const dir = stateDirectory(values["state-dir"]);
  const store = new receipts.Store(path.join(dir, "receipts.sqlite"));
  const clock = () => Math.floor(Date.now() / 1000);
  try {
    if (!values["credential-file"]) throw Error("dedicated read-only credential required");
    const token = privateFile(values["credential-file"], 16384).replace(/\r?\n$/, "");
    if (!/^[\x21-\x7e]+$/.test(token)) throw Error("invalid credential");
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
module.exports = {
  REPO,
  assess,
  apiReader,
  privateFile,
  stateDirectory,
  requirePrivateDirectory,
  verifyAccess,
  cutoverPreflight
};
if (require.main === module) {
  try {
    main();
  } catch {
    console.error("Receipt operation denied or evidence unavailable; inspect configuration and retry");
    process.exitCode = 2;
  }
}
