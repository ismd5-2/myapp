"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const ci = require("../../services/ciEconomy");
const Metric = require("../../models/CiRunMetric");
const Task = require("../../models/SystemTask");
const Event = require("../../models/TaskEvent");
const adapter = require("../../services/tasks/adapters/githubActions");
const projector = require("../../services/tasks/projector");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { generateKeyPairSync, randomBytes, sign } = require("node:crypto");
const coordinator = require("../../services/ciCoordinator");
const coordinatorAdapter = require("../../services/tasks/adapters/ciCoordinator");
const labDrAdapter = require("../../services/tasks/adapters/labDr");

test("isolated Mongo persists metrics and separate CI attempts, rejects stale observation", async t => {
  const source = { repositoryId: 1042, repository: "fixture/app", generation: "a".repeat(64) };
  t.mock.method(require("../../services/systemUpdates"), "readProduction", async () => source);
  const uri = process.env.MONGO_URI;
  assert.match(uri || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
  await mongoose.connect(uri, { dbName: "app_ci_ci_economy", serverSelectionTimeoutMS: 5000 });
  try {
    await mongoose.connection.dropDatabase();
    await Promise.all([Metric.init(), Task.init(), Event.init()]);
    const now = new Date();
    const before = new Date(now - 120000).toISOString();
    const after = new Date(now - 60000).toISOString();
    const run = {
      ...source,
      id: 123456,
      attempt: 1,
      path: ".github/workflows/ci.yml",
      sha: "a".repeat(40),
      status: "in_progress",
      conclusion: null,
      createdAt: before,
      updatedAt: before,
      startedAt: before
    };
    const queued = await projector.apply(adapter.id, adapter.map(run), { correction: true });
    assert.equal(queued.task.status, "running");
    const completed = { ...run, status: "completed", conclusion: "failure", updatedAt: after };
    const failed = await projector.apply(adapter.id, adapter.map(completed), { correction: true });
    assert.equal(failed.task.status, "failed");
    await projector.apply(adapter.id, adapter.map(run), { correction: true });
    assert.equal((await Task.findById(queued.task._id)).status, "failed");
    const transient = { ...run, status: "queued", updatedAt: now.toISOString() };
    const reopened = await projector.apply(adapter.id, adapter.map(transient), { correction: true });
    assert.equal(reopened.applied, false);
    assert.equal((await Task.findById(queued.task._id)).status, "failed");
    await projector.apply(adapter.id, adapter.map({ ...run, attempt: 2 }), { correction: true });
    assert.equal(await Task.countDocuments({ kind: "github.workflow.run" }), 2);
    const read = require("../../services/tasks/readModel");
    const user = { role: "admin" };
    const testRows = [
      { status: "blocked", isTerminal: true, nativeStatus: "success_unverified" },
      { status: "blocked" },
      { status: "waiting" },
      { status: "queued", lastSeenAt: new Date(Date.now() - 600000) },
      { status: "failed", isTerminal: true, finishedAt: new Date(Date.now() - 2 * 86400000) },
      { status: "queued", deletedAt: now },
      { status: "queued", archivedAt: now }
    ];
    await Task.create(
      testRows.map((row, index) => ({
        ...row,
        kind: "core.job",
        category: "application",
        title: "Job " + index,
        sourceId: "test" + index
      }))
    );
    const summary = await read.summary({ user });
    for (const [metric, count] of Object.entries({ running: 1, queued: 2, blocked: 1, stale: 1, failed24h: 1 })) {
      const page = await read.list({ user, query: { metric } });
      assert.equal(summary[metric], count, metric);
      assert.equal(page.items.length, count, metric);
      if (metric === "stale") assert.equal(page.items[0].stale, true);
      if (metric === "running") assert.equal(page.items[0].sourceNamespace, "github-actions");
    }
    const sample = {
      run: completed,
      data: {
        ...source,
        runId: run.id,
        attempt: run.attempt,
        sha: run.sha,
        jobs: [
          { id: 9, runner: "hosted", status: "completed", conclusion: "failure", startedAt: before, finishedAt: after }
        ],
        truncated: false
      }
    };
    await ci.recordMetrics([sample], Metric, now);
    await ci.recordMetrics([sample], Metric, now);
    assert.equal(await Metric.countDocuments(), 1);
    const month = await ci.monthMetrics(1000, Metric, now);
    assert.equal(month.observedAttempts, 1);
    assert.equal(month.hostedMinutes, 1);
    assert.equal(month.billingVerified, false);
    source.repositoryId = 1043;
    source.generation = "b".repeat(64);
    await ci.recordMetrics([{ run: { ...completed, ...source }, data: { ...sample.data, ...source } }], Metric, now);
    assert.equal(await Metric.countDocuments(), 2);
    assert.equal((await ci.monthMetrics(1000, Metric, now)).observedAttempts, 1);
    assert.ok((await Event.countDocuments({ taskId: queued.task._id })) >= 2);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});

test("fresh signed CI and LDR observations persist independently and stale files remain unavailable", async t => {
  const uri = process.env.MONGO_URI;
  assert.match(uri || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "qit-joint-observation-"));
  const journal = require("../../services/tasks/journal");
  const fixtureJournal = journal.createJournal({
    filePath: path.join(root, "task-journal.jsonl"),
    hmacKey: randomBytes(32).toString("hex"),
    externalVolumeAsserted: true
  });
  t.mock.method(journal, "append", fixtureJournal.append);
  const ldrFile = path.join(root, "ldr.json"),
    ciFile = path.join(root, "ci.json"),
    ciKeyFile = path.join(root, "ci.pub");
  const ldrKey = generateKeyPairSync("ed25519"),
    ciKey = generateKeyPairSync("ed25519");
  const ldrEnv = {
    LDR_OBSERVER_ENABLED: "true",
    LDR_OBSERVER_REPORT_FILE: ldrFile,
    LDR_OBSERVER_PUBLIC_KEY: ldrKey.publicKey.export({ type: "spki", format: "der" }).toString("base64")
  };
  const ciEnv = {
    CI_COORDINATOR_OBSERVE: "true",
    CI_COORDINATOR_SNAPSHOT: ciFile,
    CI_COORDINATOR_PUBLIC_KEY: ciKeyFile
  };
  const saved = Object.fromEntries(Object.keys(ldrEnv).map(key => [key, process.env[key]]));
  Object.assign(process.env, ldrEnv);
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
  });
  fs.writeFileSync(ciKeyFile, ciKey.publicKey.export({ type: "spki", format: "pem" }), { mode: 0o600 });
  const write = (file, value, key) => {
    const payload = Buffer.from(JSON.stringify(value));
    fs.writeFileSync(
      file,
      JSON.stringify({
        schema: 1,
        payload: payload.toString("base64"),
        signature: sign(null, payload, key.privateKey).toString("base64")
      }),
      { mode: 0o600 }
    );
  };
  const now = Math.floor(Date.now() / 1000);
  const iso = new Date(now * 1000).toISOString();
  const report = {
    schema: 1,
    repositoryId: 78102345,
    generatedAt: iso,
    labStatus: "offline",
    points: [],
    tasks: [
      {
        id: "fixture-drill",
        operation: "drill",
        attempt: 1,
        status: "running",
        stage: "verify",
        updatedAt: iso,
        progress: 50,
        code: "none",
        result: "unverified"
      }
    ]
  };
  const snapshot = {
    schema: 1,
    repositoryId: 78102345,
    observedAt: now,
    source: "ismd5-ci-coordinator",
    queue: [
      {
        key: "123:2",
        role: "ui",
        pr: 7,
        run: 123,
        attempt: 2,
        phase: "running",
        createdAt: now - 60,
        lastObservedAt: now,
        conclusion: null
      }
    ],
    recovery: [],
    receiver: "inactive",
    vm: null,
    scheduler: null,
    receipts: null
  };
  write(ldrFile, report, ldrKey);
  write(ciFile, snapshot, ciKey);
  const scanCi = () => coordinatorAdapter.scan({}, () => coordinator.report({ env: ciEnv, now }));
  await mongoose.connect(uri, { dbName: "app_ci_joint_observation", serverSelectionTimeoutMS: 5000 });
  try {
    await mongoose.connection.dropDatabase();
    for (const [provider, observation] of [
      [coordinatorAdapter, await scanCi()],
      [labDrAdapter, await labDrAdapter.scan()]
    ]) {
      assert.equal(observation.available, true);
      assert.equal(observation.items.length, 1);
      const [item] = observation.items;
      assert.equal(item.capabilities.retry, false);
      await projector.apply(provider.id, item, { correction: true });
      await projector.apply(provider.id, item, { correction: true });
    }
    assert.deepEqual((await Task.distinct("kind")).sort(), ["ci.coordinator.reservation", "lab.dr.drill"]);
    assert.equal(await Task.countDocuments({ status: "running" }), 2);
    assert.ok((await fixtureJournal.read()).items.some(record => record.kind === "lab.dr.drill"));
    write(ldrFile, { ...report, generatedAt: new Date((now - 3600) * 1000).toISOString() }, ldrKey);
    write(ciFile, { ...snapshot, observedAt: now - 3600, queue: [] }, ciKey);
    assert.equal((await labDrAdapter.scan()).available, false);
    assert.equal((await scanCi()).available, false);
    assert.equal(await Task.countDocuments({ status: "success" }), 0);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
