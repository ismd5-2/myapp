"use strict";
const fs = require("node:fs/promises");
const config = require("./config");
const AppError = require("./appError");
function integer(key, fallback, min = 0, max = Number.MAX_SAFE_INTEGER) {
  const value = Number(config.get(key, fallback));
  return Number.isSafeInteger(value) && value >= min && value <= max ? value : fallback;
}
function policy() {
  return {
    maxUploadBytes: integer("backup_upload_max_bytes", 0),
    maxExpandedBytes: integer("backup_upload_expanded_bytes", 0),
    reserveBytes: integer("backup_upload_reserve_bytes", 512 * 1024 ** 2, 64 * 1024 ** 2),
    maxSessions: integer("backup_upload_sessions", 4, 1, 16),
    idleSeconds: integer("backup_upload_idle_seconds", 86400, 3600, 604800),
    lifetimeSeconds: integer("backup_upload_lifetime_seconds", 604800, 86400, 2592000),
    chunkBytes: 512 * 1024,
    maxEntries: integer("backup_upload_max_entries", 100000, 1000, 1000000)
  };
}
function expired(item, now = Date.now()) {
  const p = policy();
  const created = Date.parse(item.createdAt || "");
  const touched = Date.parse(item.lastActivityAt || item.createdAt || "");
  return (
    !Number.isFinite(created) ||
    !Number.isFinite(touched) ||
    now - created > p.lifetimeSeconds * 1000 ||
    now - touched > p.idleSeconds * 1000
  );
}
async function available(root) {
  const stat = await fs.statfs(root);
  return Math.max(0, Number(stat.bavail) * Number(stat.bsize) - policy().reserveBytes);
}
async function requireSpace(root, bytes) {
  if ((await available(root)) < bytes) throw new AppError(409, "admin.backup_capacity");
}
async function databaseSpace(db, bytes = 8 * 1024 ** 2) {
  // dbStats reports the database server's filesystem, which may be on another host.
  // https://www.mongodb.com/docs/manual/reference/command/dbstats/
  let stats;
  try {
    stats = await db.command({ dbStats: 1, scale: 1 });
  } catch {
    throw new AppError(409, "admin.backup_database_capacity_unknown");
  }
  const total = Number(stats.fsTotalSize),
    used = Number(stats.fsUsedSize);
  if (!Number.isSafeInteger(total) || !Number.isSafeInteger(used) || total <= 0 || used < 0 || used > total)
    throw new AppError(409, "admin.backup_database_capacity_unknown");
  const reserved = await require("./backupTransfer").reservedBytes();
  const free = Math.max(0, total - used - policy().reserveBytes - reserved);
  if (!Number.isSafeInteger(bytes) || bytes < 0 || free < bytes) throw new AppError(409, "admin.backup_capacity");
  return { availableBytes: free, requiredBytes: bytes };
}
module.exports = { policy, expired, available, requireSpace, databaseSpace };
