"use strict";

// Child of the disposable source-import restart test; never use a production DB.
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const root = path.resolve(process.argv[2] || "");
const parent = path.dirname(root);
const uploadId = process.argv[3],
  actor = process.argv[4],
  mode = process.argv[5];
if (
  process.env.NODE_ENV !== "test" ||
  process.env.MONGO_URI !== "mongodb://127.0.0.1:37109/app_ci" ||
  process.env.UI3_BACKUP_MONGO_URI !== process.env.MONGO_URI ||
  path.dirname(parent) !== os.tmpdir() ||
  !/^backup-source-retry-[A-Za-z0-9]{6}$/.test(path.basename(parent)) ||
  path.basename(root) !== "store" ||
  !/^[a-f0-9]{32}$/.test(uploadId || "") ||
  !/^[a-f0-9]{24}$/.test(actor || "") ||
  !["pause-after-publication", "resume"].includes(mode)
)
  throw new Error("isolated source retry fixture required");
process.env.BACKUP_ROOT = root;

const mongoose = require("mongoose");
const transfer = require("../../services/backupTransfer");
const jobs = require("../../services/backupUploadJobs");
const { safeBackupId } = require("../../services/backupFormat");

const send = value =>
  new Promise((resolve, reject) => process.send(value, error => (error ? reject(error) : resolve())));
// Do not leave an orphan polling or waiting at the deliberate crash boundary.
process.once("disconnect", () => process.exit(1));
const watchdog = setTimeout(() => {
  console.error("Import fixture did not reach a terminal state");
  process.exit(1);
}, 85000);
watchdog.unref();

async function main() {
  await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_backup_source_retry" });
  if (mode === "pause-after-publication") {
    const rename = fs.rename.bind(fs);
    fs.rename = async (from, to) => {
      await rename(from, to);
      if (
        path.dirname(from) === root &&
        path.basename(from).startsWith(".capture-") &&
        path.dirname(to) === root &&
        safeBackupId(path.basename(to))
      ) {
        // The real atomic rename has completed, but create() has not received
        // its result. The parent kills this process at this precise boundary.
        await send({ published: path.basename(to) });
        await new Promise(() => {});
      }
    };
  }
  jobs.start();
  for (;;) {
    const status = await transfer.status(uploadId, actor);
    if (["imported", "failed"].includes(status.import?.state)) {
      await jobs.stop();
      await send({ terminal: status });
      await mongoose.disconnect();
      process.exit(0);
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
}
main().catch(async error => {
  console.error(error);
  await send({ error: error.message }).catch(() => {});
  process.exit(1);
});
