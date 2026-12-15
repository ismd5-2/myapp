"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const sync = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const root = sync.mkdtempSync(path.join(os.tmpdir(), "backup-upload-jobs-"));
process.env.BACKUP_ROOT = root;
const transfer = require("../../services/backupTransfer");
const control = require("../../services/backupControl");
const lock = require("../../services/operationLock");
const jobs = require("../../services/backupUploadJobs");
const tasks = require("../../services/systemTasks");
const realtime = require("../../services/realtime");
const AppError = require("../../services/appError");
const backupId = "2026-01-01T00-00-00-000Z-123456";
const uploadId = "a".repeat(32);
const actor = "owner";

test.afterEach(async () => {
  await jobs.stop();
  for (const name of await fs.readdir(root)) await fs.rm(path.join(root, name), { recursive: true, force: true });
});
test.after(() => fs.rm(root, { recursive: true, force: true }));

async function upload(importState = { state: "queued" }) {
  const directory = path.join(control.root(), "uploads", uploadId);
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(directory, "payload"), "fixture");
  const now = new Date().toISOString();
  await control.atomic(path.join(directory, "upload.json"), {
    id: uploadId,
    actor,
    bytes: 7,
    sha256: "a".repeat(64),
    scheme: "sha256",
    kind: "source",
    createdAt: now,
    lastActivityAt: now,
    import: importState
  });
  return directory;
}

function mocks(t, jobAssert = () => {}, held = false) {
  t.mock.method(require("../../services/recoveryDispatch"), "held", async () => held);
  t.mock.method(lock, "run", async (_kind, work, options) =>
    work({ assert: options?.key === "backup-upload-jobs" ? jobAssert : () => {} })
  );
  t.mock.method(realtime, "emitLocalPermission", () => {});
}

test("restore hold prevents claiming or publishing an upload", async t => {
  await upload();
  mocks(t, undefined, true);
  const finish = t.mock.method(transfer, "finish", async () => {
    throw Error("must not publish");
  });
  jobs.start();
  await jobs.tick();
  assert.equal((await transfer.status(uploadId, actor)).import.state, "queued");
  assert.equal(finish.mock.callCount(), 0);
});

test("a task-success journal failure reports the published backup and an explicit retry preserves its ID", async t => {
  const directory = await upload();
  mocks(t);
  let finished = 0,
    taskRuns = 0;
  t.mock.method(transfer, "finish", async (_id, _actor, options) => {
    options.assert();
    finished++;
    return { id: backupId, duplicate: finished > 1, requiresVerification: true, sourceUpload: true };
  });
  t.mock.method(tasks, "run", async (_info, work) => {
    const result = await work({ update: async () => {} });
    if (++taskRuns === 1) throw new Error("synthetic_task_success_failure");
    return result;
  });

  jobs.start();
  await jobs.tick();
  let state = (await transfer.status(uploadId, actor)).import;
  assert.equal(state.state, "failed");
  assert.equal(state.errorKey, "admin.backup_publish_unconfirmed");
  assert.deepEqual(state.result, { id: backupId, requiresVerification: true, publicationUnconfirmed: true });
  assert.equal((await fs.stat(path.join(directory, "payload"))).size, 7);

  await jobs.stop();
  state = (await jobs.enqueue(uploadId, actor)).import;
  assert.equal(state.state, "queued");
  assert.equal(state.result.id, backupId);
  assert.equal(state.errorKey, "admin.backup_publish_unconfirmed");
  jobs.start();
  await jobs.tick();
  state = (await transfer.status(uploadId, actor)).import;
  assert.equal(state.state, "imported");
  assert.equal(state.result.id, backupId);
  assert.equal(state.result.duplicate, true);
  assert.equal(state.errorKey, null);
  assert.equal(finished, 2);
  await assert.rejects(fs.stat(path.join(directory, "payload")), { code: "ENOENT" });
});

test("a stale worker cannot overwrite the durable job after publishing; a later worker reconciles it", async t => {
  const directory = await upload();
  let lost = false,
    finished = 0;
  mocks(t, () => {
    if (lost) throw new AppError(409, "admin.backup_busy");
  });
  t.mock.method(tasks, "run", async (_info, work) => work({ update: async () => {} }));
  t.mock.method(transfer, "finish", async () => {
    finished++;
    if (finished === 1) lost = true;
    return { id: backupId, duplicate: finished > 1, requiresVerification: true, sourceUpload: true };
  });
  jobs.start();
  await jobs.tick();
  let state = (await transfer.status(uploadId, actor)).import;
  assert.equal(state.state, "running");
  assert.equal(state.result, null, "a fenced-out worker must not write even its known ID");
  assert.equal((await fs.stat(path.join(directory, "payload"))).size, 7);

  lost = false;
  await jobs.tick();
  state = (await transfer.status(uploadId, actor)).import;
  assert.equal(state.state, "imported");
  assert.equal(state.result.id, backupId);
  assert.equal(state.result.duplicate, true);
  assert.equal(finished, 2);
});

test("a failed retry keeps a previously reported unconfirmed backup ID", async t => {
  await upload({
    state: "failed",
    errorKey: "admin.backup_publish_unconfirmed",
    result: { id: backupId, requiresVerification: true, publicationUnconfirmed: true }
  });
  mocks(t);
  t.mock.method(tasks, "run", async (_info, work) => work({ update: async () => {} }));
  t.mock.method(transfer, "finish", async () => {
    throw new Error("synthetic_validation_failure");
  });
  await jobs.enqueue(uploadId, actor);
  jobs.start();
  await jobs.tick();
  const state = (await transfer.status(uploadId, actor)).import;
  assert.equal(state.state, "failed");
  assert.equal(state.errorKey, "admin.backup_publish_unconfirmed");
  assert.equal(state.result.id, backupId);
});

test("a journal failure after import publication retains the backup ID", async t => {
  await upload();
  mocks(t);
  const journal = transfer.journal.bind(transfer);
  let injected = false;
  t.mock.method(transfer, "journal", (id, owner, work) =>
    journal(id, owner, async (item, directory) => {
      const result = await work(item, directory);
      if (!injected && item.import.state === "imported") {
        injected = true;
        throw new Error("synthetic_import_journal_failure");
      }
      return result;
    })
  );
  t.mock.method(tasks, "run", async (_info, work) => work({ update: async () => {} }));
  t.mock.method(transfer, "finish", async () => ({ id: backupId, requiresVerification: true }));
  jobs.start();
  await jobs.tick();
  const state = (await transfer.status(uploadId, actor)).import;
  assert.equal(injected, true);
  assert.equal(state.state, "failed");
  assert.equal(state.errorKey, "admin.backup_publish_unconfirmed");
  assert.equal(state.result.id, backupId);
});

test("a busy capture lease requeues the known published ID until reconciliation", async t => {
  await upload();
  mocks(t);
  t.mock.method(tasks, "run", async (_info, work) => work({ update: async () => {} }));
  let attempts = 0;
  t.mock.method(transfer, "finish", async () => {
    if (++attempts === 1) {
      const error = new AppError(
        409,
        "admin.backup_publish_unconfirmed",
        { id: backupId },
        {
          cause: new AppError(409, "admin.backup_busy")
        }
      );
      error.publishedBackupId = backupId;
      throw error;
    }
    return { id: backupId, duplicate: true, requiresVerification: true };
  });
  jobs.start();
  await jobs.tick();
  let state = (await transfer.status(uploadId, actor)).import;
  assert.equal(state.state, "queued");
  assert.equal(state.errorKey, "admin.backup_publish_unconfirmed");
  assert.equal(state.result.id, backupId);
  await jobs.tick();
  state = (await transfer.status(uploadId, actor)).import;
  assert.equal(state.state, "imported");
  assert.equal(state.result.id, backupId);
  assert.equal(state.result.duplicate, true);
  assert.equal(state.errorKey, null);
});
