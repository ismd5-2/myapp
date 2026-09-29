/** Central addon endpoints. Uploaded modules never register routes directly on Express. */
const express = require("express");
const auth = require("../middleware/auth");
const admin = require("../middleware/admin");
const pageAuth = require("../middleware/pageAuth");
const rateLimit = require("../middleware/rateLimit");
const Addon = require("../models/Addon");
const manager = require("../services/addons/manager");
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
    .attachment("personal-notes-1.0.0.zip")
    .send(await require("../services/addons/example")());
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
for (const operation of ["enabled", "settings", "rollback", "uninstall"]) {
  administration.post(`/:id/${operation}`, async (req, res) => {
    const handlers = {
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
      metadata: { enabled: result.enabled, version: result.manifest?.version, deleteData: req.body.deleteData === true }
    });
    return res.apiSuccess(result);
  });
}
const api = express.Router();
api.use(noStore);
api.use(auth, rateLimit({ windowMs: 60000, max: 60, scope: "addon-api" }));
api.get("/", async (req, res) => {
  const items = await Addon.find({ enabled: true }).lean();
  return res.apiSuccess(
    items
      .filter(doc => manager.allowed(doc, req.user))
      .map(doc => ({
        id: doc._id,
        name: doc.manifest.name,
        description: doc.manifest.description,
        version: doc.manifest.version
      }))
  );
});
api.get("/:id/ui.js", async (req, res) =>
  res
    .set("Cache-Control", "no-store")
    .type("application/javascript")
    .send(await manager.asset(req.params.id, req.user))
);
api.post("/:id/run", async (req, res) => {
  const body = req.body;
  if (!body || typeof body !== "object" || Array.isArray(body) || Buffer.byteLength(JSON.stringify(body)) > 65536)
    throw new AppError(400, "errors.validation");
  return res.apiSuccess(
    await manager.execute(req.params.id, {
      body,
      user: { id: String(req.user._id), role: req.user.role },
      lang: req.lang
    })
  );
});
const pages = express.Router();
pages.use(noStore, pageAuth);
pages.get("/", view.page("addons/catalog", "Addon"));
pages.get("/:id", async (req, res, next) => {
  try {
    const doc = await manager.get(req.params.id);
    if (!manager.allowed(doc, req.user)) throw new AppError(404, "addons.not_found");
    return view.page("addons/page", doc.manifest.name, {
      addon: { id: doc._id, name: doc.manifest.name, description: doc.manifest.description }
    })(req, res, next);
  } catch (error) {
    next(error);
  }
});
module.exports = { administration, api, pages };
