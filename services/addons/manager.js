/** Lifecycle transactions: immutable package files, DB leases and backups before replacement/removal. */
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const leaseContext = new (require("node:async_hooks").AsyncLocalStorage)();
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
const governance = require("./governance");
const writeSnapshot = require("./snapshot");
const limits = require("./limits");
function registryChanged() {
  // Identifier-free: every client must re-read its own authorized catalog.
  require("./navigation").changed();
}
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
function assertLease() {
  leaseContext.getStore()?.assert();
}
function hasActivity(addonId) {
  return AddonLock.exists({ _id: { $regex: "^data:" + id(addonId) + ":" }, expiresAt: { $gt: new Date() } });
}
async function withLock(addonId, callback) {
  id(addonId);
  return withLease(addonId, async guard => {
    const deadline = Date.now() + 30000;
    while (await hasActivity(addonId)) {
      guard.assert();
      if (Date.now() >= deadline) throw new AppError(409, "addons.busy");
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    guard.assert();
    return callback(guard);
  });
}
async function withDataLock(addonId, owner, callback) {
  id(addonId);
  if (!/^[a-f0-9]{24}$/i.test(String(owner))) throw new AppError(400, "errors.validation");
  return withActivity(addonId, String(owner), callback);
}
// Register first, then recheck the exclusive lock. A concurrent lifecycle
// operation either sees this lease while draining or fences the new request.
async function withActivity(addonId, key, callback) {
  return withLease("data:" + id(addonId) + ":" + key, async guard => {
    if (await AddonLock.exists({ _id: addonId, expiresAt: { $gt: new Date() } }))
      throw new AppError(409, "addons.busy");
    guard.assert();
    return callback(guard);
  });
}
async function withLease(addonId, callback) {
  const token = crypto.randomUUID();
  let validUntil = Date.now() + 60000;
  await AddonLock.deleteOne({ _id: addonId, expiresAt: { $lt: new Date() } });
  try {
    await AddonLock.create({ _id: addonId, token, expiresAt: new Date(validUntil) });
  } catch (error) {
    if (error.code === 11000) throw new AppError(409, "addons.busy");
    throw error;
  }
  let lost = false,
    pending = null;
  const assert = () => {
    if (lost || Date.now() >= validUntil) throw new AppError(409, "addons.busy");
  };
  const heartbeat = setInterval(() => {
    if (pending || lost) return;
    if (Date.now() >= validUntil) {
      lost = true;
      return;
    }
    const nextUntil = Date.now() + 60000;
    pending = AddonLock.updateOne(
      { _id: addonId, token, expiresAt: { $gt: new Date() } },
      { $set: { expiresAt: new Date(nextUntil) } }
    )
      .then(result => {
        if (result.matchedCount !== 1) lost = true;
        else validUntil = nextUntil;
      })
      .catch(() => {
        lost = true;
      })
      .finally(() => {
        pending = null;
      });
  }, 10000);
  heartbeat.unref?.();
  const guard = { assert };
  try {
    return await leaseContext.run(guard, async () => {
      assert();
      const result = await callback(guard);
      assert();
      return result;
    });
  } finally {
    clearInterval(heartbeat);
    await pending;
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
    assertLease();
    await storage(() => fs.mkdir(path.dirname(target), { recursive: true }));
    try {
      await storage(() => fs.rename(temp, target));
    } catch (error) {
      if (!["EEXIST", "ENOTEMPTY"].includes(error.code)) throw error;
    }
  } finally {
    await storage(() => fs.rm(temp, { recursive: true, force: true }));
  }
  await require("./replicas").retain(parsed);
  return target;
}
async function backup(doc) {
  const stamp = `${doc._id}-${Date.now()}-${crypto.randomUUID()}`;
  const archiveName = stamp + ".zip";
  const name = stamp + ".json";
  const backups = path.join(root(), "backups");
  const temp = path.join(backups, "." + name + ".tmp");
  const zip = path.join(backups, archiveName);
  return storage(async () => {
    await fs.mkdir(backups, { recursive: true });
    let archiveCreated = false;
    try {
      await writeSnapshot(temp, doc, archiveName, assertLease);
      const location = directory(doc._id, doc.digest);
      let archive;
      try {
        archive = await fs.readFile(path.join(location, ".archive.zip"));
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        // Legacy revisions may predate the retained ZIP.
        archive = await pkg.archiveDirectory(location);
      }
      assertLease();
      const output = await fs.open(zip, "wx", 0o600);
      archiveCreated = true;
      try {
        await output.writeFile(archive);
      } finally {
        await output.close();
      }
      assertLease();
      await fs.rename(temp, path.join(backups, name));
      return name;
    } catch (error) {
      await fs.rm(temp, { force: true });
      if (archiveCreated) await fs.rm(zip, { force: true });
      throw error;
    }
  });
}
async function inspect(archive) {
  const parsed = await pkg.inspect(pkg.decode(archive));
  const current = await Addon.findById(parsed.manifest.id).lean();
  return {
    manifest: parsed.manifest,
    digest: parsed.digest,
    contentDigest: parsed.contentDigest,
    bytes: parsed.bytes,
    installedVersion: current?.manifest.version || null,
    trust: await governance.trustStatus(parsed),
    capabilityDiff: governance.capabilityDiff(current?.manifest || null, parsed.manifest),
    migration: governance.migrationCompatibility(current?.manifest || null, parsed.manifest),
    budget: governance.budget(parsed.manifest)
  };
}
async function install(
  { archive, digest, capabilityApproval },
  actor,
  { migration = false, replacing = [], source = "upload" } = {}
) {
  const parsed = await pkg.inspect(pkg.decode(archive));
  if (parsed.digest !== digest) throw new AppError(400, "addons.invalid_package");
  const trust = await governance.requireTrusted(parsed);
  return withLease("@addon-registry", () =>
    withLock(parsed.manifest.id, async () => {
      let doc = await Addon.findById(parsed.manifest.id);
      if (doc && !semver.gt(parsed.manifest.version, doc.manifest.version))
        throw new AppError(409, "addons.newer_required");

      const capabilityDiff = governance.capabilityDiff(doc?.manifest || null, parsed.manifest);
      if (!migration && capabilityDiff.requiresApproval && capabilityApproval !== capabilityDiff.fingerprint)
        throw new AppError(409, "addons.capability_approval_required");

      const compatibility = governance.migrationCompatibility(doc?.manifest || null, parsed.manifest);
      await native.available(parsed.manifest, replacing);
      if (doc) await require("./replicas").verifyForBackup(doc);
      const lastBackup = doc ? await backup(doc) : "";
      const stagedDirectory = await stage(parsed);
      await native.unload(parsed.manifest.id);

      const candidate = {
        _id: parsed.manifest.id,
        digest: parsed.digest,
        manifest: parsed.manifest,
        trust: { source: trust.source, contentDigest: parsed.contentDigest, allowNative: trust.allowNative },
        enabled: false
      };
      try {
        await native.validate(candidate);
        if (compatibility.migrationRequired) await native.migrate(candidate, compatibility.from, compatibility.to);
      } catch (error) {
        await storage(() => fs.rm(stagedDirectory, { recursive: true, force: true })).catch(() => {});
        if (doc?.enabled && doc.health?.status !== "quarantined" && pkg.compatible(doc.manifest))
          await native.load(doc);
        throw error;
      }

      assertLease();
      const trustSnapshot = {
        source: trust.source,
        contentDigest: parsed.contentDigest,
        allowNative: trust.allowNative === true,
        approvedAt: trust.approvedAt || new Date(),
        installSource: source
      };

      if (!doc) {
        doc = await Addon.create({
          _id: parsed.manifest.id,
          manifest: parsed.manifest,
          digest: parsed.digest,
          trust: trustSnapshot,
          health: {
            status: "healthy",
            consecutiveFailures: 0,
            failureCount: 0,
            lastSuccessAt: new Date()
          },
          installedBy: actor,
          settings: pkg.settings(parsed.manifest)
        });
      } else {
        const previous = {
          manifest: doc.manifest,
          digest: doc.digest,
          settings: doc.settings,
          trust: doc.trust,
          backup: lastBackup
        };
        const inherited = Object.fromEntries(
          parsed.manifest.settings
            .filter(field => doc.manifest.settings.some(old => old.key === field.key && old.type === field.type))
            .map(field => [field.key, doc.settings[field.key]])
        );
        doc.history = migration ? [] : [...doc.history, previous].slice(-5);
        doc.manifest = parsed.manifest;
        if (!doc.manifest.native?.homepage) doc.homepage = false;
        doc.digest = parsed.digest;
        doc.trust = trustSnapshot;
        doc.settings = pkg.settings(parsed.manifest, inherited);
        doc.lastBackup = lastBackup;
        doc.lastBackupArchive = lastBackup.replace(/\.json$/, ".zip");
        doc.lastError = "";
        doc.health = {
          ...(doc.health?.toObject?.() || doc.health || {}),
          status: "healthy",
          consecutiveFailures: 0,
          windowStartedAt: null,
          quarantinedAt: null,
          lastReason: "",
          lastSuccessAt: new Date()
        };
        assertLease();
        await doc.save();
      }
      if (doc.enabled) await activate(doc);
      registryChanged();
      doc.$locals = { capabilityDiff, compatibility, trust: trustSnapshot };
      return doc;
    })
  );
}
async function activate(doc) {
  try {
    await native.load(doc);
    await governance.markHealthy(doc._id, doc.digest, doc.health?.failureCount || 0);
  } catch (error) {
    doc.enabled = false;
    doc.lastError = "addons.execution_failed";
    assertLease();
    await doc.save();
    const health = await governance.markFailure(doc._id, error, "activation", doc.digest);
    logger.error("addon.activation_failed", { addon: doc._id, error, quarantined: health.quarantined });
    throw new AppError(500, "addons.execution_failed");
  }
}
async function enabled(addonId, value) {
  if (typeof value !== "boolean") throw new AppError(400, "errors.validation");
  return withLock(addonId, async () => {
    const doc = await get(addonId);
    if (value) {
      if (doc.health?.status === "quarantined") throw new AppError(409, "addons.quarantined");
      pkg.manifest(doc.manifest);
      await require("./replicas").ensure(doc);
      await runtime.run(directory(doc._id, doc.digest), doc.manifest, {}, true);
    }
    doc.enabled = value;
    doc.lastError = "";
    assertLease();
    await doc.save();
    if (value) await activate(doc);
    else {
      await native.unload(addonId);
      addonI18n.clear(addonId);
    }
    registryChanged();
    return doc;
  });
}
async function configure(addonId, input) {
  return withLock(addonId, async () => {
    const doc = await get(addonId);
    doc.settings = pkg.settings(doc.manifest, input);
    assertLease();
    await doc.save();
    return doc;
  });
}
async function access(addonId, value) {
  if (!["user", "moderator", "admin"].includes(value)) throw new AppError(400, "errors.validation");
  return withLock(addonId, async () => {
    const doc = await get(addonId);
    doc.access = value;
    assertLease();
    await doc.save();
    registryChanged();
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
      await require("./replicas").ensure({
        _id: doc._id,
        digest: previous.digest,
        manifest: previous.manifest,
        trust: previous.trust || doc.trust
      });
      await runtime.run(directory(doc._id, previous.digest), previous.manifest, {}, true);

      const compatibility = governance.migrationCompatibility(doc.manifest, previous.manifest);
      const lastBackup = await backup(doc);
      await native.unload(addonId);
      const candidate = {
        _id: addonId,
        digest: previous.digest,
        manifest: previous.manifest,
        trust: previous.trust || doc.trust,
        enabled: false
      };
      try {
        await native.validate(candidate);
        if (compatibility.migrationRequired) await native.migrate(candidate, compatibility.from, compatibility.to);
      } catch (error) {
        if (doc.enabled && doc.health?.status !== "quarantined") await native.load(doc);
        throw error;
      }

      doc.history = doc.history.slice(0, -1);
      doc.manifest = previous.manifest;
      if (!doc.manifest.native?.homepage) doc.homepage = false;
      doc.digest = previous.digest;
      doc.trust = previous.trust || doc.trust;
      doc.settings = previous.settings;
      doc.lastBackup = lastBackup;
      doc.lastBackupArchive = lastBackup.replace(/\.json$/, ".zip");
      doc.lastError = "";
      doc.health = {
        ...(doc.health?.toObject?.() || doc.health || {}),
        status: "healthy",
        consecutiveFailures: 0,
        windowStartedAt: null,
        quarantinedAt: null,
        lastReason: "",
        lastSuccessAt: new Date()
      };
      assertLease();
      await doc.save();
      if (doc.enabled) await activate(doc);
      registryChanged();
      doc.$locals = { compatibility };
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
    registryChanged();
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
  return Boolean(doc.enabled && doc.health?.status !== "quarantined" && user && (ranks[user.role] || 0) >= minimum);
}
function executionKey(manifest, user) {
  // A handler can read and write several keys in one call. Preserve ordering
  // for each writable store while allowing independent callers to run together.
  if (manifest.permissions.includes("storage:shared")) return "shared";
  if (manifest.permissions.includes("storage:own") || manifest.permissions.includes("public:share"))
    return String(user?.id || "anonymous");
  return "run:" + crypto.randomUUID();
}
async function execute(addonId, request, existingDoc = null) {
  return limits.withSnapshot(request.user, async () => {
    const selected = existingDoc || (await get(addonId));
    const key = executionKey(selected.manifest, request.user);
    let measurement;
    let failed = true;
    try {
      const result = await withActivity(addonId, key, async guard => {
        const doc = await get(addonId);
        if (!allowed(doc, request.user)) throw new AppError(404, "addons.not_found");
        if (doc.digest !== selected.digest) throw new AppError(409, "addons.busy");
        await require("../commerceAccess").enforce(doc._id, request.user);
        const location = await require("./replicas").ensure(doc);
        const isolated = doc.manifest.native?.execution === "process";
        const executor = isolated ? require("./processRunner") : runtime;
        const input = { ...request, settings: doc.settings, i18n: await addonI18n.bundle(doc, request.lang) };
        guard.assert();
        measurement = require("./performance").start(doc, request.user);
        let value;
        try {
          value = await executor.run(location, doc.manifest, input, isolated ? { measurement } : false);
        } catch (error) {
          if (governance.isCapacityError(error)) {
            measurement?.rejectCapacity();
            throw error;
          }
          logger.error("addon.execution_failed", { addon: addonId, version: doc.manifest.version, error });
          const health = await governance.markFailure(addonId, error, "worker", doc.digest);
          if (health.quarantined) await native.unload(addonId, doc.digest).catch(() => {});
          throw new AppError(error.statusCode || 500, error.i18nKey || "addons.execution_failed");
        }
        guard.assert();
        try {
          await governance.markHealthy(addonId, doc.digest, doc.health?.failureCount || 0);
        } catch (error) {
          throw new AppError(500, "addons.execution_failed", {}, { cause: error });
        }
        return value;
      });
      failed = false;
      return result;
    } finally {
      // A successful runner can still be followed by a failed health write or lease release.
      measurement?.finish(failed);
    }
  });
}
async function asset(addonId, user) {
  const doc = await get(addonId);
  if (!allowed(doc, user)) throw new AppError(404, "addons.not_found");
  await require("../commerceAccess").enforce(doc._id, user);
  await require("./replicas").ensure(doc);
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
async function approveTrust(archive, actor, options = {}) {
  const parsed = await pkg.inspect(pkg.decode(archive));
  return governance.approve(parsed, actor, options);
}
async function revokeTrust(contentDigest) {
  const result = await governance.revoke(contentDigest);
  const affected = await Addon.find({ "trust.contentDigest": contentDigest }).select("_id manifest.version").lean();
  if (affected.length) {
    await Addon.updateMany(
      { _id: { $in: affected.map(item => item._id) } },
      {
        $set: {
          homepage: false,
          enabled: false,
          lastError: "addons.trust_revoked",
          "health.status": "quarantined",
          "health.quarantinedAt": new Date(),
          "health.lastReason": "trust:revoked"
        }
      }
    );
    await Promise.all(affected.map(item => native.unload(item._id).catch(() => {})));
    registryChanged();
  }
  return { ...result, quarantined: affected.map(item => item._id) };
}
async function recover(addonId) {
  return withLock(addonId, async () => {
    const doc = await get(addonId);
    pkg.manifest(doc.manifest);
    let archive;
    try {
      archive = await fs.readFile(path.join(directory(doc._id, doc.digest), ".archive.zip"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      archive = await pkg.archiveDirectory(directory(doc._id, doc.digest));
    }
    const parsed = await pkg.inspect(archive);
    if (parsed.manifest.id !== doc._id || parsed.manifest.version !== doc.manifest.version)
      throw new AppError(409, "addons.trust_required");
    const trust = await governance.requireTrusted(parsed);
    await runtime.run(directory(doc._id, doc.digest), doc.manifest, {}, true);
    await native.validate({
      _id: doc._id,
      digest: doc.digest,
      manifest: doc.manifest,
      trust: { source: trust.source, contentDigest: parsed.contentDigest, allowNative: trust.allowNative },
      enabled: false
    });
    doc.trust = {
      source: trust.source,
      contentDigest: parsed.contentDigest,
      allowNative: trust.allowNative === true,
      approvedAt: trust.approvedAt || new Date(),
      installSource: "recover"
    };
    assertLease();
    await doc.save();
    return governance.recover(addonId);
  });
}
function policy(manifest, currentManifest = null) {
  const incoming = pkg.manifest(manifest);
  const current = currentManifest ? pkg.manifest(currentManifest, { metadataOnly: true }) : null;
  if (current && current.id !== incoming.id) throw new AppError(400, "addons.invalid_package");
  return {
    manifest: incoming,
    installedCompatible: current ? pkg.compatible(current) : null,
    budget: governance.budget(incoming),
    capabilityDiff: governance.capabilityDiff(current, incoming),
    migration: governance.migrationCompatibility(current, incoming)
  };
}
function adminView(doc) {
  const value = doc?.toObject ? doc.toObject() : { ...doc };
  return {
    ...value,
    budget: governance.budget(value.manifest || {}),
    containment: require("./replicas").mode(value.manifest || {})
  };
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
    assertLease();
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
      assertLease();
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
  await require("../commerceAccess").enforce(doc._id, req.user);
  await require("./replicas").ensure(doc);
  const addon = display(doc);
  addon.revision = doc.digest;
  addon.navigation = require("./navigation")(doc);
  addon.styles = (doc.manifest.display?.styles || []).map(name => `/api/addons/${doc._id}/assets/${name}`);
  addon.content = "";
  addon.language = req.lang;
  addon.limits = governance.budget(doc.manifest, req.user);
  if (doc.manifest.i18n) req.frontendI18nAddon = { id: String(doc._id), digest: doc.digest };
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
async function reconcileGovernance() {
  const quarantineLegacy = async (doc, reason) => {
    doc.enabled = false;
    doc.homepage = false;
    doc.lastError = "addons.trust_required";
    doc.health = {
      ...(doc.health?.toObject?.() || doc.health || {}),
      status: "quarantined",
      quarantinedAt: new Date(),
      lastReason: "trust:" + reason
    };
    assertLease();
    await doc.save();
    await native.unload(doc._id).catch(() => {});
    await require("../audit").record(null, {
      action: "addon.quarantined",
      resource: "addon",
      target: doc._id,
      metadata: { version: doc.manifest.version, reason }
    });
  };
  const docs = await Addon.find({
    $or: [{ "trust.contentDigest": { $exists: false } }, { "trust.contentDigest": "" }]
  });
  for (const doc of docs) {
    try {
      let archive;
      try {
        archive = await fs.readFile(path.join(directory(doc._id, doc.digest), ".archive.zip"));
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        archive = await pkg.archiveDirectory(directory(doc._id, doc.digest));
      }
      const parsed = await pkg.inspect(archive);
      if (parsed.manifest.id !== doc._id || parsed.manifest.version !== doc.manifest.version) {
        await quarantineLegacy(doc, "identity_mismatch");
        continue;
      }
      const trust = await governance.trustStatus(parsed);
      if (!trust.trusted) {
        await quarantineLegacy(doc, "legacy_unverified");
        continue;
      }
      doc.trust = {
        source: trust.source,
        contentDigest: parsed.contentDigest,
        allowNative: trust.allowNative === true,
        approvedAt: trust.approvedAt || new Date(),
        installSource: "reconcile"
      };
      assertLease();
      await doc.save();
      await require("../audit").record(null, {
        action: "addon.trust_backfilled",
        resource: "addon",
        target: doc._id,
        metadata: { version: doc.manifest.version, source: trust.source, contentDigest: parsed.contentDigest }
      });
    } catch (error) {
      await quarantineLegacy(doc, "reconcile_failed").catch(() => {});
      logger.warn("addon.trust_reconcile_failed", { addon: doc._id, error: error?.message });
    }
  }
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
        { migration: true, source: "legacy-migration" }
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
  withDataLock,
  hasActivity,
  assertLease,
  get,
  inspect,
  install,
  approveTrust,
  revokeTrust,
  recover,
  policy,
  adminView,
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
  reconcileGovernance,
  migrateLegacy,
  migrateComposites
};
