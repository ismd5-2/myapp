"use strict";

const SystemTask = require("../../../models/SystemTask");
const id = "backup-upload";
const kind = "backup.upload.transfer";
function map(item, offset, end = "") {
  const time = Date.parse(item.lastActivityAt || item.createdAt);
  if (
    !/^[a-f0-9]{32}$/.test(item.id || "") ||
    !/^[a-f0-9]{24}$/.test(item.actor || "") ||
    !Number.isSafeInteger(item.bytes) ||
    item.bytes <= 0 ||
    !Number.isFinite(time)
  )
    return null;
  const measured = Number.isSafeInteger(offset) && offset >= 0 && offset <= item.bytes;
  const status = end || (offset === item.bytes ? "success" : "waiting");
  const isTerminal = status !== "waiting";
  const occurredAt = new Date(time);
  return {
    kind,
    title: "Backup file upload",
    source: "admin",
    sourceNamespace: id,
    sourceId: item.id,
    sourceVersion: time * 128 + (end ? 101 : Math.floor((offset / item.bytes) * 100)),
    occurredAt,
    status,
    nativeStatus: status,
    isTerminal,
    ...(isTerminal && { finishedAt: occurredAt }),
    stage: "backup_receiving",
    progress: measured ? { completed: offset, total: item.bytes } : {},
    progressUnit: measured ? "bytes" : "",
    errorCode: status === "failed" ? "backup_upload_expired" : "",
    actor: item.actor,
    resource: { type: id, id: item.id, scope: item.actor },
    capabilities: { cancel: false, retry: false, resume: false, viewLogs: false }
  };
}
async function capture(item, offset, end) {
  if (SystemTask.db.readyState !== 1) return;
  const observation = map(item, offset, end);
  if (!observation) return;
  return require("../../backgroundWrites").run(guard => {
    guard.assertLease();
    return require("../projector").apply(id, observation);
  });
}
module.exports = { map, capture };
