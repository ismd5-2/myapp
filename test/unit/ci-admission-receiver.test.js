"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHmac, randomUUID } = require("node:crypto");
const receiver = require("../../scripts/ci-admission-receiver.cjs");
const scheduler = require("../../scripts/ci-admission-scheduler.cjs");
const { Store } = require("../../scripts/ci-admission-receipts.cjs");
const secret = "local-fixture-only-secret".repeat(3);
const now = 1800000000;
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ci-receiver-test-"));
  const spool = path.join(dir, "spool");
  fs.mkdirSync(spool, { mode: 0o700 });
  const store = new Store(path.join(dir, "receipt.sqlite"));
  t.after(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const repo = {
    id: 1414460988,
    private: true,
    full_name: "issbase64/myapp",
    default_branch: "main",
    owner: { id: 361284320 }
  };
  const pr = {
    number: 7,
    state: "open",
    draft: false,
    changed_files: 1,
    user: { id: 361284320, login: "issbase64" },
    head: { sha: "a".repeat(40), ref: "feature", repo },
    base: { sha: "b".repeat(40), ref: "main", repo },
    labels: []
  };
  const run = {
    id: 10,
    run_attempt: 2,
    path: ".github/workflows/ci.yml",
    event: "pull_request",
    head_sha: pr.head.sha,
    head_branch: "feature",
    status: "completed",
    conclusion: "success",
    repository: repo,
    head_repository: repo,
    pull_requests: [pr]
  };
  const raw = Buffer.from(JSON.stringify({ action: "completed", repository: repo, workflow_run: run }));
  const signature = "sha256=" + createHmac("sha256", secret).update(raw).digest("hex");
  const api = route => {
    if (route === "") return repo;
    if (route === "pulls/7") return pr;
    if (route === "actions/runs/10") return run;
    if (route.startsWith("pulls?")) return [[pr]];
    if (route.startsWith("actions/runs?") || route.startsWith("actions/workflows/ci.yml/runs"))
      return [{ total_count: 1, workflow_runs: [run] }];
    if (route.startsWith("actions/workflows/quangpro-lab-ci.yml/runs")) return [{ total_count: 0, workflow_runs: [] }];
    if (route.startsWith("pulls/7/files")) return [[{ filename: "README.md" }]];
    if (route.includes("/attempts/2/jobs")) return [{ total_count: 0, jobs: [] }];
    throw Error("unavailable");
  };
  return { dir, spool, store, raw, signature, secret, api, uid: process.getuid(), clock: () => now };
}
test("signed HTTP delivery on loopback is durably queued", async t => {
  const f = fixture(t),
    s = receiver.server(f);
  await new Promise(resolve => s.listen(0, "127.0.0.1", resolve));
  try {
    const id = randomUUID();
    const send = () =>
      fetch("http://127.0.0.1:" + s.address().port + "/github/workflow", {
        method: "POST",
        body: f.raw,
        headers: {
          "content-type": "application/json",
          "x-github-event": "workflow_run",
          "x-github-delivery": id,
          "x-hub-signature-256": f.signature
        }
      });
    let r = await send();
    assert.equal(r.status, 202);
    assert.equal((await r.json()).status, "accepted");
    r = await send();
    assert.equal((await r.json()).status, "duplicate");
    assert.equal(fs.readdirSync(f.spool).length, 1);
    assert.equal(scheduler.drain(f).accepted, 1);
    assert.equal(f.store.status().receipts, 1);
  } finally {
    await new Promise(resolve => s.close(resolve));
  }
});
test("delivery replay remains idempotent after spool removal", t => {
  const f = fixture(t),
    id = randomUUID();
  receiver.enqueue(f.spool, id, f.signature, f.raw);
  assert.equal(scheduler.drain(f).accepted, 1);
  receiver.enqueue(f.spool, id, f.signature, f.raw);
  assert.equal(scheduler.drain(f).duplicate, 1);
  assert.equal(f.store.status().receipts, 1);
});
test("temporary API failure retains delivery for later processing", t => {
  const f = fixture(t);
  receiver.enqueue(f.spool, randomUUID(), f.signature, f.raw);
  assert.equal(
    scheduler.drain({
      ...f,
      api: () => {
        throw Error("unavailable");
      }
    }).deferred,
    1
  );
  assert.equal(fs.readdirSync(f.spool).length, 1);
  assert.equal(scheduler.drain(f).accepted, 1);
});
test("scheduler writes heartbeat and detects stale observations", t => {
  const f = fixture(t);
  receiver.enqueue(f.spool, randomUUID(), f.signature, f.raw);
  const report = scheduler.pass(f);
  assert.equal(report.status, "ok");
  scheduler.atomicReport(f.dir, report);
  const stored = JSON.parse(fs.readFileSync(path.join(f.dir, "scheduler-heartbeat.json"), "utf8"));
  assert.equal(scheduler.health(stored, now), "ok");
  assert.equal(scheduler.health(stored, now + 301), "stale");
  assert.equal(
    scheduler.health(
      scheduler.pass({
        ...f,
        api: () => {
          throw Error("unavailable");
        }
      }),
      now
    ),
    "degraded"
  );
});
test("retention dry run leaves database unchanged", t => {
  const f = fixture(t);
  receiver.enqueue(f.spool, randomUUID(), f.signature, f.raw);
  scheduler.drain(f);
  f.store.reconcile([], now + 1);
  const before = f.store.status();
  assert.equal(scheduler.retentionPlan(f.store, now + 31 * 86400).agedReceipts, 1);
  assert.deepEqual(f.store.status(), before);
});
