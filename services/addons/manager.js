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
const native = require("./native");
const addonI18n = require("./i18n");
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
  return withLease(addonId, callback);
}
async function withLease(addonId, callback) {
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
    await storage(() => fs.writeFile(path.join(temp, ".archive.zip"), parsed.archive, { flag: "wx", mode: 0o600 }));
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
  const stamp = `${doc._id}-${Date.now()}-${crypto.randomUUID()}`;
  const archiveName = stamp + ".zip";
  const snapshot = JSON.stringify({
    format: 2,
    createdAt: new Date(),
    addon: doc.toObject(),
    data,
    archive: archiveName
  });
  if (data.length > 1000 || Buffer.byteLength(snapshot) > 16 * 1024 * 1024)
    throw new AppError(409, "addons.backup_too_large");
  const name = stamp + ".json";
  await storage(() => fs.mkdir(path.join(root(), "backups"), { recursive: true }));
  let archive;
  try {
    archive = await fs.readFile(path.join(directory(doc._id, doc.digest), ".archive.zip"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    // Legacy packages predate the retained original ZIP. Rebuild a recovery archive from their files.
    archive = await pkg.archiveDirectory(directory(doc._id, doc.digest));
  }
  await storage(() => fs.writeFile(path.join(root(), "backups", archiveName), archive, { flag: "wx", mode: 0o600 }));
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
async function install({ archive, digest, trusted }, actor, { migration = false, replacing = [] } = {}) {
  const parsed = await pkg.inspect(pkg.decode(archive));
  if (trusted !== true || parsed.digest !== digest) throw new AppError(400, "addons.trust_required");
  return withLease("@addon-registry", () =>
    withLock(parsed.manifest.id, async () => {
      let doc = await Addon.findById(parsed.manifest.id);
      if (doc && !semver.gt(parsed.manifest.version, doc.manifest.version))
        throw new AppError(409, "addons.newer_required");
      // Validation executes code only after the admin explicitly approves this package digest.
      await native.available(parsed.manifest, replacing);
      await stage(parsed);
      const lastBackup = doc ? await backup(doc) : "";
      await native.unload(parsed.manifest.id);
      try {
        await native.validate({ _id: parsed.manifest.id, digest: parsed.digest, manifest: parsed.manifest });
      } catch (error) {
        if (doc?.enabled) await native.load(doc);
        throw error;
      }
      if (!doc) {
        doc = await Addon.create({
          _id: parsed.manifest.id,
          manifest: parsed.manifest,
          digest: parsed.digest,
          installedBy: actor,
          settings: pkg.settings(parsed.manifest)
        });
      } else {
        const previous = { manifest: doc.manifest, digest: doc.digest, settings: doc.settings, backup: lastBackup };
        const inherited = Object.fromEntries(
          parsed.manifest.settings
            .filter(field => doc.manifest.settings.some(old => old.key === field.key && old.type === field.type))
            .map(field => [field.key, doc.settings[field.key]])
        );
        doc.history = migration ? [] : [...doc.history, previous].slice(-5);
        doc.manifest = parsed.manifest;
        if (!doc.manifest.native?.homepage) doc.homepage = false;
        doc.digest = parsed.digest;
        doc.settings = pkg.settings(parsed.manifest, inherited);
        doc.lastBackup = lastBackup;
        doc.lastBackupArchive = lastBackup.replace(/\.json$/, ".zip");
        doc.lastError = "";
        await doc.save();
      }
      if (doc.enabled) await activate(doc);
      return doc;
    })
  );
}
async function activate(doc) {
  try {
    await native.load(doc);
  } catch (error) {
    doc.enabled = false;
    doc.lastError = "addons.execution_failed";
    await doc.save();
    logger.error("addon.activation_failed", { addon: doc._id, error });
    throw new AppError(500, "addons.execution_failed");
  }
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
    if (value) await activate(doc);
    else {
      await native.unload(addonId);
      addonI18n.clear(addonId);
    }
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
  return withLease("@addon-registry", () =>
    withLock(addonId, async () => {
      const doc = await get(addonId);
      const previous = doc.history.at(-1);
      if (!previous) throw new AppError(409, "addons.no_previous");
      pkg.manifest(previous.manifest);
      await native.available(previous.manifest);
      await runtime.run(directory(doc._id, previous.digest), previous.manifest, {}, true);
      const lastBackup = await backup(doc);
      await native.unload(addonId);
      try {
        await native.validate({ _id: addonId, digest: previous.digest, manifest: previous.manifest });
      } catch (error) {
        if (doc.enabled) await native.load(doc);
        throw error;
      }
      doc.history = doc.history.slice(0, -1);
      doc.manifest = previous.manifest;
      if (!doc.manifest.native?.homepage) doc.homepage = false;
      doc.digest = previous.digest;
      doc.settings = previous.settings;
      doc.lastBackup = lastBackup;
      doc.lastBackupArchive = lastBackup.replace(/\.json$/, ".zip");
      doc.lastError = "";
      await doc.save();
      if (doc.enabled) await activate(doc);
      return doc;
    })
  );
}
async function uninstall(addonId, { deleteData = false, confirmation } = {}) {
  if (typeof deleteData !== "boolean" || confirmation !== addonId) throw new AppError(400, "addons.confirm_required");
  return withLock(addonId, async () => {
    const doc = await get(addonId);
    if (doc.enabled) throw new AppError(409, "addons.disable_first");
    const lastBackup = await backup(doc);
    await native.unload(addonId);
    if (deleteData) {
      await native.removeData(doc);
      await Promise.all([AddonData.deleteMany({ addon: addonId }), publicShares.removeAddon(addonId)]);
    }
    await storage(() => fs.rm(path.join(root(), "packages", addonId), { recursive: true, force: true }));
    addonI18n.clear(addonId);
    await Promise.all([Addon.deleteOne({ _id: addonId }), UserAddon.deleteMany({ addon: addonId })]);
    return {
      deleted: true,
      dataRetained: !deleteData,
      backup: lastBackup,
      archive: lastBackup.replace(/\.json$/, ".zip")
    };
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
      return await runtime.run(directory(doc._id, doc.digest), doc.manifest, {
        ...request,
        settings: doc.settings,
        i18n: await addonI18n.bundle(doc, request.lang)
      });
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
  if (typeof name !== "string" || !/^[a-z][a-z0-9-]+-\d+-[a-f0-9-]+\.(json|zip)$/.test(name) || name.length > 130)
    throw new AppError(400, "errors.validation");
  try {
    return await storage(() => fs.readFile(path.join(root(), "backups", name)));
  } catch (error) {
    if (error.code === "ENOENT") throw new AppError(404, "addons.not_found");
    throw error;
  }
}
async function presentation(addonId, input) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some(key => !["name", "description", "html"].includes(key)) ||
    typeof input.name !== "string" ||
    input.name.length > 100 ||
    typeof input.description !== "string" ||
    input.description.length > 1000 ||
    typeof input.html !== "string"
  )
    throw new AppError(400, "errors.validation");
  const clean = {
    name: input.name.trim(),
    description: input.description.trim(),
    html: require("../siteLayout").cleanHtml(input.html)
  };
  return withLock(addonId, async () => {
    const doc = await get(addonId);
    doc.presentation = clean;
    await doc.save();
    return doc;
  });
}
async function homepage(addonId, value) {
  if (typeof value !== "boolean") throw new AppError(400, "errors.validation");
  return withLease("@addon-registry", () =>
    withLock(addonId, async () => {
      const doc = await get(addonId);
      if (value && (!doc.enabled || !doc.manifest.native?.homepage))
        throw new AppError(409, "addons.homepage_unavailable");
      if (value) await Addon.updateMany({ _id: { $ne: addonId }, homepage: true }, { $set: { homepage: false } });
      doc.homepage = value;
      await doc.save();
      return doc;
    })
  );
}
function display(doc) {
  return {
    id: doc._id,
    name: doc.presentation?.name || doc.manifest.name,
    description: doc.presentation?.description || doc.manifest.description,
    intro: doc.presentation?.html || ""
  };
}
async function pageData(doc, req) {
  const addon = display(doc);
  addon.revision = doc.digest;
  addon.styles = (doc.manifest.display?.styles || []).map(name => `/api/addons/${doc._id}/assets/${name}`);
  addon.content = "";
  addon.language = req.lang;
  addon.i18n = await addonI18n.bundle(doc, req.lang);
  const tAddon = await addonI18n.translator(doc, req.lang);
  const addonI18nData = { language: req.lang, messages: addon.i18n };
  if (doc.manifest.display?.template)
    addon.content = await require("ejs").renderFile(
      path.join(directory(doc._id, doc.digest), doc.manifest.display.template),
      require("../view").commonData(req, { addon, settings: doc.settings, tAddon, addonI18n: addonI18nData }),
      { views: [directory(doc._id, doc.digest)] }
    );
  return { addon, tAddon, addonI18n: addonI18nData };
}
async function migrateComposites() {
  const groups = require("./groups");
  const example = require("./example");
  const roleRank = { user: 1, moderator: 2, admin: 3 };
  const roleName = rank => (rank >= 3 ? "admin" : rank >= 2 ? "moderator" : "user");

  for (const group of groups.list()) {
    const legacyDocs = await Addon.find({ _id: { $in: group.members } });
    if (!legacyDocs.length) continue;

    try {
      let composite = await Addon.findById(group.id);
      if (!composite) {
        const archiveBuffer = await example(group.id);
        const archive = archiveBuffer.toString("base64");
        const parsed = await pkg.inspect(archiveBuffer);
        composite = await install(
          { archive, digest: parsed.digest, trusted: true },
          legacyDocs.find(doc => doc.installedBy)?.installedBy || null,
          { migration: true, replacing: group.members }
        );
      }

      const shouldEnable = composite.enabled || legacyDocs.some(doc => doc.enabled);
      const minimumRank = legacyDocs.reduce(
        (rank, doc) => Math.max(rank, roleRank[doc.access] || 0, roleRank[doc.manifest?.access] || 0),
        roleRank[composite.access] || roleRank[composite.manifest?.access] || 1
      );

      const preferences = await UserAddon.find({ addon: { $in: group.members } }).lean();
      const byUser = new Map();
      for (const item of preferences) {
        const key = String(item.user);
        const current = byUser.get(key) || { user: item.user, enabled: false, lastOpenedAt: null };
        current.enabled ||= item.enabled === true;
        if (
          item.lastOpenedAt &&
          (!current.lastOpenedAt || new Date(item.lastOpenedAt).getTime() > new Date(current.lastOpenedAt).getTime())
        )
          current.lastOpenedAt = item.lastOpenedAt;
        byUser.set(key, current);
      }

      composite.access = roleName(minimumRank);
      composite.enabled = shouldEnable;
      composite.lastError = "";
      const customized = legacyDocs.filter(
        doc => doc.presentation?.name || doc.presentation?.description || doc.presentation?.html
      );
      if (customized.length === 1 && !composite.presentation?.name) composite.presentation = customized[0].presentation;
      await composite.save();
      if (shouldEnable) await activate(composite);

      const backups = [];
      for (const legacy of legacyDocs) backups.push({ id: legacy._id, backup: await backup(legacy) });
      if (backups.length) {
        composite.lastBackup = backups.at(-1).backup;
        composite.lastBackupArchive = backups.at(-1).backup.replace(/\.json$/, ".zip");
        await composite.save();
      }

      for (const preference of byUser.values()) {
        await UserAddon.findOneAndUpdate(
          { user: preference.user, addon: group.id },
          {
            $set: {
              enabled: preference.enabled,
              ...(preference.lastOpenedAt ? { lastOpenedAt: preference.lastOpenedAt } : {})
            }
          },
          { upsert: true, setDefaultsOnInsert: true }
        );
      }

      await Addon.deleteMany({ _id: { $in: group.members } });
      await UserAddon.deleteMany({ addon: { $in: group.members } });
      await Promise.all(
        group.members.map(member =>
          storage(() => fs.rm(path.join(root(), "packages", member), { recursive: true, force: true }))
        )
      );

      logger.info("addon.composite_migrated", {
        addon: group.id,
        members: group.members,
        backups,
        migratedPreferences: byUser.size
      });
    } catch (error) {
      await native.unload(group.id).catch(() => {});
      logger.error("addon.composite_migration_failed", { addon: group.id, members: group.members, error });
      await Addon.updateOne({ _id: group.id }, { $set: { enabled: false, lastError: "addons.execution_failed" } });
    }
  }
}

async function migrateLegacy() {
  const example = require("./example");
  for (const doc of await Addon.find({ "manifest.native": { $exists: false } })) {
    const legacy = example.legacy[doc._id];
    if (!legacy || doc.manifest.version !== legacy.version) continue;
    try {
      const hash = file =>
        fs
          .readFile(path.join(directory(doc._id, doc.digest), file))
          .then(value => crypto.createHash("sha256").update(value).digest("hex"));
      if ((await hash(doc.manifest.entry)) !== legacy.server || (await hash(doc.manifest.ui)) !== legacy.ui) continue;
      const archive = await example(doc._id);
      await install(
        {
          archive: archive.toString("base64"),
          digest: crypto.createHash("sha256").update(archive).digest("hex"),
          trusted: true
        },
        doc.installedBy,
        { migration: true }
      );
      logger.info("addon.legacy_migrated", { addon: doc._id });
    } catch (error) {
      logger.error("addon.legacy_migration_failed", { addon: doc._id, error });
      await Addon.updateOne({ _id: doc._id }, { $set: { enabled: false, lastError: "addons.execution_failed" } });
    }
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
  downloadBackup,
  presentation,
  homepage,
  display,
  pageData,
  migrateLegacy,
  migrateComposites
};
