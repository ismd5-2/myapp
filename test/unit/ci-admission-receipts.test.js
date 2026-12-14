"use strict";
require("../helpers/repository-env");
process.env.UPDATE_GITHUB_REPOSITORY = "sample-org/widget";
process.env.UPDATE_GITHUB_REPOSITORY_OWNER_ID = "540989";
const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const {
  Store,
  policy,
  verifiedReceipt,
  reconciliation,
  tick,
  LEASE,
  REFRESH
} = require("../../scripts/ci-admission-receipts.cjs");
const { classify } = require("../../scripts/ci-admission-event.cjs");
const { assess, cutoverPreflight } = require("../../scripts/ci-admission-reconcile.cjs");
const repo = "sample-org/widget",
  sha = "a".repeat(40),
  base = "b".repeat(40),
  NOW = 1800000000;
const identity = {
  id: 78102345,
  private: true,
  full_name: repo,
  default_branch: "main",
  owner: { id: 540989, login: "sample-org", type: "User" }
};
function fixture() {
  const pr = {
    number: 7,
    state: "open",
    draft: false,
    changed_files: 1,
    user: { id: 540989, login: "sample-org" },
    head: { sha, ref: "feature", repo: identity },
    base: { sha: base, ref: "main", repo: identity },
    labels: []
  };
  const fast = {
    id: 10,
    run_attempt: 2,
    path: ".github/workflows/ci.yml",
    event: "pull_request",
    head_sha: sha,
    head_branch: "feature",
    status: "completed",
    conclusion: "success",
    repository: identity,
    head_repository: identity,
    pull_requests: [pr]
  };
  const lab = { ...fast, id: 20, path: ".github/workflows/quangpro-lab-ci.yml", display_title: "Lab CI " + sha };
  return { pr, fast, lab, payload: { action: "completed", repository: identity, workflow_run: fast } };
}
function database(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qit-receipts-"));
  const db = path.join(dir, "test.sqlite");
  const stores = [];
  t.after(() => {
    for (const s of stores) {
      try {
        s.close();
      } catch {}
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return () => {
    const s = new Store(db);
    stores.push(s);
    return s;
  };
}
const snapshot = (f, c = "c".repeat(64)) => ({ pr: f.pr.number, policy: policy(f.pr), catalog: c });
const report = { ready: true, reasons: [], sha, evidence_fingerprint: "d".repeat(64) };
function apiFor(f) {
  return route => {
    if (route === "") return f.pr.head.repo;
    if (route === "pulls/7") return f.pr;
    if (route === "actions/runs/10") return f.fast;
    if (route.startsWith("pulls?")) return [[f.pr]];
    if (route.startsWith("pulls/7/files")) return [[{ filename: "README.md" }]];
    if (route.startsWith("actions/runs?")) return [{ total_count: 2, workflow_runs: [f.fast, f.lab] }];
    if (route.startsWith("actions/workflows/ci.yml/runs")) return [{ total_count: 1, workflow_runs: [f.fast] }];
    if (route.startsWith("actions/workflows/quangpro-lab-ci.yml/runs"))
      return [{ total_count: 1, workflow_runs: [f.lab] }];
    if (route.startsWith("actions/workflows/full-ci.yml/runs")) return [{ total_count: 0, workflow_runs: [] }];
    if (route.includes("/attempts/2/jobs")) {
      const job = (r, name, steps, id) => ({
        id,
        run_id: r.id,
        run_attempt: r.run_attempt,
        name,
        status: "completed",
        conclusion: "success",
        steps: steps.map(name => ({ name, conclusion: "success" }))
      });
      const jobs = route.includes("/10/")
        ? [
            job(
              f.fast,
              "Fast checks",
              [
                "Run targeted PR checks",
                "Verify checked-in Test Registry",
                "Verify required exact-head feature suites"
              ],
              1
            ),
            job(f.fast, "Native contract tests", [], 2)
          ]
        : [
            job(
              f.lab,
              "Quangpro system validation",
              [
                "Verify exact PR head and normalize tracked file modes",
                "Unit and static checks",
                "Verify dedicated disposable MongoDB replica set",
                "Database-transfer unit and MongoDB integration",
                "Database-transfer real Chromium regression"
              ],
              3
            )
          ];
      return [{ total_count: jobs.length, jobs }];
    }
    throw Error("unexpected fixture route " + route);
  };
}
test("duplicate receipts survive restart and conflicts do not mutate work", t => {
  const open = database(t),
    f = fixture(),
    s = open(),
    e = classify(f.payload);
  assert.equal(s.receive(e, f.pr, NOW), "accepted");
  s.close();
  const r = open();
  assert.equal(r.receive(e, f.pr, NOW + 1), "duplicate");
  assert.equal(r.status().receipts, 1);
  assert.equal(r.status().work[0].generation, 1);
  assert.throws(() => r.receive({ ...e, conclusion: "failure" }, f.pr, NOW + 1), /conflicting/);
  assert.equal(r.status().work[0].generation, 1);
});
test("API verified ingestion rejects ambiguous, stale and ineligible events", t => {
  const s = database(t)(),
    f = fixture(),
    api = apiFor(f);
  assert.equal(verifiedReceipt(api, s, { ...f.payload, action: "requested" }, NOW), "ignored");
  assert.equal(verifiedReceipt(api, s, f.payload, NOW), "accepted");
  assert.equal(verifiedReceipt(api, s, f.payload, NOW + 1), "duplicate");
  f.fast = { ...f.fast, run_attempt: 3 };
  assert.equal(verifiedReceipt(api, s, f.payload, NOW + 2), "stale");
  assert.equal(s.status().receipts, 1);
});
test("claim is exclusive across database connections and recovers expired worker", t => {
  const open = database(t),
    a = open(),
    b = open(),
    f = fixture();
  a.receive(classify(f.payload), f.pr, NOW);
  const old = a.claim(NOW);
  assert.equal(b.claim(NOW + 1), null);
  const recovered = b.claim(NOW + LEASE);
  assert.notEqual(old.claim, recovered.claim);
  assert.equal(a.finish(old, report, NOW + LEASE), false);
  assert.equal(b.finish(recovered, report, NOW + LEASE + 1), true);
  assert.equal(a.status().work[0].state, "observed");
});
test("new event fences old claim even if old lease still valid", t => {
  const s = database(t)(),
    f = fixture();
  s.receive(classify(f.payload), f.pr, NOW);
  const old = s.claim(NOW);
  f.fast.run_attempt++;
  s.receive(classify(f.payload), f.pr, NOW + 1);
  assert.equal(s.finish(old, report, NOW + 2), false);
  assert.equal(s.status().work[0].generation, 2);
  assert.equal(s.status().work[0].observation, null);
});
test("API failure backs off and is never converted into a ready observation", t => {
  const s = database(t)(),
    f = fixture();
  s.receive(classify(f.payload), f.pr, NOW);
  assert.equal(
    tick(
      s,
      () => {
        throw Error("api failure");
      },
      () => NOW
    ).state,
    "retry"
  );
  assert.equal(s.status().work[0].failures, 1);
  assert.equal(s.claim(NOW + 29), null);
  assert.equal(
    tick(
      s,
      () => report,
      () => NOW + 30
    ).state,
    "observed"
  );
});
test("reconciliation discovers missing events, reruns, label changes and periodic refresh", t => {
  const s = database(t)(),
    f = fixture(),
    api = apiFor(f);
  assert.deepEqual(reconciliation(api, s, repo, NOW), { changed: 1, retired: 0 });
  const task = s.claim(NOW);
  assert.equal(s.finish(task, report, NOW + 1), true);
  assert.equal(reconciliation(api, s, repo, NOW + 2).changed, 0);
  assert.equal(reconciliation(api, s, repo, NOW + 1 + REFRESH).changed, 1);
  f.fast.run_attempt = 3;
  f.fast.status = "in_progress";
  f.fast.conclusion = null;
  assert.equal(reconciliation(api, s, repo, NOW + REFRESH + 2).changed, 1);
  f.pr.labels = [{ name: "full-ci-required" }];
  assert.equal(reconciliation(api, s, repo, NOW + REFRESH + 3).changed, 1);
  assert.equal(s.status().work[0].observation, null);
});
test("partial catalogs cannot retire work and changing PR list rejects transaction", t => {
  const s = database(t)(),
    f = fixture(),
    api = apiFor(f);
  s.reconcile([snapshot(f)], NOW);
  const initial = s.status();
  assert.throws(
    () =>
      reconciliation(
        (route, p) =>
          route.startsWith("actions/runs?") ? [{ total_count: 3, workflow_runs: [f.fast] }] : api(route, p),
        s,
        repo,
        NOW + 1
      ),
    /incomplete/
  );
  let reads = 0;
  assert.throws(
    () =>
      reconciliation(
        (route, p) => (route.startsWith("pulls?") && ++reads === 2 ? [[]] : api(route, p)),
        s,
        repo,
        NOW + 1
      ),
    /changed/
  );
  assert.deepEqual(s.status(), initial);
  assert.equal(
    reconciliation((route, p) => (route.startsWith("pulls?") ? [[]] : api(route, p)), s, repo, NOW + 2).retired,
    1
  );
  assert.equal(s.status().work[0].state, "retired");
});
test("new receipt during reconciliation prevents a stale commit", t => {
  const s = database(t)(),
    f = fixture(),
    api = apiFor(f);
  let fired = false;
  assert.throws(
    () =>
      reconciliation(
        (route, p) => {
          if (!fired && route.startsWith("actions/runs?")) {
            fired = true;
            s.receive(classify(f.payload), f.pr, NOW + 1);
          }
          return api(route, p);
        },
        s,
        repo,
        NOW
      ),
    /receipt changed/
  );
  assert.equal(s.status().work[0].generation, 1);
  assert.equal(s.status().receipts, 1);
});
test("actual evaluator with injected read-only API, and policy fence", t => {
  const s = database(t)(),
    f = fixture(),
    api = apiFor(f);
  reconciliation(api, s, repo, NOW);
  const task = s.claim(NOW);
  assert.equal(assess(api, task).ready, true);
  f.pr.labels = [{ name: "ci-standard" }];
  assert.throws(() => assess(api, task), /policy changed/);
});
test("invalid observation cannot be saved as ready", t => {
  const s = database(t)(),
    f = fixture();
  s.receive(classify(f.payload), f.pr, NOW);
  const task = s.claim(NOW);
  assert.throws(() => s.finish(task, { ready: true, reasons: [] }, NOW + 1), /invalid observation/);
  assert.equal(s.status().work[0].observation, null);
});

test("capacity denial rolls back receipt and work atomically", t => {
  const s = database(t)(),
    f = fixture();
  const rows = Array.from({ length: 128 }, (_, i) => ({
    pr: i + 100,
    policy: "a".repeat(64),
    catalog: "b".repeat(64)
  }));
  s.reconcile(rows, NOW);
  assert.throws(() => s.receive(classify(f.payload), f.pr, NOW + 1), /capacity/);
  assert.equal(s.status().receipts, 0);
  assert.equal(s.status().work.length, 128);
});

test("a real worker process exiting without finish leaves a reclaimable durable claim", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qit-receipt-process-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "worker.sqlite"),
    f = fixture(),
    s = new Store(file);
  s.receive(classify(f.payload), f.pr, NOW);
  s.close();
  const child = require("node:child_process").spawnSync(
    process.execPath,
    [
      "-e",
      "const {Store}=require(process.argv[1]);const s=new Store(process.argv[2]);console.log(JSON.stringify(s.claim(Number(process.argv[3]))));process.exit(0)",
      path.resolve(__dirname, "../../scripts/ci-admission-receipts.cjs"),
      file,
      String(NOW)
    ],
    { encoding: "utf8", timeout: 10000 }
  );
  assert.equal(child.status, 0, child.stderr);
  const old = JSON.parse(child.stdout),
    r = new Store(file);
  try {
    assert.equal(r.claim(NOW + 1), null);
    const replacement = r.claim(NOW + LEASE);
    assert.notEqual(replacement.claim, old.claim);
    assert.equal(r.finish(old, report, NOW + LEASE + 1), false);
    assert.equal(r.finish(replacement, report, NOW + LEASE + 1), true);
  } finally {
    r.close();
  }
});

test("host preflight fences canonical ownership and requires every read catalog", () => {
  const { verifyAccess } = require("../../scripts/ci-admission-reconcile.cjs");
  const identity = {
    id: 78102345,
    private: true,
    full_name: "sample-org/widget",
    default_branch: "main",
    owner: { id: 540989, login: "sample-org", type: "User" }
  };
  const routes = new Map([
    ["", identity],
    ["actions/runs?per_page=1", { total_count: 4, workflow_runs: [{}] }],
    ["actions/runners?per_page=1", { total_count: 0, runners: [] }],
    ["actions/variables?per_page=1", { total_count: 0, variables: [] }],
    ["pulls?state=open&per_page=1", []]
  ]);
  const result = verifyAccess(route => routes.get(route));
  assert.equal(result.readinessAuthorized, false);
  assert.equal(result.readAccess.length, 5);
  routes.set("actions/variables?per_page=1", { total_count: 1, variables: [] });
  assert.throws(() => verifyAccess(route => routes.get(route)), /permission catalog/);
  routes.set("actions/variables?per_page=1", { total_count: 0, variables: [] });
  routes.set("", { ...identity, owner: { id: 540990 } });
  assert.throws(() => verifyAccess(route => routes.get(route)), /verified repository/);
});

function cutoverFixture() {
  const branch = "ci/joint-ci-ldr-candidate";
  const candidateRoute = "branches/ci%2Fjoint-ci-ldr-candidate";
  const comparisonRoute = `compare/${base}...${sha}?per_page=1`;
  const prRoute = "pulls?state=open&base=main&head=sample-org%3Aci%2Fjoint-ci-ldr-candidate&per_page=2";
  const variablesRoute = "actions/variables?per_page=100";
  const routes = new Map([
    ["", identity],
    ["branches/main", { name: "main", commit: { sha: base } }],
    [candidateRoute, { name: branch, commit: { sha } }],
    [comparisonRoute, { base_commit: { sha: base }, merge_base_commit: { sha: base }, behind_by: 0, status: "ahead" }],
    [
      variablesRoute,
      [
        { total_count: 3, variables: [{ name: "ISMD5_LAB_DR_READY", value: "TRUE" }] },
        {
          total_count: 3,
          variables: [
            { name: "ISMD5_ADMISSION_RUNNER_READY", value: "false" },
            { name: "ISMD5_UI_LAB_READY", value: "__proto__" }
          ]
        }
      ]
    ],
    [prRoute, []]
  ]);
  const pr = fixture().pr;
  pr.head.ref = branch;
  const calls = [];
  const api = (route, paginate = false) => {
    calls.push(route);
    assert.equal(paginate, route === variablesRoute);
    assert.ok(routes.has(route), route);
    return routes.get(route);
  };
  return { routes, calls, api, candidateRoute, comparisonRoute, prRoute, variablesRoute, pr };
}

test("cutover preflight reports exact refs, ancestry, observed repository flags and PR without authorizing readiness", () => {
  const f = cutoverFixture();
  const report = cutoverPreflight(f.api, base, sha);
  assert.equal(report.mainSha, base);
  assert.equal(report.candidateSha, sha);
  assert.equal(report.includesMain, true);
  assert.equal(report.candidatePr, null);
  assert.equal(report.readinessAuthorized, false);
  assert.equal(report.repositoryReadinessFlags.ISMD5_LAB_DR_READY, "enabled");
  assert.equal(report.repositoryReadinessFlags.ISMD5_ADMISSION_RUNNER_READY, "disabled");
  assert.equal(report.repositoryReadinessFlags.ISMD5_UI_LAB_READY, "unexpected");
  assert.equal(report.repositoryReadinessFlags.ISMD5_ISOLATED_FULL_CI_READY, "absent");
  assert.deepEqual(f.calls.slice(-2), [f.candidateRoute, "branches/main"]);

  f.routes.set(f.prRoute, [{ ...f.pr, draft: true }]);
  f.routes.set(f.comparisonRoute, {
    base_commit: { sha: base },
    merge_base_commit: { sha: "c".repeat(40) },
    behind_by: 1,
    status: "diverged"
  });
  const diverged = cutoverPreflight(f.api, base, sha);
  assert.equal(diverged.includesMain, false);
  assert.deepEqual(diverged.candidatePr, { number: 7, draft: true });
  assert.equal(diverged.readinessAuthorized, false);
});

test("cutover preflight rejects mismatched or moving refs and incomplete catalogs", () => {
  const f = cutoverFixture();
  assert.throws(() => cutoverPreflight(f.api, base.slice(0, 8), sha), /exact cutover SHAs/);
  assert.throws(() => cutoverPreflight(f.api, base, "c".repeat(40)), /cutover ref changed/);
  let mainReads = 0;
  assert.throws(
    () =>
      cutoverPreflight(
        (route, paginate) => {
          const result = f.api(route, paginate);
          if (route === "branches/main" && ++mainReads === 2) return { name: "main", commit: { sha: "c".repeat(40) } };
          return result;
        },
        base,
        sha
      ),
    /cutover ref changed/
  );

  const pages = f.routes.get(f.variablesRoute);
  f.routes.set(f.variablesRoute, [pages[0]]);
  assert.throws(() => cutoverPreflight(f.api, base, sha), /incomplete cutover variable catalog/);
  f.routes.set(f.variablesRoute, pages);
  f.routes.set(f.prRoute, [{ ...f.pr, head: { ...f.pr.head, sha: base } }]);
  assert.throws(() => cutoverPreflight(f.api, base, sha), /candidate PR identity changed/);
});

function observerFixture(repositoryId, visibility) {
  const f = fixture();
  const repo = {
    id: repositoryId,
    full_name: "ismd5-ci-fixture/" + visibility,
    visibility,
    private: visibility === "private",
    owner: { id: 888, login: "ismd5-ci-fixture", type: "User" },
    default_branch: "main",
    fork: false,
    archived: false,
    disabled: false
  };
  const context = {
    version: 1,
    repositoryId,
    repository: repo.full_name,
    visibility,
    ownerId: 888,
    ownerType: "User",
    branch: "main",
    installationId: "205",
    appId: "100",
    appRevision: 3,
    sourceRevision: 12,
    botId: 400,
    botLogin: "ismd5-editor[bot]",
    policyDigest: "b".repeat(64),
    configDigest: "c".repeat(64),
    verifiedAt: NOW,
    passId: "a".repeat(32)
  };
  f.payload.repository = f.fast.repository = f.fast.head_repository = f.lab.repository = f.lab.head_repository = repo;
  f.payload.installation = { id: 205 };
  f.pr.base.repo = f.pr.head.repo = repo;
  f.pr.user = repo.owner;
  return { f, context, repo };
}

test("same PR and run IDs in applied public and private repositories stay independent", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qit-observer"));
  const a = observerFixture(3272, "public");
  const b = observerFixture(1424, "private");
  const legacyPath = path.join(dir, "legacy.sqlite");
  const legacy = new Store(legacyPath);
  const paths = [a, b].map(({ context }) => path.join(dir, `observer-${context.repositoryId}.sqlite`));
  const stores = [new Store(paths[0], a.context), new Store(paths[1], b.context)];
  t.after(() => {
    for (const store of [...stores, legacy]) store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const legacyFiles = fs.readdirSync(dir).filter(name => name.startsWith("legacy.sqlite"));
  const preserved = () => legacyFiles.map(file => fs.readFileSync(path.join(dir, file)));
  const legacyBefore = preserved();
  for (const [index, { f, context }] of [a, b].entries()) {
    const store = stores[index];
    const api = apiFor(f);
    assert.equal(store.activate(context, NOW), 1);
    assert.equal(verifiedReceipt(api, store, f.payload, NOW, context), "accepted");
    assert.deepEqual(reconciliation(api, store, context.repository, NOW, context), { changed: 1, retired: 0 });
    assert.equal(
      tick(
        store,
        task => assess(api, task, context),
        () => NOW,
        true
      ).state,
      "observed"
    );
    assert.equal(JSON.parse(store.status().work[0].observation).ready, true);
    assert.equal(verifiedReceipt(api, store, f.payload, NOW, context), "duplicate");
  }
  assert.deepEqual(preserved(), legacyBefore);
  assert.throws(() => new Store(paths[0], b.context), /state repository mismatch/);
  assert.throws(() => new Store(paths[0]), /unknown receipt schema/);
  assert.throws(() => new Store(legacyPath, a.context), /unknown receipt schema/);
  assert.equal(stores[0].activate({ ...a.context, configDigest: "e".repeat(64), appRevision: 4 }, NOW + 1), 1);
  assert.equal(stores[0].status().work[0].state, "observed");
  assert.equal(stores[0].activate({ ...a.context, sourceRevision: 13 }, NOW + 2), 2);
  assert.equal(stores[0].status().work[0].observation, null);
  assert.equal(stores[0].db.prepare("SELECT count(*) AS n FROM observer_history").get().n, 1);
  assert.equal(stores[0].status().receipts, 1);
  assert.equal(stores[1].status().work[0].state, "observed");
});

test("observer accepts only owner or the verified editor bot in the applied repository", () => {
  const { f, context, repo } = observerFixture(1234, "public");
  const { eligible } = require("../../scripts/ci-admission-shadow.cjs");
  assert.equal(eligible(repo.full_name, repo, f.pr, context), true);
  f.pr.head.repo = { ...repo, id: 1235 };
  assert.equal(eligible(repo.full_name, repo, f.pr, context), false);
  f.pr.head.repo = repo;
  f.pr.user = { id: 401, type: "Bot", login: context.botLogin };
  f.pr.head.ref = "editor/" + "1".repeat(24);
  assert.equal(eligible(repo.full_name, repo, f.pr, context), false);
  f.pr.user.id = context.botId;
  assert.equal(eligible(repo.full_name, repo, f.pr, context), true);
  f.pr.head.ref = "arbitrary-branch";
  assert.equal(eligible(repo.full_name, repo, f.pr, context), false);
});

test("broker finish failure rolls back Ready and retains the authenticated spool for retry", t => {
  const { createHmac, randomUUID } = require("node:crypto");
  const { observerPass, inspect } = require("../../scripts/ci-admission-scheduler.cjs");
  const { enqueue } = require("../../scripts/ci-admission-receiver.cjs");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qit-observer-fence-"));
  const spool = path.join(dir, "spool");
  fs.mkdirSync(spool);
  const { f, context } = observerFixture(2234, "public");
  const store = new Store(path.join(dir, "observer.sqlite"), context);
  t.after(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const secret = "long-secret-for-fixture-only".repeat(4);
  const push = payload => {
    const raw = Buffer.from(JSON.stringify(payload));
    enqueue(spool, randomUUID(), "sha256=" + createHmac("sha256", secret).update(raw).digest("hex"), raw);
  };
  push(f.payload);
  push({ ...f.payload, installation: { id: 204 } });
  const args = { store, spool, uid: process.getuid(), secret, clock: () => NOW, report: {} };
  const session = {
    context,
    api: apiFor(f),
    finish() {
      throw Error("changed");
    }
  };
  assert.throws(() => observerPass({ ...args, session }), /changed/);
  assert.equal(store.status().receipts, 0);
  assert.deepEqual(store.status().work, []);
  assert.equal(fs.readdirSync(spool).length, 2);
  const state = observerPass({ ...args, session: { ...session, finish() {} } });
  assert.equal(state.queue.receipts, 1);
  assert.equal(state.queue.work[0].state, "observed");
  assert.equal(args.report.delivery.wrong_installation, 1);
  assert.match(fs.readdirSync(spool)[0], /^\.context-/);
  const snapshot = () => fs.readdirSync(dir).map(file => [file, fs.statSync(path.join(dir, file)).mtimeMs]);
  const before = snapshot();
  assert.equal(inspect(dir, () => NOW).queue, null);
  assert.deepEqual(snapshot(), before);
});

test("broker client pins host and translates admission reads to bounded operations", () => {
  const { openSession, sshArguments } = require("../../scripts/ci-observer-client.cjs");
  const { context, repo } = observerFixture(2234, "public");
  const calls = [];
  const channel = {
    call(request) {
      calls.push(request);
      if (request.op === "open") return { context, repository: repo };
      if (request.op === "finish") return { passId: context.passId, configDigest: context.configDigest };
      return { data: [] };
    },
    close() {}
  };
  const ssh = sshArguments({ host: "ci-source.example", port: 22, key: "/ssh/key", knownHosts: "/ssh/pin" }, () => {});
  assert(ssh.includes("StrictHostKeyChecking=yes"));
  assert(ssh.includes("UserKnownHostsFile=/ssh/pin"));
  assert.deepEqual(ssh.slice(-2), ["root@ci-source.example", "ismd5-ci-observer-v1"]);
  const conn = openSession(channel, context.passId);
  assert.deepEqual(conn.api(""), repo);
  assert.deepEqual(conn.api("pulls?state=open&base=main&per_page=100", true), [[]]);
  assert.throws(() => conn.api("actions/runs/1/dispatches"), /observer_operation_denied/);
  conn.finish();
  assert.deepEqual(
    calls.map(x => x.op),
    ["open", "pulls", "finish"]
  );
});

test("observer setup installs a missing SSH identity and preserves working enrollment", t => {
  if (process.platform !== "linux") return t.skip("OpenSSH provisioning targets Linux hosts");
  const { spawnSync } = require("node:child_process");
  const fixture = path.join(__dirname, "../fixtures/ci-observer-ssh-provision.py");
  const result = spawnSync("python3", ["-B", fixture], { encoding: "utf8", timeout: 15000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
});
