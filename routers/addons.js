/** Central addon endpoints. Uploaded modules never register routes directly on Express. */
const express = require("express");
const auth = require("../middleware/auth");
const admin = require("../middleware/admin");
const pageAuth = require("../middleware/pageAuth");
const rateLimit = require("../middleware/rateLimit");
const Addon = require("../models/Addon");
const UserAddon = require("../models/UserAddon");
const manager = require("../services/addons/manager");
const publicShares = require("../services/addons/publicShares");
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
    .attachment("personal-notes-2.2.0.zip")
    .send(await require("../services/addons/example")("personal-notes"));
});
administration.get("/examples/:id.zip", async (req, res) => {
  const examples = {
    "personal-notes": "personal-notes-2.2.0.zip",
    "url-shortener": "url-shortener-1.0.0.zip",
    "qr-studio": "qr-studio-1.0.0.zip",
    "file-manager": "file-manager-1.1.0.zip"
  };
  const filename = examples[req.params.id];
  if (!filename) throw new AppError(404, "addons.not_found");
  res
    .type("application/zip")
    .attachment(filename)
    .send(await require("../services/addons/example")(req.params.id));
});

administration.get("/backups/:name", async (req, res) => {
  res
    .type("application/json")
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
for (const operation of ["enabled", "settings", "access", "rollback", "uninstall"]) {
  administration.post(`/:id/${operation}`, async (req, res) => {
    const handlers = {
      access: () => manager.access(req.params.id, req.body.access),
      enabled: () => manager.enabled(req.params.id, req.body.enabled),
      settings: () => manager.configure(req.params.id, req.body.settings),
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
  const ids = items.map(doc => doc._id);
  const preferences = ids.length
    ? await UserAddon.find({ user: req.user._id, addon: { $in: ids } })
        .select("addon enabled lastOpenedAt")
        .lean()
    : [];
  const preferenceByAddon = new Map(preferences.map(item => [item.addon, item]));

  return res.apiSuccess(
    items.map(doc => ({
      id: doc._id,
      name: doc.manifest.name,
      description: doc.manifest.description,
      version: doc.manifest.version,
      userEnabled: preferenceByAddon.get(doc._id)?.enabled === true,
      lastOpenedAt: preferenceByAddon.get(doc._id)?.lastOpenedAt || null
    }))
  );
});

api.post("/:id/enabled", async (req, res) => {
  if (typeof req.body?.enabled !== "boolean") throw new AppError(400, "errors.validation");

  const doc = await manager.get(req.params.id);
  if (!manager.allowed(doc, req.user)) throw new AppError(404, "addons.not_found");

  const enabled = req.body.enabled === true;
  const update = { enabled };
  if (enabled) update.lastOpenedAt = new Date();

  const preference = await UserAddon.findOneAndUpdate(
    { user: req.user._id, addon: doc._id },
    { $set: update },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  ).lean();

  return res.apiSuccess({
    id: doc._id,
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
pages.get("/:id", async (req, res, next) => {
  try {
    const doc = await manager.get(req.params.id);
    if (!manager.allowed(doc, req.user)) throw new AppError(404, "addons.not_found");

    await UserAddon.findOneAndUpdate(
      { user: req.user._id, addon: doc._id },
      { $set: { enabled: true, lastOpenedAt: new Date() } },
      { upsert: true, setDefaultsOnInsert: true }
    );

    return view.page("addons/page", doc.manifest.name, {
      addon: { id: doc._id, name: doc.manifest.name, description: doc.manifest.description }
    })(req, res, next);
  } catch (error) {
    next(error);
  }
});
const publicPages = express.Router();
publicPages.use(noStore, rateLimit({ windowMs: 60000, max: 120, scope: "addon-public-share" }));

async function publicShare(addonId, slug) {
  const doc = await manager.get(addonId);
  if (!doc.enabled || !doc.manifest.permissions.includes("public:share")) throw new AppError(404, "addons.not_found");
  const share = await publicShares.find(addonId, slug);
  if (!share) throw new AppError(404, "addons.share_not_found");
  return { doc, share };
}

async function unlockShare(share, password) {
  if (!(await publicShares.verifyPassword(share, password))) throw new AppError(401, "addons.share_password_invalid");
  return {
    data: share.data,
    protected: Boolean(share.passwordHash),
    allowEdit: share.allowEdit === true
  };
}

publicPages.get("/personal-notes/:slug", (req, res) =>
  res.redirect(301, "/share/notes/" + encodeURIComponent(req.params.slug))
);

publicPages.get("/notes/:slug", async (req, res, next) => {
  try {
    res.set("X-Robots-Tag", "noindex, nofollow");
    const { doc, share } = await publicShare("personal-notes", req.params.slug);
    if (share.data?.kind !== "note") throw new AppError(404, "addons.share_not_found");
    const protectedShare = Boolean(share.passwordHash);
    return view.page("addons/public-note", share.data?.title || doc.manifest.name, {
      addon: { id: doc._id, name: doc.manifest.name },
      share: {
        slug: share.slug,
        protected: protectedShare,
        allowEdit: share.allowEdit === true,
        updatedAt: share.updatedAt
      },
      publicData: protectedShare ? null : share.data
    })(req, res, next);
  } catch (error) {
    next(error);
  }
});

publicPages.post("/notes/:slug/unlock", async (req, res) => {
  const { share } = await publicShare("personal-notes", req.params.slug);
  if (share.data?.kind !== "note") throw new AppError(404, "addons.share_not_found");
  return res.apiSuccess(await unlockShare(share, req.body?.password));
});

publicPages.post("/notes/:slug/edit", async (req, res) => {
  const { doc, share } = await publicShare("personal-notes", req.params.slug);
  if (share.data?.kind !== "note") throw new AppError(404, "addons.share_not_found");
  if (!share.allowEdit) throw new AppError(403, "addons.share_edit_disabled");
  await unlockShare(share, req.body?.password);

  const owner = await require("../models/User").findById(share.owner).select("role active status permissions").lean();
  if (
    !owner ||
    owner.active === false ||
    owner.status !== "active" ||
    owner.permissions?.login === false ||
    !manager.allowed(doc, owner)
  )
    throw new AppError(404, "addons.not_found");
  const result = await manager.execute(
    "personal-notes",
    {
      body: {
        action: "publicEdit",
        id: share.key,
        slug: share.slug,
        title: req.body?.title,
        text: req.body?.text,
        images: req.body?.images
      },
      user: { id: String(share.owner), role: owner.role },
      lang: req.lang
    },
    doc
  );
  if (result?.error) return res.apiSuccess(result);
  const refreshed = await publicShares.find("personal-notes", share.slug);
  return res.apiSuccess({ data: refreshed.data, allowEdit: refreshed.allowEdit === true });
});

publicPages.get("/url/:slug", async (req, res, next) => {
  try {
    res.set("X-Robots-Tag", "noindex, nofollow");
    const { doc, share } = await publicShare("url-shortener", req.params.slug);
    if (share.data?.kind !== "url") throw new AppError(404, "addons.share_not_found");
    const protectedShare = Boolean(share.passwordHash);
    return view.page("addons/public-url", share.data?.title || doc.manifest.name, {
      addon: { id: doc._id, name: doc.manifest.name },
      share: { slug: share.slug, protected: protectedShare, updatedAt: share.updatedAt },
      publicData: protectedShare ? null : share.data
    })(req, res, next);
  } catch (error) {
    next(error);
  }
});

publicPages.post("/url/:slug/unlock", async (req, res) => {
  const { share } = await publicShare("url-shortener", req.params.slug);
  if (share.data?.kind !== "url") throw new AppError(404, "addons.share_not_found");
  return res.apiSuccess(await unlockShare(share, req.body?.password));
});

module.exports = { administration, api, pages, publicPages };
