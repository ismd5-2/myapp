"use strict";
// Index data is advisory. Verification, admission and destructive paths still
// read the actual artifacts, reservations and signed receipts.
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const control = require("./backupControl");
const { safeBackupId } = require("./backupFormat");
const root = () => require("./backup").BACKUP_ROOT;
const cacheDir = () => path.join(control.root(), "sizes");
let cached;
const summaries = new Map();
async function version(dir) {
  const stat = await fs.lstat(dir, { bigint: true });
  if (!stat.isDirectory()) throw new Error("backup_directory_invalid");
  return [stat.dev, stat.ino, stat.mtimeNs].join("-");
}
async function entries(dir = root()) {
  const key = await version(dir);
  if (cached?.key !== key || cached.until < Date.now()) {
    const rows = await fs.readdir(dir, { withFileTypes: true });
    cached = { key, rows, until: Date.now() + 15000 };
    const present = new Set(rows.map(row => row.name));
    for (const name of summaries.keys()) if (!present.has(name)) summaries.delete(name);
  }
  return cached.rows;
}
async function bytes(dir) {
  let sum = 0;
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, e.name);
    if (e.isDirectory()) sum += await bytes(file);
    if (e.isFile()) sum += (await fs.lstat(file)).size;
  }
  return sum;
}
async function size(dir, id, { measure = false, readOnly = false } = {}) {
  if (!safeBackupId(id)) return null;
  const file = path.join(cacheDir(), id + ".json");
  const key = await version(dir);
  const name = path.basename(dir);
  const existing = summaries.get(name);
  if (existing?.key === key) return existing.bytes;
  // A replacement directory must not inherit its predecessor's fingerprint.
  if (existing) summaries.delete(name);
  try {
    const data = JSON.parse(await fs.readFile(file, "utf8"));
    if (data.key === key && Number.isSafeInteger(data.bytes) && data.bytes >= 0 && data.digest !== undefined) {
      summaries.set(name, data);
      return data.bytes;
    }
  } catch (error) {
    if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
  }
  if (!measure) return null;
  const total = await bytes(dir);
  if (!readOnly && key === (await version(dir))) {
    const digest = fingerprint(await require("./backupInventory").metadata(dir, id));
    const data = { key, bytes: total, digest };
    await control.atomic(file, data);
    summaries.set(name, data);
  }
  return total;
}
// Count every member of a matching group. The dashboard and the duplicate
// filter must agree even when two matches are on different pages.
function duplicateIds(ids) {
  const first = new Map(),
    duplicates = new Set();
  for (const id of ids) {
    const digest = summaries.get(id)?.digest;
    if (!digest) continue;
    if (!first.has(digest)) first.set(digest, id);
    else {
      duplicates.add(first.get(digest));
      duplicates.add(id);
    }
  }
  return duplicates;
}
let backfillOffset = 0;
async function backfill() {
  const rows = await entries();
  for (let n = 0; n < Math.min(25, rows.length); n++) {
    const e = rows[backfillOffset++ % rows.length];
    if (!e.isDirectory()) continue;
    const id = safeBackupId(e.name) || /^\.backup-trash-\d{13}-[a-f0-9-]{36}-(.+)$/.exec(e.name)?.[1];
    if (id) await size(path.join(root(), e.name), id, { measure: true });
  }
}
function fingerprint(item) {
  if (
    !Array.isArray(item.database?.collections) ||
    !item.database.collections.every(x => typeof x?.name === "string" && x.sha256) ||
    !item.files?.sha256 ||
    !item.source?.sha256
  )
    return null;
  const collections = item.database.collections
    .map(({ name, sha256, indexes, options }) => [name, sha256, indexes, options])
    .sort(([a], [b]) => a.localeCompare(b));
  return crypto
    .createHash("sha256")
    .update(JSON.stringify([item.files.sha256, item.source.sha256, collections]))
    .digest("hex");
}
function limits() {
  function number(name, fallback, max) {
    const n = Number(process.env["BACKUP_" + name]);
    return Number.isSafeInteger(n) && n > 0 && n <= max ? n : fallback;
  }
  return {
    mib: number("IO_MIB_PER_SECOND", 0, 4096),
    batch: number("CURSOR_BATCH", 100, 1000),
    nice: number("NICE", 10, 19),
    cpu: number("ARCHIVE_CPU_SECONDS", 0, 86400),
    memory: number("ARCHIVE_MEMORY_MIB", 0, 65536)
  };
}
function throttle() {
  const { mib } = limits();
  let next = 0;
  return async count => {
    if (!mib) return;
    next = Math.max(next, Date.now()) + (count * 1000) / (mib * 1024 ** 2);
    if (next - Date.now() > 16) await new Promise(resolve => setTimeout(resolve, next - Date.now()));
  };
}
function archiveCommand(args) {
  const { cpu, memory } = limits();
  if (!cpu && !memory) return ["tar", args];
  // The production image already includes Python. Apply limits to the
  // compressor and its children, never to the web process or to MongoDB.
  const setup = [
    "import os, resource, sys",
    "cpu, mem = int(sys.argv[1]), int(sys.argv[2]) * 1048576",
    "if cpu: resource.setrlimit(resource.RLIMIT_CPU, (cpu, cpu))",
    "if mem: resource.setrlimit(resource.RLIMIT_AS, (mem, mem))",
    "os.execvp('tar', ['tar', *sys.argv[3:]])"
  ].join("\n");
  return ["python3", ["-I", "-c", setup, String(cpu), String(memory), ...args]];
}
module.exports = {
  archiveCommand,
  summary: id => summaries.get(id),
  duplicateIds,
  size,
  entries,
  backfill,
  fingerprint,
  limits,
  throttle
};
