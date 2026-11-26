#!/usr/bin/env node
"use strict";
const journal = require("../services/tasks/journal");
const reconcile = require("../services/tasks/reconcile");
const adapters = [...reconcile.adapters.values()].map(adapter => ({
  id: adapter.id,
  available: adapter.available ? adapter.available() !== false : true,
  reason: adapter.health?.().reason || (adapter.available?.() === false ? "adapter_unavailable" : "")
}));
const report = {
  mode: process.argv.includes("--db-read-only") ? "db-read-only" : "configuration-only",
  journal: journal.status(),
  adapters,
  actionTaken: false,
  note: "This checker never runs a native operation or applies a task projection. --db-read-only is reserved for an explicitly connected test/lab database."
};
(async () => {
  if (process.argv.includes("--db-read-only")) {
    const uri = process.env.MONGO_URI;
    if (!uri) {
      report.database = { connected: false, reason: "MONGO_URI_not_set" };
    } else {
      const mongoose = require("mongoose");
      try {
        await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
        const Checkpoint = require("../models/TaskReconcileCheckpoint");
        report.database = {
          connected: true,
          checkpoints: (
            await Checkpoint.find({})
              .select("_id availability lastSuccessAt lastErrorCode recordsSeen recordsApplied")
              .lean()
          ).map(item => ({
            id: item._id,
            availability: item.availability,
            lastSuccessAt: item.lastSuccessAt,
            lastErrorCode: item.lastErrorCode,
            recordsSeen: item.recordsSeen,
            recordsApplied: item.recordsApplied
          }))
        };
      } catch (error) {
        report.database = {
          connected: false,
          reason: String(error?.code || error?.name || "database_unavailable").slice(0, 80)
        };
        process.exitCode = 2;
      } finally {
        await mongoose.disconnect().catch(() => {});
      }
    }
  }
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
})().catch(error => {
  process.stderr.write(String(error?.code || error?.message || "check_failed") + "\n");
  process.exitCode = 1;
});
