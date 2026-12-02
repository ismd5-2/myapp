#!/usr/bin/env node
"use strict";

const mongoose = require("mongoose");
const SystemTask = require("../models/SystemTask");
const adapter = require("../services/tasks/adapters/githubActions");
const registry = require("../services/tasks/registry");
const backgroundWrites = require("../services/backgroundWrites");

const candidates = {
  sourceNamespace: "github-actions",
  kind: "github.workflow.run",
  status: "unknown",
  isTerminal: { $ne: true },
  errorCode: "worker_lease_expired",
  stale: true,
  archivedAt: null,
  _trash: { $exists: false }
};
const reason = "native_workflow_lease_recovery";

async function reconcile(
  row,
  { apply = false, observe = adapter.get, write = registry.transition, fence = () => {} } = {}
) {
  const observation = await observe(row.sourceId);
  if (
    !observation ||
    observation.sourceId !== row.sourceId ||
    observation.sourceNamespace !== candidates.sourceNamespace ||
    (row.metadata?.sha && row.metadata.sha !== observation.metadata?.sha) ||
    observation.status === "unknown"
  )
    return { status: "unverified" };
  const observedVersion = observation.sourceVersion;
  const version = row.sourceVersion ?? 0;
  if (!Number.isSafeInteger(observedVersion) || observedVersion < version) return { status: "stale" };
  if (!apply) return { status: "verified", target: observation.status };

  fence();
  const result = await write(
    row._id,
    observation.status,
    {
      ...observation,
      // Equal versions are allowed only for this exact, still-stale snapshot.
      // A concurrent observation or any change to this row invalidates the fence.
      sourceVersion: observedVersion === version ? undefined : observedVersion,
      expectedFilter: {
        ...candidates,
        sourceId: row.sourceId,
        sourceVersion: row.sourceVersion ?? null,
        version: row.version ?? null
      },
      correctionReason: reason,
      sourceEventId: row.sourceId + ":" + reason,
      progress: { mode: "indeterminate" },
      stale: false,
      lastReconciledAt: new Date(),
      clearLease: true
    },
    { returnMeta: true }
  );
  return { status: result.applied && !result.duplicate ? "updated" : "changed", target: observation.status };
}

async function main(args) {
  const limit = args.find(arg => arg.startsWith("--limit="))?.slice(8) || "10";
  const after = args.find(arg => arg.startsWith("--after="))?.slice(8);
  const apply = args.includes("--apply");
  if (args.some(arg => !/^(?:--apply|--limit=[1-9]\d?|--after=[a-f0-9]{24})$/.test(arg)) || Number(limit) > 25)
    throw Error("usage_task_github_reconcile");
  const uri = process.env.MONGO_URI;
  if (!uri) throw Error("mongo_uri_missing");
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000, autoIndex: false, autoCreate: false, maxPoolSize: 3 });
  try {
    const query = { ...candidates, ...(after && { _id: { $gt: new mongoose.Types.ObjectId(after) } }) };
    const rows = await SystemTask.find(query).sort({ _id: 1 }).limit(Number(limit)).maxTimeMS(4000).lean();
    const report = { mode: apply ? "apply" : "dry-run", seen: rows.length, next: null, rows: [] };
    for (const row of rows) {
      try {
        const observation = await adapter.get(row.sourceId);
        const observe = async () => observation;
        const result = apply
          ? await backgroundWrites.run(guard => reconcile(row, { apply, observe, fence: guard.assertLease }))
          : await reconcile(row, { observe });
        report.rows.push({ id: row._id, ...result });
        report.next = row._id;
      } catch (error) {
        const code = String(error?.code || error?.message || "");
        report.blocked = /^[a-z0-9_]{1,90}$/i.test(code) ? code : "native_observation_unavailable";
        process.exitCode = 2;
        break;
      }
    }
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module)
  main(process.argv.slice(2)).catch(error => {
    const code = String(error?.code || error?.message || "");
    process.stderr.write((/^[a-z0-9_]{1,90}$/i.test(code) ? code : "task_github_reconcile_failed") + "\n");
    process.exitCode = 1;
  });

module.exports = { reconcile };
