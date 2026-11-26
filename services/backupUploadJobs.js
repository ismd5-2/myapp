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
    item.import = { state: "queued", queuedAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    item.lastActivityAt = item.import.updatedAt;
  });
  if (!stopped) void tick();
  return transfer.status(id, actor);
}
async function processOne({ id, actor }, lease) {
  let stage = null;
  await transfer.journal(id, actor, async item => {
    const old = item.import.stage;
    if (old && /^\.import-[a-zA-Z0-9]{6}$/.test(old))
      await fs.rm(path.join(backup.BACKUP_ROOT, old), { recursive: true, force: true });
    item.import.state = "running";
    item.import.updatedAt = new Date().toISOString();
    item.lastActivityAt = item.import.updatedAt;
    delete item.import.errorKey;
    delete item.import.stage;
  });
  changed();
  const assert = () => {
    lease.assert();
    if (stopped) throw new Error("upload_worker_stopping");
  };
  try {
    const result = await require("./systemTasks").run(
      { kind: "backup_import", title: "Validate uploaded backup", actor },
      () =>
        transfer.finish(id, actor, {
          assert,
          onStage: async directory => {
            stage = path.basename(directory);
            await transfer.journal(id, actor, async item => {
              item.import.stage = stage;
            });
          }
        })
    );
    assert();
    await transfer.journal(id, actor, async item => {
      item.import = { ...item.import, stage: null, state: "imported", result, updatedAt: new Date().toISOString() };
      item.lastActivityAt = item.import.updatedAt;
    });
    await transfer
      .releasePayload(id, actor)
      .catch(error => logger.warn("backup.upload_payload_cleanup_failed", { uploadId: id, error }));
  } catch (error) {
    // A restart resumes this durable request. Other failures remain visible for an explicit retry.
    if (!stopped && error.i18nKey === "admin.backup_busy") {
      await transfer.journal(id, actor, async item => {
        item.import.state = "queued";
        item.import.updatedAt = new Date().toISOString();
      });
    } else if (!stopped) {
      logger.warn("backup.upload_import_failed", { uploadId: id, error });
      await transfer.journal(id, actor, async item => {
        item.import = {
          ...item.import,
          stage: null,
          state: "failed",
          errorKey: ["admin.backup_capacity", "admin.backup_source_archive_unsupported"].includes(error.i18nKey)
            ? error.i18nKey
            : "admin.backup_invalid_upload",
          updatedAt: new Date().toISOString()
        };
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
