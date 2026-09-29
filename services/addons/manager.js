/** Lifecycle transactions: immutable package files, DB leases and backups before replacement/removal. */
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const semver = require("semver");
const Addon = require("../../models/Addon");
const AddonData = require("../../models/AddonData");
const AddonLock = require("../../models/AddonLock");
const UserAddon = require("../../models/UserAddon");
const publicShares = require("./publicShares");
const pkg = require("./package");
const runtime = require("./runtime");
const AppError = require("../appError");
const logger = require("../logger");
const root = () => path.resolve(process.env.ADDON_ROOT || path.join(__dirname, "../../addon-data"));

async function storage(action) {
  try {
    return await action();
  } catch (error) {
    if (["EACCES", "EPERM", "EROFS", "ENOSPC"].includes(error?.code)) {
      throw new AppError(503, "addons.storage_unavailable", {}, { cause: error });
    }
    throw error;
  }
}
function id(value) {
  if (!pkg.slug(value)) throw new AppError(400, "addons.invalid_id");
  return value;
}
function directory(addonId, digest) {
  id(addonId);
  if (!/^[a-f0-9]{64}$/.test(digest)) throw new AppError(400, "addons.invalid_package");
  return path.join(root(), "packages", addonId, digest);
}
async function withLock(addonId, callback) {
  id(addonId);
  const token = crypto.randomUUID();
  await AddonLock.deleteOne({ _id: addonId, expiresAt: { $lt: new Date() } });
  try {
    await AddonLock.create({ _id: addonId, token, expiresAt: new Date(Date.now() + 60000) });
  } catch (error) {
    if (error.code === 11000) throw new AppError(409, "addons.busy");
    throw error;
  }
  try {
    return await callback();
  } finally {
    await AddonLock.deleteOne({ _id: addonId, token });
  }
}
async function get(addonId) {
  const doc = await Addon.findById(id(addonId));
  if (!doc) throw new AppError(404, "addons.not_found");
  return doc;
}
async function stage(parsed) {
  const temp = path.join(root(), "staging", crypto.randomUUID());
  const target = directory(parsed.manifest.id, parsed.digest);
  await storage(() => fs.mkdir(temp, { recursive: true }));
  try {
    for (const [name, content] of parsed.files) {
      const file = path.join(temp, name);
      await storage(() => fs.mkdir(path.dirname(file), { recursive: true }));
      await storage(() => fs.writeFile(file, content, { flag: "wx", mode: 0o600 }));
    }
    await runtime.run(temp, parsed.manifest, {}, true);
    await storage(() => fs.mkdir(path.dirname(target), { recursive: true }));
    try {
      await storage(() => fs.rename(temp, target));
    } catch (error) {
      if (!["EEXIST", "ENOTEMPTY"].includes(error.code)) throw error;
    }
  } finally {
    await storage(() => fs.rm(temp, { recursive: true, force: true }));
  }
  return target;
}
async function backup(doc) {
  // Snapshot is addon-scoped. A very large addon must be backed up operationally before changing it.
  const data = await AddonData.find({ addon: doc._id }).limit(1001).lean();
  const snapshot = JSON.stringify({ format: 1, createdAt: new Date(), addon: doc.toObject(), data });
  if (data.length > 1000 || Buffer.byteLength(snapshot) > 16 * 1024 * 1024)
    throw new AppError(409, "addons.backup_too_large");
  const name = `${doc._id}-${Date.now()}-${crypto.randomUUID()}.json`;
  await storage(() => fs.mkdir(path.join(root(), "backups"), { recursive: true }));
  await storage(() => fs.writeFile(path.join(root(), "backups", name), snapshot, { flag: "wx", mode: 0o600 }));
  return name;
}
async function inspect(archive) {
  const parsed = await pkg.inspect(pkg.decode(archive));
  const current = await Addon.findById(parsed.manifest.id).lean();
  return {
    manifest: parsed.manifest,
    digest: parsed.digest,
    bytes: parsed.bytes,
    installedVersion: current?.manifest.version || null,
    addedPermissions: parsed.manifest.permissions.filter(
      permission => !current?.manifest.permissions.includes(permission)
    )
  };
}
async function install({ archive, digest, trusted }, actor) {
  const parsed = await pkg.inspect(pkg.decode(archive));
  if (trusted !== true || parsed.digest !== digest) throw new AppError(400, "addons.trust_required");
  return withLock(parsed.manifest.id, async () => {
    let doc = await Addon.findById(parsed.manifest.id);
    if (doc && !semver.gt(parsed.manifest.version, doc.manifest.version))
      throw new AppError(409, "addons.newer_required");
    // Validation executes code only after the admin explicitly approves this package digest.
    await stage(parsed);
    if (!doc) {
      doc = await Addon.create({
        _id: parsed.manifest.id,
        manifest: parsed.manifest,
        digest: parsed.digest,
        installedBy: actor,
        settings: pkg.settings(parsed.manifest)
      });
    } else {
      const lastBackup = await backup(doc);
      const previous = { manifest: doc.manifest, digest: doc.digest, settings: doc.settings, backup: lastBackup };
      const inherited = Object.fromEntries(
        parsed.manifest.settings
          .filter(field => doc.manifest.settings.some(old => old.key === field.key && old.type === field.type))
          .map(field => [field.key, doc.settings[field.key]])
      );
      doc.history = [...doc.history, previous].slice(-5);
      doc.manifest = parsed.manifest;
      doc.digest = parsed.digest;
      doc.settings = pkg.settings(parsed.manifest, inherited);
      doc.lastBackup = lastBackup;
      doc.lastError = "";
      await doc.save();
    }
    return doc;
  });
}
async function enabled(addonId, value) {
  if (typeof value !== "boolean") throw new AppError(400, "errors.validation");
  return withLock(addonId, async () => {
    const doc = await get(addonId);
    if (value) {
      pkg.manifest(doc.manifest);
      await runtime.run(directory(doc._id, doc.digest), doc.manifest, {}, true);
    }
    doc.enabled = value;
    doc.lastError = "";
    await doc.save();
    return doc;
  });
}
async function configure(addonId, input) {
  return withLock(addonId, async () => {
    const doc = await get(addonId);
    doc.settings = pkg.settings(doc.manifest, input);
    await doc.save();
    return doc;
  });
}
async function access(addonId, value) {
  if (!["user", "moderator", "admin"].includes(value)) throw new AppError(400, "errors.validation");
  return withLock(addonId, async () => {
    const doc = await get(addonId);
    doc.access = value;
    await doc.save();
    return doc;
  });
}
async function rollback(addonId) {
  return withLock(addonId, async () => {
    const doc = await get(addonId);
    const previous = doc.history.at(-1);
    if (!previous) throw new AppError(409, "addons.no_previous");
    pkg.manifest(previous.manifest);
    await runtime.run(directory(doc._id, previous.digest), previous.manifest, {}, true);
    const lastBackup = await backup(doc);
    doc.history = doc.history.slice(0, -1);
    doc.manifest = previous.manifest;
    doc.digest = previous.digest;
    doc.settings = previous.settings;
    doc.lastBackup = lastBackup;
    doc.lastError = "";
    await doc.save();
    return doc;
  });
}
async function uninstall(addonId, { deleteData = false, confirmation } = {}) {
  if (typeof deleteData !== "boolean" || confirmation !== addonId) throw new AppError(400, "addons.confirm_required");
  return withLock(addonId, async () => {
    const doc = await get(addonId);
    if (doc.enabled) throw new AppError(409, "addons.disable_first");
    const lastBackup = await backup(doc);
    if (deleteData) {
      const cleanup = [AddonData.deleteMany({ addon: addonId }), publicShares.removeAddon(addonId)];
      if (addonId === "file-manager") cleanup.push(require("../../models/ManagedFile").deleteMany({}));
      if (addonId === "qr-studio") cleanup.push(require("./qrStudio").removeAddon());
      if (addonId === "uptime-monitor") cleanup.push(require("./internetMonitor").removeAddon());
      await Promise.all(cleanup);
    }
    await Promise.all([Addon.deleteOne({ _id: addonId }), UserAddon.deleteMany({ addon: addonId })]);
    // Revisions remain next to backups so rollback/recovery has the matching original code.
    return { deleted: true, dataRetained: !deleteData, backup: lastBackup };
  });
}
function allowed(doc, user) {
  // The manifest declares a minimum role; an admin may further restrict it.
  const ranks = { user: 1, moderator: 2, admin: 3 };
  const minimum = Math.max(ranks[doc.manifest.access] || 3, ranks[doc.access] || 0);
  return Boolean(doc.enabled && user && (ranks[user.role] || 0) >= minimum);
}
async function execute(addonId, request, existingDoc = null) {
  return withLock(addonId, async () => {
    const doc = await get(addonId); // Recheck access after acquiring the lifecycle lock.
    if (!allowed(doc, request.user)) throw new AppError(404, "addons.not_found");
    try {
      pkg.manifest(doc.manifest);
      return await runtime.run(directory(doc._id, doc.digest), doc.manifest, { ...request, settings: doc.settings });
    } catch (error) {
      logger.error("addon.execution_failed", { addon: addonId, version: doc.manifest.version, error });
      await Addon.updateOne({ _id: addonId }, { $set: { lastError: "addons.execution_failed" } });
      throw new AppError(error.statusCode || 500, error.i18nKey || "addons.execution_failed");
    }
  });
}
async function asset(addonId, user) {
  const doc = await get(addonId);
  if (!allowed(doc, user)) throw new AppError(404, "addons.not_found");
  return fs.readFile(path.join(directory(doc._id, doc.digest), doc.manifest.ui), "utf8");
}
async function downloadBackup(name) {
  if (typeof name !== "string" || !/^[a-z][a-z0-9-]+-\d+-[a-f0-9-]+\.json$/.test(name) || name.length > 130)
    throw new AppError(400, "errors.validation");
  try {
    return await storage(() => fs.readFile(path.join(root(), "backups", name)));
  } catch (error) {
    if (error.code === "ENOENT") throw new AppError(404, "addons.not_found");
    throw error;
  }
}
module.exports = {
  root,
  directory,
  withLock,
  get,
  inspect,
  install,
  enabled,
  configure,
  access,
  rollback,
  uninstall,
  execute,
  asset,
  allowed,
  downloadBackup
};
