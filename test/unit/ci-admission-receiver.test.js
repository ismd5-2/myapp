"use strict";
require("../helpers/repository-env");
process.env.UPDATE_GITHUB_REPOSITORY = "sample-org/widget";
process.env.UPDATE_GITHUB_REPOSITORY_OWNER_ID = "540989";
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { createHmac, randomUUID } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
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
    id: 78102345,
    private: true,
    full_name: "sample-org/widget",
    default_branch: "main",
    owner: { id: 540989, login: "sample-org", type: "User" }
  };
  const pr = {
    number: 7,
    state: "open",
    draft: false,
    changed_files: 1,
    user: { id: 540989, login: "sample-org" },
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
test("receiver distinguishes signed conflicts, rejects bad bodies, and enforces spool capacity", async t => {
  const f = fixture(t);
  const s = receiver.server(f);
  await new Promise(resolve => s.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => s.close(resolve)));
  const id = randomUUID();
  const sign = raw => "sha256=" + createHmac("sha256", secret).update(raw).digest("hex");
  const send = (raw, signature = sign(raw), delivery = id) =>
    fetch("http://127.0.0.1:" + s.address().port + "/github/workflow", {
      method: "POST",
      body: raw,
      headers: {
        "content-type": "application/json",
        "x-github-event": "workflow_run",
        "x-github-delivery": delivery,
        "x-hub-signature-256": signature
      }
    });
  assert.equal((await send(f.raw, "sha256=" + "0".repeat(64))).status, 401);
  assert.equal((await send(Buffer.from("{"))).status, 401);
  assert.equal((await send(Buffer.alloc(receiver.MAX_BODY + 1))).status, 413);
  const invalid = JSON.parse(f.raw);
  invalid.workflow_run.pull_requests = [null];
  const ignored = await send(Buffer.from(JSON.stringify(invalid)));
  assert.equal(ignored.status, 202);
  assert.equal((await ignored.json()).status, "ignored");
  const invalidSha = JSON.parse(f.raw);
  invalidSha.workflow_run.head_sha = { toString: null, valueOf: null };
  assert.equal((await (await send(Buffer.from(JSON.stringify(invalidSha)))).json()).status, "ignored");
  assert.equal(fs.readdirSync(f.spool).length, 0);
  assert.equal((await send(f.raw)).status, 202);
  assert.equal((await send(Buffer.concat([f.raw, Buffer.from(" ")]))).status, 409);
  for (let i = 1; i < receiver.MAX_FILES; i++) fs.writeFileSync(path.join(f.spool, `.invalid-${i}`), "");
  assert.equal((await send(f.raw, f.signature, randomUUID())).status, 503);
  const duplicate = await send(f.raw, f.signature, id.toUpperCase());
  assert.equal((await duplicate.json()).status, "duplicate");
  assert.equal(scheduler.drain(f).accepted, 1);
});
test("receiver bounds partial request time and rejects a streamed oversize body", async t => {
  const f = fixture(t);
  const s = receiver.server({ ...f, bodyTimeout: 500 });
  await new Promise(resolve => s.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => s.close(resolve)));
  const send = (body, end) =>
    new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: "127.0.0.1",
          port: s.address().port,
          path: "/github/workflow",
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-github-event": "workflow_run",
            "x-github-delivery": randomUUID(),
            "x-hub-signature-256": f.signature
          }
        },
        res => {
          res.resume();
          res.on("end", () => resolve(res.statusCode));
        }
      );
      req.on("error", reject);
      req.setTimeout(3000, () => req.destroy(Error("fixture request timed out")));
      req.write(body);
      if (end) req.end();
    });
  assert.equal(await send(Buffer.alloc(receiver.MAX_BODY + 1), true), 413);
  assert.equal(await send("{", false), 408);
  assert.deepEqual(fs.readdirSync(f.spool), []);
});
test("scheduler recovers a published hard link and quarantines invalid envelopes", t => {
  const f = fixture(t);
  const id = randomUUID();
  receiver.enqueue(f.spool, id, f.signature, f.raw);
  const orphan = path.join(f.spool, ".tmp-" + randomUUID());
  fs.linkSync(path.join(f.spool, id + ".json"), orphan);
  const outside = path.join(f.dir, "untouched");
  fs.writeFileSync(outside, "outside spool");
  fs.symlinkSync(outside, path.join(f.spool, randomUUID() + ".json"));
  receiver.enqueue(f.spool, randomUUID(), f.signature, Buffer.from("tampered"));
  const report = scheduler.pass(f);
  assert.equal(report.status, "degraded");
  assert.equal(report.delivery.accepted, 1);
  assert.equal(report.delivery.invalid, 2);
  assert.equal(report.delivery.orphaned, 1);
  assert.equal(f.store.status().receipts, 1);
  assert.equal(fs.readFileSync(outside, "utf8"), "outside spool");
  assert.equal(fs.statSync(orphan).nlink, 1);
  assert.equal(fs.readdirSync(f.spool).filter(f => f.startsWith(".invalid-")).length, 2);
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

test("receiver CLI queues a signed public hint with --observer-hints", { timeout: 10000 }, async t => {
  if (typeof process.getuid !== "function" || process.getuid() === 0) return t.skip("receiver requires a non-root UID");
  const f = fixture(t);
  const payload = JSON.parse(f.raw);
  payload.repository = { ...payload.repository, id: 7521, full_name: "ci-fixture/public", private: false };
  payload.installation = { id: 4 };
  const run = payload.workflow_run;
  run.repository.id =
    run.head_repository.id =
    run.pull_requests[0].base.repo.id =
    run.pull_requests[0].head.repo.id =
      7521;
  const raw = Buffer.from(JSON.stringify(payload));
  const signature = "sha256=" + createHmac("sha256", f.secret).update(raw).digest("hex");
  const secretFile = path.join(f.dir, "secret");
  fs.writeFileSync(secretFile, f.secret, { mode: 0o600 });
  const reservation = http.createServer();
  await new Promise(resolve => reservation.listen(0, "127.0.0.1", resolve));
  const { port } = reservation.address();
  await new Promise(resolve => reservation.close(resolve));
  const child = spawn(
    process.execPath,
    [
      require.resolve("../../scripts/ci-admission-receiver.cjs"),
      "--observer-hints",
      "--spool",
      f.spool,
      "--secret-file",
      secretFile,
      "--port",
      String(port)
    ],
    { stdio: "ignore" }
  );
  const closed = new Promise(resolve => child.once("close", resolve));
  t.after(async () => {
    child.kill();
    await closed;
  });
  const send = () =>
    fetch(`http://127.0.0.1:${port}/github/workflow`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-github-event": "workflow_run",
        "x-github-delivery": randomUUID(),
        "x-hub-signature-256": signature
      },
      body: raw,
      signal: AbortSignal.timeout(1000)
    });
  let response;
  for (let attempt = 0; attempt < 40 && !response; attempt++) {
    assert.equal(child.exitCode, null, "receiver exited before listening");
    try {
      response = await send();
    } catch (error) {
      if (error.cause?.code !== "ECONNREFUSED") throw error;
      await delay(100);
    }
  }
  assert.ok(response, "receiver did not start listening");
  assert.equal(response.status, 202);
  assert.equal((await response.json()).status, "accepted");
  assert.equal(fs.readdirSync(f.spool).length, 1);
  assert.equal(f.store.status().receipts, 0);
});
