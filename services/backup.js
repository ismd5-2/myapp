/**
 * Sao lưu và phục hồi: xuất toàn bộ collection ra NDJSON + nén mã nguồn.
 * Trước khi phục hồi luôn tạo một checkpoint để có đường lùi.
 */
const fs = require("fs/promises");
const path = require("path");
const { spawn } = require("child_process");
const fsSync = require("fs");
const { Writable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { createGunzip } = require("node:zlib");
const readline = require("readline");
const crypto = require("crypto");
const { StringDecoder } = require("string_decoder");
const mongoose = require("mongoose");
const { EJSON } = require("bson");
const logger = require("./logger");
const AppError = require("./appError");
const library = require("./backupLibrary");
const catalog = require("./backupCatalog");
const adminPermissions = require("./adminPermissions");
const audit = require("./audit");
const {
  FORMAT_VERSION,
  safeBackupId,
  confirmationFor,
  validateManifest,
  preservesCollection,
  DATABASE_RESTORE_POLICY,
  TASK_CENTER_RESTORE_NOTICE_ID
} = require("./backupFormat");

const ROOT = path.resolve(__dirname, "..");
const BACKUP_ROOT = path.resolve(process.env.BACKUP_ROOT || path.join(ROOT, "backups"));
const DEFAULT_RETENTION = 14;
const operationLock = require("./operationLock");
const RUNTIME_DIRS = ["public/uploads", "public/custom", "addon-data", "locales/runtime"];
const RECOVERY_MANIFEST_VERSION = 1;
// Only host one-shot tools opt into these fixed, read-only binds. Normal
// backup creation and the app-owned control volume remain unchanged.
const RECOVERY_SNAPSHOT =
  !fsSync.existsSync("/run/ismd5-recovery/input") && fsSync.existsSync("/run/quangit-recovery/input")
    ? "/run/quangit-recovery/input"
    : "/run/ismd5-recovery/input";
const RECOVERY_CHECKPOINT =
  !fsSync.existsSync("/run/ismd5-recovery/checkpoint") && fsSync.existsSync("/run/quangit-recovery/checkpoint")
    ? "/run/quangit-recovery/checkpoint"
    : "/run/ismd5-recovery/checkpoint";
let recoverySnapshotId = null;
let recoveryCheckpointId = null;
function useRecoverySnapshot(value) {
  const id = safeBackupId(value);
  if (!id || id === recoveryCheckpointId) throw new Error("invalid_recovery_snapshot");
  recoverySnapshotId = id;
}
function useRecoveryCheckpoint(value) {
  const id = safeBackupId(value);
  if (!id || id === recoverySnapshotId) throw new Error("invalid_recovery_checkpoint");
  recoveryCheckpointId = id;
}
function isRecoverySnapshot(value) {
  const id = safeBackupId(value);
  return Boolean(id && (id === recoverySnapshotId || id === recoveryCheckpointId));
}
function backupDirectory(value) {
  const id = safeBackupId(value);
  if (!id) throw new Error("invalid_backup_id");
  if (id === recoverySnapshotId) return RECOVERY_SNAPSHOT;
  if (id === recoveryCheckpointId) return RECOVERY_CHECKPOINT;
  return path.join(BACKUP_ROOT, id);
}
const REQUIRED_RECOVERY_ENV = ["MONGO_URI", "JWT_SECRET", "TOTP_ENCRYPTION_KEY", "APP_NAME", "APP_URL"];
const OPTIONAL_RECOVERY_ENV = [
  "BACKUP_ENCRYPTION_KEY",
  "BACKUP_S3_ENDPOINT",
  "BACKUP_S3_REGION",
  "BACKUP_S3_BUCKET",
  "BACKUP_S3_PREFIX",
  "BACKUP_S3_ACCESS_KEY",
  "BACKUP_S3_SECRET_KEY",
  "REDIS_URL",
  "UPDATE_SSH_FINGERPRINT"
];

function stamp(date = new Date()) {
  return date.toISOString().replace(/:/g, "-").replace(".", "-");
}
async function ensureDir(dir) {
  await fs.mkdir(dir, { recursive: true });
}

async function exportCollection(collection, output, session, assert = () => {}) {
  assert();
  const handle = await fs.open(output, "w");
  let count = 0;
  let bytes = 0;
  const checksum = crypto.createHash("sha256");
  const codec = EJSON;
  let pending = [],
    buffered = 0;
  const throttle = catalog.throttle();
  async function flush() {
    if (!buffered) return;
    assert();
    await throttle(buffered);
    assert();
    await handle.writeFile(pending.length === 1 ? pending[0] : Buffer.concat(pending, buffered));
    pending = [];
    buffered = 0;
  }
  let checkedAt = -8 * 1024 ** 2;
  try {
    for await (const doc of collection.find({}, { session, batchSize: catalog.limits().batch })) {
      assert();
      const line = Buffer.from(`${codec.stringify(doc, { relaxed: false })}\n`);
      if (bytes + line.length - checkedAt >= 8 * 1024 ** 2) {
        await diskBudget(path.dirname(output), Math.max(line.length, 8 * 1024 ** 2));
        checkedAt = bytes;
      }
      assert();
      pending.push(line);
      buffered += line.length;
      if (buffered >= 256 * 1024) await flush();
      checksum.update(line);
      bytes += line.length;
      count += 1;
    }
    await flush();
  } finally {
    await handle.close();
  }
  return { documents: count, bytes, sha256: checksum.digest("hex") };
}

function releaseProgress() {
  let last = 0,
    phase = "";
  const releaseSha = require("./releaseIdentity").current().releaseSha;
  return stage =>
    async (bytes, completed = 0) => {
      const now = Date.now();
      if (phase === stage && now - last < 5000) return;
      last = now;
      phase = stage;
      // No filenames, collection names or credentials in the observation.
      await mongoose.connection.db
        .collection("taskcentersettings")
        .updateOne(
          { _id: "release-capture" },
          { $set: { stage, bytes, completed, releaseSha, at: now } },
          { upsert: true, maxTimeMS: 1500 }
        )
        .catch(() => {});
    };
}
async function exportMongo(target, assert = () => {}, progress = null) {
  assert();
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
  const studioChunks = collections.find(item => item.name === "studiosnapshotchunks");
  const ordered = collections.filter(item => item !== studioChunks);
  if (studioChunks) ordered.push(studioChunks);
  let exported = 0;
  // All cursors must share one server-selected snapshot, even when other
  // processes commit between collections. Propagate SnapshotTooOld to the caller.
  const session = mongoose.connection.getClient().startSession({ snapshot: true });
  try {
    for (const item of ordered) {
      assert();
      if (
        preservesCollection(item.name) ||
        item.name === "studiotransfers" ||
        item.name === "mcpdownloadcache" ||
        item.name === "mcpchatgpts"
      )
        continue;
      const metadata = collections.find(value => value.name === item.name);
      const indexes = await mongoose.connection.db.collection(item.name).indexes();
      const data = await exportCollection(
        mongoose.connection.db.collection(item.name),
        path.join(target, `${item.name}.ndjson`),
        session,
        assert
      );
      exported += data.bytes;
      if (progress) await progress("mongo")(exported, manifest.collections.length + 1);
      manifest.collections.push({
        name: item.name,
        ...data,
        indexes: EJSON.serialize(indexes, { relaxed: false }),
        options: EJSON.serialize(metadata.options || {}, { relaxed: false })
      });
    }
  } finally {
    await session.endSession();
  }
  assert();
  await fs.writeFile(path.join(target, "manifest.json"), JSON.stringify(manifest, null, 2));
  return manifest;
}

async function diskBudget(directory, bytes) {
  const reserved = await require("./backupTransfer").reservedBytes();
  if (
    !Number.isSafeInteger(bytes) ||
    bytes < 0 ||
    !Number.isSafeInteger(reserved) ||
    reserved < 0 ||
    !Number.isSafeInteger(bytes + reserved)
  )
    throw new (require("./appError"))(409, "admin.backup_capacity");
  await require("./backupUploadPolicy").requireSpace(directory, bytes + reserved);
}

// An exit-zero tar process is not, by itself, proof that its gzip stream has
// a complete footer and valid CRC. Check before publishing or signing it.
async function assertGzipComplete(file, assert = () => {}, maxBytes = Number.MAX_SAFE_INTEGER) {
  assert();
  let expanded = 0;
  await pipeline(
    fsSync.createReadStream(file),
    createGunzip(),
    new Writable({
      write(chunk, _encoding, done) {
        try {
          assert();
          expanded += chunk.length;
          if (!Number.isSafeInteger(expanded) || expanded > maxBytes) throw new Error("backup_expansion_limit");
          done();
        } catch (error) {
          done(error);
        }
      }
    })
  );
  assert();
  return expanded;
}

async function streamArchive(args, output, cwd = ROOT, assert = () => {}, release = null) {
  assert();
  let handle,
    child,
    completion,
    owned = false,
    written = 0,
    checkedAt = -8 * 1024 ** 2;
  try {
    // Open before spawning: a short-lived tar can exit while open() is pending.
    // Node may then drain unread stdout, leaving an empty or truncated archive.
    handle = await fs.open(output, "wx", 0o600);
    owned = true;
    assert();
    if (release) args = ["-cf", ...args.slice(1)];
    const [program, argv] = catalog.archiveCommand(args);
    child = spawn(program, argv, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    // Lower tar/gzip scheduling priority without changing the web process.
    if (child.pid)
      try {
        require("node:os").setPriority(child.pid, catalog.limits().nice);
      } catch {
        /* host may manage scheduling */
      }
    const throttle = catalog.throttle();
    let error = "";
    child.stderr.on("data", chunk => {
      error = (error + chunk.toString()).slice(-65536);
    });
    completion = new Promise((resolve, reject) => {
      child.on("error", reject);
      child.on("close", code => (code === 0 ? resolve() : reject(new Error(error || `tar exited ${code}`))));
    });
    completion.catch(() => {});
    // Use one bounded zlib stream for a release checkpoint. Other backup
    // paths retain tar's default compression and error handling.
    const gzip = release ? require("node:zlib").createGzip({ level: 1 }) : null;
    const compressed = gzip ? pipeline(child.stdout, gzip) : null;
    compressed?.catch(() => {});
    for await (const chunk of gzip || child.stdout) {
      assert();
      if (written - checkedAt >= 8 * 1024 ** 2) {
        await diskBudget(path.dirname(output), 8 * 1024 ** 2);
        checkedAt = written;
        if (release) await release(written);
      }
      assert();
      await throttle(chunk.length);
      assert();
      await handle.writeFile(chunk);
      written += chunk.length;
    }
    await compressed;
    await completion;
    await handle.close();
    handle = null;
    return await assertGzipComplete(output, assert);
  } catch (failure) {
    // Validation can fail after tar has exited; never signal a reused PID.
    if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    await completion?.catch(() => {});
    if (handle) {
      await handle.close().catch(() => {});
      handle = null;
    }
    if (owned) await fs.rm(output, { force: true }).catch(() => {});
    throw failure;
  } finally {
    await handle?.close();
  }
}

function tarSource(output, assert = () => {}, release = null) {
  const args = [
    "-czf",
    "-",
    "--exclude=backups",
    "--exclude=node_modules",
    "--exclude=.git",
    "--exclude=.env",
    "--exclude=.env*",
    "--exclude=public/uploads",
    "--exclude=public/custom",
    "--exclude=addon-data",
    "--exclude=locales/runtime",
    "--exclude=nginx-error-pages",
    "."
  ];
  return streamArchive(args, output, ROOT, assert, release);
}

// Only used on a private directory populated by the bounded GitHub reader.
function archiveSourceDirectory(directory, output, assert = () => {}) {
  return streamArchive(["-czf", "-", "."], output, directory, assert);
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

async function recoveryFootprint({ readOnly = false } = {}) {
  const runtimeRoots = new Set(RUNTIME_DIRS);
  async function tarBytes(directory, relative = "", source = false) {
    let total = 1024;
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const name = relative ? relative + "/" + entry.name : entry.name;
      if (
        source &&
        (["backups", "node_modules", ".git", "nginx-error-pages"].includes(entry.name) ||
          entry.name.startsWith(".env") ||
          runtimeRoots.has(name))
      )
        continue;
      const target = path.join(directory, entry.name);
      total += 512 + (Buffer.byteLength(name) > 100 ? 1024 : 0);
      if (entry.isDirectory()) total += await tarBytes(target, name, source);
      else if (entry.isFile()) total += Math.ceil((await fs.stat(target)).size / 512) * 512;
      else throw new Error("backup_unsafe_type");
    }
    return total;
  }
  let runtimeBytes = 0;
  for (const root of RUNTIME_DIRS) {
    if (readOnly) {
      if (!(await fs.stat(path.join(ROOT, root)).catch(() => null))) continue;
    } else await ensureDir(path.join(ROOT, root));
    runtimeBytes += await tarBytes(path.join(ROOT, root), root);
  }
  const sourceBytes = await tarBytes(ROOT, "", true);
  const stats = await mongoose.connection.db.command({ dbStats: 1, scale: 1 });
  if (!Number.isSafeInteger(stats.dataSize) || stats.dataSize < 0) throw new Error("backup_database_capacity_unknown");
  // The checkpoint estimate can grow after preview; writers enforce live reserves.
  const databaseBytes = stats.dataSize * 8;
  return {
    sourceBytes,
    runtimeBytes,
    databaseBytes,
    checkpointBytes: Math.ceil((sourceBytes + runtimeBytes) * 1.01) + databaseBytes + 16 * 1024 ** 2
  };
}

async function count() {
  await ensureDir(BACKUP_ROOT);
  return (await fs.readdir(BACKUP_ROOT, { withFileTypes: true })).filter(
    item => item.isDirectory() && safeBackupId(item.name)
  ).length;
}

async function search({ q, cursor = null } = {}) {
  await ensureDir(BACKUP_ROOT);
  const ids = (await fs.readdir(BACKUP_ROOT, { withFileTypes: true }))
    .filter(x => x.isDirectory() && safeBackupId(x.name) && x.name.includes(q) && (!cursor || x.name < cursor))
    .map(x => x.name)
    .sort()
    .reverse();
  return { items: ids.slice(0, 10).map(id => ({ id, title: id })), nextCursor: ids.length > 10 ? ids[9] : null };
}
async function list({ readOnly = false, includeSize = true } = {}) {
  if (!readOnly) await ensureDir(BACKUP_ROOT);
  const entries = await fs.readdir(BACKUP_ROOT, { withFileTypes: true }).catch(error => {
    if (readOnly && error.code === "ENOENT") return [];
    throw error;
  });
  const result = [];
  for (const entry of entries.filter(x => x.isDirectory() && safeBackupId(x.name))) {
    const dir = path.join(BACKUP_ROOT, entry.name);
    let item;
    try {
      item = JSON.parse(await fs.readFile(path.join(dir, "backup.json"), "utf8"));
      if (!item || (item.id && item.id !== entry.name)) throw new Error("backup_id_mismatch");
      item.id = entry.name;
    } catch {
      item = { id: entry.name };
    }
    if (includeSize)
      item.sizeBytes = await catalog.size(dir, entry.name, { measure: true, readOnly }).catch(() => null);
    result.push(item);
  }
  return result.sort((a, b) => String(b.id).localeCompare(String(a.id)));
}

// The legacy list remains for recovery/retention consumers. Inventory only
// measures the selected page, rather than recursively sizing every archive.
async function page({
  limit = 10,
  cursor = null,
  offset = null,
  pattern = null,
  filters = null,
  readOnly = false
} = {}) {
  if (!readOnly) await ensureDir(BACKUP_ROOT);
  const entries = await catalog.entries().catch(error => {
    if (readOnly && error.code === "ENOENT") return [];
    throw error;
  });
  const ids = entries
    .filter(entry => entry.isDirectory() && safeBackupId(entry.name))
    .map(entry => entry.name)
    .sort((a, b) => b.localeCompare(a))
    .filter(id => (!cursor || id.localeCompare(cursor) < 0) && (!pattern || pattern.test(id)));
  const inventory = require("./backupInventory");
  const filter = filters ? inventory.filters(filters) : null;
  const items = [];
  const start = offset ?? 0;
  let total = 0;
  for (const id of ids) {
    if (!filter && (total < start || items.length >= limit)) {
      total++;
      continue;
    }
    const dir = path.join(BACKUP_ROOT, id);
    const item = await inventory.metadata(dir, id);
    if (!inventory.matches(item, filter)) continue;
    if (total++ < start) continue;
    if (items.length >= limit) {
      if (offset === null) break;
      continue;
    }
    const [sizeBytes, evidence] = await Promise.all([
      catalog.size(dir, id, { readOnly }).catch(() => null),
      inventory.evidence(id)
    ]);
    items.push({ ...item, sizeBytes, evidence });
  }
  if (offset !== null) return { items, total };
  return { items, nextCursor: total > limit ? items.at(-1).id : null };
}

async function pruneUnlocked(
  keep = Number(process.env.BACKUP_RETENTION_COUNT || DEFAULT_RETENTION),
  assert = () => {}
) {
  const safeKeep = Number.isInteger(keep) && keep >= 1 ? keep : DEFAULT_RETENTION;
  const result = await cleanLocal({ keep: safeKeep, assert });
  if (result.removed.length || result.retained.length)
    logger.info("backup.pruned", {
      count: result.removed.length,
      retained: result.retained.length,
      replacement: result.replacement
    });
  return result;
}

async function removeUnlocked(value, assert = () => {}) {
  assert();
  const id = safeBackupId(value);
  if (!id) return false;
  const dir = path.join(BACKUP_ROOT, id);
  if ((await require("./backupControl").protectedBackup(id)) || (await library.pins("local")).has(id)) return false;
  try {
    await fs.access(dir);
  } catch {
    return false;
  }
  assert();
  await fs.rm(path.join(BACKUP_ROOT, id + ".download.tar.gz"), { force: true });
  assert();
  await fs.rm(dir, { recursive: true, force: true });
  logger.info("backup.deleted", { backupId: id });
  return true;
}

function retentionPolicy(items, before, keep) {
  const protectedIds = new Map(items.slice(0, keep).map(item => [item.id, "newest"]));
  const restorable = items.find(item => validateManifest(item.database).restorable);
  if (restorable) protectedIds.set(restorable.id, "restorable");
  const last = require("./backupControl").lastVerifiedLocal();
  if (last) protectedIds.set(last, "verified");
  const eligible = items.filter(
    item => before === null || (item.createdAt && new Date(item.createdAt).getTime() < before)
  );
  return { protectedIds, eligible };
}

function cleanupCandidates(items, before, keep = 1) {
  const { protectedIds, eligible } = retentionPolicy(items, before, Math.max(1, keep));
  return eligible.filter(item => !protectedIds.has(item.id));
}

// Choose the newest proven replacement once. A freshly published but unverified
// backup must not displace yesterday's recovery point. Recheck before each removal.
async function cleanupPlan({ before = null, keep = 1, assert = () => {}, rules = null } = {}) {
  const control = require("./backupControl");
  const items = await list({ readOnly: true, includeSize: false });
  for (const item of items) {
    if (!item.database?.collections) {
      try {
        item.database = JSON.parse(
          await fs.readFile(path.join(backupDirectory(item.id), "mongodb", "manifest.json"), "utf8")
        );
      } catch {
        /* No usable fallback manifest. */
      }
    }
  }
  const { protectedIds, eligible } = retentionPolicy(items, before, Math.max(1, keep));
  rules ??= await library.policy("local");
  for (const id of await library.pins("local")) protectedIds.set(id, "pinned");
  if (rules.enabled) for (const id of library.keepSet(items, rules)) protectedIds.set(id, "calendar");
  for (const id of await control.protectedBackupIds()) protectedIds.set(id, "recoveryJob");
  let replacement = null;
  if (eligible.some(item => !protectedIds.has(item.id))) {
    for (const item of items) {
      assert();
      if (!(await control.canReplaceArchivedBackup(item.id))) continue;
      const proof = await control.verification(item.id);
      if (proof?.result?.success && proof.result.recoveryReady) {
        replacement = item.id;
        break;
      }
    }
  }
  const candidates = [],
    retained = [];
  const kept = new Set(items.slice(0, keep).map(item => item.id));
  for (const item of eligible) {
    const reason = protectedIds.get(item.id) || (!replacement || item.id >= replacement ? "verification" : null);
    if (!reason) candidates.push(item);
    else if (!kept.has(item.id)) retained.push({ id: item.id, reason });
  }
  return { candidates, retained, replacement, calendar: rules.enabled };
}

async function reviewPrune(keep, assert, approve) {
  const control = require("./backupControl");
  const limit = require("./backupRetentionPlan").batch;
  const plan = await cleanupPlan({ keep, assert });
  const receipt = plan.replacement && (await control.verificationReceipt(plan.replacement));
  plan.proof = receipt?.digest || null;
  for (const item of plan.candidates.slice(0, limit)) {
    assert();
    item.bytes = await directoryBytes(backupDirectory(item.id));
    item.identity = await control.archiveFingerprint(item.id);
    if (!item.identity) throw new (require("./appError"))(409, "recovery_center.prune_changed");
  }
  const preview = await approve(plan);
  if (preview) return preview;
  return cleanLocal({ keep, assert, limit, approved: plan });
}

async function cleanLocal({ before = null, keep, assert, limit = Infinity, approved = null }) {
  const control = require("./backupControl");
  const rules = await library.policy("local");
  const { candidates, retained, replacement, calendar } =
    approved || (await cleanupPlan({ before, keep: rules.enabled ? 1 : keep, assert, rules }));
  if (calendar) limit = Math.min(limit, 50);
  const removed = [];
  for (const { id, identity } of candidates.slice(0, limit)) {
    assert();
    if (
      approved &&
      ((await control.archiveFingerprint(id)) !== identity ||
        (await control.verificationReceipt(replacement))?.digest !== approved.proof)
    )
      throw new (require("./appError"))(409, "recovery_center.prune_changed");
    if (id === control.lastVerifiedLocal() || !(await control.canReplaceArchivedBackup(replacement)))
      throw new (require("./appError"))(409, "admin.backup_not_restorable");
    if (calendar) {
      if (Number(process.env.CLUSTER_EXPECTED_NODES || 1) !== 1)
        throw new AppError(409, "admin.backup_single_node_required");
      await audit.record(
        null,
        { action: "backup.calendar_archive", resource: "backup", target: id, metadata: { replacement } },
        { strict: true }
      );
      await require("./backupTrash").createStore(BACKUP_ROOT).move(id, assert);
      removed.push(id);
    } else if (await removeUnlocked(id, assert)) removed.push(id);
    else retained.push({ id, reason: "busy" });
  }
  return {
    removed,
    retained,
    replacement,
    remaining: Math.max(0, candidates.length - limit),
    skipped: Math.min(limit, candidates.length) - removed.length
  };
}
async function removeOlderThanUnlocked(days = 30, { before: fixedBefore, assert = () => {}, keep = 1 } = {}) {
  const safeDays = Number.isInteger(Number(days)) && Number(days) >= 1 && Number(days) <= 3650 ? Number(days) : 30;
  const before = fixedBefore ? new Date(fixedBefore).getTime() : Date.now() - safeDays * 24 * 60 * 60 * 1000;
  const { removed, ...details } = await cleanLocal({ before, keep, assert, limit: 100 });
  return { ...details, deleted: removed.length, ids: removed, retentionDays: safeDays, before: new Date(before) };
}

function tarBackup(output, id, assert = () => {}) {
  return streamArchive(["-czf", "-", "-C", BACKUP_ROOT, id], output, ROOT, assert);
}

async function archiveUnlocked(value, { assert = () => {} } = {}) {
  assert();
  const id = safeBackupId(value);
  if (!id) return null;
  const check = await inspect(id);
  if (!check.exists) return null;
  await cleanupBackupStaging(assert);
  const output = path.join(BACKUP_ROOT, id + ".download." + crypto.randomUUID() + ".tar.gz");
  const temporary = path.join(BACKUP_ROOT, ".archive-" + crypto.randomUUID() + ".tmp");
  try {
    await tarBackup(temporary, id, assert);
    assert();
    // Private downloads outlive the staging lease and are released by their own consumer.
    await fs.rename(temporary, output);
  } finally {
    await fs.rm(temporary, { force: true });
  }
  return { id, path: output, filename: "backup-" + id + ".tar.gz", cleanup: () => fs.rm(output, { force: true }) };
}

// Called only while holding the shared backup/restore lease. A killed process
// can leave private capture or archive stages; remove only our reserved names.
async function cleanupBackupStaging(assert) {
  const uuid = "[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}";
  const capture = new RegExp("^\\.capture-" + uuid + "$");
  const archive = new RegExp("^\\.archive-" + uuid + "\\.tmp$");
  for (const entry of await fs.readdir(BACKUP_ROOT, { withFileTypes: true })) {
    assert();
    const target = path.join(BACKUP_ROOT, entry.name);
    if ((entry.isDirectory() && capture.test(entry.name)) || (entry.isFile() && archive.test(entry.name))) {
      await fs.rm(target, { recursive: true, force: true });
    } else if (entry.isDirectory() && safeBackupId(entry.name)) {
      // A kill between mkdir and rename can leave an empty ID reservation.
      // Only remove an old, unprotected, still-empty real directory; never
      // recursively remove a backup or follow a symlink.
      const stat = await fs.lstat(target).catch(() => null);
      if (
        stat?.isDirectory() &&
        Date.now() - stat.mtimeMs > 24 * 60 * 60 * 1000 &&
        !(await fs.readdir(target).catch(() => ["unreadable"])).length &&
        !(await require("./backupControl").protectedBackup(entry.name))
      ) {
        assert();
        await fs.rmdir(target).catch(error => {
          if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(error.code)) throw error;
        });
      }
    }
  }
}

async function createUnlocked(
  {
    incremental = false,
    pruneAfter = true,
    reason = "manual",
    sourceArchive = null,
    sourceArchiveSha256 = null,
    application = null
  } = {},
  assert = () => {},
  onPublished = () => {},
  checkFleet = null
) {
  if (sourceArchiveSha256 !== null && (!sourceArchive || !/^[a-f0-9]{64}$/.test(sourceArchiveSha256)))
    throw new Error("backup_source_checksum_invalid");
  assert();
  const started = Date.now();
  const id = stamp() + "-" + String(crypto.randomInt(1000000)).padStart(6, "0");
  await ensureDir(BACKUP_ROOT);
  await cleanupBackupStaging(assert);
  assert();
  // Keep incomplete artifacts in a hidden stage. Only after validation do we
  // reserve the final id and atomically publish the completed directory.
  const dir = path.join(BACKUP_ROOT, ".capture-" + crypto.randomUUID());
  await fs.mkdir(dir, { mode: 0o700 });
  const target = path.join(BACKUP_ROOT, id);
  let reserved = false;
  try {
    const start = performance.now();
    const progress = reason === "before-aws-source-release" ? releaseProgress() : null;
    const checksum = captureChecksums(assert);
    const database = await exportMongo(path.join(dir, "mongodb"), assert, progress);
    const mongoDone = performance.now();
    const sourcePath = path.join(dir, "source.tar.gz");
    const filesPath = path.join(dir, "files.tar.gz");
    let copiedSourceSha256 = null,
      rawSource;
    if (sourceArchive) {
      assert();
      await diskBudget(dir, (await fs.stat(sourceArchive)).size);
      assert();
      await fs.copyFile(sourceArchive, sourcePath);
      // A previously inspected external source could have changed before the
      // copy. Bound its expansion just as the upload verifier does.
      const policy = require("./backupUploadPolicy");
      const available = await policy.available(dir),
        reserved = await require("./backupTransfer").reservedBytes();
      if (![available, reserved].every(value => Number.isSafeInteger(value) && value >= 0))
        throw new (require("./appError"))(409, "admin.backup_capacity");
      const maxBytes = Math.min(policy.policy().maxExpandedBytes || Number.MAX_SAFE_INTEGER, available - reserved);
      if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0)
        throw new (require("./appError"))(409, "admin.backup_capacity");
      rawSource = await assertGzipComplete(sourcePath, assert, maxBytes);
      if (sourceArchiveSha256) {
        copiedSourceSha256 = await checksum(sourcePath);
        if (copiedSourceSha256 !== sourceArchiveSha256) throw new Error("backup_source_checksum_mismatch");
      }
    } else rawSource = await tarSource(sourcePath, assert, progress && progress("source"));
    const sourceDone = performance.now();
    if (incremental) {
      const point = await require("./backupIncremental").publish({
        dir,
        sourceRoot: ROOT,
        id,
        database,
        assert,
        budget: diskBudget,
        started
      });
      onPublished(point);
      return point;
    }
    const rawFiles = await tarRuntime(filesPath, assert, progress && progress("files"));
    const source = {
      bytes: (await fs.stat(sourcePath)).size,
      sha256: await checksum(sourcePath)
    };
    const files = {
      bytes: (await fs.stat(filesPath)).size,
      sha256: await checksum(filesPath),
      paths: [...RUNTIME_DIRS]
    };
    const info = {
      savedBytes: Math.max(0, rawSource + rawFiles - source.bytes - files.bytes),
      source,
      files,
      id,
      createdAt: new Date().toISOString(),
      reason,
      database,
      timings: {
        mongoMs: Math.round(mongoDone - start),
        sourceMs: Math.round(sourceDone - mongoDone),
        filesAndHashMs: Math.round(performance.now() - sourceDone)
      },
      recoveryManifest: "recovery.json"
    };
    assert();
    await fs.writeFile(path.join(dir, "backup.json"), JSON.stringify(info, null, 2));
    if (progress) await progress("verify")(source.bytes + files.bytes, 2);
    await writeRecoveryManifest(dir, info, application, assert, checksum);
    await require("./backupControl").signBackup(dir);
    if (checkFleet) await checkFleet();
    assert();
    // Preserve mkdir's no-clobber behavior even if a generated id collides.
    // The empty reservation has no restorable metadata until the atomic rename.
    await fs.mkdir(target, { mode: 0o700 });
    reserved = true;
    assert();
    await fs.rename(dir, target);
    reserved = false;
    await catalog
      .size(target, id, { measure: true })
      .catch(() => logger.warn("backup.size_index_pending", { backupId: id }));
    onPublished(info);
    require("./realtime").emitLocalPermission("backups.read", "backup:changed", {});
    if (pruneAfter) {
      try {
        await pruneUnlocked(undefined, assert);
      } catch (error) {
        // Retention is best-effort once the backup is visible. A lost fence
        // still propagates as an explicitly unconfirmed publication.
        assert();
        logger.warn("backup.prune_failed", { backupId: id, code: error.code || "prune_failed" });
      }
    }
    assert();
    return info;
  } catch (error) {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    // Only remove our empty reservation, never a nonempty published backup.
    if (reserved) await fs.rmdir(target).catch(() => {});
    throw error;
  }
}

// Expand into the original portable format. No recovery reader needs to
// know how incremental files were stored or follow a parent chain.
async function expandPoint(id, fence) {
  assertSingleNode();
  return operationLock.run("backup-expand", async lease => {
    const assert = () => {
      lease.assert();
      fence();
    };
    const incremental = require("./backupIncremental");
    const data = await incremental.verify(id, assert);
    const src = incremental.point(id),
      target = backupDirectory(id);
    await cleanupBackupStaging(assert);
    const dir = path.join(BACKUP_ROOT, ".capture-" + crypto.randomUUID());
    await fs.mkdir(dir, { mode: 0o700 });
    let reserved = false;
    try {
      const database = data.database;
      const sourceFile = path.join(dir, "source.tar.gz");
      const bytes = (await fs.stat(path.join(src, "source.tar.gz"))).size;
      await diskBudget(dir, bytes + database.collections.reduce((sum, row) => sum + row.bytes, 0));
      await fs.copyFile(path.join(src, "source.tar.gz"), sourceFile);
      await ensureDir(path.join(dir, "mongodb"));
      for (const item of database.collections) {
        assert();
        const relative = path.join("mongodb", item.name + ".ndjson");
        await fs.copyFile(path.join(src, relative), path.join(dir, relative));
      }
      await fs.writeFile(path.join(dir, "mongodb/manifest.json"), JSON.stringify(database, null, 2));
      const archive = path.join(dir, "files.tar.gz");
      await streamArchive(["-czf", "-", "-C", path.join(src, "runtime"), ...RUNTIME_DIRS], archive, ROOT, assert);
      const checksum = captureChecksums(assert);
      const inventory = await verifyArchive(archive, { extract: true, includeInventory: true, assert });
      const digests = new Map(data.files.map(row => [row.name, row.digest]));
      if (inventory.rows.length !== digests.size || inventory.rows.some(row => digests.get(row.name) !== row.sha256))
        throw new AppError(409, "admin.backup_not_restorable");
      const info = {
        id,
        createdAt: data.createdAt,
        database,
        reason: "incremental",
        source: { bytes, sha256: data.source },
        files: {
          bytes: (await fs.stat(archive)).size,
          sha256: await checksum(archive),
          paths: [...RUNTIME_DIRS]
        },
        recoveryManifest: "recovery.json"
      };
      await fs.writeFile(path.join(dir, "backup.json"), JSON.stringify(info, null, 2));
      await writeRecoveryManifest(dir, info, data.application, assert, checksum);
      await require("./backupControl").signBackup(dir);
      const check = await inspectDirectory(dir, id);
      if (!check.recoveryReady || !check.provenance?.trusted) throw new AppError(409, "admin.backup_not_restorable");
      assert();
      await fs.mkdir(target, { mode: 0o700 });
      reserved = true;
      assert();
      await fs.rename(dir, target);
      reserved = false;
      await catalog.size(target, id, { measure: true }).catch(() => {});
      return { id, requiresVerification: true };
    } finally {
      if (reserved) await fs.rmdir(target).catch(() => {});
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
}
async function inspectDirectory(dir, expectedId = "") {
  const id = safeBackupId(expectedId || path.basename(dir));
  if (!id) return { exists: false, restorable: false, reason: "invalid_id" };
  try {
    const info = JSON.parse(await fs.readFile(path.join(dir, "backup.json"), "utf8"));
    if (info.id && info.id !== id) return { exists: true, id, restorable: false, reason: "backup_id_mismatch" };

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

    const checksum = captureChecksums();
    const verifyFile = async (filename, metadata) => {
      if (!metadata?.sha256) return false;
      try {
        const file = path.join(dir, filename);
        const stat = await fs.stat(file);
        return (
          stat.isFile() &&
          (metadata.bytes === undefined || stat.size === metadata.bytes) &&
          (await checksum(file)) === metadata.sha256
        );
      } catch {
        return false;
      }
    };

    const filesRestorable = await verifyFile("files.tar.gz", info.files);
    const sourceRestorable = await verifyFile("source.tar.gz", info.source);
    const recovery = await checkRecoveryArtifacts(dir, id, checksum);
    if (recovery.present && !recovery.valid && validation.restorable) {
      validation.restorable = false;
      validation.reason = recovery.reason;
      if (recovery.artifact) validation.artifact = recovery.artifact;
    }

    return {
      filesRestorable,
      sourceRestorable,
      recoveryReady: validation.restorable && recovery.valid && filesRestorable && sourceRestorable,
      recovery: recovery.valid ? recovery.manifest : null,
      recoveryReason: recovery.valid ? null : recovery.reason,
      source: info.source || null,
      files: info.files || null,
      exists: true,
      id,
      createdAt: info.createdAt,
      reasonLabel: info.reason || "",
      provenance: await require("./backupControl").provenance(dir),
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

async function inspect(value) {
  const id = safeBackupId(value);
  if (!id) return { exists: false, restorable: false, reason: "invalid_id" };
  return inspectDirectory(backupDirectory(id), id);
}

// Measure only the validated files the host must freeze. In particular, do not
// copy unrelated app-writable NDJSON or an unverified optional archive into the
// root-private filesystem. The host independently rejects links and rechecks
// the authenticated digest after copying, so these stats are only an estimate.
async function snapshotFootprint(value, inspected = null) {
  const id = safeBackupId(value);
  if (!id) throw new Error("invalid_backup_id");
  const info = inspected || (await inspect(id));
  if (!info.restorable || !Array.isArray(info.collections)) throw new Error("invalid_backup");
  const directory = backupDirectory(id);
  for (const folder of [directory, path.join(directory, "mongodb")]) {
    if (!(await fs.lstat(folder)).isDirectory()) throw new Error("invalid_snapshot_file");
  }
  const names = ["backup.json", "mongodb/manifest.json"];
  if (info.sourceRestorable) names.push("source.tar.gz");
  if (info.filesRestorable) names.push("files.tar.gz");
  for (const name of ["recovery.json", "signature.json"]) {
    try {
      await fs.lstat(path.join(directory, name));
      names.push(name);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  const collections = new Set();
  for (const item of info.collections) {
    if (!/^[A-Za-z0-9_.-]{1,120}$/.test(item.name || "") || collections.has(item.name))
      throw new Error("invalid_backup");
    collections.add(item.name);
    names.push("mongodb/" + item.name + ".ndjson");
  }
  if (names.length > 10000) throw new Error("invalid_backup");
  let bytes = 0,
    databaseBytes = 0;
  for (const name of names) {
    const stat = await fs.lstat(path.join(directory, name));
    if (!stat.isFile() || !Number.isSafeInteger(stat.size) || stat.size < 0) throw new Error("invalid_snapshot_file");
    bytes += stat.size;
    if (name.startsWith("mongodb/") && name.endsWith(".ndjson")) databaseBytes += stat.size;
    if (!Number.isSafeInteger(bytes) || !Number.isSafeInteger(databaseBytes)) throw new Error("invalid_snapshot_file");
  }
  return { bytes, databaseBytes, files: names.sort() };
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
      if (pending.length > 128 * 1024 ** 2 || lines.some(line => line.length > 128 * 1024 ** 2))
        throw new Error("document_too_large");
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

async function restoreCollection(collection, file, expected, lease) {
  lease?.assert();
  await collection.deleteMany({});
  const input = fsSync.createReadStream(file, { encoding: "utf8" });
  const lines = readline.createInterface({ input, crlfDelay: Infinity });
  let batch = [];
  let batchBytes = 0;
  const flush = async () => {
    if (!batch.length) return;
    lease?.assert();
    await require("./backupUploadPolicy").databaseSpace(mongoose.connection.db, Math.max(batchBytes, 8 * 1024 ** 2));
    await collection.insertMany(batch, { ordered: true });
    batch = [];
    batchBytes = 0;
  };
  let count = 0;
  for await (const line of lines) {
    if (!line.trim()) continue;
    const size = Buffer.byteLength(line);
    if (size > 128 * 1024 ** 2) throw new Error("document_too_large");
    if (batchBytes + size > 8 * 1024 ** 2) await flush();
    batch.push(EJSON.parse(line, { relaxed: false }));
    batchBytes += size;
    count += 1;
    if (batch.length >= 500) {
      await flush();
    }
  }
  await flush();
  if (count !== expected)
    throw Object.assign(new Error(`Backup document count mismatch: ${collection.collectionName}`), {
      code: "BACKUP_COUNT_MISMATCH"
    });
}

async function markTaskCenterRestoreBoundary(lease) {
  // Persist the warning before any business-data mutation. It deliberately
  // survives both successful restore and rollback/crash rescue: neither a
  // healthy reconcile loop nor a rollback proves historical projections match
  // restored native engines. The marker is not a user-editable setting.
  const db = mongoose.connection.db;
  lease?.assert();
  await db.collection("taskcentersettings").updateOne(
    { _id: TASK_CENTER_RESTORE_NOTICE_ID },
    {
      $set: {
        policy: DATABASE_RESTORE_POLICY,
        lastAttemptAt: new Date(),
        dispatchPolicy: require("./recoveryDispatch").policy,
        dispatchState: "held",
        dispatchId: crypto.randomBytes(16).toString("hex")
      },
      $unset: { reviewedFor: "", reviewedBy: "", reviewedAt: "", releasedAt: "", releasedBy: "", releaseAuditId: "" }
    },
    { upsert: true }
  );
  lease?.assert();
  // Preserve IDs, counters, history and indexes, but visibly distinguish all
  // retained projections from authoritative native state after a rewind.
  // An accepted authoritative observation may later clear the stale flag.
  await db.collection("systemtasks").updateMany({ stale: { $ne: true } }, { $set: { stale: true } });
  lease?.assert();
}

async function applyBackup(
  id,
  lease,
  { markBoundary = true, beforeWrite = () => {}, only = null, rollback = false } = {}
) {
  const check = await inspect(id);
  if (!check.restorable)
    throw Object.assign(new Error(`Backup is not restorable: ${check.reason}`), { code: "BACKUP_NOT_RESTORABLE" });
  if (markBoundary) await markTaskCenterRestoreBoundary(lease);
  const dir = path.join(backupDirectory(id), "mongodb");
  const targetNames = new Set(check.collections.map(item => item.name));
  if (only && !targetNames.has(only)) {
    if (!rollback) throw new AppError(409, "admin.backup_not_restorable");
    lease.assert();
    beforeWrite();
    await mongoose.connection.db
      .collection(only)
      .drop()
      .catch(error => {
        if (error.codeName !== "NamespaceNotFound") throw error;
      });
    return check;
  }
  const current = only ? [] : await mongoose.connection.db.listCollections().toArray();
  for (const item of current) {
    lease?.assert();
    // An absent collection means "clear" only for business data. Task Center
    // history must stay with the live SystemTask sequence counters.
    if (preservesCollection(item.name)) continue;
    if (!targetNames.has(item.name)) {
      beforeWrite();
      await mongoose.connection.db.collection(item.name).deleteMany({});
    }
  }
  for (const item of check.collections) {
    if (only && only !== item.name) continue;
    lease?.assert();
    // Legacy v2 archives can contain Task Center data. Validate it like any
    // other archive content, but never drop, replace or import it into live DB.
    if (preservesCollection(item.name)) continue;
    beforeWrite();
    if (Array.isArray(item.indexes)) {
      await mongoose.connection.db
        .collection(item.name)
        .drop()
        .catch(error => {
          if (error.codeName !== "NamespaceNotFound") throw error;
        });
      await mongoose.connection.db.createCollection(item.name, EJSON.deserialize(item.options || {}));
    }
    await restoreCollection(
      mongoose.connection.db.collection(item.name),
      path.join(dir, `${item.name}.ndjson`),
      item.documents,
      lease
    );
    for (const index of EJSON.deserialize(item.indexes || [])) {
      if (index.name === "_id_") continue;
      const { key, v, ns, ...options } = index;
      lease?.assert();
      await require("./backupUploadPolicy").databaseSpace(
        mongoose.connection.db,
        Math.max(item.bytes || 0, 8 * 1024 ** 2)
      );
      await mongoose.connection.db.collection(item.name).createIndex(key, options);
    }
    if (only) {
      const target = mongoose.connection.db.collection(only);
      const indexNames = new Set((await target.indexes()).map(row => row.name));
      if (
        (await target.countDocuments({})) !== item.documents ||
        item.indexes?.some(index => !indexNames.has(index.name))
      )
        throw new Error("backup_restore_mismatch");
    }
  }
  if (!only) await require("./backupFinance").verify(mongoose.connection.db, () => lease?.assert());
  return check;
}

async function restoreUnlocked(
  value,
  confirmation,
  {
    files = false,
    database = true,
    markDatabaseBoundary = false,
    checkpointId = null,
    partial = null,
    reverting = false
  } = {},
  lease
) {
  const id = safeBackupId(value);
  if (!id || confirmation !== confirmationFor(id))
    throw Object.assign(new Error("Restore confirmation mismatch"), { code: "BACKUP_CONFIRMATION_MISMATCH" });
  const target = await inspect(id);
  if (!target.restorable)
    throw Object.assign(new Error(`Backup is not restorable: ${target.reason}`), { code: "BACKUP_NOT_RESTORABLE" });

  if (partial) {
    const valid = require("./backupSelection").validate([partial.kind, partial.target]);
    if (
      database !== (valid.kind === "collection") ||
      files === database ||
      !checkpointId ||
      !isRecoverySnapshot(id) ||
      !isRecoverySnapshot(checkpointId)
    )
      throw new AppError(409, "admin.backup_not_restorable");
  }
  // Always create a full safety checkpoint before destructive writes. Never prune it here.
  let rollback;
  if (checkpointId) {
    const checkpoint = await inspect(checkpointId);
    if (!checkpoint.recoveryReady || !checkpoint.provenance?.trusted) throw new Error("rollback_invalid");
    rollback = { id: checkpointId };
  } else rollback = await createUnlocked({ pruneAfter: false, reason: `pre-restore:${id}` }, lease?.assert);
  let filesStarted = false;
  let databaseStarted = false;
  try {
    lease?.assert();
    // A combined database/files restore must persist the warning before either
    // component is touched. Failure here leaves business data and files alone.
    if (database || markDatabaseBoundary) await markTaskCenterRestoreBoundary(lease);
    if (files) {
      await restoreRuntime(
        id,
        lease,
        () => {
          filesStarted = true;
        },
        partial,
        reverting
      );
    }
    // BK16: database restore is skipped for code-only/runtime-files/custom
    // component selections that do not include the database.
    if (database) {
      await applyBackup(id, lease, {
        markBoundary: false,
        only: partial?.target,
        rollback: reverting,
        beforeWrite: () => {
          databaseStarted = true;
        }
      });
    }
    logger.warn("backup.restore_completed", { backupId: id, rollbackId: rollback.id, database });
    return { restored: id, rollbackId: rollback.id };
  } catch (error) {
    logger.error("backup.restore_failed", { backupId: id, rollbackId: rollback.id, error: error.message });
    // The marker/stale writes are deliberately retained, but if they failed
    // before any selected component started, no destructive rollback is needed.
    if (!filesStarted && !databaseStarted) throw error;
    try {
      lease?.assert();
      if (filesStarted) await restoreRuntime(rollback.id, lease, () => {}, partial, true);
      if (databaseStarted) await applyBackup(rollback.id, lease, { only: partial?.target, rollback: true });
      logger.warn("backup.rollback_completed", { rollbackId: rollback.id });
    } catch (rollbackError) {
      logger.error("backup.rollback_failed", { rollbackId: rollback.id, error: rollbackError.message });
      error.rollbackFailed = true;
    }
    throw error;
  }
}

async function checksumFile(file, assert = () => {}) {
  const sum = crypto.createHash("sha256");
  assert();
  for await (const chunk of fsSync.createReadStream(file)) {
    assert();
    sum.update(chunk);
  }
  assert();
  return sum.digest("hex");
}

// Only reuse a hash inside one capture/inspection, for an unchanged regular
// file. Every subsequent inspection and restore starts with a fresh read.
function captureChecksums(assert = () => {}) {
  const seen = new Map();
  async function fingerprint(file) {
    const st = await fs.lstat(file, { bigint: true });
    if (!st.isFile()) throw new Error("backup_not_regular");
    return [st.dev, st.ino, st.size, st.mtimeNs, st.ctimeNs].join("/");
  }
  return async file => {
    assert();
    const key = await fingerprint(file);
    const previous = seen.get(file);
    if (previous && previous.key !== key) throw new Error("backup_changed");
    if (previous) return previous.digest;
    const digest = await checksumFile(file, assert);
    if (key !== (await fingerprint(file))) throw new Error("backup_changed");
    seen.set(file, { key, digest });
    return digest;
  };
}
async function artifactMetadata(file, relativePath, assert, checksum) {
  assert();
  const stat = await fs.stat(file);
  return {
    path: relativePath,
    bytes: stat.size,
    sha256: await checksum(file)
  };
}

function recoveryEnvironment() {
  const map = (names, required) =>
    names.map(name => ({
      name,
      required,
      configured: Boolean(String(process.env[name] || "").trim())
    }));
  return {
    variables: [...map(REQUIRED_RECOVERY_ENV, true), ...map(OPTIONAL_RECOVERY_ENV, false)],
    files: [
      {
        name: "system_update_key",
        path: "/run/secrets/system_update_key",
        required: false,
        configured: fsSync.existsSync("/run/secrets/system_update_key")
      }
    ]
  };
}

async function writeRecoveryManifest(dir, info, application, assert, checksum) {
  const artifacts = await Promise.all(
    [
      ["backup.json", "backup.json"],
      ["mongodb/manifest.json", "mongodb/manifest.json"],
      ["source.tar.gz", "source.tar.gz"],
      ["files.tar.gz", "files.tar.gz"]
    ].map(([relative, label]) => artifactMetadata(path.join(dir, relative), label, assert, checksum))
  );
  const manifest = {
    version: RECOVERY_MANIFEST_VERSION,
    backupId: info.id,
    createdAt: info.createdAt,
    application: application || {
      name: String(process.env.APP_NAME || "ISMD5"),
      version: require("../package.json").version,
      release: require("./releaseIdentity").current(),
      node: process.version
    },
    targets: {
      rpoHours: Math.max(1, Number(process.env.DR_RPO_HOURS || 24) || 24),
      rtoMinutes: Math.max(15, Number(process.env.DR_RTO_MINUTES || 120) || 120)
    },
    database: {
      name: info.database?.database || mongoose.connection.name,
      formatVersion: info.database?.formatVersion,
      encoding: info.database?.encoding,
      collections: info.database?.collections?.length || 0
    },
    runtimePaths: [...(info.files?.paths || RUNTIME_DIRS)],
    environment: recoveryEnvironment(),
    artifacts
  };
  assert();
  await fs.writeFile(path.join(dir, "recovery.json"), JSON.stringify(manifest, null, 2));
  return manifest;
}

async function verifyRecoveryManifest(dir, expectedId = "") {
  return checkRecoveryArtifacts(dir, expectedId, captureChecksums());
}
async function checkRecoveryArtifacts(dir, expectedId, checksum) {
  try {
    const manifest = JSON.parse(await fs.readFile(path.join(dir, "recovery.json"), "utf8"));
    if (
      Number(manifest.version) !== RECOVERY_MANIFEST_VERSION ||
      !safeBackupId(manifest.backupId) ||
      (expectedId && manifest.backupId !== expectedId) ||
      !Array.isArray(manifest.artifacts) ||
      manifest.artifacts.length !== 4 ||
      new Set(manifest.artifacts.map(item => item.path)).size !== 4
    )
      return { present: true, valid: false, reason: "invalid_recovery_manifest" };

    const allowed = new Set(["backup.json", "mongodb/manifest.json", "source.tar.gz", "files.tar.gz"]);
    for (const artifact of manifest.artifacts) {
      if (
        !allowed.has(artifact.path) ||
        !Number.isSafeInteger(artifact.bytes) ||
        artifact.bytes < 0 ||
        !/^[a-f0-9]{64}$/.test(String(artifact.sha256 || ""))
      )
        return { present: true, valid: false, reason: "invalid_recovery_manifest" };
      const file = path.join(dir, artifact.path);
      const stat = await fs.stat(file);
      if (!stat.isFile()) return { present: true, valid: false, reason: "invalid_recovery_artifact" };
      if (stat.size !== artifact.bytes)
        return { present: true, valid: false, reason: "recovery_artifact_size_mismatch", artifact: artifact.path };
      if ((await checksum(file)) !== artifact.sha256)
        return { present: true, valid: false, reason: "recovery_artifact_checksum_mismatch", artifact: artifact.path };
    }
    return { present: true, valid: true, reason: null, manifest };
  } catch (error) {
    if (error.code === "ENOENT") return { present: false, valid: false, reason: "missing_recovery_manifest" };
    return { present: true, valid: false, reason: "invalid_recovery_manifest" };
  }
}

async function tarRuntime(output, assert = () => {}, release = null) {
  for (const dir of RUNTIME_DIRS) {
    assert();
    await ensureDir(path.join(ROOT, dir));
  }
  return streamArchive(
    [
      "-czf",
      "-",
      "--exclude=locales/runtime/.write-lock",
      "--exclude=locales/runtime/.managed-*",
      "-C",
      ROOT,
      ...RUNTIME_DIRS
    ],
    output,
    ROOT,
    assert,
    release
  );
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

function normalizedArchivePath(value) {
  return String(value || "")
    .replace(/^\.\//, "")
    .replace(/\/$/, "");
}

function safeArchivePath(value) {
  const name = normalizedArchivePath(value);
  if (!name) return true;
  return !name.startsWith("/") && !name.split("/").includes("..") && !name.includes("\\");
}

async function verifyArchive(
  file,
  {
    kind = "runtime",
    runtimePaths = RUNTIME_DIRS,
    extract = false,
    includeInventory = false,
    assert = () => {},
    expectedCompressedSha256 = null
  } = {}
) {
  const roots = runtimePaths.map(normalizedArchivePath);
  if (
    !["source", "runtime"].includes(kind) ||
    (kind === "runtime" && (new Set(roots).size !== roots.length || roots.some(root => !RUNTIME_DIRS.includes(root))))
  )
    throw new Error("Unsupported runtime backup directory");
  const policy = require("./backupUploadPolicy"),
    transfer = require("./backupTransfer");
  const available = await policy.available(BACKUP_ROOT),
    reserved = await transfer.reservedBytes();
  if (![available, reserved].every(value => Number.isSafeInteger(value) && value >= 0))
    throw new (require("./appError"))(409, "admin.backup_capacity");
  const maximum = Math.min(policy.policy().maxExpandedBytes || Number.MAX_SAFE_INTEGER, available - reserved);
  if (maximum <= 0) throw new (require("./appError"))(409, "admin.backup_capacity");
  const rows = [],
    directories = new Set();
  let active = null,
    entries = 0,
    expandedTarBytes = 0,
    packageBytes = [],
    packageSize = 0,
    applicationVersion;
  await transfer.extract(file, null, {
    kind,
    runtimePaths: roots,
    maxBytes: maximum,
    assert,
    expectedCompressedSha256,
    onArchiveEnd: result => {
      expandedTarBytes = result.bytes;
    },
    onEntry(entry) {
      entries++;
      for (let at = entry.name.indexOf("/"); at !== -1; at = entry.name.indexOf("/", at + 1))
        directories.add(entry.name.slice(0, at));
      if (entry.type === "5") {
        directories.add(entry.name);
        return;
      }
      if (entry.name === "package.json" && entry.size > 1024 ** 2)
        throw new Error("Recovery source package metadata too large");
      active = { name: entry.name, size: entry.size, digest: crypto.createHash("sha256") };
    },
    onData(chunk) {
      if (!active) return;
      active.digest.update(chunk);
      if (kind === "source" && active.name === "package.json") {
        packageBytes.push(Buffer.from(chunk));
        packageSize += chunk.length;
      }
    },
    onEnd() {
      if (!active) return;
      if (kind === "source" && active.name === "package.json") {
        applicationVersion = JSON.parse(Buffer.concat(packageBytes, packageSize).toString("utf8")).version;
        packageBytes = [];
        packageSize = 0;
      }
      if (!(
        kind === "source" &&
        (active.name === "nginx-error-pages" ||
          active.name.startsWith("nginx-error-pages/") ||
          active.name.split("/").at(-1) === ".env.example")
      ))
        rows.push({ name: active.name, bytes: active.size, sha256: active.digest.digest("hex") });
      active = null;
    }
  });
  if (kind === "runtime" && roots.some(root => !directories.has(root)))
    throw new Error("Missing runtime backup directory");
  if (!extract) return { entries, expandedTarBytes };
  // The old temporary extraction was only used to hash content. Reproduce its
  // sorted directory traversal directly from bounded streaming file hashes.
  const compare = (a, b) => {
    const left = a.name.split("/"),
      right = b.name.split("/");
    for (let i = 0; i < Math.min(left.length, right.length); i++) {
      if (left[i] < right[i]) return -1;
      if (left[i] > right[i]) return 1;
    }
    return left.length - right.length;
  };
  rows.sort(compare);
  const inventory = root => {
    const digest = crypto.createHash("sha256");
    let files = 0,
      bytes = 0;
    for (const row of rows) {
      if (root && !row.name.startsWith(root + "/")) continue;
      files++;
      bytes += row.bytes;
      digest.update(JSON.stringify([root ? row.name.slice(root.length + 1) : row.name, row.bytes, row.sha256]));
    }
    return { files, bytes, sha256: digest.digest("hex") };
  };
  const result = {
    entries,
    expandedTarBytes,
    ...inventory(""),
    ...(includeInventory && { rows, directories: [...directories] })
  };
  if (kind === "source") {
    if (typeof applicationVersion !== "string" || applicationVersion.length > 120)
      throw new Error("Recovery source package version missing");
    result.applicationVersion = applicationVersion;
  } else {
    if (roots.some(root => !directories.has(root))) throw new Error("Missing runtime backup directory");
    result.paths = roots.map(root => ({ path: root, ...inventory(root) }));
  }
  return result;
}

async function restoreRuntime(id, lease, beforeWrite = () => {}, partial = null, rollback = false) {
  const directory = backupDirectory(id);
  const info = JSON.parse(await fs.readFile(path.join(directory, "backup.json"), "utf8"));
  const archive = path.join(directory, "files.tar.gz");
  if (!info.files || (await checksumFile(archive)) !== info.files.sha256)
    throw new Error("Runtime files checksum mismatch");
  const runtimePaths =
    Array.isArray(info.files.paths) && info.files.paths.length ? info.files.paths : ["public/uploads", "public/custom"];
  const assert = () => lease?.assert();
  const stats = await verifyArchive(archive, { kind: "runtime", runtimePaths, extract: true, assert });
  await diskBudget(BACKUP_ROOT, stats.expandedTarBytes + stats.bytes);
  const stage = await fs.mkdtemp(path.join(BACKUP_ROOT, ".restore-"));
  try {
    await require("./backupTransfer").extract(archive, stage, {
      kind: "runtime",
      runtimePaths,
      maxBytes: stats.expandedTarBytes,
      assert,
      reserved: () => require("./backupTransfer").reservedBytes()
    });
    async function copyContent(source, target, publicFiles) {
      assert();
      const stat = await fs.lstat(source);
      if (stat.isDirectory()) {
        const created = await fs.mkdir(target, { recursive: true, mode: publicFiles ? 0o755 : 0o700 });
        if (created && publicFiles) await fs.chmod(target, 0o755);
        for (const name of await fs.readdir(source))
          await copyContent(path.join(source, name), path.join(target, name), publicFiles);
      } else if (stat.isFile()) {
        const handle = await fs.open(target, "wx", publicFiles ? 0o644 : 0o600);
        let written = 0,
          checkedAt = -8 * 1024 ** 2;
        try {
          for await (const chunk of fsSync.createReadStream(source)) {
            assert();
            if (written - checkedAt >= 8 * 1024 ** 2) {
              await diskBudget(path.dirname(target), 8 * 1024 ** 2);
              checkedAt = written;
            }
            assert();
            await handle.writeFile(chunk);
            written += chunk.length;
          }
          // A restrictive service umask must not make public uploads unreadable by the static server.
          if (publicFiles) await handle.chmod(0o644);
        } finally {
          await handle.close();
        }
      } else throw new Error("backup_unsafe_type");
    }
    if (partial) {
      await diskBudget(
        path.join(
          ROOT,
          RUNTIME_DIRS.find(root => partial.target.startsWith(root + "/"))
        ),
        stats.bytes
      );
      return await require("./backupSelection").replace({
        root: ROOT,
        stage,
        selection: partial,
        rollback,
        assert,
        beforeWrite,
        copy: copyContent
      });
    }
    for (const directory of runtimePaths) {
      assert();
      const live = path.join(ROOT, directory),
        source = path.join(stage, directory);
      await fs.access(source);
      beforeWrite();
      // Volume mount points must stay in place. Only replace their contents.
      const created = await fs.mkdir(live, { recursive: true, mode: directory.startsWith("public/") ? 0o755 : 0o700 });
      if (created && directory.startsWith("public/")) await fs.chmod(live, 0o755);
      const item = stats.paths.find(item => item.path === directory);
      await diskBudget(live, item.bytes);
      async function emptyDirectory(directory) {
        for (const name of await fs.readdir(directory)) {
          assert();
          const target = path.join(directory, name);
          const stat = await fs.lstat(target);
          if (stat.isDirectory()) {
            await emptyDirectory(target);
            await fs.rmdir(target).catch(error => {
              if (error.code !== "EBUSY") throw error;
            });
          } else await fs.rm(target, { force: true });
        }
      }
      await emptyDirectory(live);
      for (const name of await fs.readdir(source))
        await copyContent(path.join(source, name), path.join(live, name), directory.startsWith("public/"));
    }
  } finally {
    await fs.rm(stage, { recursive: true, force: true });
  }
}
function assertSingleNode() {
  if (Number(process.env.CLUSTER_EXPECTED_NODES || 1) !== 1)
    throw new (require("./appError"))(409, "admin.backup_single_node_required");
}
async function createUnderLease(options, lease, onPublished) {
  await require("./writeGate").drain(options.request);
  await require("./cron").drain(options.cronJobId);
  await require("./emailOutbox").drain();
  await require("./backgroundWrites").drain({ assertLease: lease.assert, excludeJob: options.queueJob || null });
  lease.assert();
  const uploadReason = /^source-upload:[a-f0-9]{32}$/.test(options.reason || "");
  if (options.dedupeReason === true && (/^automation:/.test(options.reason || "") || uploadReason)) {
    const prior = (await list()).filter(item => item.reason === options.reason);
    lease.assert();
    if (prior.length && uploadReason) {
      if (prior.length !== 1 || prior[0].source?.sha256 !== options.sourceArchiveSha256)
        throw new Error("backup_source_upload_ambiguous");
      const checked = await inspect(prior[0].id);
      lease.assert();
      if (
        !checked.recoveryReady ||
        !checked.sourceRestorable ||
        !checked.provenance?.trusted ||
        checked.reasonLabel !== options.reason ||
        checked.source?.sha256 !== options.sourceArchiveSha256
      )
        throw new Error("backup_source_upload_ambiguous");
      onPublished(prior[0]);
      return { ...prior[0], deduplicated: true };
    }
    if (prior.length) return prior[0];
  }
  const result = await createUnlocked(
    options.cronJobId && !options.reason ? { ...options, reason: "scheduled" } : options,
    lease.assert,
    onPublished,
    lease.checkFleet
  );
  if (!result.incremental && require("./backupOffsite").settings().enabled)
    await require("./systemTasks")
      .run({ kind: "backup_offsite", title: "Upload offsite " + result.id }, task =>
        require("./backupOffsite").uploadUnlocked(result.id, { task, assertLease: lease.assert })
      )
      .catch(error => logger.error("backup.offsite_failed", { error, alert: true }));
  return result;
}

// Internal source-import entry point: validation and at most one capture share
// a real `backup` lease. This avoids acquiring that same lease recursively and
// ensures the write gate is closed throughout capture. No unlocked creator is
// exposed, and a forgotten await cannot release the lease while capture runs.
async function withCreateLease(work, { assert: fence = () => {} } = {}) {
  assertSingleNode();
  let published = null;
  try {
    return await operationLock.run("backup", async lease => {
      const assert = () => {
        lease.assert();
        fence();
      };
      let running = null,
        open = true,
        failed = false;
      try {
        assert();
        return await work({
          assert,
          create(options = {}) {
            if (!open || running) throw new Error("backup_create_reused");
            running = createUnderLease(options, { assert }, info => (published = info));
            running.catch(() => {});
            return running;
          }
        });
      } catch (error) {
        failed = true;
        throw error;
      } finally {
        open = false;
        if (running) {
          if (failed) await running.catch(() => {});
          else await running;
        }
      }
    });
  } catch (error) {
    if (!published?.id) throw error;
    // An I/O or lease failure after atomic rename cannot safely undo a backup
    // that another reader may already see. Give the caller its ID to reconcile.
    const uncertain = new (require("./appError"))(
      409,
      "admin.backup_publish_unconfirmed",
      { id: published.id },
      {
        cause: error
      }
    );
    uncertain.publishedBackupId = published.id;
    throw uncertain;
  }
}
// Only the root release controller uses this path. Manual creation, import
// and every restore retain their original single-node restrictions.
async function createFleetCheckpoint(peers) {
  return operationLock.run("backup", async ({ assert }) => {
    const checkFleet = await require("./releaseCheckpoint").fence(peers, assert);
    return createUnderLease(
      { pruneAfter: false, reason: "before-aws-source-release" },
      { assert, checkFleet },
      () => {}
    );
  });
}
async function create(options = {}, leaseOptions = {}) {
  return withCreateLease(lease => lease.create(options), leaseOptions);
}
async function restore(id, confirmation, options = {}) {
  assertSingleNode();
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
    await require("./backgroundWrites").drain({ assertLease: lease.assert });
    const result = await restoreUnlocked(id, confirmation, options, lease);
    await mongoose.connection.db
      .collection("authsessions")
      .updateMany({ revokedAt: null }, { $set: { revokedAt: new Date() } });
    await require("./config").set("maintenance", true, "boolean", "Maintenance after restore");
    return result;
  });
}
const pruneDetails = keep => operationLock.run("prune", lease => pruneUnlocked(keep, lease.assert));
const prune = async keep => (await pruneDetails(keep)).removed;
const remove = id => operationLock.run("remove", lease => removeUnlocked(id, lease.assert));
const removeOlderThan = (days, options) =>
  operationLock.run("prune", guard =>
    removeOlderThanUnlocked(days, {
      ...options,
      assert: () => {
        guard.assert();
        options?.assert?.();
      }
    })
  );
const archive = id => operationLock.run("archive", lease => archiveUnlocked(id, { assert: lease.assert }));
async function download(req, value) {
  if (!adminPermissions.can(req.user, "backups.download")) throw new AppError(403, "errors.forbidden");
  const id = safeBackupId(value);
  if (!id) throw new AppError(404, "admin.backup_not_found");
  // Persist admission before doing any work on a private archive.
  await audit.record(
    req,
    { action: "backup.download", resource: "backup", target: id, metadata: { outcome: "admitted" } },
    { strict: true }
  );
  return archive(id);
}

module.exports = {
  expandPoint,
  download,
  search,
  create,
  createFleetCheckpoint,
  withCreateLease,
  list,
  count,
  page,
  prune,
  remove,
  removeOlderThan,
  cleanupCandidates,
  cleanupPlan,
  reviewPrune,
  pruneDetails,
  archive,
  archiveUnlocked,
  archiveSourceDirectory,
  inspect,
  inspectDirectory,
  backupDirectory,
  useRecoverySnapshot,
  useRecoveryCheckpoint,
  isRecoverySnapshot,
  snapshotFootprint,
  verifyArchive,
  verifyRecoveryManifest,
  restore,
  checksumFile,
  recoveryFootprint,
  command,
  BACKUP_ROOT,
  RUNTIME_DIRS
};
