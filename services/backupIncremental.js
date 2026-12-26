"use strict";
// A local point owns a directory entry for every runtime file. Unchanged
// content shares an inode only with other immutable points, never live data.
// Removing an older point cannot remove a later point's reference.
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const control = require("./backupControl");
const library = require("./backupLibrary");
const { safeBackupId, validateManifest } = require("./backupFormat");
const AppError = require("./appError");
const api = () => require("./backup");
const root = () => path.join(control.root(), "incremental");
const fail = () => new AppError(409, "admin.backup_not_restorable");
function point(id) {
  if (typeof id !== "string" || !safeBackupId(id)) throw fail();
  return path.join(root(), id);
}
async function manifest(id) {
  const dir = point(id);
  if (!(await fs.lstat(dir)).isDirectory()) throw fail();
  const { data, signature } = JSON.parse(await fs.readFile(path.join(dir, "point.json"), "utf8"));
  if (
    data.id !== id ||
    !control.authentic(JSON.stringify(["incremental-v1", data]), signature) ||
    !validateManifest(data.database).restorable
  )
    throw fail();
  return data;
}
async function list() {
  const rows = [];
  const entries = await fs.readdir(root(), { withFileTypes: true }).catch(error => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  for (const entry of entries) {
    if (!entry.isDirectory() || !safeBackupId(entry.name)) continue;
    try {
      const { id, createdAt, stats } = await manifest(entry.name);
      rows.push({ id, createdAt, ...stats });
    } catch {
      rows.push({ id: entry.name, damaged: true });
    }
  }
  return rows.sort((a, b) => b.id.localeCompare(a.id));
}
async function walk(base, roots, visit, assert) {
  let count = 0;
  async function descend(name) {
    assert();
    if (++count > 200000 || name.length > 2048) throw fail();
    const file = path.join(base, name);
    const stat = await fs.lstat(file);
    if (stat.isDirectory()) {
      await visit(name, null);
      for (const child of (await fs.readdir(file)).sort()) {
        const key = name + "/" + child;
        if (/^locales\/runtime\/(?:\.write-lock|\.managed-)/.test(key)) continue;
        await descend(key);
      }
    } else if (stat.isFile()) await visit(name, stat);
    else throw fail();
  }
  for (const dir of roots) {
    if ((await fs.realpath(path.join(base, dir))) !== path.join(base, dir)) throw fail();
    await descend(dir);
  }
}
async function copyTree({ source, destination, roots, previous, assert, budget }) {
  const files = [],
    directories = [],
    available = new Map();
  let bytes = 0,
    saved = 0;
  for (const item of previous?.files || []) {
    if (!available.has(item.digest)) available.set(item.digest, []);
    available.get(item.digest).push(item);
  }
  const throttle = require("./backupCatalog").throttle();
  await walk(
    source,
    roots,
    async (name, stat) => {
      const target = path.join(destination, name);
      if (!stat) {
        directories.push(name);
        return fs.mkdir(target, { recursive: true, mode: 0o700 });
      }
      const live = path.join(source, name);
      const digest = await api().checksumFile(live, assert);
      const reuse = available.get(digest)?.pop();
      if (reuse) {
        const prior = path.join(point(previous.id), "runtime", reuse.name);
        if (!(await fs.lstat(prior)).isFile() || (await api().checksumFile(prior, assert)) !== digest) throw fail();
        assert();
        await fs.link(prior, target);
        saved += stat.size;
      } else {
        await budget(destination, stat.size);
        assert();
        await fs.copyFile(live, target, fs.constants.COPYFILE_EXCL);
        await fs.chmod(target, 0o600);
        await throttle(stat.size);
        if ((await api().checksumFile(target, assert)) !== digest) throw fail();
      }
      const after = await fs.lstat(live);
      if (after.ino !== stat.ino || after.ctimeMs !== stat.ctimeMs || after.size !== stat.size) throw fail();
      files.push({ name, digest, bytes: stat.size });
      bytes += stat.size;
    },
    assert
  );
  return { files, directories, bytes, saved };
}
async function publish({ dir, sourceRoot, id, database, assert, budget, started }) {
  await fs.mkdir(root(), { recursive: true, mode: 0o700 });
  const existing = await list();
  if (existing.length >= 30) throw new AppError(409, "backup_library.limit");
  const last = existing[0];
  const full =
    !last ||
    last.damaged ||
    !Number.isFinite(Date.parse(last.createdAt)) ||
    !Number.isFinite(last.anchorAt) ||
    last.depth >= 6 ||
    Date.now() - last.anchorAt >= 7 * 86400000;
  const previous = full ? null : await manifest(last.id);
  const runtime = path.join(dir, "runtime");
  await fs.mkdir(runtime, { mode: 0o700 });
  for (const name of api().RUNTIME_DIRS) await fs.mkdir(path.join(sourceRoot, name), { recursive: true });
  const tree = await copyTree({
    source: sourceRoot,
    destination: runtime,
    roots: api().RUNTIME_DIRS,
    previous,
    assert,
    budget
  });
  const source = await api().checksumFile(path.join(dir, "source.tar.gz"), assert);
  const elapsed = Date.now() - started;
  const stats = {
    full,
    depth: full ? 0 : last.depth + 1,
    anchorAt: full ? started : last.anchorAt,
    bytes: tree.bytes,
    saved: tree.saved,
    elapsed,
    baseline: full ? elapsed : last.baseline,
    deltaMs: full ? 0 : last.baseline - elapsed
  };
  const data = {
    id,
    createdAt: new Date(started).toISOString(),
    source,
    database,
    stats,
    files: tree.files,
    directories: tree.directories,
    application: {
      name: process.env.APP_NAME || "ISMD5",
      version: require("../package.json").version,
      node: process.version,
      release: require("./releaseIdentity").current()
    }
  };
  await control.atomic(path.join(dir, "point.json"), {
    data,
    signature: control.mac(JSON.stringify(["incremental-v1", data]))
  });
  assert();
  await fs.rename(dir, point(id));
  return { id, createdAt: data.createdAt, ...stats, incremental: true };
}
async function verify(id, assert) {
  const data = await manifest(id);
  const dir = point(id),
    files = [],
    directories = [];
  await walk(
    path.join(dir, "runtime"),
    api().RUNTIME_DIRS,
    async (name, stat) => {
      if (!stat) directories.push(name);
      else
        files.push({
          name,
          digest: await api().checksumFile(path.join(dir, "runtime", name), assert),
          bytes: stat.size
        });
    },
    assert
  );
  if (JSON.stringify([files, directories]) !== JSON.stringify([data.files, data.directories])) throw fail();
  async function match(name, digest) {
    const file = path.join(dir, name);
    if (!(await fs.lstat(file)).isFile() || (await api().checksumFile(file, assert)) !== digest) throw fail();
  }
  await match("source.tar.gz", data.source);
  if (!(await fs.lstat(path.join(dir, "mongodb"))).isDirectory()) throw fail();
  for (const item of data.database.collections) await match("mongodb/" + item.name + ".ndjson", item.sha256);
  return data;
}
async function execute(req) {
  const { id, action, confirm } = req.body;
  if (!["capture", "verify", "expand", "retire"].includes(action)) throw new AppError(400, "errors.validation");
  library.grant(
    req,
    "backups.read",
    action === "verify" ? "backups.verify" : action === "retire" ? "backups.delete" : "backups.create"
  );
  if (action !== "capture") point(id);
  if (action === "retire" && confirm !== "RETIRE " + id) throw fail();
  if (Number(process.env.CLUSTER_EXPECTED_NODES || 1) !== 1)
    throw new AppError(409, "admin.backup_single_node_required");
  await require("./audit").record(
    req,
    { action: "backup.incremental_" + action, resource: "backup", target: action === "capture" ? "local" : id },
    { strict: true }
  );
  return require("./systemTasks").run(
    {
      kind: action === "verify" ? "backup_verify" : "backup",
      title: "Incremental backup · " + action,
      actor: req.user._id
    },
    async task => {
      if (action === "capture")
        return api().create({ request: req, incremental: true, pruneAfter: false }, { assert: task.assertLease });
      if (action === "expand") return api().expandPoint(id, task.assertLease);
      return require("./operationLock").run("backup-incremental", async lease => {
        const assert = () => {
          task.assertLease();
          lease.assert();
        };
        const data = await verify(id, assert);
        if (action === "retire") {
          const newer = control.lastVerifiedLocal();
          if (
            !newer ||
            newer <= id ||
            !(await control.canReplaceArchivedBackup(newer)) ||
            Date.now() - Date.parse(data.createdAt) < 30 * 86400000 ||
            (await library.pins("local")).has(id) ||
            (await control.protectedBackup(id))
          )
            throw fail();
          const retired = path.join(api().BACKUP_ROOT, ".capture-" + crypto.randomUUID());
          assert();
          await fs.rename(point(id), retired);
          assert();
          await fs.rm(retired, { recursive: true, force: false });
        }
        return { id, action };
      });
    }
  );
}
module.exports = { list, publish, verify, execute, point, copyTree };
