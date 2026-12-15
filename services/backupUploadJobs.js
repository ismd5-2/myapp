"use strict";
const fs = require("node:fs/promises"),
  path = require("node:path");
const transfer = require("./backupTransfer"),
  backup = require("./backup"),
  lock = require("./operationLock"),
  AppError = require("./appError"),
  logger = require("./logger");
let timer = null,
  pending = null,
  stopped = true;
const changed = () => require("./realtime").emitLocalPermission("backups.upload", "backup:changed", {});
async function enqueue(id, actor) {
  await transfer.journal(id, actor, async (item, directory) => {
    if (["queued", "running", "imported"].includes(item.import?.state)) return;
    if ((await fs.stat(path.join(directory, "payload"))).size !== item.bytes)
      throw new AppError(409, "admin.backup_upload_offset");
    // Preserve a previously reported publication across an explicit retry.
    // A subsequent validation error must not make the known backup disappear.
    const unconfirmed = item.import?.result?.publicationUnconfirmed ? item.import.result : null;
    item.import = {
      state: "queued",
      queuedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      ...(unconfirmed ? { result: unconfirmed, errorKey: "admin.backup_publish_unconfirmed" } : {})
    };
    item.lastActivityAt = item.import.updatedAt;
  });
  if (!stopped) void tick();
  return transfer.status(id, actor);
}
async function processOne({ id, actor }, lease) {
  let stage = null,
    result = null;
  const assert = () => {
    lease.assert();
    if (stopped) throw new Error("upload_worker_stopping");
  };
  assert();
  await transfer.journal(id, actor, async item => {
    assert();
    const old = item.import.stage;
    if (old && /^\.import-[a-zA-Z0-9]{6}$/.test(old))
      await fs.rm(path.join(backup.BACKUP_ROOT, old), { recursive: true, force: true });
    assert();
    item.import.state = "running";
    item.import.updatedAt = new Date().toISOString();
    item.lastActivityAt = item.import.updatedAt;
    if (!item.import.result?.publicationUnconfirmed) delete item.import.errorKey;
    delete item.import.stage;
  });
  assert();
  changed();
  try {
    await require("./systemTasks").run(
      { kind: "backup_import", title: "Validate uploaded backup", actor },
      async task => {
        await task.update({ stage: "backup_verifying" });
        // Record the result before systemTasks.run() records task success.
        // That journal update can itself fail after finish() published a point.
        result = await transfer.finish(id, actor, {
          assert,
          onStage: async directory => {
            assert();
            await task.update({ stage: "backup_unpacking" });
            stage = path.basename(directory);
            await transfer.journal(id, actor, async item => {
              assert();
              item.import.stage = stage;
            });
            assert();
          }
        });
        return result;
      }
    );
    assert();
    await transfer.journal(id, actor, async item => {
      assert();
      delete item.import.errorKey;
      item.import = { ...item.import, stage: null, state: "imported", result, updatedAt: new Date().toISOString() };
      item.lastActivityAt = item.import.updatedAt;
    });
    // This cleanup takes the per-upload lock and removes only the payload of
    // an already-imported session, so it remains safe after a worker lease loss.
    await transfer
      .releasePayload(id, actor)
      .catch(error => logger.warn("backup.upload_payload_cleanup_failed", { uploadId: id, error }));
  } catch (error) {
    // A restart resumes the durable request. Source imports deduplicate a
    // published point by upload ID and checksum before retrying a lost lease.
    const busy = error.i18nKey === "admin.backup_busy" || error.cause?.i18nKey === "admin.backup_busy";
    const publishedId = error.publishedBackupId || result?.id || null;
    if (!stopped) {
      // A stale worker must not overwrite a replacement worker's journal. If
      // this lease was lost, leave the durable running job for reconciliation.
      assert();
      if (!busy) logger.warn("backup.upload_import_failed", { uploadId: id, error });
      await transfer.journal(id, actor, async item => {
        assert();
        const unconfirmed = publishedId
          ? { id: publishedId, requiresVerification: true, publicationUnconfirmed: true }
          : item.import.result?.publicationUnconfirmed
            ? item.import.result
            : null;
        item.import = {
          ...item.import,
          ...(busy ? {} : { stage: null }),
          state: busy ? "queued" : "failed",
          ...(unconfirmed ? { result: unconfirmed } : {}),
          ...(unconfirmed
            ? { errorKey: "admin.backup_publish_unconfirmed" }
            : busy
              ? {}
              : {
                  errorKey: ["admin.backup_capacity", "admin.backup_source_archive_unsupported"].includes(error.i18nKey)
                    ? error.i18nKey
                    : "admin.backup_invalid_upload"
                }),
          updatedAt: new Date().toISOString()
        };
        item.lastActivityAt = item.import.updatedAt;
      });
    }
  } finally {
    changed();
  }
}
function tick() {
  if (stopped || pending) return pending;
  pending = lock
    .run(
      "upload-jobs",
      async lease => {
        if (await require("./recoveryDispatch").held()) return;
        for (const item of await transfer.pendingImports()) {
          if (stopped) break;
          lease.assert();
          await processOne(item, lease);
        }
      },
      { key: "backup-upload-jobs" }
    )
    .catch(error => {
      if (error.statusCode !== 409) logger.warn("backup.upload_worker_failed", { error });
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}
function start() {
  if (timer) return;
  stopped = false;
  timer = setInterval(tick, 10000);
  timer.unref();
  void tick();
}
async function stop() {
  stopped = true;
  clearInterval(timer);
  timer = null;
  await pending;
}
module.exports = { enqueue, start, stop, tick };
