/** API Key gateway: only enabled addons opted into the current user's account are callable. */
const express = require("express");
const Addon = require("../models/Addon");
const UserAddon = require("../models/UserAddon");
const manager = require("../services/addons/manager");
const native = require("../services/addons/native");
const governance = require("../services/addons/governance");
const AppError = require("../services/appError");
const router = express.Router();

async function authorize(req, res, next) {
  try {
    const doc = await manager.get(req.params.id);
    if (!manager.allowed(doc, req.user)) throw new AppError(404, "addons.not_found");
    await require("../services/commerceAccess").enforce(doc._id, req.user);
    const selected = await UserAddon.exists({ user: req.user._id, addon: doc._id, enabled: true });
    if (!selected) throw new AppError(403, "errors.forbidden");
    req.externalAddon = doc;
    next();
  } catch (error) {
    next(error);
  }
}

router.get("/", async (req, res) => {
  const docs = await Addon.find({ enabled: true, "health.status": { $ne: "quarantined" } }).lean();
  const owned = await UserAddon.find({ user: req.user._id, enabled: true }).select("addon").lean();
  const enabled = new Set(owned.map(item => item.addon));
  const accessible = await require("../services/commerceAccess").filter(docs, req.user);
  res.apiSuccess({
    items: accessible
      .filter(doc => manager.allowed(doc, req.user) && enabled.has(doc._id))
      .map(doc => ({
        id: doc._id,
        name: manager.display(doc).name,
        version: doc.manifest.version,
        supportsNativeApi: !!doc.manifest.native
      }))
  });
});

router.post("/:id/run", authorize, async (req, res) => {
  const input = req.body;
  const budget = governance.budget(req.externalAddon.manifest, req.user);
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    (budget.bodyBytes && Buffer.byteLength(JSON.stringify(input)) > budget.bodyBytes)
  ) {
    throw new AppError(400, "errors.validation");
  }
  res.apiSuccess(
    await manager.execute(
      req.params.id,
      {
        body: input,
        user: { id: String(req.user._id), role: req.user.role },
        lang: req.lang
      },
      req.externalAddon
    )
  );
});

router.use("/:id", authorize, (req, res, next) => native.external(req.externalAddon, req, res, next).catch(next));

module.exports = router;
