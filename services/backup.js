/**
 * Sao lưu và phục hồi: xuất toàn bộ collection ra NDJSON + nén mã nguồn.
 * Trước khi phục hồi luôn tạo một checkpoint để có đường lùi.
 */
const fs = require("fs/promises");
const path = require("path");
const { spawn } = require("child_process");
const fsSync = require("fs");
const readline = require("readline");
const crypto = require("crypto");
const { StringDecoder } = require("string_decoder");
const mongoose = require("mongoose");
const { EJSON } = require("bson");
const logger = require("./logger");
const { FORMAT_VERSION, safeBackupId, confirmationFor, validateManifest } = require("./backupFormat");

const ROOT = path.resolve(__dirname, "..");
const BACKUP_ROOT = path.join(ROOT, "backups");
const DEFAULT_RETENTION = 14;
const operationLock = require("./operationLock");
const INTERNAL = new Set(["operationlocks"]);

function stamp(date = new Date()) {
  return date.toISOString().replace(/:/g, "-").replace(".", "-");
}
async function ensureDir(dir) {
  await fs.mkdir(dir, { recursive: true });
}

async function exportCollection(collection, output) {
  const handle = await fs.open(output, "w");
  let count = 0;
  let bytes = 0;
  const checksum = crypto.createHash("sha256");
  const codec = EJSON;
  try {
    for await (const doc of collection.find({})) {
      const line = Buffer.from(`${codec.stringify(doc, { relaxed: false })}\n`);
      await handle.writeFile(line);
      checksum.update(line);
      bytes += line.length;
      count += 1;
    }
  } finally {
    await handle.close();
  }
  return { documents: count, bytes, sha256: checksum.digest("hex") };
}

async function exportMongo(target) {
  await ensureDir(target);
  const collections = await mongoose.connection.db.listCollections().toArray();
  const manifest = {
    formatVersion: FORMAT_VERSION,
    encoding: "mongodb-ejson",
    checksumAlgorithm: "sha256",
    database: mongoose.connection.name,
    createdAt: new Date().toISOString(),
    collections: []
  };
  for (const item of collections) {
    if (INTERNAL.has(item.name)) continue;
    const data = await exportCollection(
      mongoose.connection.db.collection(item.name),
      path.join(target, `${item.name}.ndjson`)
    );
    manifest.collections.push({ name: item.name, ...data });
  }
  await fs.writeFile(path.join(target, "manifest.json"), JSON.stringify(manifest, null, 2));
  return manifest;
}

function tarSource(output) {
  return new Promise((resolve, reject) => {
    const args = [
      "-czf",
      output,
      "--exclude=backups",
      "--exclude=node_modules",
      "--exclude=.git",
      "--exclude=.env",
      "."
    ];
    const child = spawn("tar", args, { cwd: ROOT, stdio: ["ignore", "ignore", "pipe"] });
    let error = "";
    child.stderr.on("data", chunk => {
      error += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", code => (code === 0 ? resolve() : reject(new Error(error || `tar exited ${code}`))));
  });
}

async function directoryBytes(dir) {
  let total = 0;
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) total += await directoryBytes(target);
    else if (entry.isFile()) total += (await fs.stat(target)).size;
  }
  return total;
}

async function list() {
  await ensureDir(BACKUP_ROOT);
  const entries = await fs.readdir(BACKUP_ROOT, { withFileTypes: true });
  const result = [];
  for (const entry of entries.filter(x => x.isDirectory() && safeBackupId(x.name))) {
    const dir = path.join(BACKUP_ROOT, entry.name);
    let item;
    try {
      item = JSON.parse(await fs.readFile(path.join(dir, "backup.json"), "utf8"));
    } catch {
      item = { id: entry.name };
    }
    item.sizeBytes = await directoryBytes(dir).catch(() => 0);
    result.push(item);
  }
  return result.sort((a, b) => String(b.id).localeCompare(String(a.id)));
}

async function pruneUnlocked(keep = Number(process.env.BACKUP_RETENTION_COUNT || DEFAULT_RETENTION)) {
  const items = await list();
  const safeKeep = Number.isInteger(keep) && keep >= 1 ? keep : DEFAULT_RETENTION;
  const removed = [];
  for (const item of items.slice(safeKeep)) {
    const id = safeBackupId(item.id);
    if (!id) continue;
    await removeUnlocked(id);
    removed.push(id);
  }
  if (removed.length) logger.info("backup.pruned", { count: removed.length });
  return removed;
}

async function removeUnlocked(value) {
  const id = safeBackupId(value);
  if (!id) return false;
  const dir = path.join(BACKUP_ROOT, id);
  try {
    await fs.access(dir);
  } catch {
    return false;
  }
  await fs.rm(dir, { recursive: true, force: true });
  await fs.rm(path.join(BACKUP_ROOT, id + ".download.tar.gz"), { force: true }).catch(() => {});
  logger.info("backup.deleted", { backupId: id });
  return true;
}

async function removeOlderThanUnlocked(days = 30) {
  const safeDays = Number.isInteger(Number(days)) && Number(days) >= 1 && Number(days) <= 3650 ? Number(days) : 30;
  const before = Date.now() - safeDays * 24 * 60 * 60 * 1000;
  const items = await list();
  const removed = [];
  for (const item of items) {
    const created = new Date(item.createdAt || 0).getTime();
    if (!Number.isFinite(created) || created >= before) continue;
    if (await removeUnlocked(item.id)) removed.push(item.id);
  }
  return { deleted: removed.length, ids: removed, retentionDays: safeDays, before: new Date(before) };
}

function tarBackup(output, id) {
  return new Promise((resolve, reject) => {
    const child = spawn("tar", ["-czf", output, "-C", BACKUP_ROOT, id], { stdio: ["ignore", "ignore", "pipe"] });
    let error = "";
    child.stderr.on("data", chunk => {
      error += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", code => (code === 0 ? resolve() : reject(new Error(error || `tar exited ${code}`))));
  });
}

async function archiveUnlocked(value) {
  const id = safeBackupId(value);
  if (!id) return null;
  const check = await inspect(id);
  if (!check.exists) return null;
  const output = path.join(BACKUP_ROOT, id + ".download.tar.gz");
  await tarBackup(output, id);
  return { id, path: output, filename: "backup-" + id + ".tar.gz" };
}

async function createUnlocked({ pruneAfter = true, reason = "manual" } = {}) {
  const id = stamp() + "-" + String(crypto.randomInt(1000000)).padStart(6, "0");
  await ensureDir(BACKUP_ROOT);
  const dir = path.join(BACKUP_ROOT, id);
  await fs.mkdir(dir);
  try {
    const database = await exportMongo(path.join(dir, "mongodb"));
    await tarSource(path.join(dir, "source.tar.gz"));
    await tarRuntime(path.join(dir, "files.tar.gz"));
    const files = {
      bytes: (await fs.stat(path.join(dir, "files.tar.gz"))).size,
      sha256: await checksumFile(path.join(dir, "files.tar.gz"))
    };
    const info = { files, id, createdAt: new Date().toISOString(), reason, database };
    await fs.writeFile(path.join(dir, "backup.json"), JSON.stringify(info, null, 2));
    if (pruneAfter) await pruneUnlocked();
    return info;
  } catch (error) {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

async function inspect(value) {
  const id = safeBackupId(value);
  if (!id) return { exists: false, restorable: false, reason: "invalid_id" };
  const dir = path.join(BACKUP_ROOT, id);
  try {
    const info = JSON.parse(await fs.readFile(path.join(dir, "backup.json"), "utf8"));
    let manifest = info.database;
    if (!manifest?.collections)
      manifest = JSON.parse(await fs.readFile(path.join(dir, "mongodb", "manifest.json"), "utf8"));
    const validation = validateManifest(manifest);
    if (validation.restorable) {
      for (const item of manifest.collections) {
        const result = await verifyCollection(path.join(dir, "mongodb", `${item.name}.ndjson`), item);
        if (result) {
          validation.restorable = false;
          validation.reason = result;
          validation.collection = item.name;
          break;
        }
      }
    }
    let filesRestorable = false;
    if (info.files?.sha256) {
      const file = path.join(dir, "files.tar.gz");
      try {
        filesRestorable = (await checksumFile(file)) === info.files.sha256;
      } catch {
        filesRestorable = false;
      }
    }
    return {
      filesRestorable,
      files: info.files || null,
      exists: true,
      id,
      createdAt: info.createdAt,
      database: manifest.database,
      collections: manifest.collections || [],
      ...validation,
      checksummed: manifest.checksumAlgorithm === "sha256",
      confirmation: validation.restorable ? confirmationFor(id) : null
    };
  } catch (error) {
    if (error.code === "ENOENT") return { exists: false, id, restorable: false, reason: "not_found" };
    return { exists: true, id, restorable: false, reason: "invalid_backup" };
  }
}

// Đọc tuần tự toàn bộ dữ liệu trước bất kỳ thao tác xóa/ghi DB nào.
async function verifyCollection(file, expected) {
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile()) return "invalid_data_file";
    const checksum = crypto.createHash("sha256");
    const decoder = new StringDecoder("utf8");
    let pending = "";
    let count = 0;
    let bytes = 0;
    const checkLine = line => {
      if (!line.trim()) return;
      const doc = EJSON.parse(line, { relaxed: false });
      if (!doc || Object.getPrototypeOf(doc) !== Object.prototype) throw new Error("invalid_document");
      count++;
    };
    for await (const chunk of fsSync.createReadStream(file)) {
      checksum.update(chunk);
      bytes += chunk.length;
      const lines = decoder.write(chunk).split("\n");
      pending += lines.shift();
      if (lines.length) {
        checkLine(pending);
        pending = lines.pop();
        for (const line of lines) checkLine(line);
      }
    }
    checkLine(pending + decoder.end());
    if (count !== expected.documents) return "document_count_mismatch";
    if (expected.bytes !== undefined && bytes !== expected.bytes) return "data_size_mismatch";
    if (expected.sha256 && checksum.digest("hex") !== expected.sha256) return "checksum_mismatch";
    return null;
  } catch (error) {
    return error.code === "ENOENT" ? "missing_data_file" : "invalid_data";
  }
}

async function restoreCollection(collection, file, expected) {
  await collection.deleteMany({});
  const input = fsSync.createReadStream(file, { encoding: "utf8" });
  const lines = readline.createInterface({ input, crlfDelay: Infinity });
  let batch = [];
  let count = 0;
  for await (const line of lines) {
    if (!line.trim()) continue;
    batch.push(EJSON.parse(line, { relaxed: false }));
    count += 1;
    if (batch.length >= 500) {
      await collection.insertMany(batch, { ordered: true });
      batch = [];
    }
  }
  if (batch.length) await collection.insertMany(batch, { ordered: true });
  if (count !== expected)
    throw Object.assign(new Error(`Backup document count mismatch: ${collection.collectionName}`), {
      code: "BACKUP_COUNT_MISMATCH"
    });
}

async function applyBackup(id) {
  const check = await inspect(id);
  if (!check.restorable)
    throw Object.assign(new Error(`Backup is not restorable: ${check.reason}`), { code: "BACKUP_NOT_RESTORABLE" });
  const dir = path.join(BACKUP_ROOT, id, "mongodb");
  const targetNames = new Set(check.collections.map(item => item.name));
  const current = await mongoose.connection.db.listCollections().toArray();
  for (const item of current) {
    if (INTERNAL.has(item.name)) continue;
    if (!targetNames.has(item.name)) await mongoose.connection.db.collection(item.name).deleteMany({});
  }
  for (const item of check.collections) {
    if (INTERNAL.has(item.name)) continue;
    await restoreCollection(
      mongoose.connection.db.collection(item.name),
      path.join(dir, `${item.name}.ndjson`),
      item.documents
    );
  }
  return check;
}

async function restoreUnlocked(value, confirmation, { files = false, request } = {}, lease) {
  const id = safeBackupId(value);
  if (!id || confirmation !== confirmationFor(id))
    throw Object.assign(new Error("Restore confirmation mismatch"), { code: "BACKUP_CONFIRMATION_MISMATCH" });
  const target = await inspect(id);
  if (!target.restorable)
    throw Object.assign(new Error(`Backup is not restorable: ${target.reason}`), { code: "BACKUP_NOT_RESTORABLE" });

  // Always create a full safety checkpoint before destructive writes. Never prune it here.
  const rollback = await createUnlocked({ pruneAfter: false, reason: `pre-restore:${id}` });
  try {
    lease?.assert();
    if (files) await restoreRuntime(id);
    await applyBackup(id);
    logger.warn("backup.restore_completed", { backupId: id, rollbackId: rollback.id });
    return { restored: id, rollbackId: rollback.id };
  } catch (error) {
    logger.error("backup.restore_failed", { backupId: id, rollbackId: rollback.id, error: error.message });
    try {
      lease?.assert();
      if (files) await restoreRuntime(rollback.id);
      await applyBackup(rollback.id);
      logger.warn("backup.rollback_completed", { rollbackId: rollback.id });
    } catch (rollbackError) {
      logger.error("backup.rollback_failed", { rollbackId: rollback.id, error: rollbackError.message });
      error.rollbackFailed = true;
    }
    throw error;
  }
}

async function checksumFile(file) {
  const sum = crypto.createHash("sha256");
  for await (const chunk of fsSync.createReadStream(file)) sum.update(chunk);
  return sum.digest("hex");
}
async function tarRuntime(output) {
  for (const dir of ["public/uploads", "public/custom"]) await ensureDir(path.join(ROOT, dir));
  await command("tar", ["-czf", output, "-C", ROOT, "public/uploads", "public/custom"]);
}
function command(program, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { stdio: ["ignore", "pipe", "pipe"] });
    let output = "",
      error = "";
    child.stdout.on("data", data => (output += data));
    child.stderr.on("data", data => (error += data));
    child.on("error", reject);
    child.on("close", code => (code === 0 ? resolve(output) : reject(new Error(error || program + " failed"))));
  });
}
async function restoreRuntime(id) {
  const info = JSON.parse(await fs.readFile(path.join(BACKUP_ROOT, id, "backup.json"), "utf8"));
  const archive = path.join(BACKUP_ROOT, id, "files.tar.gz");
  if (!info.files || (await checksumFile(archive)) !== info.files.sha256)
    throw new Error("Runtime files checksum mismatch");
  const entries = (await command("tar", ["-tzf", archive])).split("\n").filter(Boolean);
  if (entries.some(name => !/^public\/(uploads|custom)(?:\/|$)/.test(name) || name.split("/").includes("..")))
    throw new Error("Unsafe runtime archive");
  const listing = (await command("tar", ["-tvzf", archive])).split("\n").filter(Boolean);
  if (listing.some(line => !["-", "d"].includes(line[0])))
    throw new Error("Archive links or special files are not allowed");
  const stage = await fs.mkdtemp(path.join(BACKUP_ROOT, ".restore-"));
  try {
    await command("tar", ["-xzf", archive, "-C", stage, "--no-same-owner", "--no-same-permissions"]);
    async function assertFiles(dir) {
      for (const name of await fs.readdir(dir)) {
        const target = path.join(dir, name);
        const stat = await fs.lstat(target);
        if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory()))
          throw new Error("Unsafe runtime archive entry");
        if (stat.isDirectory()) await assertFiles(target);
      }
    }
    await assertFiles(stage);
    for (const directory of ["public/uploads", "public/custom"]) {
      const live = path.join(ROOT, directory),
        source = path.join(stage, directory);
      await fs.access(source);
      // Volume mount points must stay in place. Only replace their contents.
      await fs.mkdir(live, { recursive: true });
      for (const name of await fs.readdir(live)) await fs.rm(path.join(live, name), { recursive: true, force: true });
      for (const name of await fs.readdir(source))
        await fs.cp(path.join(source, name), path.join(live, name), { recursive: true });
    }
  } finally {
    await fs.rm(stage, { recursive: true, force: true });
  }
}
async function create(options = {}) {
  return operationLock.run("backup", async lease => {
    await require("./writeGate").drain(options.request);
    await require("./cron").drain(options.cronJobId);
    await require("./emailOutbox").drain();
    lease.assert();
    const result = await createUnlocked(options);
    if (require("./backupOffsite").settings().enabled)
      await require("./backupOffsite")
        .uploadUnlocked(result.id)
        .catch(error => logger.error("backup.offsite_failed", { error, alert: true }));
    return result;
  });
}
async function restore(id, confirmation, options = {}) {
  if (!safeBackupId(id) || confirmation !== confirmationFor(id))
    throw Object.assign(new Error("Restore confirmation mismatch"), { code: "BACKUP_CONFIRMATION_MISMATCH" });
  const check = await inspect(id);
  if (!check.restorable) throw Object.assign(new Error("Backup is not restorable"), { code: "BACKUP_NOT_RESTORABLE" });
  if (options.files && !check.filesRestorable)
    throw Object.assign(new Error("Runtime files are not restorable"), { code: "BACKUP_NOT_RESTORABLE" });
  return operationLock.run("restore", async lease => {
    await require("./writeGate").drain(options.request);
    lease.assert();
    await require("./cron").drain();
    await require("./emailOutbox").drain();
    const result = await restoreUnlocked(id, confirmation, options, lease);
    await mongoose.connection.db
      .collection("authsessions")
      .updateMany({ revokedAt: null }, { $set: { revokedAt: new Date() } });
    await require("./config").set("maintenance", true, "boolean", "Maintenance after restore");
    return result;
  });
}
const prune = keep => operationLock.run("prune", () => pruneUnlocked(keep));
const remove = id => operationLock.run("remove", () => removeUnlocked(id));
const removeOlderThan = days => operationLock.run("prune", () => removeOlderThanUnlocked(days));
const archive = id => operationLock.run("archive", () => archiveUnlocked(id));
module.exports = {
  create,
  list,
  prune,
  remove,
  removeOlderThan,
  archive,
  archiveUnlocked,
  inspect,
  restore,
  checksumFile,
  command,
  BACKUP_ROOT
};
