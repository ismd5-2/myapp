/** Central addon endpoints. Uploaded modules never register routes directly on Express. */
const express = require("express");
const semver = require("semver");
const auth = require("../middleware/auth");
const admin = require("../middleware/admin");
const pageAuth = require("../middleware/pageAuth");
const rateLimit = require("../middleware/rateLimit");
const Addon = require("../models/Addon");
const UserAddon = require("../models/UserAddon");
const manager = require("../services/addons/manager");
const example = require("../services/addons/example");
const groups = require("../services/addons/groups");
const audit = require("../services/audit");
const AppError = require("../services/appError");
const view = require("../services/view");
const noStore = (req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
};
const administration = express.Router();
administration.use(noStore);
administration.use(auth, admin, rateLimit({ windowMs: 60000, max: 40, scope: "addon-admin" }));
administration.get("/", async (req, res) => res.apiSuccess(await Addon.find().sort({ _id: 1 }).lean()));
administration.get("/example.zip", async (req, res) => {
  res
    .type("application/zip")
    .attachment(await example.filename("personal-notes"))
    .send(await example("personal-notes"));
});
administration.get("/examples", async (req, res) => {
  const samples = await example.list();
  const installed = await Addon.find({ _id: { $in: samples.map(item => item.id) } })
    .select("_id manifest.version enabled")
    .lean();
  const byId = new Map(installed.map(item => [item._id, item]));
  const sampleById = new Map(samples.map(item => [item.id, item]));

  const state = item => {
    const current = byId.get(item.id);
    const installedVersion = current?.manifest?.version || null;
    const action = !installedVersion
      ? "install"
      : semver.gt(item.version, installedVersion)
        ? "update"
        : semver.eq(item.version, installedVersion)
          ? "installed"
          : "newer";
    return {
      ...item,
      kind: "addon",
      installedVersion,
      enabled: current?.enabled === true,
      action
    };
  };

  const grouped = groups.list().map(group => {
    const members = group.members
      .map(id => sampleById.get(id))
      .filter(Boolean)
      .map(state);
    const installedCount = members.filter(item => item.installedVersion).length;
    const enabledCount = members.filter(item => item.enabled).length;
    const hasUpdate = members.some(item => item.action === "update");
    const hasNewer = members.some(item => item.action === "newer");
    const action =
      installedCount < members.length ? "install" : hasUpdate ? "update" : hasNewer ? "newer" : "installed";

    return {
      id: group.id,
      kind: "group",
      name: group.name,
      description: group.description,
      members: members.map(item => ({
        id: item.id,
        name: item.name,
        description: item.description,
        version: item.version,
        installedVersion: item.installedVersion,
        enabled: item.enabled,
        action: item.action
      })),
      installedCount,
      total: members.length,
      enabled: members.length > 0 && enabledCount === members.length,
      action
    };
  });

  const standalone = samples.filter(item => !groups.isMember(item.id)).map(state);
  return res.apiSuccess([...grouped, ...standalone]);
});
administration.post("/examples/:id/install", async (req, res) => {
  const group = groups.get(req.params.id);
  if (group) {
    const changed = [];
    const skipped = [];
    for (const addonId of group.members) {
      if (!example.has(addonId)) continue;
      const archiveBuffer = await example(addonId);
      const archive = archiveBuffer.toString("base64");
      const info = await manager.inspect(archive);
      const current = await Addon.findById(addonId).select("manifest.version").lean();
      if (current && !semver.gt(info.manifest.version, current.manifest.version)) {
        skipped.push(addonId);
        continue;
      }
      const doc = await manager.install({ archive, digest: info.digest, trusted: true }, req.user._id);
      changed.push({ id: doc._id, version: doc.manifest.version });
    }
    await audit.record(req, {
      action: "addon.group.install",
      resource: "addon-group",
      target: group.id,
      metadata: { source: "library", changed, skipped }
    });
    return res.apiSuccess({ id: group.id, group: true, changed, skipped });
  }

  if (!example.has(req.params.id)) throw new AppError(404, "addons.not_found");
  const archiveBuffer = await example(req.params.id);
  const archive = archiveBuffer.toString("base64");
  const info = await manager.inspect(archive);
  const doc = await manager.install({ archive, digest: info.digest, trusted: true }, req.user._id);
  await audit.record(req, {
    action: "addon.install",
    resource: "addon",
    target: doc._id,
    metadata: {
      source: "example",
      version: doc.manifest.version,
      digest: doc.digest,
      permissions: doc.manifest.permissions
    }
  });
  return res.apiSuccess(doc);
});

administration.post("/examples/:id/enabled", async (req, res) => {
  const group = groups.get(req.params.id);
  if (!group) throw new AppError(404, "addons.not_found");
  if (typeof req.body?.enabled !== "boolean") throw new AppError(400, "errors.validation");

  const installed = await Addon.find({ _id: { $in: group.members } })
    .select("_id")
    .lean();
  if (installed.length !== group.members.length) throw new AppError(409, "addons.group_install_required");

  const changed = [];
  for (const addonId of group.members) {
    const doc = await manager.enabled(addonId, req.body.enabled);
    changed.push({ id: doc._id, enabled: doc.enabled === true });
  }
  await audit.record(req, {
    action: "addon.group.enabled",
    resource: "addon-group",
    target: group.id,
    metadata: { enabled: req.body.enabled, members: group.members }
  });
  return res.apiSuccess({ id: group.id, group: true, enabled: req.body.enabled, changed });
});
administration.get("/examples/:id.zip", async (req, res) => {
  if (!example.has(req.params.id)) throw new AppError(404, "addons.not_found");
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
administration.post("/install", async (req, res) => {
  const doc = await manager.install(req.body, req.user._id);
  await audit.record(req, {
    action: "addon.install",
    resource: "addon",
    target: doc._id,
    metadata: { version: doc.manifest.version, digest: doc.digest, permissions: doc.manifest.permissions }
  });
  return res.apiSuccess(doc);
});
for (const operation of ["enabled", "settings", "presentation", "homepage", "access", "rollback", "uninstall"]) {
  administration.post(`/:id/${operation}`, async (req, res) => {
    const handlers = {
      access: () => manager.access(req.params.id, req.body.access),
      enabled: () => manager.enabled(req.params.id, req.body.enabled),
      settings: () => manager.configure(req.params.id, req.body.settings),
      presentation: () => manager.presentation(req.params.id, req.body.presentation),
      homepage: () => manager.homepage(req.params.id, req.body.homepage),
      rollback: () => manager.rollback(req.params.id),
      uninstall: () => manager.uninstall(req.params.id, req.body)
    };
    const result = await handlers[operation]();
    await audit.record(req, {
      action: `addon.${operation}`,
      resource: "addon",
      target: req.params.id,
      metadata: {
        access: result.access,
        enabled: result.enabled,
        homepage: result.homepage,
        version: result.manifest?.version,
        deleteData: req.body.deleteData === true
      }
    });
    return res.apiSuccess(result);
  });
}
const api = express.Router();
api.use(noStore);
api.use(auth, rateLimit({ windowMs: 60000, max: 60, scope: "addon-api" }));
api.get("/", async (req, res) => {
  const items = (await Addon.find({ enabled: true }).lean()).filter(doc => manager.allowed(doc, req.user));
  const byId = new Map(items.map(doc => [doc._id, doc]));
  const preferenceIds = [...items.map(doc => doc._id), ...groups.list().map(group => group.id)];
  const preferences = preferenceIds.length
    ? await UserAddon.find({ user: req.user._id, addon: { $in: preferenceIds } })
        .select("addon enabled lastOpenedAt")
        .lean()
    : [];
  const preferenceByAddon = new Map(preferences.map(item => [item.addon, item]));
  const result = [];

  for (const group of groups.list()) {
    const members = group.members.map(id => byId.get(id)).filter(Boolean);
    if (!members.length) continue;

    const groupPreference = preferenceByAddon.get(group.id);
    const memberPreferences = members.map(doc => preferenceByAddon.get(doc._id)).filter(Boolean);
    const fallbackEnabled = memberPreferences.some(item => item.enabled === true);
    const dates = [groupPreference?.lastOpenedAt, ...memberPreferences.map(item => item.lastOpenedAt)]
      .filter(Boolean)
      .map(value => new Date(value).getTime())
      .filter(Number.isFinite);

    result.push({
      id: group.id,
      kind: "group",
      name: group.name,
      description: group.description,
      combined: group.combined || null,
      href: "/addons/groups/" + encodeURIComponent(group.id),
      userEnabled: groupPreference ? groupPreference.enabled === true : fallbackEnabled,
      lastOpenedAt: dates.length ? new Date(Math.max(...dates)) : null,
      members: members.map(doc => ({
        id: doc._id,
        name: manager.display(doc).name,
        description: manager.display(doc).description,
        version: doc.manifest.version,
        revision: doc.digest,
        styles: (doc.manifest.display?.styles || []).map(
          name => "/api/addons/" + encodeURIComponent(doc._id) + "/assets/" + name
        )
      }))
    });
  }

  for (const doc of items) {
    if (groups.isMember(doc._id)) continue;
    result.push({
      id: doc._id,
      kind: "addon",
      name: manager.display(doc).name,
      description: manager.display(doc).description,
      version: doc.manifest.version,
      href: "/addons/" + encodeURIComponent(doc._id),
      userEnabled: preferenceByAddon.get(doc._id)?.enabled === true,
      lastOpenedAt: preferenceByAddon.get(doc._id)?.lastOpenedAt || null
    });
  }

  return res.apiSuccess(result);
});

api.post("/:id/enabled", async (req, res) => {
  if (typeof req.body?.enabled !== "boolean") throw new AppError(400, "errors.validation");

  const group = groups.get(req.params.id);
  let preferenceId = req.params.id;
  if (group) {
    const available = (await Addon.find({ _id: { $in: group.members }, enabled: true }).lean()).filter(doc =>
      manager.allowed(doc, req.user)
    );
    if (!available.length) throw new AppError(404, "addons.not_found");
  } else {
    const doc = await manager.get(req.params.id);
    if (!manager.allowed(doc, req.user)) throw new AppError(404, "addons.not_found");
    preferenceId = doc._id;
  }

  const enabled = req.body.enabled === true;
  const update = { enabled };
  if (enabled) update.lastOpenedAt = new Date();

  const preference = await UserAddon.findOneAndUpdate(
    { user: req.user._id, addon: preferenceId },
    { $set: update },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  ).lean();

  return res.apiSuccess({
    id: preferenceId,
    enabled: preference.enabled === true,
    lastOpenedAt: preference.lastOpenedAt || null
  });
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

  const body = req.body;
  const maxBytes = doc.manifest.permissions.includes("storage:large") ? 2 * 1024 * 1024 : 65536;
  if (!body || typeof body !== "object" || Array.isArray(body) || Buffer.byteLength(JSON.stringify(body)) > maxBytes)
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
pages.get("/groups/:id", async (req, res, next) => {
  try {
    const group = groups.get(req.params.id);
    if (!group) throw new AppError(404, "addons.not_found");
    const available = (await Addon.find({ _id: { $in: group.members }, enabled: true }).lean()).filter(doc =>
      manager.allowed(doc, req.user)
    );
    if (!available.length) throw new AppError(404, "addons.not_found");

    await UserAddon.findOneAndUpdate(
      { user: req.user._id, addon: group.id },
      { $set: { enabled: true, lastOpenedAt: new Date() } },
      { upsert: true, setDefaultsOnInsert: true }
    );

    return view.page("addons/group", group.name, {
      utilityGroup: {
        id: group.id,
        name: group.name,
        description: group.description,
        combined: group.combined || null
      }
    })(req, res, next);
  } catch (error) {
    next(error);
  }
});

pages.get("/:id", async (req, res, next) => {
  try {
    const doc = await manager.get(req.params.id);
    if (!manager.allowed(doc, req.user)) throw new AppError(404, "addons.not_found");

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
