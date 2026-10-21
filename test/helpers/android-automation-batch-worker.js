"use strict";
const mongoose = require("mongoose");
const Batch = require("../../models/AndroidAutomationBatch");
const manager = require("../../services/androidAutomationBatchManager");
(async () => {
  if (process.env.MONGO_URI !== "mongodb://127.0.0.1:27017/app_ci") throw Error("disposable database required");
  await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_s7_batches" });
  try {
    const row = await Batch.findById(process.argv[2]).select("+session +jobs.runToken").lean();
    const result = await manager.claimJob(
      row,
      row.jobs.find(j => String(j.deviceId) === process.argv[3])
    );
    process.send(!!result);
  } finally {
    await mongoose.disconnect();
  }
})().catch(() => (process.exitCode = 1));
