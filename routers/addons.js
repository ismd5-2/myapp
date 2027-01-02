/** Central addon endpoints. Uploaded modules never register routes directly on Express. */
const express = require("express");
const semver = require("semver");
const auth = require("../middleware/auth");
const recentAuth = require("../middleware/recentAuth");
const admin = require("../middleware/admin");
const pageAuth = require("../middleware/pageAuth");
const rateLimit = require("../middleware/rateLimit");
const Addon = require("../models/Addon");
const UserAddon = require("../models/UserAddon");
const manager = require("../services/addons/manager");
const catalog = require("../services/addons/catalog");
const example = require("../services/addons/example");
const pkg = require("../services/addons/package");
const coreVersion = require("../package.json").version;
const audit = require("../services/audit");
const systemTasks = require("../services/systemTasks");
const AppError = require("../services/appError");
const view = require("../services/view");
const noStore = (req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
};
function auditAddon(item) {
  if (!item) return null;
  return {
    version: item.manifest?.version,
    permissions: item.manifest?.permissions,
    enabled: item.enabled,
    access: item.access,
    homepage: item.homepage,
    settings: item.settings,
    presentation: item.presentation,
    trust: item.trust,
    health: item.health
  };
}
const administration = express.Router();
administration.use(noStore);
administration.use(auth, admin, rateLimit({ windowMs: 60000, max: 40, scope: "addon-admin" }));
administration.get("/performance", async (req, res) => {
  return res.apiSuccess(await require("../services/addons/performance").snapshot());
});
administration.get("/limit-policies/:id", async (req, res) => {
  if (req.user.role !== "admin") throw new AppError(403, "errors.forbidden");
  const limits = require("../services/addons/limits");
  await limits.refresh();
  limits.scope(req.params.id);
  const installed = req.params.id === "*" ? null : await Addon.findById(req.params.id).lean();
  const definition =
    installed?.manifest ||
    (req.params.id !== "*" && example.publicHas(req.params.id)
      ? await example.manifest(req.params.id)
      : { id: req.params.id });
  return res.apiSuccess(limits.describe(definition));
});
administration.put("/limit-policies/:id", recentAuth, async (req, res) => {
  const limits = require("../services/addons/limits");
  await limits.save(req.params.id, req.body, req.user, req);
  const installed = req.params.id === "*" ? null : await Addon.findById(req.params.id).lean();
  const definition =
    installed?.manifest ||
    (req.params.id !== "*" && example.publicHas(req.params.id)
      ? await example.manifest(req.params.id)
      : { id: req.params.id });
  return res.apiSuccess(limits.describe(definition));
});

administration.get("/", async (req, res) => {
  // Older integrations can still request the full installed-addon collection.
  if (req.query.limit === undefined && req.query.cursor === undefined) {
    const items = await Addon.find().sort({ _id: 1 }).lean();
    return res.apiSuccess(items.map(manager.adminView));
  }
  const limit = Number(req.query.limit === undefined ? 10 : req.query.limit);
  const cursor = req.query.cursor;
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    (cursor !== undefined && (typeof cursor !== "string" || !cursor || cursor.length > 200))
  )
    throw new AppError(400, "errors.validation");
  const records = await Addon.find(cursor ? { _id: { $gt: cursor } } : {})
    .sort({ _id: 1 })
    .limit(limit + 1)
    .lean();
  const items = records.slice(0, limit);
  return res.apiSuccess({
    items: items.map(manager.adminView),
    nextCursor: records.length > limit ? String(items[items.length - 1]._id) : null
  });
});
administration.get("/compatibility", async (req, res) =>
  res.apiSuccess(await require("../services/addons/replicas").report())
);
administration.get("/example.zip", async (req, res) => {
  res
    .type("application/zip")
    .attachment(await example.filename("personal-notes"))
    .send(await example("personal-notes"));
});
administration.get("/examples", async (req, res) => {
  const samples = await example.list({ includeManifest: true });
  const installed = await Addon.find({ _id: { $in: samples.map(item => item.id) } })
    .select("_id manifest enabled")
    .lean();
  const byId = new Map(installed.map(item => [item._id, item]));
  const items = samples.map(({ manifest, ...item }) => {
    const current = byId.get(item.id);
    const installedVersion = current?.manifest?.version || null;
    const row = {
      ...item,
      kind: "addon",
      coreVersion,
      core: manifest.core,
      compatible: pkg.compatible(manifest),
      installedVersion,
      installedCore: current?.manifest?.core || null,
      enabled: current?.enabled === true,
      trust: { trusted: true, source: "official", allowNative: true }
    };
    if (!row.compatible)
      return {
        ...row,
        installedCompatible: current ? pkg.compatible(current.manifest || {}) : null,
        action: "blocked"
      };
    let policy;
    try {
      policy = manager.policy(manifest, current ? current.manifest || {} : null);
    } catch (error) {
      // A malformed registry entry must not hide the rest of the library or offer an unchecked upgrade.
      if (!(error instanceof AppError) || error.statusCode !== 400) throw error;
      return { ...row, installedCompatible: current ? false : null, action: "blocked" };
    }
    const action = !installedVersion
      ? "install"
      : semver.gt(item.version, installedVersion)
        ? "update"
        : semver.eq(item.version, installedVersion)
          ? "installed"
          : "newer";
    return {
      ...row,
      installedCompatible: policy.installedCompatible,
      action,
      capabilityDiff: policy.capabilityDiff,
      budget: policy.budget
    };
  });
  return res.apiSuccess(items);
});

administration.post("/examples/:id/install", recentAuth, async (req, res) => {
  if (!example.publicHas(req.params.id)) throw new AppError(404, "addons.not_found");
  const archiveBuffer = await example(req.params.id);
  const archive = archiveBuffer.toString("base64");
  const info = await manager.inspect(archive);
  const current = await Addon.findById(req.params.id).lean();
  if (current && !semver.gt(info.manifest.version, current.manifest.version))
    throw new AppError(409, "addons.newer_required");
  const doc = await systemTasks.run(
    {
      kind: "addon_install",
      title: "Install addon " + info.manifest.id,
      actor: req.user._id,
      metadata: { addonId: info.manifest.id, version: info.manifest.version, source: "library" }
    },
    async task => {
      await task.update(20, "Validating and staging addon package");
      const installed = await manager.install(
        { archive, digest: info.digest, capabilityApproval: req.body.capabilityApproval },
        req.user._id,
        { source: "library" }
      );
      await task.update(95, "Activating addon");
      return installed;
    }
  );
  await audit.record(req, {
    action: current ? "addon.update" : "addon.install",
    resource: "addon",
    target: doc._id,
    before: auditAddon(current),
    after: auditAddon(doc),
    metadata: {
      source: "library",
      version: doc.manifest.version,
      digest: doc.digest,
      contentDigest: info.contentDigest,
      trust: info.trust,
      permissions: doc.manifest.permissions,
      capabilityDiff: info.capabilityDiff,
      migration: info.migration
    }
  });
  if (current && info.capabilityDiff.requiresApproval)
    await audit.record(req, {
      action: "addon.capabilities_approved",
      resource: "addon",
      target: doc._id,
      metadata: { fingerprint: info.capabilityDiff.fingerprint, diff: info.capabilityDiff }
    });
  if (info.migration.migrationRequired)
    await audit.record(req, {
      action: "addon.data_migration",
      resource: "addon",
      target: doc._id,
      metadata: info.migration
    });
  return res.apiSuccess(manager.adminView(doc));
});

administration.get("/examples/:id.zip", async (req, res) => {
  if (!example.publicHas(req.params.id)) throw new AppError(404, "addons.not_found");
  res
    .type("application/zip")
    .attachment(await example.filename(req.params.id))
    .send(await example(req.params.id));
});

administration.get("/backups/:name", async (req, res) => {
  res
    .type(req.params.name.endsWith(".zip") ? "application/zip" : "application/json")
    .attachment(req.params.name)
    .send(await manager.downloadBackup(req.params.name));
});
administration.post("/inspect", async (req, res) => res.apiSuccess(await manager.inspect(req.body.archive)));
administration.post("/trust/approve", recentAuth, async (req, res) => {
  const info = await manager.inspect(req.body.archive);
  if (info.trust.source === "official") return res.apiSuccess(info.trust);
  const record = await manager.approveTrust(req.body.archive, req.user._id, {
    allowNative: req.body.allowNative === true,
    label: String(req.body.label || "")
  });
  await audit.record(req, {
    action: "addon.trust_approved",
    resource: "addon",
    target: info.manifest.id,
    metadata: {
      version: info.manifest.version,
      contentDigest: info.contentDigest,
      archiveDigest: info.digest,
      allowNative: record.allowNative === true,
      label: record.label
    }
  });
  return res.apiSuccess({
    trusted: true,
    source: "checksum",
    contentDigest: record._id,
    allowNative: record.allowNative === true,
    approvedAt: record.approvedAt,
    label: record.label
  });
});
administration.post("/trust/:digest/revoke", async (req, res) => {
  const result = await manager.revokeTrust(req.params.digest);
  await audit.record(req, {
    action: "addon.trust_revoked",
    resource: "addon",
    target: result.addon,
    metadata: { contentDigest: result._id, version: result.version }
  });
  return res.apiSuccess(result);
});
administration.post("/install", recentAuth, async (req, res) => {
  const inspected = await manager.inspect(req.body.archive);
  const current = await Addon.findById(inspected.manifest.id).lean();
  const doc = await systemTasks.run(
    {
      kind: "addon_install",
      title: "Install addon " + inspected.manifest.id,
      actor: req.user._id,
      metadata: { addonId: inspected.manifest.id, version: inspected.manifest.version, source: "upload" }
    },
    async task => {
      await task.update(20, "Validating and staging addon package");
      const installed = await manager.install(req.body, req.user._id);
      await task.update(95, "Activating addon");
      return installed;
    }
  );
  await audit.record(req, {
    action: current ? "addon.update" : "addon.install",
    resource: "addon",
    target: doc._id,
    before: auditAddon(current),
    after: auditAddon(doc),
    metadata: {
      source: "upload",
      version: doc.manifest.version,
      digest: doc.digest,
      contentDigest: inspected.contentDigest,
      trust: inspected.trust,
      permissions: doc.manifest.permissions,
      capabilityDiff: inspected.capabilityDiff,
      migration: inspected.migration
    }
  });
  if (current && inspected.capabilityDiff.requiresApproval)
    await audit.record(req, {
      action: "addon.capabilities_approved",
      resource: "addon",
      target: doc._id,
      metadata: { fingerprint: inspected.capabilityDiff.fingerprint, diff: inspected.capabilityDiff }
    });
  if (inspected.migration.migrationRequired)
    await audit.record(req, {
      action: "addon.data_migration",
      resource: "addon",
      target: doc._id,
      metadata: inspected.migration
    });
  return res.apiSuccess(manager.adminView(doc));
});
for (const operation of [
  "enabled",
  "settings",
  "presentation",
  "homepage",
  "access",
  "rollback",
  "recover",
  "uninstall"
]) {
  const guards = ["enabled", "rollback", "uninstall"].includes(operation) ? [recentAuth] : [];
  administration.post(`/:id/${operation}`, ...guards, async (req, res) => {
    const handlers = {
      access: () => manager.access(req.params.id, req.body.access),
      enabled: () => manager.enabled(req.params.id, req.body.enabled),
      settings: () => manager.configure(req.params.id, req.body.settings),
      presentation: () => manager.presentation(req.params.id, req.body.presentation),
      homepage: () => manager.homepage(req.params.id, req.body.homepage),
      rollback: () => manager.rollback(req.params.id),
      recover: () => manager.recover(req.params.id),
      uninstall: () => manager.uninstall(req.params.id, req.body)
    };
    const before = auditAddon(await Addon.findById(req.params.id).lean());
    const result = await handlers[operation]();
    const after = auditAddon(await Addon.findById(req.params.id).lean());
    await audit.record(req, {
      action: `addon.${operation}`,
      resource: "addon",
      target: req.params.id,
      before,
      after,
      metadata: {
        access: result.access,
        enabled: result.enabled,
        homepage: result.homepage,
        version: result.manifest?.version,
        deleteData: req.body.deleteData === true
      }
    });
    return res.apiSuccess(result?.manifest ? manager.adminView(result) : result);
  });
}
const api = express.Router();
api.use(noStore);
api.use(auth, rateLimit({ windowMs: 60000, max: 60, scope: "addon-api" }));
api.get("/:id/limits", async (req, res) => {
  const doc = await manager.get(req.params.id);
  if (!doc.enabled || !manager.allowed(doc, req.user)) throw new AppError(404, "addons.not_found");
  await require("../services/commerceAccess").enforce(doc._id, req.user);
  await require("../services/addons/limits").refresh();
  return res.apiSuccess(require("../services/addons/governance").budget(doc.manifest, req.user));
});
api.get("/", async (req, res) => res.apiSuccess(await catalog.list(req)));

api.post("/:id/enabled", async (req, res) => {
  if (typeof req.body?.enabled !== "boolean") throw new AppError(400, "errors.validation");

  const doc = await manager.get(req.params.id);
  if (!manager.allowed(doc, req.user)) throw new AppError(404, "addons.not_found");
  await require("../services/commerceAccess").enforce(doc._id, req.user);

  const enabled = req.body.enabled === true;
  const update = { enabled };

  const preference = await UserAddon.findOneAndUpdate(
    { user: req.user._id, addon: doc._id },
    { $set: update },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
  ).lean();

  return res.apiSuccess({
    id: doc._id,
    enabled: preference.enabled === true,
    lastOpenedAt: preference.lastOpenedAt || null
  });
});

// Per-user pin preference. Authorization follows the existing addon policy.
api.post("/:id/pinned", async (req, res) => {
  if (typeof req.body?.pinned !== "boolean") throw new AppError(400, "errors.validation");
  const doc = await manager.get(req.params.id);
  if (!manager.allowed(doc, req.user)) throw new AppError(404, "addons.not_found");
  await require("../services/commerceAccess").enforce(doc._id, req.user);
  const preference = await UserAddon.findOne({ user: req.user._id, addon: doc._id }).select("enabled pinned").lean();
  if (req.body.pinned && preference?.enabled !== true) throw new AppError(409, "addons.enable_first");
  const result = await UserAddon.findOneAndUpdate(
    { user: req.user._id, addon: doc._id },
    { $set: { pinned: req.body.pinned } },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
  ).lean();
  return res.apiSuccess({ id: doc._id, pinned: result.pinned === true });
});

api.get("/:id/ui.js", async (req, res) =>
  res
    .set("Cache-Control", "no-store")
    .type("application/javascript")
    .send(await manager.asset(req.params.id, req.user))
);
api.post("/:id/run", async (req, res) => {
  const doc = await manager.get(req.params.id);
  if (!manager.allowed(doc, req.user)) throw new AppError(404, "addons.not_found");
  await require("../services/commerceAccess").enforce(doc._id, req.user);

  const body = req.body;
  const maxBytes = require("../services/addons/governance").budget(doc.manifest, req.user).bodyBytes;
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    (maxBytes && Buffer.byteLength(JSON.stringify(body)) > maxBytes)
  )
    throw new AppError(400, "errors.validation");

  return res.apiSuccess(
    await manager.execute(
      req.params.id,
      {
        body,
        user: { id: String(req.user._id), role: req.user.role },
        lang: req.lang
      },
      doc
    )
  );
});
const pages = express.Router();
pages.use(noStore, pageAuth);
pages.get(
  "/",
  view.page("addons/catalog", req => req.t("addons.catalog"))
);
pages.get(
  "/manage",
  view.page("addons/manage", req => req.t("addons.manage"))
);
pages.get(
  "/examples",
  admin,
  view.page("addons/examples", req => req.t("addons.examples"))
);
pages.get("/:id", async (req, res, next) => {
  try {
    const doc = await manager.get(req.params.id);
    if (!manager.allowed(doc, req.user)) throw new AppError(404, "addons.not_found");
    await require("../services/commerceAccess").enforce(doc._id, req.user);

    await UserAddon.findOneAndUpdate(
      { user: req.user._id, addon: doc._id },
      { $set: { enabled: true, lastOpenedAt: new Date() } },
      { upsert: true, setDefaultsOnInsert: true }
    );

    return view.page("addons/page", manager.display(doc).name, await manager.pageData(doc, req))(req, res, next);
  } catch (error) {
    next(error);
  }
});

const assets = express.Router();
assets.use(noStore, rateLimit({ windowMs: 60000, max: 120, scope: "addon-assets" }));
assets.get("/:id/assets/*asset", async (req, res) => {
  const doc = await manager.get(req.params.id);
  const name = req.params.asset.join("/");
  res
    .type(name.endsWith(".css") ? "text/css" : "application/javascript")
    .send(await require("../services/addons/native").asset(doc, name, req.user));
});
module.exports = { administration, api, pages, assets };
