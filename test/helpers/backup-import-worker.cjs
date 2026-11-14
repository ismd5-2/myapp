"use strict";
const mongoose = require("mongoose"),
  backup = require("../../services/backup"),
  transfer = require("../../services/backupTransfer"),
  jobs = require("../../services/backupUploadJobs");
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
  const observe = setInterval(async () => {
    const value = await transfer.status(process.argv[3], process.argv[4]);
    if (["imported", "failed"].includes(value.import?.state)) {
      clearInterval(observe);
      await jobs.stop();
      process.send({ terminal: value });
      await mongoose.disconnect();
      process.exit(0);
    }
  }, 250);
}
main().catch(error => {
  process.send?.({ error: error.message });
  process.exit(1);
});
