"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const sync = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { EJSON, ObjectId } = require("bson");
const execFileAsync = promisify(execFile);

// This test has its own disposable database and backup volume. It never uses a
// production URI, host coordinator, external provider or persistent archive.
const root = sync.mkdtempSync(path.join(os.tmpdir(), "task-boundary-"));
process.env.BACKUP_ROOT = root;
process.env.BACKUP_ENCRYPTION_KEY ||= "12".repeat(32);
const mongoose = require("mongoose");
const backup = require("../../services/backup");
const transfer = require("../../services/backupTransfer");
const verification = require("../../services/backupVerification");
const control = require("../../services/backupControl");
const registry = require("../../services/tasks/registry");
const projector = require("../../services/tasks/projector");
const cronAdapter = require("../../services/tasks/adapters/cron");
const coreJobAdapter = require("../../services/tasks/adapters/coreJob");
const {
  PRESERVED_COLLECTIONS,
  TASK_CENTER_RESTORE_NOTICE_ID,
  confirmationFor
} = require("../../services/backupFormat");

test.after(() => fs.rm(root, { recursive: true, force: true }));

async function legacyBundle(id) {
  const directory = path.join(root, id);
  const mongo = path.join(directory, "mongodb");
  await fs.mkdir(mongo, { recursive: true });
  const collections = [];
  const historicTime = new Date();
  const historicCron = {
    _id: new ObjectId("64a000000000000000000002"),
    job: new ObjectId("64a000000000000000000003"),
    runId: "boundary-old-cron",
    systemTaskId: "64a000000000000000000004",
    jobName: "Historic job",
    task: "http",
    status: "success",
    startedAt: historicTime,
    finishedAt: historicTime,
    createdAt: historicTime,
    updatedAt: historicTime
  };
  // Older v2 bundles could contain preserved Task Center data. Include a
  // Worker record too to verify that an imported archive cannot overwrite
  // live presence. Manifest validation rejects operationlocks and systemtasks.
  const migrationId = "20261125_001_unified_task_center";
  const migrationPath = path.resolve(__dirname, "../../migrations", migrationId + ".js");
  const checksum = crypto
    .createHash("sha256")
    .update(await fs.readFile(migrationPath))
    .digest("hex");
  for (const name of [
    "business",
    "cronruns",
    "coremigrations",
    ...PRESERVED_COLLECTIONS.filter(item => !["operationlocks", "systemtasks"].includes(item))
  ]) {
    const doc =
      name === "business"
        ? { _id: "record", value: "legacy" }
        : name === "cronruns"
          ? historicCron
          : name === "coremigrations"
            ? { _id: new ObjectId(), migrationId, checksum, status: "applied", direction: "up" }
            : { _id: "archive-only", archive: true };
    const bytes = Buffer.from(EJSON.stringify(doc, { relaxed: false }) + "\n");
    await fs.writeFile(path.join(mongo, name + ".ndjson"), bytes);
    collections.push({
      name,
      documents: 1,
      bytes: bytes.length,
      sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
      indexes: [
        { name: "_id_", key: { _id: 1 } },
        { name: "archive_index", key: { archive: 1 } }
      ],
      options: {}
    });
  }
  const database = {
    formatVersion: 2,
    encoding: "mongodb-ejson",
    checksumAlgorithm: "sha256",
    database: "historic",
    collections
  };
  await fs.writeFile(path.join(mongo, "manifest.json"), JSON.stringify(database));
  await fs.writeFile(path.join(directory, "backup.json"), JSON.stringify({ id, database }));
  return directory;
}

async function operationalState(db) {
  const result = {};
  for (const name of PRESERVED_COLLECTIONS) {
    const collection = db.collection(name);
    let docs = await collection.find({}).sort({ _id: 1 }).toArray();
    // These are the only intentional writes within the preserved boundary:
    // a durable notice and stale flags on the retained projection records.
    if (name === "taskcentersettings") docs = docs.filter(doc => doc._id !== TASK_CENTER_RESTORE_NOTICE_ID);
    if (name === "systemtasks") docs = docs.map(({ stale, ...doc }) => doc);
    const indexes = (await collection.indexes()).sort((a, b) => a.name.localeCompare(b.name));
    result[name] = EJSON.stringify({ docs, indexes }, { relaxed: false });
  }
  return result;
}

test(
  "real Mongo restores keep live Task Center records and indexes together for new, legacy and rollback paths",
  { skip: !process.env.UI3_BACKUP_MONGO_URI && "requires disposable MongoDB", timeout: 600000 },
  async t => {
    const uri = process.env.UI3_BACKUP_MONGO_URI;
    assert.equal(uri, "mongodb://127.0.0.1:37109/app_ci");
    await mongoose.connect(uri, { dbName: "app_ci_task_boundary", autoIndex: false, autoCreate: false });
    let upload;
    try {
      const db = mongoose.connection.db;
      await db.dropDatabase();
      const taskId = new ObjectId();
      const eventId = new ObjectId();
      await db.collection("operationlocks").insertOne({
        _id: "unrelated-lock",
        owner: "test",
        kind: "test",
        expiresAt: new Date(Date.now() + 3600000)
      });
      await db.collection("systemtasks").insertOne({
        _id: taskId,
        kind: "backup",
        title: "Live task",
        status: "running",
        lastSourceSeq: 1,
        sourceNamespace: "fixture",
        sourceId: "live"
      });
      await db.collection("taskevents").createIndex({ taskId: 1, seq: 1 }, { unique: true });
      await db
        .collection("taskevents")
        .createIndex(
          { sourceNamespace: 1, sourceEventId: 1 },
          { unique: true, partialFilterExpression: { sourceEventId: { $gt: "" } } }
        );
      await db.collection("taskevents").insertOne({
        _id: eventId,
        taskId,
        seq: 1,
        type: "task.created",
        sourceNamespace: "fixture",
        sourceEventId: "live-event"
      });
      await db.collection("tasksteps").createIndex({ taskId: 1, stepKey: 1, attempt: 1 }, { unique: true });
      await db.collection("tasksteps").insertOne({ taskId, stepKey: "live", attempt: 1, status: "success" });
      await db.collection("taskreconcilecheckpoints").createIndex({ lastAttemptAt: -1 });
      await db.collection("taskreconcilecheckpoints").insertOne({ _id: "core-job", activeCursor: "live-cursor" });
      await db.collection("tasknotificationreceipts").createIndex({ dedupeKey: 1 }, { unique: true });
      await db.collection("tasknotificationreceipts").insertOne({ taskId, dedupeKey: "live-receipt", status: "sent" });
      await db.collection("taskcentersettings").insertOne({ _id: "default", version: 3, successRetentionDays: 90 });
      const WorkerPresence = require("../../models/WorkerPresence");
      await WorkerPresence.createIndexes();
      await WorkerPresence.create({
        _id: "live-worker",
        kind: "core",
        lastSeenAt: new Date(),
        purgeAt: new Date(Date.now() + 86400000)
      });
      // This is the actual pre-Unified-Task-Center shape: no source identity
      // fields, but a matching CronRun link and independent native metadata.
      await db.collection("systemtasks").insertOne({
        _id: new ObjectId("64a000000000000000000004"),
        kind: "cron",
        title: "Historic job",
        status: "success",
        metadata: { runId: "boundary-old-cron", jobId: "64a000000000000000000003", task: "http" }
      });
      const migrationId = "20261125_001_unified_task_center";
      const migrationPath = path.resolve(__dirname, "../../migrations", migrationId + ".js");
      const checksum = crypto
        .createHash("sha256")
        .update(await fs.readFile(migrationPath))
        .digest("hex");
      await db.collection("coremigrations").insertOne({ migrationId, checksum, status: "applied", direction: "up" });
      const nativeId = new ObjectId();
      const projectedId = new ObjectId();
      const nativeTime = new Date(Date.now() - 60000);
      const projectionTime = new Date();
      await db.collection("corejobs").insertOne({
        _id: nativeId,
        name: "core.echo",
        status: "queued",
        attempts: 0,
        maxAttempts: 1,
        createdAt: nativeTime,
        updatedAt: nativeTime
      });
      await db.collection("cronruns").insertOne({
        _id: new ObjectId("64a000000000000000000005"),
        job: new ObjectId("64a000000000000000000006"),
        runId: "fresh-snapshot-cron",
        systemTaskId: "64a000000000000000000007",
        jobName: "Snapshot cron",
        task: "http",
        status: "success",
        startedAt: nativeTime,
        finishedAt: nativeTime,
        createdAt: nativeTime,
        updatedAt: nativeTime
      });
      // Exercise the actual direct-task producer and CronRun model, including
      // its real metadata, linked ID, timeline and task counter.
      const liveCronJob = new ObjectId();
      const liveCronId = crypto.randomUUID();
      const eventBusStub = t.mock.method(require("../../services/eventBus"), "emit", async () => {});
      let handle;
      let finished = false;
      try {
        handle = await require("../../services/systemTasks").start({
          kind: "cron",
          title: "Real linked cron",
          metadata: { runId: liveCronId, jobId: String(liveCronJob), task: "http" }
        });
        await require("../../models/CronRun").create({
          job: liveCronJob,
          runId: liveCronId,
          systemTaskId: handle.id,
          jobName: "Real linked cron",
          task: "http",
          status: "success",
          startedAt: nativeTime,
          finishedAt: new Date()
        });
        await handle.success();
        finished = true;
      } finally {
        if (handle && !finished) await handle.fail(new Error("fixture_cleanup")).catch(() => {});
        eventBusStub.mock.restore();
      }
      const liveCronTaskId = new ObjectId(handle.id);
      const liveCronBefore = await db.collection("systemtasks").findOne({ _id: liveCronTaskId });
      const liveCronEvents = await db.collection("taskevents").countDocuments({ taskId: liveCronTaskId });
      const realCron = await db.collection("cronruns").findOne({ runId: liveCronId });
      const linked = await projector.apply("cron-run", cronAdapter.map(realCron), { correction: true });
      assert.equal(linked.linkedLegacy, true);
      assert.deepEqual(await db.collection("systemtasks").findOne({ _id: liveCronTaskId }), liveCronBefore);
      assert.equal(await db.collection("taskevents").countDocuments({ taskId: liveCronTaskId }), liveCronEvents);
      assert.ok(liveCronEvents >= 2, "the direct task has a real started/succeeded timeline");
      await db.collection("systemtasks").insertOne({
        _id: projectedId,
        kind: "core.job",
        category: "application",
        title: "Newer projection",
        status: "success",
        isTerminal: true,
        sourceNamespace: "core-job",
        sourceId: String(nativeId),
        sourceVersion: projectionTime.getTime(),
        lastReconciledAt: projectionTime,
        lastSourceSeq: 0,
        version: 1,
        stale: false
      });
      const business = db.collection("business");
      await business.createIndex({ value: 1 }, { name: "business_live" });
      await business.insertOne({ _id: "record", value: "new-backup" });

      const fresh = await backup.create({ pruneAfter: false, reason: "task-boundary-test" });
      const freshArchive = await backup.archive(fresh.id);
      const freshArchiveSha = await backup.checksumFile(freshArchive.path);
      for (const name of PRESERVED_COLLECTIONS) {
        assert.equal(
          fresh.database.collections.some(item => item.name === name),
          false,
          name
        );
        await assert.rejects(fs.stat(path.join(root, fresh.id, "mongodb", name + ".ndjson")), { code: "ENOENT" });
      }
      await business.updateOne({ _id: "record" }, { $set: { value: "live-before-new-restore" } });
      await db.collection("unlisted_business").insertOne({ _id: "clear-me" });
      const beforeNew = await operationalState(db);
      await backup.restore(fresh.id, confirmationFor(fresh.id));
      assert.equal((await business.findOne({ _id: "record" })).value, "new-backup");
      assert.equal(await db.collection("unlisted_business").countDocuments(), 0);
      assert.deepEqual(await operationalState(db), beforeNew, "absent Task Center collections and indexes remain live");
      assert.equal((await db.collection("systemtasks").findOne({ _id: projectedId })).stale, true);
      assert.ok(await db.collection("taskcentersettings").findOne({ _id: TASK_CENTER_RESTORE_NOTICE_ID }));
      const restoredLiveCron = await db.collection("cronruns").findOne({ runId: liveCronId });
      assert.equal((await projector.apply("cron-run", cronAdapter.map(restoredLiveCron))).linkedLegacy, true);
      assert.equal((await db.collection("systemtasks").findOne({ _id: liveCronTaskId })).stale, true);
      assert.equal(await db.collection("taskevents").countDocuments({ taskId: liveCronTaskId }), liveCronEvents);
      assert.equal(
        await db.collection("systemtasks").countDocuments({ sourceNamespace: "cron-run", sourceId: liveCronId }),
        0
      );
      assert.equal(
        (await require("../../services/tasks/readModel").summary({ user: { role: "admin" } })).restoreReviewRequired,
        true
      );
      const restoredNative = await db.collection("corejobs").findOne({ _id: nativeId });
      const staleProjection = await projector.apply("core-job", coreJobAdapter.map(restoredNative), {
        correction: true
      });
      assert.equal(staleProjection.stale, true, "an older native version cannot clear the warning");
      assert.equal((await db.collection("systemtasks").findOne({ _id: projectedId })).stale, true);
      assert.equal((await db.collection("systemtasks").findOne({ _id: projectedId })).status, "success");
      const later = new Date(Date.now() + 10000);
      await db.collection("corejobs").updateOne({ _id: nativeId }, { $set: { updatedAt: later } });
      const newer = await db.collection("corejobs").findOne({ _id: nativeId });
      assert.equal((await projector.apply("core-job", coreJobAdapter.map(newer), { correction: true })).applied, true);
      const reconciled = await db.collection("systemtasks").findOne({ _id: projectedId });
      assert.equal(reconciled.stale, false);
      assert.equal(reconciled.status, "queued");
      assert.equal(
        (await require("../../services/tasks/readModel").summary({ user: { role: "admin" } })).restoreReviewRequired,
        true,
        "an individual reconciliation cannot clear the global historical warning"
      );

      const legacyId = "2098-04-05T00-00-00-000Z-123456";
      const directory = await legacyBundle(legacyId);
      assert.equal((await backup.inspect(legacyId)).restorable, true);
      const archive = await backup.archive(legacyId);
      const archiveBytes = await fs.readFile(archive.path);
      assert.ok(archiveBytes.length < transfer.CHUNK);
      upload = await transfer.create(
        { bytes: archiveBytes.length, sha256: crypto.createHash("sha256").update(archiveBytes).digest("hex") },
        "boundary-owner"
      );
      await transfer.append(upload.id, "boundary-owner", { offset: 0, data: archiveBytes.toString("base64") });
      await backup.remove(legacyId);
      assert.equal((await transfer.finish(upload.id, "boundary-owner")).id, legacyId);
      assert.equal((await backup.inspect(legacyId)).restorable, true, "a legacy bundle still imports");
      const oldStepFile = path.join(directory, "mongodb/tasksteps.ndjson");
      const oldStepBytes = await fs.readFile(oldStepFile);
      await fs.appendFile(oldStepFile, "{}\n");
      assert.equal((await backup.inspect(legacyId)).restorable, false);
      await assert.rejects(backup.restore(legacyId, confirmationFor(legacyId)), { code: "BACKUP_NOT_RESTORABLE" });
      await fs.writeFile(oldStepFile, oldStepBytes);
      assert.equal(
        (await verification.verify(legacyId)).success,
        true,
        "legacy entries are verified, not blindly ignored"
      );
      assert.ok(await control.verification(legacyId));
      await business.updateOne({ _id: "record" }, { $set: { value: "live-before-legacy-restore" } });
      const beforeLegacy = await operationalState(db);
      await backup.restore(legacyId, confirmationFor(legacyId));
      assert.equal((await business.findOne({ _id: "record" })).value, "legacy");
      assert.deepEqual(
        await operationalState(db),
        beforeLegacy,
        "archive Task Center docs/indexes never replace live state"
      );
      const oldNative = await db.collection("cronruns").findOne({ runId: "boundary-old-cron" });
      const oldTaskId = new ObjectId(oldNative.systemTaskId);
      const oldTaskBefore = await db.collection("systemtasks").findOne({ _id: oldTaskId });
      assert.equal((await projector.apply("cron-run", cronAdapter.map(oldNative))).linkedLegacy, true);
      assert.deepEqual(await db.collection("systemtasks").findOne({ _id: oldTaskId }), oldTaskBefore);
      assert.equal(
        await db.collection("systemtasks").countDocuments({ sourceNamespace: "cron-run", sourceId: oldNative.runId }),
        0
      );
      await assert.rejects(
        projector.apply("cron-run", cronAdapter.map({ ...oldNative, job: new ObjectId() })),
        error => error.code === "task_native_identity_conflict"
      );
      const duplicate = await registry.recordEvent(taskId, {
        type: "task.created",
        sourceNamespace: "fixture",
        sourceEventId: "live-event"
      });
      assert.equal(duplicate.duplicate, true);
      assert.equal(String(duplicate.event._id), String(eventId));
      const next = await registry.recordEvent(taskId, {
        type: "task.log",
        sourceNamespace: "fixture",
        sourceEventId: "next-event"
      });
      assert.equal(next.event.seq, 2);
      assert.equal((await db.collection("systemtasks").findOne({ _id: taskId })).lastSourceSeq, 2);
      await assert.rejects(
        db.collection("tasknotificationreceipts").insertOne({ dedupeKey: "live-receipt" }),
        error => error.code === 11000
      );

      // If the durable warning cannot be written, neither database nor runtime
      // files may be touched, including for a combined data/files selection.
      const [beforeNoticeFailure] = await db.listCollections({ name: "business" }).toArray();
      const ordinaryCollection = db.collection.bind(db);
      t.mock.method(db, "collection", (name, ...args) => {
        const collection = ordinaryCollection(name, ...args);
        if (name === "taskcentersettings")
          collection.updateOne = async () => {
            throw new Error("notice_write_failed");
          };
        return collection;
      });
      const ordinaryMkdtemp = fs.mkdtemp.bind(fs);
      let runtimeStarted = false;
      t.mock.method(fs, "mkdtemp", async (prefix, ...args) => {
        if (path.basename(prefix) === ".restore-") {
          runtimeStarted = true;
          throw new Error("runtime_started_before_notice");
        }
        return ordinaryMkdtemp(prefix, ...args);
      });
      try {
        for (const [id, options] of [
          [legacyId, {}],
          [fresh.id, { files: true }]
        ]) {
          await assert.rejects(
            backup.restore(id, confirmationFor(id), options),
            error => error.message === "notice_write_failed" && error.rollbackFailed !== true
          );
        }
        assert.equal(runtimeStarted, false);
      } finally {
        t.mock.restoreAll();
      }
      const [afterNoticeFailure] = await db.listCollections({ name: "business" }).toArray();
      assert.deepEqual(afterNoticeFailure.info.uuid, beforeNoticeFailure.info.uuid);
      assert.equal((await business.findOne({ _id: "record" })).value, "legacy");

      // Full restore may fail staging the runtime archive before any write.
      // Check the real Mongo collection UUID to detect a hidden rollback.
      t.mock.method(fs, "mkdtemp", async (prefix, ...args) => {
        if (path.basename(prefix) === ".restore-") throw new Error("runtime_stage_failed");
        return ordinaryMkdtemp(prefix, ...args);
      });
      try {
        await assert.rejects(
          backup.restore(fresh.id, confirmationFor(fresh.id), { files: true }),
          error => error.message === "runtime_stage_failed" && error.rollbackFailed !== true
        );
      } finally {
        t.mock.restoreAll();
      }
      const [afterRuntimeFailure] = await db.listCollections({ name: "business" }).toArray();
      assert.deepEqual(afterRuntimeFailure.info.uuid, beforeNoticeFailure.info.uuid);
      assert.equal((await business.findOne({ _id: "record" })).value, "legacy");

      // Fail after the target business collection has actually been dropped.
      // The same production restore implementation must restore the checkpoint
      // while leaving the task history, counters, receipt and indexes untouched.
      await business.updateOne({ _id: "record" }, { $set: { value: "before-injected-failure" } });
      const beforeRollback = await operationalState(db);
      const original = db.collection.bind(db);
      let injected = false;
      t.mock.method(db, "collection", (name, ...args) => {
        const collection = original(name, ...args);
        if (name === "business") {
          const insertMany = collection.insertMany.bind(collection);
          collection.insertMany = (...values) => {
            if (!injected) {
              injected = true;
              throw new Error("injected_business_insert_failure");
            }
            return insertMany(...values);
          };
        }
        return collection;
      });
      try {
        await assert.rejects(
          backup.restore(legacyId, confirmationFor(legacyId)),
          error => error.message === "injected_business_insert_failure" && error.rollbackFailed !== true
        );
      } finally {
        t.mock.restoreAll();
      }
      assert.equal(injected, true);
      assert.equal((await business.findOne({ _id: "record" })).value, "before-injected-failure");
      assert.equal(
        (await business.indexes()).some(index => index.name === "archive_index"),
        true
      );
      assert.deepEqual(
        await operationalState(db),
        beforeRollback,
        "rollback preserves the complete live task boundary"
      );

      // Fresh-host semantics are intentionally different from a historical
      // bundle import: no orphaned task events/settings may be reintroduced.
      await db.dropDatabase();
      await mongoose.disconnect();
      await mongoose.connect(uri, { dbName: "app_ci_task_boundary_fresh", autoIndex: false, autoCreate: false });
      await mongoose.connection.dropDatabase();
      await backup.restore(legacyId, confirmationFor(legacyId));
      assert.equal((await mongoose.connection.db.collection("business").findOne({ _id: "record" })).value, "legacy");
      const freshDb = mongoose.connection.db;
      for (const name of PRESERVED_COLLECTIONS) {
        const expected = name === "taskcentersettings" ? 1 : 0;
        assert.equal(await freshDb.collection(name).countDocuments(), expected, name);
      }
      assert.ok(await freshDb.collection("taskcentersettings").findOne({ _id: TASK_CENTER_RESTORE_NOTICE_ID }));
      assert.equal(await freshDb.collection("taskcentersettings").findOne({ _id: "default" }), null);
      assert.equal((await freshDb.collection("coremigrations").findOne({ migrationId })).checksum, checksum);

      // Start a separate process with the application's normal Mongoose index
      // defaults. A restored migration record must not leave the intentionally
      // empty Task Center without its uniqueness indexes or make CronRun's
      // missing historical task ID halt the reconciliation loop.
      const startup = `
        const m = require("mongoose");
        const tasks = require("./services/tasks");
        (async () => {
          try {
            await m.connect(process.env.UI3_BACKUP_MONGO_URI, { dbName: process.env.BOUNDARY_DB });
            await tasks.init({ runOnStart: true, intervalMs: 60000 });
            const status = await tasks.reconcile.status();
            const cron = status.adapters.find(item => item.id === "cron-run");
            if (cron?.checkpoint?.availability !== "available") throw Error("cron_reconcile_unavailable");
            process.stdout.write("FRESH_TASK_RECONCILE_OK\\n");
          } finally {
            await tasks.stop();
            await require("./services/realtimeCluster").stop().catch(() => {});
            await require("./services/cache").stop().catch(() => {});
            await m.disconnect();
          }
        })().catch(error => { console.error(error); process.exitCode = 1; });`;
      const child = await execFileAsync(process.execPath, ["--require", "./test/helpers/env.js", "-e", startup], {
        cwd: path.resolve(__dirname, "../.."),
        env: { ...process.env, BOUNDARY_DB: "app_ci_task_boundary_fresh" },
        timeout: 90000,
        maxBuffer: 1024 * 1024
      });
      assert.match(child.stdout, /FRESH_TASK_RECONCILE_OK/);
      const nativeCron = await freshDb.collection("cronruns").findOne({ runId: "boundary-old-cron" });
      const projectedCron = await freshDb.collection("systemtasks").findOne({
        sourceNamespace: "cron-run",
        sourceId: nativeCron.runId
      });
      assert.ok(projectedCron);
      assert.notEqual(String(projectedCron._id), nativeCron.systemTaskId);
      assert.equal(projectedCron.metadata.nativeTaskHistoryMissing, true);
      assert.equal(await freshDb.collection("systemtasks").countDocuments({ sourceId: nativeCron.runId }), 1);
      assert.equal((await projector.apply("cron-run", cronAdapter.map(nativeCron), { correction: true })).stale, true);
      assert.equal(await freshDb.collection("taskcentersettings").findOne({ _id: "default" }), null);
      for (const [name, indexName] of [
        ["systemtasks", "sourceNamespace_1_sourceId_1"],
        ["taskevents", "taskId_1_seq_1"],
        ["taskevents", "sourceNamespace_1_sourceEventId_1"],
        ["tasksteps", "taskId_1_stepKey_1_attempt_1"],
        ["tasknotificationreceipts", "dedupeKey_1"]
      ]) {
        const index = (await freshDb.collection(name).indexes()).find(item => item.name === indexName);
        assert.equal(index?.unique, true, `${name}/${indexName}`);
      }
      assert.equal(
        (await require("../../services/tasks/readModel").summary({ user: { role: "admin" } })).restoreReviewRequired,
        true
      );

      // Exercise the actual inner fresh-host CLI in a separate disposable
      // application tree and database. Its runtime-file restore must not touch
      // this checkout, and it never activates an image or contacts a provider.
      const project = path.resolve(__dirname, "../..");
      const portableApp = path.join(root, "portable-app");
      await fs.cp(project, portableApp, {
        recursive: true,
        filter: file => {
          const rel = path.relative(project, file);
          return ![".git", "node_modules", "backups"].some(name => rel === name || rel.startsWith(name + path.sep));
        }
      });
      await fs.symlink(path.join(project, "node_modules"), path.join(portableApp, "node_modules"), "dir");
      const portableRoot = path.join(root, "portable-backups");
      await fs.mkdir(portableRoot);
      const portableDbName = "app_ci_task_boundary_portable";
      const portableDb = mongoose.connection.getClient().db(portableDbName);
      await portableDb.dropDatabase();
      const releaseSha = String(process.env.RELEASE_SHA || "");
      assert.match(releaseSha, /^[a-f0-9]{40}$/);
      const portableEnv = {
        ...process.env,
        BACKUP_ROOT: portableRoot,
        MONGO_URI: "mongodb://127.0.0.1:37109/" + portableDbName,
        BOUNDARY_DB: portableDbName
      };
      const portableArgs = [
        "scripts/portable-recovery.cjs",
        "--archive",
        freshArchive.path,
        "--sha256",
        freshArchiveSha,
        "--source-sha",
        releaseSha,
        "--confirm",
        "FRESH_DATABASE_" + portableDbName
      ];
      const runPortable = () =>
        execFileAsync(process.execPath, portableArgs, {
          cwd: portableApp,
          env: portableEnv,
          timeout: 180000,
          maxBuffer: 1024 * 1024
        });
      const encryptedFixture = path.join(root, "isolated-r2.qit.enc");
      await require("../../services/backupOffsite").encrypt(freshArchive.path, encryptedFixture);
      const recoveryDigest = await backup.checksumFile(path.join(root, fresh.id, "recovery.json"));
      const incidentAt = new Date().toISOString();
      const r2 = await execFileAsync(
        process.execPath,
        [
          "--require",
          "./test/helpers/r2-fresh-recovery-fixture.cjs",
          "scripts/r2-fresh-recovery.cjs",
          "--backup-id",
          fresh.id,
          "--recovery-digest",
          recoveryDigest,
          "--source-sha",
          releaseSha,
          "--incident-at",
          incidentAt,
          "--confirm",
          "FRESH_DATABASE_" + portableDbName
        ],
        {
          cwd: portableApp,
          env: {
            ...portableEnv,
            NODE_ENV: "test",
            R2_ENCRYPTED_FIXTURE: encryptedFixture,
            R2_FIXTURE_BACKUP_ID: fresh.id,
            BACKUP_S3_ENDPOINT: "https://" + "a".repeat(32) + ".r2.cloudflarestorage.com",
            BACKUP_S3_ACCESS_KEY: "fixture-access",
            BACKUP_S3_SECRET_KEY: "fixture-key",
            BACKUP_S3_BUCKET: "fixture-recovery",
            BACKUP_S3_PREFIX: "fixture/"
          },
          timeout: 180000,
          maxBuffer: 1024 * 1024
        }
      );
      const r2Line = r2.stdout.split("\n").find(line => line.startsWith("R2_FRESH_RECOVERY "));
      assert.ok(r2Line, r2.stderr);
      const receipt = JSON.parse(r2Line.slice("R2_FRESH_RECOVERY ".length));
      assert.equal(receipt.scope, "r2-fresh-database-and-files");
      assert.equal(receipt.backupId, fresh.id);
      assert.equal(receipt.recoveryDigest, recoveryDigest);
      assert.equal(receipt.backupSha256, freshArchiveSha);
      assert.equal(receipt.activationAuthorized, false);
      assert.equal(receipt.fullServiceRtoMs, null);
      assert.ok(receipt.rpoMs >= 0);
      assert.ok(receipt.dataFilesRtoMs >= 0);
      const portable = await runPortable();
      const resultLine = portable.stdout.split("\n").find(line => line.startsWith("PORTABLE_RECOVERY_RESULT "));
      assert.ok(resultLine, portable.stderr);
      const portableResult = JSON.parse(resultLine.slice("PORTABLE_RECOVERY_RESULT ".length));
      assert.equal(portableResult.activationAuthorized, false);
      assert.equal(portableResult.databaseRestorePolicy, "preserve-live-task-center-v1");
      const retry = await runPortable();
      const retryLine = retry.stdout.split("\n").find(line => line.startsWith("PORTABLE_RECOVERY_RESULT "));
      const retryResult = JSON.parse(retryLine.slice("PORTABLE_RECOVERY_RESULT ".length));
      assert.equal(
        retryResult.checkpointId,
        portableResult.checkpointId,
        "an applied portable restore is not replayed"
      );
      const journalFile = path.join(portableRoot, ".control", "portable", freshArchiveSha + ".json");
      const journalBytes = await fs.readFile(journalFile);
      const { signature, ...journal } = JSON.parse(journalBytes);
      assert.ok(signature);
      const saveOldJournal = async phase => {
        const { databaseRestorePolicy, ...legacy } = { ...journal, phase };
        await fs.writeFile(journalFile, JSON.stringify({ ...legacy, signature: control.mac(JSON.stringify(legacy)) }));
      };
      await saveOldJournal("applied");
      const oldApplied = await runPortable();
      const oldLine = oldApplied.stdout.split("\n").find(line => line.startsWith("PORTABLE_RECOVERY_RESULT "));
      const oldResult = JSON.parse(oldLine.slice("PORTABLE_RECOVERY_RESULT ".length));
      assert.equal(oldResult.databaseRestorePolicy, null, "an old applied journal cannot claim the new policy");
      for (const phase of ["imported", "verified", "checkpointed"]) {
        await saveOldJournal(phase);
        await assert.rejects(runPortable(), error => error.stderr.includes("portable_restore_policy_changed"));
      }
      await saveOldJournal("applying");
      await assert.rejects(runPortable(), error =>
        error.stderr.includes("restore_outcome_requires_review_checkpoint_")
      );
      assert.match(journal.backupDigest, /^[a-f0-9]{64}$/);
      const checkpointed = { ...journal, phase: "checkpointed" };
      await fs.writeFile(
        journalFile,
        JSON.stringify({ ...checkpointed, signature: control.mac(JSON.stringify(checkpointed)) })
      );
      const portableData = path.join(portableRoot, portableResult.backupId, "mongodb", "business.ndjson");
      const portableDataBytes = await fs.readFile(portableData);
      await fs.appendFile(portableData, "\n");
      await assert.rejects(runPortable(), error => error.stderr.includes("portable_backup_changed"));
      assert.equal((await portableDb.collection("business").findOne({ _id: "record" })).value, "new-backup");
      await fs.writeFile(portableData, portableDataBytes);
      await fs.writeFile(journalFile, journalBytes);
      assert.equal((await portableDb.collection("business").findOne({ _id: "record" })).value, "new-backup");
      assert.equal(await portableDb.collection("systemtasks").countDocuments(), 0);
      assert.equal(await portableDb.collection("taskcentersettings").findOne({ _id: "default" }), null);
      assert.ok(await portableDb.collection("taskcentersettings").findOne({ _id: TASK_CENTER_RESTORE_NOTICE_ID }));
      const portableStartup = await execFileAsync(
        process.execPath,
        ["--require", "./test/helpers/env.js", "-e", startup],
        { cwd: portableApp, env: portableEnv, timeout: 90000, maxBuffer: 1024 * 1024 }
      );
      assert.match(portableStartup.stdout, /FRESH_TASK_RECONCILE_OK/);
      const portableCron = await portableDb.collection("cronruns").findOne({ runId: "fresh-snapshot-cron" });
      const portableTask = await portableDb.collection("systemtasks").findOne({
        sourceNamespace: "cron-run",
        sourceId: portableCron.runId
      });
      assert.ok(portableTask);
      assert.notEqual(String(portableTask._id), portableCron.systemTaskId);
      assert.equal(portableTask.metadata.nativeTaskHistoryMissing, true);
      await portableDb.dropDatabase();
    } finally {
      t.mock.restoreAll();
      if (upload) await transfer.remove(upload.id, "boundary-owner").catch(() => {});
      await mongoose.connection
        .getClient()
        .db("app_ci_task_boundary_portable")
        .dropDatabase()
        .catch(() => {});
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);

test(
  "reconciliation registers before the backup gate, and restores drain existing scans",
  { skip: !process.env.UI3_BACKUP_MONGO_URI && "requires disposable MongoDB", timeout: 30000 },
  async t => {
    const uri = process.env.UI3_BACKUP_MONGO_URI;
    assert.equal(uri, "mongodb://127.0.0.1:37109/app_ci");
    await mongoose.connect(uri, { dbName: "app_ci_task_restore_fence" });
    const reconcile = require("../../services/tasks/reconcile");
    const background = require("../../services/backgroundWrites");
    const operationLock = require("../../services/operationLock");
    let releaseScan;
    let first;
    try {
      await mongoose.connection.dropDatabase();
      await reconcile.init({ runOnStart: false });
      let signalStarted;
      const started = new Promise(resolve => (signalStarted = resolve));
      const proceed = new Promise(resolve => (releaseScan = resolve));
      let scans = 0;
      const adapter = {
        id: "fence-fixture",
        map: item => item,
        scan: async () => {
          scans++;
          signalStarted();
          await proceed;
          return { items: [], done: true, available: true };
        }
      };
      first = reconcile.reconcileAdapter(adapter);
      await started;
      assert.ok(await mongoose.connection.db.collection("operationlocks").findOne({ kind: "background-writer" }));
      await operationLock.run("restore", async lease => {
        // A concurrent restore cannot cross its drain while the first scan is
        // running. New scans do not read native data or update checkpoints.
        await assert.rejects(
          background.drain({ timeoutMs: 150, assertLease: lease.assert }),
          error => error.i18nKey === "admin.backup_busy"
        );
        const skipped = await reconcile.reconcileAdapter({ ...adapter, id: "blocked-fixture" });
        assert.deepEqual(skipped, { skipped: true, reason: "backup_in_progress" });
        assert.equal(scans, 1);
        assert.equal(
          await mongoose.connection.db.collection("taskreconcilecheckpoints").findOne({ _id: "blocked-fixture" }),
          null
        );
        releaseScan();
        assert.equal((await first).available, true);
        await background.drain({ timeoutMs: 2000, assertLease: lease.assert });
        assert.equal(
          await mongoose.connection.db.collection("operationlocks").countDocuments({ kind: "background-writer" }),
          0
        );
      });

      // One corrupt observation is isolated while valid rows pass and the
      // checkpoint records the degraded scan independently of cursor progress.
      const now = new Date();
      const poisoned = await reconcile.reconcileAdapter({
        id: "poison-fixture",
        map: value => value,
        scan: async ({ mode }) => ({
          available: true,
          done: true,
          items:
            mode === "active"
              ? [
                  { kind: "invalid", sourceId: "bad" },
                  { kind: "core.job", sourceId: "good", status: "running", occurredAt: now }
                ]
              : []
        })
      });
      assert.equal(poisoned.applied, 1);
      assert.equal(poisoned.reason, "task_observation_kind_unregistered");
      const poisonedCheckpoint = await mongoose.connection.db
        .collection("taskreconcilecheckpoints")
        .findOne({ _id: "poison-fixture" });
      assert.equal(poisonedCheckpoint.availability, "degraded");
      assert.equal(poisonedCheckpoint.recordsRejected, 1);
      assert.equal(poisonedCheckpoint.activeCursor, "");
      assert.equal(poisonedCheckpoint.lastSuccessAt, null);
      assert.ok(
        await mongoose.connection.db.collection("systemtasks").findOne({
          sourceNamespace: "poison-fixture",
          sourceId: "good"
        })
      );

      // The coordinator journal projects a single recoverable task and its
      // phases even when the optional application file journal is disabled.
      const hostAdapter = require("../../services/tasks/adapters/backupHost");
      const hostId = "d".repeat(32);
      const hostFile = path.join(control.root(), "jobs", hostId + ".json");
      const createdAt = new Date(Date.now() - 10000).toISOString();
      const job = {
        id: hostId,
        backupId: "2026-11-25T12-34-56.000Z",
        scope: "full",
        status: "queued",
        createdAt,
        updatedAt: createdAt,
        timeline: [{ seq: 1, phase: "queued", at: createdAt }]
      };
      await control.atomic(hostFile, job);
      const queued = await reconcile.reconcileAdapter(hostAdapter);
      assert.equal(queued.applied, 1);
      const query = { sourceNamespace: "backup-host", sourceId: hostId };
      const db = mongoose.connection.db;
      const hostTask = await db.collection("systemtasks").findOne(query);
      assert.equal(hostTask.status, "queued");
      const finishedAt = new Date().toISOString();
      await control.atomic(hostFile, {
        ...job,
        status: "rolled_back",
        updatedAt: finishedAt,
        timeline: [
          ...job.timeline,
          { seq: 2, phase: "preflight", at: createdAt },
          { seq: 3, phase: "rollback", at: finishedAt },
          { seq: 4, phase: "rollback_complete", at: finishedAt }
        ]
      });
      await reconcile.reconcileAdapter(hostAdapter);
      await reconcile.reconcileAdapter(hostAdapter);
      assert.equal(await db.collection("systemtasks").countDocuments(query), 1);
      const finishedTask = await db.collection("systemtasks").findOne(query);
      assert.equal(String(hostTask._id), String(finishedTask._id));
      assert.equal(finishedTask.status, "rolled_back");
      const phases = await db
        .collection("taskevents")
        .find({ taskId: hostTask._id, type: "task.recovery_phase" })
        .sort({ seq: 1 })
        .toArray();
      assert.deepEqual(
        phases.map(phase => phase.stage),
        ["queued", "preflight", "rollback", "rollback_complete"]
      );
      await fs.rm(hostFile);

      // Inject loss of the real writer guard while an adapter scan is in
      // flight. The registration must continue to block drain until that scan
      // unwinds, and no projection or checkpoint may be written afterward.
      const asyncLease = require("../../services/asyncLease");
      const monitor = asyncLease.monitor;
      let writerGuard;
      t.mock.method(asyncLease, "monitor", (...args) => {
        writerGuard = monitor(...args);
        return writerGuard;
      });
      const project = t.mock.method(projector, "apply", async () => {
        throw new Error("lost_writer_must_not_project");
      });
      let reportStarted;
      const lostStarted = new Promise(resolve => (reportStarted = resolve));
      const lostProceed = new Promise(resolve => (releaseScan = resolve));
      first = reconcile.reconcileAdapter({
        id: "lost-fixture",
        map: item => item,
        scan: async () => {
          reportStarted();
          await lostProceed;
          return { items: [{}], done: true, available: true };
        }
      });
      await lostStarted;
      assert.ok(writerGuard);
      await operationLock.run("restore", async lease => {
        writerGuard.abort("async_lease_lost");
        await assert.rejects(
          background.drain({ timeoutMs: 150, assertLease: lease.assert }),
          error => error.i18nKey === "admin.backup_busy"
        );
        releaseScan();
        const lost = await first;
        assert.equal(lost.available, false);
        assert.equal(lost.reason, "async_lease_lost");
        assert.equal(project.mock.callCount(), 0);
        assert.equal(
          await mongoose.connection.db.collection("taskreconcilecheckpoints").findOne({ _id: "lost-fixture" }),
          null
        );
        await background.drain({ timeoutMs: 2000, assertLease: lease.assert });
      });

      // An expired registration is not proof that an uncancellable writer is
      // dead. A crash can leave one behind: drain must fail closed rather than
      // silently delete it or treat its lease timestamp as a completed write.
      const locks = mongoose.connection.db.collection("operationlocks");
      await locks.insertOne({
        _id: "background-writer:orphan-fixture",
        kind: "background-writer",
        status: "running",
        leaseUntil: new Date(0)
      });
      try {
        await operationLock.run("restore", async lease => {
          await assert.rejects(
            background.drain({ timeoutMs: 150, assertLease: lease.assert }),
            error => error.i18nKey === "admin.backup_busy"
          );
          assert.ok(await locks.findOne({ _id: "background-writer:orphan-fixture" }));
        });
      } finally {
        // This is a synthetic, never-running fixture; no live writer exists.
        await locks.deleteOne({ _id: "background-writer:orphan-fixture" });
      }
    } finally {
      releaseScan?.();
      await first?.catch(() => {});
      await reconcile.stop();
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);
