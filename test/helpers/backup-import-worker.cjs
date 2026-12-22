"use strict";
const { setTimeout: delay } = require("node:timers/promises");
const mongoose = require("mongoose"),
  backup = require("../../services/backup"),
  transfer = require("../../services/backupTransfer"),
  jobs = require("../../services/backupUploadJobs");
// Do not leave an orphan polling or waiting at the deliberate crash boundary.
process.once("disconnect", () => process.exit(1));
const watchdog = setTimeout(() => {
  console.error("Import fixture did not reach a terminal state");
  process.exit(1);
}, 18000);
watchdog.unref();

async function main() {
  if (process.env.MONGO_URI !== "mongodb://127.0.0.1:27017/app_ci" || !/^\/tmp\/app-upload-jobs-/.test(process.argv[2]))
    throw Error("isolated fixture required");
  await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_upload_worker_restart" });
  backup.BACKUP_ROOT = process.argv[2];
  if (process.argv[5] === "pause")
    transfer.finish = async () => {
      process.send({ claimed: true });
      await new Promise(() => {});
    };
  jobs.start();
  for (;;) {
    const value = await transfer.status(process.argv[3], process.argv[4]);
    if (["imported", "failed"].includes(value.import?.state)) {
      await jobs.stop();
      await new Promise((resolve, reject) =>
        process.send({ terminal: value }, error => (error ? reject(error) : resolve()))
      );
      await mongoose.disconnect();
      process.exit(0);
    }
    await delay(250);
  }
}
main().catch(error => {
  process.send?.({ error: error.message });
  process.exit(1);
});
