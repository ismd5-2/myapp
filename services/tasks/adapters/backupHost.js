"use strict";

const fs = require("node:fs/promises");
const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = require("node:fs").constants;
const path = require("node:path");
const control = require("../../backupControl");
const { safeBackupId } = require("../../backupFormat");
const registry = require("../registry");
const TaskEvent = require("../../../models/TaskEvent");

const id = "backup-host";
const eventNamespace = "backup-host-phase";
const jobId = /^[a-f0-9]{32}$/;
const kindsByScope = {
  full: "backup.restore.full",
  database: "backup.restore.database",
  code: "backup.restore.source",
  custom: "backup.restore.components",
  "runtime-files": "backup.restore.components"
};
const statuses = {
  queued: "queued",
  preflight: "running",
  running: "running",
  applying: "running",
  rolling_back: "rolling_back",
  recovery_required: "blocked",
  rejected: "failed",
  rolled_back: "rolled_back",
  success: "success"
};
const phases = new Set([
  "queued",
  "preflight",
  "isolation",
  "checkpoint",
  "database_and_files",
  "runtime-files",
  "database",
  "code",
  "readiness",
  "complete",
  "rollback",
  "rollback_runtime_files",
  "rollback_database",
  "rollback_complete",
  "manual_recovery"
]);
const terminal = new Set(["failed", "rolled_back", "success"]);
const errorCode = value => (typeof value === "string" && /^[a-z_]{1,70}(?::[a-z_]{1,25})?$/.test(value) ? value : "");
const date = value => (typeof value === "string" && value.length <= 40 ? Date.parse(value) : NaN);
const invalid = () =>
  Object.assign(new Error("task_observation_host_invalid"), { code: "task_observation_host_invalid" });

async function read(sourceId) {
  if (!jobId.test(sourceId)) return null;
  const file = await fs.open(path.join(control.root(), "jobs", sourceId + ".json"), O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    if (!(await file.stat()).isFile()) throw invalid();
    const buffer = Buffer.alloc(65537);
    const { bytesRead } = await file.read(buffer, 0, buffer.length);
    if (bytesRead === buffer.length) throw invalid();
    try {
      return { ...JSON.parse(buffer.toString("utf8", 0, bytesRead)), id: sourceId };
    } catch {
      throw invalid();
    }
  } finally {
    await file.close();
  }
}

function map(job) {
  const kind = Object.hasOwn(kindsByScope, job.scope) ? kindsByScope[job.scope] : "";
  const status = Object.hasOwn(statuses, job.status) ? statuses[job.status] : "";
  const occurredAt = date(job.updatedAt || job.createdAt);
  if (!kind || !status || !safeBackupId(job.backupId) || !jobId.test(job.id) || !Number.isFinite(occurredAt))
    throw invalid();
  const timeline = (Array.isArray(job.timeline) ? job.timeline : [])
    .slice(-32)
    .filter(
      item =>
        item &&
        Number.isSafeInteger(item.seq) &&
        item.seq > 0 &&
        phases.has(item.phase) &&
        Number.isFinite(date(item.at))
    );
  const stage = timeline.at(-1)?.phase || (phases.has(job.step) ? job.step : "queued");
  return {
    kind,
    title: "Backup recovery",
    source: "host",
    sourceNamespace: id,
    sourceId: job.id,
    nativeStatus: job.status,
    status,
    isTerminal: terminal.has(status),
    outcome: terminal.has(status) ? job.status : "",
    occurredAt,
    sourceVersion: Math.floor(occurredAt / 1000) * 1000 + (timeline.at(-1)?.seq || 0),
    queuedAt: job.createdAt || job.updatedAt,
    finishedAt: terminal.has(status) ? occurredAt : null,
    stage,
    progress:
      job.status !== "rejected" && Number.isFinite(job.progress)
        ? { completed: job.progress, total: 100 }
        : { mode: "indeterminate" },
    errorCode: errorCode(job.error || timeline.at(-1)?.error),
    resource: { type: "backup", id: job.backupId },
    metadata: { rollbackId: safeBackupId(job.rollbackId) || "", scope: job.scope },
    // The host already journals the job. The read-only Mongo projection can use the normal event store.
    timeline
  };
}

async function scan({ cursor = "", limit = 100, mode = "active" } = {}) {
  const names = await fs.readdir(path.join(control.root(), "jobs")).catch(error => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!names) return { available: false, reason: "host_journal_unavailable" };
  if (names.length > 10000 || (cursor && !jobId.test(cursor))) throw new Error("host_journal_scan_invalid");
  const ids = names
    .filter(name => name.endsWith(".json") && jobId.test(name.slice(0, -5)))
    .map(name => name.slice(0, -5))
    .sort()
    .filter(value => value > cursor)
    .slice(0, limit);
  const items = [];
  let invalidRecords = 0;
  for (const sourceId of ids) {
    try {
      const observation = map(await read(sourceId));
      const isRecent = observation.isTerminal && observation.occurredAt >= Date.now() - 7 * 86400000;
      if (mode === "recent" ? isRecent : !observation.isTerminal) items.push(observation);
    } catch (error) {
      if (error.code === "ENOENT") continue;
      if (!["ELOOP", "task_observation_host_invalid"].includes(error.code)) throw error;
      invalidRecords++;
    }
  }
  return { available: true, items, invalidRecords, nextCursor: ids.at(-1), done: ids.length < limit };
}

async function afterApply(task, observation, assert) {
  await require("../../journalOperations").relinkRestore(task, observation, assert);
  if (!observation.timeline.length) return;
  const known = new Set(
    await TaskEvent.distinct("sourceEventId", { taskId: task._id, sourceNamespace: eventNamespace })
  );
  let written = false;
  for (const phase of observation.timeline) {
    const sourceEventId = observation.sourceId + ":" + phase.seq;
    if (known.has(sourceEventId)) continue;
    assert();
    const code = errorCode(phase.error);
    const result = await registry.recordEvent(task._id, {
      type: "task.recovery_phase",
      sourceNamespace: eventNamespace,
      sourceEventId,
      occurredAt: phase.at,
      stage: phase.phase,
      level: code ? "error" : "info",
      safeMessage: code
    });
    written ||= !result.duplicate;
  }
  if (written) await registry.notify(task._id, "recovery_timeline");
}

module.exports = { id, kinds: [...new Set(Object.values(kindsByScope))], map, scan, afterApply };
