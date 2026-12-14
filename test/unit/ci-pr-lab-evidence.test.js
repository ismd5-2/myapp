"use strict";
require("../helpers/repository-env");

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { verifyPrLabEvidence } = require("../../scripts/ci-pr-lab-evidence.cjs");

const repo = "sample-team/widget";
const targetSha = "a".repeat(40);
const headSha = "b".repeat(40);
const parentSha = "c".repeat(40);
const treeSha = "d".repeat(40);
const workflowSha = "e".repeat(40);
const workflowPath = ".github/workflows/quangpro-lab-ci.yml";
const featureFiles = [
  "test/unit/database-transfer.test.js",
  "test/integration/database-transfer-mongo.test.js",
  "test/browser/database-transfer.test.js"
];
const script = path.resolve(__dirname, "../../scripts/ci-pr-lab-evidence.cjs");
const requiredSteps = [
  "Verify isolated lab runner identity",
  "Verify exact PR head and normalize tracked file modes",
  "Install locked dependencies without lifecycle scripts",
  "Unit and static checks",
  "Verify dedicated disposable MongoDB replica set",
  "Database-transfer unit and MongoDB integration",
  "Database-transfer real Chromium regression"
];

function fixture() {
  const owner = { id: 540987, login: "sample-team", type: "User" };
  const identity = {
    id: 78102345,
    full_name: repo,
    owner,
    private: false,
    visibility: "public",
    default_branch: "main",
    fork: false,
    archived: false
  };
  const pr = {
    id: 700,
    number: 7,
    state: "closed",
    merged: true,
    merged_at: "2026-12-07T14:00:00Z",
    draft: false,
    merge_commit_sha: targetSha,
    user: owner,
    merged_by: owner,
    base: { ref: "main", sha: parentSha, repo: identity },
    head: { ref: "feat/lab-reuse", sha: headSha, repo: identity }
  };
  const run = {
    id: 43,
    run_attempt: 2,
    workflow_id: 409053875,
    path: workflowPath,
    event: "pull_request",
    head_sha: headSha,
    head_branch: pr.head.ref,
    display_title: "Lab CI " + headSha,
    repository: identity,
    head_repository: identity,
    actor: owner,
    triggering_actor: owner,
    status: "completed",
    conclusion: "success",
    pull_requests: [],
    created_at: "2026-12-07T13:00:00Z",
    updated_at: "2026-12-07T13:30:00Z",
    run_started_at: "2026-12-07T13:00:00Z",
    html_url: "https://github.com/" + repo + "/actions/runs/43"
  };
  const job = {
    id: 44,
    run_id: run.id,
    run_attempt: run.run_attempt,
    name: "Quangpro system validation",
    status: "completed",
    conclusion: "success",
    runner_id: 100,
    runner_name: "GitHub Actions 100",
    labels: ["ubuntu-24.04"],
    steps: requiredSteps.map((name, index) => ({
      name,
      number: index + 1,
      status: "completed",
      conclusion: "success"
    }))
  };
  const commit = (sha, tree, parents = []) => ({
    sha,
    commit: { tree: { sha: tree } },
    tree: { sha: tree },
    parents: parents.map(sha => ({ sha }))
  });
  const state = {
    identity,
    main: { name: "main", protected: true, commit: { sha: targetSha } },
    pr,
    association: [pr],
    closed: [pr],
    runs: [run],
    jobs: [job],
    commits: {
      [targetSha]: commit(targetSha, treeSha, [parentSha]),
      [headSha]: commit(headSha, treeSha, [parentSha]),
      [parentSha]: commit(parentSha, "f".repeat(40))
    },
    workflowBlobs: { [headSha]: workflowSha, [targetSha]: workflowSha, [parentSha]: workflowSha },
    featureFiles: featureFiles.map(file => ({ path: file, type: "file", sha: "9".repeat(40), size: 123 })),
    calls: [],
    counts: new Map(),
    intercept: null
  };
  const api = route => {
    const url = new URL(route, "https://api.github.com/");
    const prefix = "/repos/" + repo;
    assert.ok(url.pathname === prefix || url.pathname.startsWith(prefix + "/"), route);
    const endpoint = url.pathname.slice(prefix.length);
    const count = (state.counts.get(endpoint) || 0) + 1;
    state.counts.set(endpoint, count);
    state.calls.push(route);
    const intercepted = state.intercept?.({ route, url, endpoint, count, state });
    if (intercepted !== undefined) return structuredClone(intercepted);
    const page = Number(url.searchParams.get("page") || 1);
    const perPage = Number(url.searchParams.get("per_page") || 100);
    const slice = rows => rows.slice((page - 1) * perPage, page * perPage);
    let data;
    if (endpoint === "") data = state.identity;
    else if (endpoint === "/branches/main") data = state.main;
    else if (endpoint === "/commits/" + targetSha + "/pulls") data = slice(state.association);
    else if (endpoint === "/pulls") data = slice(state.closed);
    else if (endpoint === "/pulls/7") data = state.pr;
    else if (/^\/(?:git\/)?commits\/[a-f0-9]{40}$/.test(endpoint)) data = state.commits[endpoint.split("/").pop()];
    else if (endpoint === "/contents/" + workflowPath) {
      data = {
        path: workflowPath,
        type: "file",
        sha: state.workflowBlobs[url.searchParams.get("ref")],
        size: 8192
      };
    } else if (endpoint.startsWith("/contents/test/")) {
      data = state.featureFiles.find(file => file.path === endpoint.slice("/contents/".length));
    } else if (endpoint === "/actions/workflows/quangpro-lab-ci.yml") {
      data = { id: 409053875, path: workflowPath, state: "active" };
    } else if (endpoint === "/actions/workflows/quangpro-lab-ci.yml/runs") {
      data = { total_count: state.runTotalCount ?? state.runs.length, workflow_runs: slice(state.runs) };
    } else if (/^\/actions\/runs\/\d+$/.test(endpoint)) {
      data = state.runs.find(item => String(item.id) === endpoint.split("/").pop());
    } else if (/^\/actions\/runs\/\d+\/attempts\/\d+\/jobs$/.test(endpoint)) {
      data = { total_count: state.jobTotalCount ?? state.jobs.length, jobs: slice(state.jobs) };
    } else throw Error("Unexpected mock API: " + route);
    assert.notEqual(data, undefined, "Missing mock API: " + route);
    return structuredClone(data);
  };
  return {
    state,
    api,
    check: () => verifyPrLabEvidence({ repo, targetSha, api })
  };
}

function notReusable(f, label) {
  const result = f.check();
  assert.equal(result.reusable, false, label || JSON.stringify(result));
  assert.equal(typeof result.reason, "string");
  assert.ok(result.reason.length > 0);
  return result;
}

test("identical Git trees reuse a completed PR Lab attempt without claiming it tested the main SHA", () => {
  const f = fixture();
  const result = f.check();
  assert.notEqual(headSha, targetSha);
  assert.equal(result.reusable, true, JSON.stringify(result));
  assert.equal(result.prNumber, 7);
  assert.equal(result.prHead, headSha);
  assert.equal(result.tree, treeSha);
  assert.equal(result.runId, 43);
  assert.equal(result.runAttempt, 2);
  assert.equal(result.runUrl, "https://github.com/" + repo + "/actions/runs/43/attempts/2");
  assert.ok(f.state.calls.some(route => route.includes("/runs/43/attempts/2/jobs")));
  assert.ok(f.state.counts.get("/branches/main") >= 2, "main must be revalidated before reuse");
});

test("changed final source or changed Lab policy requires fresh release evidence", () => {
  for (const mutate of [
    s => {
      s.commits[targetSha].commit.tree.sha = "1".repeat(40);
      s.commits[targetSha].tree.sha = "1".repeat(40);
    },
    s => (s.workflowBlobs[parentSha] = "2".repeat(40))
  ]) {
    const f = fixture();
    mutate(f.state);
    notReusable(f);
  }
});

test("reuse stays bound to the canonical active repository and exact current main", () => {
  for (const mutate of [
    s => (s.identity.id = 99),
    s => (s.identity.full_name = "other/widget"),
    s => (s.identity.fork = true),
    s => (s.identity.archived = true),
    s => (s.identity.default_branch = "develop"),
    s => (s.identity.owner.id = 99),
    s => (s.identity.owner.type = "Organization"),
    s => (s.main.commit.sha = "7".repeat(40))
  ]) {
    const f = fixture();
    mutate(f.state);
    notReusable(f, mutate.toString());
  }
});

test("a historical green PR cannot stand in for missing or empty mandatory feature tests", () => {
  for (const index of [0, 1, 2]) {
    for (const mutate of [
      file => (file.size = 0),
      file => (file.type = "symlink"),
      file => (file.path = "test/other.test.js")
    ]) {
      const f = fixture();
      const original = structuredClone(f.state.featureFiles[index]);
      f.state.intercept = ({ endpoint }) => {
        if (endpoint === "/contents/" + original.path) {
          const changed = structuredClone(original);
          mutate(changed);
          return changed;
        }
      };
      notReusable(f, original.path + " " + mutate.toString());
    }
  }
  const missing = fixture();
  missing.state.intercept = ({ endpoint }) => {
    if (endpoint === "/contents/" + featureFiles[0]) return null;
  };
  notReusable(missing);
  const missingWorkflow = fixture();
  missingWorkflow.state.intercept = ({ endpoint }) => {
    if (endpoint === "/contents/" + workflowPath) return null;
  };
  notReusable(missingWorkflow);
});

test("reuse requires a unique merged PR from the current owner in the canonical repository", () => {
  for (const mutate of [
    s => (s.pr.user = { id: 99, login: "other", type: "User" }),
    s => (s.pr.user = { ...s.pr.user, type: "Bot" }),
    s => (s.pr.head.repo = { ...s.identity, id: 99, full_name: "other/widget" }),
    s => (s.pr.base.repo = { ...s.identity, id: 99 }),
    s => (s.pr.merge_commit_sha = "3".repeat(40)),
    s => (s.pr.merged = false),
    s => (s.pr.merged_at = null),
    s => (s.pr.state = "open"),
    s => (s.pr.draft = true),
    s => (s.pr.base.ref = "develop"),
    s => (s.pr.head.ref = "editor/" + "a".repeat(24)),
    s => {
      const other = { ...s.pr, id: 701, number: 8 };
      s.association.push(other);
      s.closed.push(other);
    }
  ]) {
    const f = fixture();
    mutate(f.state);
    notReusable(f, mutate.toString());
  }
});

test("GitHub association index lag uses exact closed-PR provenance and does not invent it", () => {
  const f = fixture();
  f.state.association = [];
  assert.equal(f.check().reusable, true);
  const missing = fixture();
  missing.state.association = [];
  missing.state.closed = [];
  notReusable(missing);
});

test("newer incomplete or failed Lab runs supersede an older successful run", () => {
  for (const [status, conclusion] of [
    ["completed", "failure"],
    ["completed", "cancelled"],
    ["completed", "skipped"],
    ["completed", "timed_out"],
    ["in_progress", null],
    ["queued", null]
  ]) {
    const f = fixture();
    f.state.runs.push({ ...f.state.runs[0], id: 45, status, conclusion });
    notReusable(f, status + "/" + conclusion);
  }
  const f = fixture();
  f.state.runs = [];
  notReusable(f);
});

test("run provenance binds the exact PR head, branch, workflow, repository and authorized actors", () => {
  for (const mutate of [
    r => (r.head_sha = "4".repeat(40)),
    r => (r.head_branch = "feat/other"),
    r => (r.display_title = "Lab CI " + targetSha),
    r => (r.event = "workflow_dispatch"),
    r => (r.path = ".github/workflows/other.yml"),
    r => (r.head_repository = { ...r.head_repository, id: 99 }),
    r => (r.repository = { ...r.repository, id: 99 }),
    r => (r.actor = { id: 99, login: "other", type: "User" }),
    r => (r.triggering_actor = { id: 99, login: "other", type: "User" })
  ]) {
    const f = fixture();
    mutate(f.state.runs[0]);
    notReusable(f, mutate.toString());
  }
});

test("merged runs may have no PR associations but conflicting associations cannot authorize reuse", () => {
  const f = fixture();
  assert.deepEqual(f.state.runs[0].pull_requests, []);
  assert.equal(f.check().reusable, true);
  f.state.runs[0].pull_requests = [{ number: 8, head: { sha: headSha } }];
  notReusable(f);
});

test("a green run requires one complete successful Lab job from the selected attempt", () => {
  for (const mutate of [
    s => (s.jobs[0].run_id = 42),
    s => (s.jobs[0].run_attempt = 1),
    s => (s.jobs[0].status = "in_progress"),
    s => (s.jobs[0].conclusion = "skipped"),
    s => (s.jobs[0].labels = ["ubuntu-latest"]),
    s => (s.jobs[0].labels = ["self-hosted", "ubuntu-24.04"]),
    s => (s.jobs[0].runner_id = 0),
    s => s.jobs.push({ ...s.jobs[0], id: 46 }),
    s => (s.jobs = [])
  ]) {
    const f = fixture();
    mutate(f.state);
    notReusable(f, mutate.toString());
  }
  for (const name of requiredSteps) {
    for (const action of ["remove", "skip", "duplicate"]) {
      const f = fixture();
      const steps = f.state.jobs[0].steps;
      const index = steps.findIndex(step => step.name === name);
      if (action === "remove") steps.splice(index, 1);
      else if (action === "skip") steps[index].conclusion = "skipped";
      else steps.push({ ...steps[index], number: 99 });
      notReusable(f, name + " " + action);
    }
  }
});

test("a later rerun, changed PR or advanced main invalidates a proof being read", () => {
  for (const mutate of [
    s => (s.main.commit.sha = "5".repeat(40)),
    s => (s.pr.head.sha = "6".repeat(40)),
    s => (s.pr.number = 8),
    s => (s.pr.id = 701),
    s => (s.pr.merged = false),
    s => (s.runs[0].run_attempt = 3),
    s => (s.runs[0].status = "in_progress"),
    s => s.runs.push({ ...s.runs[0], id: 45, conclusion: "failure" })
  ]) {
    const f = fixture();
    let changed = false;
    f.state.intercept = ({ endpoint, state }) => {
      if (!changed && endpoint.includes("/attempts/2/jobs")) {
        changed = true;
        const old = structuredClone({ total_count: state.jobs.length, jobs: state.jobs });
        mutate(state);
        return old;
      }
    };
    notReusable(f, mutate.toString());
    assert.equal(changed, true, "race must occur while the selected attempt is being inspected");
  }
});

test("a selected successful attempt cannot be replaced before its jobs are read", () => {
  const f = fixture();
  f.state.intercept = ({ endpoint, state }) => {
    if (endpoint === "/actions/runs/43") return { ...state.runs[0], run_attempt: 3 };
  };
  notReusable(f);
  assert.equal(
    f.state.calls.some(route => route.includes("/attempts/")),
    false
  );
});

test("transport failures cannot produce reusable evidence", () => {
  assert.throws(
    () =>
      verifyPrLabEvidence({
        repo,
        targetSha,
        api: () => {
          throw Error("GitHub unavailable");
        }
      }),
    /GitHub unavailable/
  );
});

test("pagination includes newer failures beyond the first page before selecting release evidence", () => {
  const f = fixture();
  const original = f.state.runs[0];
  f.state.runs = Array.from({ length: 100 }, (_, index) => ({ ...original, id: index + 1 }));
  f.state.runs.push({ ...original, id: 1001, conclusion: "failure" });
  notReusable(f);
  assert.ok(f.state.calls.some(route => route.includes("/runs?") && route.includes("page=2")));
});

test("partial or duplicate catalogs cannot authorize reuse", () => {
  for (const mutate of [
    s => (s.runTotalCount = 2),
    s => (s.jobTotalCount = 2),
    s => s.runs.push({ ...s.runs[0] }),
    s => s.jobs.push({ ...s.jobs[0] })
  ]) {
    const f = fixture();
    mutate(f.state);
    assert.throws(() => f.check(), /catalog|incomplete|duplicate|page|count/i, mutate.toString());
  }
});

test("CLI reports an API failure as failure without emitting successful reuse evidence", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pr-lab-evidence-cli-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "gh"), "#!/bin/sh\nprintf '%s\\n' 'mock API unavailable' >&2\nexit 23\n", {
    mode: 0o755
  });
  const result = spawnSync(process.execPath, [script, repo, targetSha], {
    env: { ...process.env, PATH: dir + path.delimiter + process.env.PATH, GH_TOKEN: "test-only-no-network" },
    encoding: "utf8",
    timeout: 10000
  });
  assert.notEqual(result.status, 0);
  assert.doesNotMatch(result.stdout, /"reusable"\s*:\s*true/);
});
