"use strict";
const AppError = require("./appError");
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { preservesCollection, safeBackupId } = require("./backupFormat");
const backup = () => require("./backup");
const invalid = () => new AppError(400, "errors.validation");
function validate(components) {
  if (!Array.isArray(components) || components.length !== 2) throw invalid();
  const [kind, target] = components;
  if (typeof target !== "string") throw invalid();
  if (kind === "collection") {
    if (
      !/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,119}$/.test(target) ||
      preservesCollection(target) ||
      require("./backupFinance").coupled(target) ||
      /^(?:system\.|coremigrations$|studiotransfers$|authsessions$)/i.test(target)
    )
      throw invalid();
  } else if (
    !["file", "folder"].includes(kind) ||
    target.length > 512 ||
    /[\\,\x00-\x1f\x7f]/.test(target) ||
    target
      .split("/")
      .some(part => !part || part === ".." || part === "." || part === ".write-lock" || part.startsWith(".managed-")) ||
    !backup().RUNTIME_DIRS.some(root => target.startsWith(root + "/"))
  )
    throw invalid();
  return { kind, target };
}
function selectable(row) {
  try {
    validate([row.kind, row.target]);
    return true;
  } catch {
    return false;
  }
}
async function inventory(id, check) {
  if (typeof id !== "string" || !safeBackupId(id)) throw invalid();
  const api = backup(),
    info = check || (await api.inspect(id));
  if (!info.restorable || !info.checksummed) throw new AppError(409, "admin.backup_not_restorable");
  const rows = info.collections.map(item => ({
    kind: "collection",
    target: item.name,
    count: item.documents,
    bytes: item.bytes,
    digest: crypto
      .createHash("sha256")
      .update(JSON.stringify([item.sha256, item.options, item.indexes]))
      .digest("hex")
  }));
  if (info.filesRestorable) {
    const archive = await api.verifyArchive(path.join(api.backupDirectory(id), "files.tar.gz"), {
      extract: true,
      includeInventory: true,
      runtimePaths: info.files.paths,
      expectedCompressedSha256: info.files.sha256
    });
    for (const file of archive.rows)
      rows.push({ kind: "file", target: file.name, bytes: file.bytes, digest: file.sha256 });
    for (const target of archive.directories) rows.push({ kind: "folder", target });
  }
  return rows.filter(selectable);
}
async function preview(req) {
  require("./backupLibrary").grant(req, "backups.download", "backups.restore");
  const { id, other, q = "", offset = 0 } = req.body;
  if (typeof q !== "string" || q.length > 200 || !Number.isSafeInteger(offset) || offset < 0 || other === id)
    throw invalid();
  const rows = await inventory(id);
  const key = x => x.kind + ":" + x.target;
  if (other) {
    const previous = new Map((await inventory(other)).map(x => [key(x), x]));
    for (const row of rows) {
      const old = previous.get(key(row));
      row.change = !old ? "added" : old.digest !== row.digest ? "changed" : "same";
      previous.delete(key(row));
    }
    for (const row of previous.values()) rows.push({ ...row, change: "removed" });
  }
  const result = rows
    .filter(row => row.change !== "same" && row.target.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => key(a).localeCompare(key(b)));
  return { items: result.slice(offset, offset + 50).map(({ digest, ...row }) => row), total: result.length };
}
async function impact(id, selection, info) {
  const rows = await inventory(id, info);
  const { kind, target } = selection;
  const item = rows.find(row => row.kind === kind && row.target === target);
  if (!item) throw new AppError(409, "admin.backup_not_restorable");
  const result = { kind, target, bytes: item.bytes, count: item.count };
  if (kind === "collection") {
    const db = require("mongoose").connection.db;
    result.live = await db.collection(target).countDocuments({}, { maxTimeMS: 10000 });
  } else {
    const files = kind === "file" ? [item] : rows.filter(x => x.kind === "file" && x.target.startsWith(target + "/"));
    result.count = files.length;
    result.bytes = files.reduce((sum, x) => sum + x.bytes, 0);
    const live = await liveTarget(path.resolve(__dirname, ".."), target);
    if (live && live.isDirectory() !== (kind === "folder")) throw invalid();
    result.live = live ? 1 : 0;
  }
  return result;
}
// Reject symlinks and absent parent directories. Never replace a volume
// mount or create/remove unrelated directories during rollback.
async function liveTarget(root, target) {
  const parts = target.split("/");
  let file = root;
  for (const [i, part] of parts.entries()) {
    file = path.join(file, part);
    let stat;
    try {
      stat = await fs.lstat(file);
    } catch (error) {
      if (error.code === "ENOENT" && i === parts.length - 1) return null;
      throw error;
    }
    if (stat.isSymbolicLink() || !(stat.isDirectory() || (stat.isFile() && i === parts.length - 1))) throw invalid();
    if (i === parts.length - 1) return stat;
  }
}
async function replace({ root, stage, selection, rollback, assert, beforeWrite, copy }) {
  const { target, kind } = validate([selection.kind, selection.target]);
  if (kind === "collection") throw invalid();
  const source = path.join(stage, target),
    live = path.join(root, target);
  const prior = await liveTarget(root, target);
  const next = await fs.lstat(source).catch(error => {
    if (error.code === "ENOENT" && rollback) return null;
    throw error;
  });
  if (next && ((!next.isDirectory() && !next.isFile()) || (kind === "folder") !== next.isDirectory())) throw invalid();
  if (prior && (kind === "folder") !== prior.isDirectory()) throw invalid();
  assert();
  beforeWrite();
  if (prior) await fs.rm(live, { recursive: prior.isDirectory(), force: false });
  assert();
  if (next) await copy(source, live, target.startsWith("public/"));
}
module.exports = { validate, preview, impact, replace };
