"use strict";
// Local archives remain intact. The directory name is the durable recovery
// record, so interruption cannot leave a moved backup without its identity.
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const AppError = require("./appError");
const { safeBackupId } = require("./backupFormat");
const batch = require("./backupTrashBatch");
const PREFIX = ".backup-trash-";
const PURGING = ".backup-purging-";
const GRACE_MS = 30 * 86400000;
const MANUAL_EARLY_PURGE = Symbol("manual early purge");
const HANDLE = /^([0-9]{13})-([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})-([0-9T.Z-]{10,64})$/;
function parse(handle) {
  const match = typeof handle === "string" && HANDLE.exec(handle);
  if (!match || !safeBackupId(match[3])) throw new AppError(400, "errors.validation");
  return { handle, id: match[3], deletedAt: new Date(Number(match[1])).toISOString() };
}
async function stat(file) {
  try {
    return await fs.lstat(file);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}
async function directory(file) {
  const info = await stat(file);
  if (!info?.isDirectory() || info.isSymbolicLink()) throw new AppError(404, "admin.backup_not_found");
}
// Record only the small manifests and the component inventory. Reading the
// multi-GB archives is deferred to the integrity check on recovery.
async function inventoryDigest(dir) {
  const digest = crypto.createHash("sha256");
  for (const name of ["backup.json", "mongodb/manifest.json", "recovery.json", "source.tar.gz", "files.tar.gz"]) {
    const file = path.join(dir, name);
    if (name.startsWith("mongodb/") && (await stat(path.join(dir, "mongodb")))?.isSymbolicLink())
      throw new AppError(409, "errors.validation");
    const entry = await stat(file);
    if (entry && !entry.isFile()) throw new AppError(409, "errors.validation");
    digest.update(JSON.stringify([name, entry?.size ?? null]));
    if (entry && name.endsWith(".json")) digest.update(await fs.readFile(file));
  }
  return digest.digest("hex");
}
async function validOriginal(dir, id) {
  const check = await backup().inspectDirectory(dir, id);
  if (!check.restorable) return false;
  if (check.recoveryReady) return true;
  const original = JSON.parse(await fs.readFile(path.join(dir, "backup.json"), "utf8"));
  if (original.recoveryManifest || check.recovery || (await stat(path.join(dir, "recovery.json")))) return false;
  if ((check.files || (await stat(path.join(dir, "files.tar.gz")))) && !check.filesRestorable) return false;
  if ((check.source || (await stat(path.join(dir, "source.tar.gz")))) && !check.sourceRestorable) return false;
  return check.checksummed === true;
}
function createStore(root) {
  const evidence = handle => path.join(root, ".backup-origin-" + parse(handle).handle);
  const target = id => path.join(root, id);
  const archived = handle => path.join(root, PREFIX + parse(handle).handle);
  const purging = handle => path.join(root, PURGING + parse(handle).handle);
  async function list({ limit = 10, cursor = null, indexed = false } = {}) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new AppError(400, "errors.validation");
    if (cursor !== null) parse(cursor);
    const entries = await (
      indexed ? require("./backupCatalog").entries(root) : fs.readdir(root, { withFileTypes: true })
    ).catch(error => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    const rows = entries
      .filter(entry => entry.isDirectory() && (entry.name.startsWith(PREFIX) || entry.name.startsWith(PURGING)))
      .map(entry => {
        try {
          const pending = entry.name.startsWith(PURGING);
          const record = parse(entry.name.slice((pending ? PURGING : PREFIX).length));
          return {
            ...record,
            purgePending: pending,
            purgeAllowed: Date.now() - Date.parse(record.deletedAt) >= GRACE_MS
          };
        } catch {
          return null;
        }
      })
      .filter(row => row && (!cursor || row.handle < cursor))
      .sort((a, b) => b.handle.localeCompare(a.handle));
    return {
      items: rows.slice(0, limit),
      nextCursor: rows.length > limit ? rows[limit - 1].handle : null,
      replacement: newestLocal(entries)
    };
  }
  async function move(id, assert = () => {}) {
    if (!safeBackupId(id)) throw new AppError(400, "errors.validation");
    await directory(target(id));
    const record = parse(Date.now() + "-" + crypto.randomUUID() + "-" + id);
    const destination = archived(record.handle);
    if (await stat(destination)) throw new AppError(409, "errors.validation");
    assert();
    const digest = await inventoryDigest(target(id));
    assert();
    await fs.writeFile(evidence(record.handle), digest, { flag: "wx", mode: 0o600 });
    try {
      assert();
      await fs.rename(target(id), destination);
    } catch (error) {
      await fs.rm(evidence(record.handle), { force: true });
      throw error;
    }
    return record;
  }
  async function recover(handle, verify, assert = () => {}) {
    const record = parse(handle);
    const source = archived(handle);
    await directory(source);
    if (await stat(target(record.id))) throw new AppError(409, "errors.validation");
    const digest = await inventoryDigest(source);
    const marker = await stat(evidence(handle));
    if (marker && (!marker.isFile() || (await fs.readFile(evidence(handle), "utf8")) !== digest))
      throw new AppError(409, "admin.backup_not_restorable");
    if (!(await verify(source, record.id))) throw new AppError(409, "admin.backup_not_restorable");
    assert();
    await fs.rename(source, target(record.id));
    await fs.rm(evidence(handle), { force: true }).catch(() => {});
    return record;
  }
  async function estimate(handle) {
    const source = archived(handle);
    const pending = purging(handle);
    const dir = (await stat(pending)) ? pending : source;
    await directory(dir);
    const { dev } = await fs.lstat(dir);
    let bytes = 0;
    let scanned = 0;
    const dirs = [dir];
    while (dirs.length) {
      const dir = dirs.pop();
      for await (const entry of await fs.opendir(dir)) {
        if (++scanned > 10000) return null;
        const file = path.join(dir, entry.name);
        const info = await fs.lstat(file);
        if (info.dev !== dev || info.isSymbolicLink()) continue;
        if (info.isDirectory()) dirs.push(file);
        else if (info.isFile() && info.nlink === 1) bytes += info.blocks * 512;
      }
    }
    return bytes;
  }
  async function purge(handle, guard, assert = () => {}, permit) {
    const record = parse(handle);
    if (permit !== MANUAL_EARLY_PURGE && Date.now() - Date.parse(record.deletedAt) < GRACE_MS)
      throw new AppError(409, "admin.backup_busy");
    const source = archived(handle);
    const pending = purging(handle);
    const sourceInfo = await stat(source);
    const pendingInfo = await stat(pending);
    if (sourceInfo && pendingInfo) throw new AppError(409, "admin.backup_busy");
    await directory(pendingInfo ? pending : source);
    if (await stat(target(record.id))) throw new AppError(409, "admin.backup_busy");
    // A failed purge remains visible as pending and cannot be restored as a complete archive.
    await guard(record, !!pendingInfo);
    assert();
    if (!pendingInfo) await fs.rename(source, pending);
    assert();
    await fs.rm(path.join(root, record.id + ".download.tar.gz"), { force: true });
    assert();
    await fs.rm(evidence(handle), { force: true });
    assert();
    await fs.rm(pending, { recursive: true, force: false });
    return record;
  }
  return { list, move, recover, purge, estimate };
}
const backup = () => require("./backup");
const store = () => createStore(backup().BACKUP_ROOT);
const permissions = require("./adminPermissions");
const archiveReasons = {
  pinned: "backup_library.pinned",
  newest: "frontend.trash.local_backup_protected_newest",
  verified: "frontend.trash.local_backup_protected_verified",
  recoveryJob: "frontend.trash.local_backup_protected_recovery",
  verification: "frontend.trash.local_backup_replacement_unverified",
  cluster: "admin.backup_single_node_required"
};
function authorize(req, grant, trashGrant) {
  if (!permissions.can(req.user, grant) || !permissions.can(req.user, trashGrant))
    throw new AppError(403, "errors.forbidden");
}
function singleNode() {
  if (Number(process.env.CLUSTER_EXPECTED_NODES || 1) !== 1)
    throw new AppError(409, "admin.backup_single_node_required");
}
function newestLocal(entries) {
  let newest = null;
  for (const entry of entries) {
    if (entry.isDirectory() && safeBackupId(entry.name) && (!newest || entry.name.localeCompare(newest) > 0))
      newest = entry.name;
  }
  return newest;
}
async function archivePolicy() {
  const control = require("./backupControl");
  const newest = newestLocal(await fs.readdir(backup().BACKUP_ROOT, { withFileTypes: true }));
  const lastVerified = control.lastVerifiedLocal();
  const [protectedIds, replacementVerified] = await Promise.all([
    control.protectedBackupIds(),
    newest ? control.canReplaceArchivedBackup(newest) : false
  ]);
  return {
    newest,
    lastVerified,
    pins: await require("./backupLibrary").pins("local"),
    protectedIds,
    replacementVerified
  };
}
function archiveBlock(id, { newest, lastVerified, pins, protectedIds, replacementVerified }) {
  if (pins.has(id)) return { reason: "pinned" };
  if (!newest || id.localeCompare(newest) >= 0) return { reason: "newest" };
  if (protectedIds.has(id)) return { reason: "recoveryJob" };
  if (id === lastVerified) return { reason: "verified" };
  if (!replacementVerified) return { reason: "verification", verifyId: newest };
  return null;
}
async function archiveAvailability(req, items) {
  if (!items.length || !permissions.can(req.user, "backups.delete") || !permissions.can(req.user, "trash.write"))
    return items;
  if (Number(process.env.CLUSTER_EXPECTED_NODES || 1) !== 1)
    return items.map(item => ({ ...item, archiveBlock: { reason: "cluster" } }));
  const policy = await archivePolicy();
  return items.map(item => ({ ...item, archiveBlock: archiveBlock(item.id, policy) }));
}
async function list(req, query = {}) {
  authorize(req, "backups.read", "trash.read");
  const page = await store().list({
    indexed: true,
    limit: require("./validation").integer(query.limit, { min: 1, max: 100, fallback: 10 }),
    cursor: query.cursor ?? null
  });
  for (const row of page.items)
    row.bytes = await require("./backupCatalog")
      .size(path.join(backup().BACKUP_ROOT, (row.purgePending ? PURGING : PREFIX) + row.handle), row.id)
      .catch(() => null);
  return page;
}
async function archive(req, id) {
  authorize(req, "backups.delete", "trash.write");
  singleNode();
  if (!safeBackupId(id)) throw new AppError(400, "errors.validation");
  const run = () =>
    require("./operationLock").run("backup-trash", async lease => {
      const inventory = store();
      const policy = await archivePolicy().catch(error => {
        if (error.code === "ENOENT") throw new AppError(404, "admin.backup_not_found");
        throw error;
      });
      const block = archiveBlock(id, policy);
      if (block) throw new AppError(409, archiveReasons[block.reason]);
      const record = await inventory.move(id, lease.assert);
      await require("./audit").record(req, {
        action: "backup.trash_archive",
        resource: "backup",
        target: id,
        metadata: { handle: record.handle, verifiedAlternative: policy.newest }
      });
      return record;
    });
  return require("./systemTasks").observe(
    { kind: "backup.local.trash", title: "Move local backup to trash", actor: req.user._id },
    run
  );
}
async function recover(req, handle) {
  authorize(req, "backups.restore", "trash.write");
  singleNode();
  const run = () =>
    require("./operationLock").run("backup-trash-restore", async lease => {
      const record = await store().recover(handle, validOriginal, lease.assert);
      await require("./audit").record(req, {
        action: "backup.trash_restore",
        resource: "backup",
        target: record.id,
        metadata: { handle }
      });
      return record;
    });
  return require("./systemTasks").observe(
    { kind: "backup.local.recover", title: "Recover local backup from trash", actor: req.user._id },
    run
  );
}
async function purge(req, handle, confirmation) {
  authorize(req, "backups.delete", "trash.write");
  if (confirmation !== "PURGE " + handle) throw new AppError(400, "errors.validation");
  return require("./systemTasks").observe(
    { kind: "backup.local.purge", title: "Purge local backup", actor: req.user._id },
    () => purgeInternal(req, handle)
  );
}
async function verifyAutomaticReplacement(record) {
  const control = require("./backupControl");
  const lastVerified = control.lastVerifiedLocal();
  const newest = (await backup().page({ limit: 1 })).items[0];
  if (
    !newest ||
    !safeBackupId(newest.id) ||
    newest.id <= record.id ||
    lastVerified === record.id ||
    (await require("./backupLibrary").pins("local")).has(record.id) ||
    (await control.protectedBackup(record.id))
  )
    throw new AppError(409, "admin.backup_busy");
  const alternative = await backup().inspect(newest.id);
  const evidence = await control.verification(newest.id);
  if (!alternative.recoveryReady || evidence?.result?.success !== true)
    throw new AppError(409, "admin.backup_not_restorable");
  return newest.id;
}
async function previewEarlyPurge(req, handle) {
  authorize(req, "backups.delete", "trash.write");
  singleNode();
  const row = parse(handle);
  const { newest, lastVerified, protectedIds, replacementVerified } = await archivePolicy();
  if (!newest || newest <= row.id || lastVerified === row.id || protectedIds.has(row.id))
    throw new AppError(409, "admin.backup_busy");
  if (!replacementVerified) throw new AppError(409, "frontend.trash.local_backup_replacement_unverified");
  return { id: row.id, replacement: newest, estimatedBytes: await store().estimate(handle) };
}
async function earlyPurge(req, handle, confirmation, replacement) {
  authorize(req, "backups.delete", "trash.write");
  if (confirmation !== "PURGE EARLY " + handle || !safeBackupId(replacement))
    throw new AppError(400, "errors.validation");
  return require("./systemTasks").observe(
    { kind: "backup.local.purge", title: "Purge local backup early", actor: req.user._id },
    () => purgeInternal(req, handle, null, replacement)
  );
}
async function purgeBatch(req, early = false) {
  authorize(req, "backups.delete", "trash.write");
  const { handles, confirm, replacement } = req.body || {};
  batch.validate(handles, handle => handle);
  const rows = handles.map(parse);
  if (
    confirm !== (early ? "PURGE EARLY " : "PURGE ") + handles.join(" ") ||
    (early && (typeof replacement !== "string" || !safeBackupId(replacement)))
  )
    throw new AppError(400, "errors.validation");
  return batch.submit(
    req,
    { total: rows.length, kind: "backup.local.purge", title: "Purge selected local backups", actor: req.user._id },
    (report, fence) => purgeInternal(req, rows, null, early ? replacement : null, report, fence)
  );
}
async function purgeInternal(req, target, automatic = null, earlyReplacement = null, report, fence) {
  singleNode();
  const rows = Array.isArray(target) ? target : [parse(target)];
  return require("./operationLock").run("backup-trash-purge", async lease => {
    await require("./config").load();
    const inventory = store();
    // The signed receipt binds recovery readiness to the unchanged file
    // metadata. Share this snapshot only within the exclusive operation.
    const policy = automatic ? null : await archivePolicy();
    if (earlyReplacement !== null && policy.newest !== earlyReplacement)
      throw new AppError(409, "admin.backup_not_restorable");
    async function purgeOne(record) {
      const { handle } = record;
      const early = earlyReplacement !== null && Date.now() - Date.parse(record.deletedAt) < GRACE_MS;
      const assert = () => {
        lease.assert();
        fence?.();
        automatic?.assert();
        if (automatic) require("./backupTrashRetention").assertEligible("local", { ...record, purgeAllowed: true });
      };
      const result = await inventory.purge(
        handle,
        async (row, pending) => {
          let verifiedAlternative;
          if (automatic) {
            if (pending) throw new AppError(409, "admin.backup_busy");
            assert();
            verifiedAlternative = await verifyAutomaticReplacement(record);
          } else {
            const block = archiveBlock(row.id, policy);
            if (block?.reason === "verification") throw new AppError(409, "frontend.trash.backup_verify_newer");
            if (block) throw new AppError(409, archiveReasons[block.reason]);
            verifiedAlternative = policy.newest;
          }
          assert();
          await require("./audit").record(
            req,
            {
              action: "backup.trash_purge_requested",
              resource: "backup",
              target: row.id,
              metadata: { handle, pending, verifiedAlternative, automatic: !!automatic, early }
            },
            { strict: true }
          );
        },
        assert,
        early ? MANUAL_EARLY_PURGE : undefined
      );
      await require("./audit").record(req, {
        action: "backup.trash_purge",
        resource: "backup",
        target: result.id,
        metadata: { handle, automatic: !!automatic, early }
      });
      return result;
    }
    return Array.isArray(target) ? batch.run(rows, purgeOne, lease.assert, report) : purgeOne(rows[0]);
  });
}
const retentionPurge = (row, assert) => purgeInternal(null, row.handle, { assert });
const retentionPage = options => store().list(options);
module.exports = {
  list,
  archive,
  parse,
  archiveAvailability,
  recover,
  purge,
  purgeBatch,
  previewEarlyPurge,
  earlyPurge,
  createStore,
  retentionPage,
  retentionPurge
};
