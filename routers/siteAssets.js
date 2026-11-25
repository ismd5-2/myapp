const express = require("express");
const auth = require("../middleware/auth");
const admin = require("../middleware/admin");
const permissions = require("../services/adminPermissions");
const audit = require("../services/audit");
const storage = require("../services/storage");
const AppError = require("../services/appError");

const NAMESPACE = "site/studio";
const router = express.Router();
router.use(auth, admin);

router.get("/", async (req, res) => {
  res.apiSuccess(await storage.list(NAMESPACE, { limit: 1000 }));
});

router.post("/", async (req, res) => {
  const name = String(req.body?.name || "");
  if (
    !name ||
    /[\\/\u0000-\u001f]/.test(name) ||
    name.startsWith(".") ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(req.body?.base64 || "")
  )
    throw new AppError(400, "errors.validation");
  if (!/\.(png|jpe?g|gif|webp|avif|ico)$/i.test(name) && !permissions.can(req.user, "layout.code"))
    throw new AppError(403, "errors.forbidden");

  const bytes = Buffer.from(req.body.base64 || "", "base64");
  if (!bytes.length) throw new AppError(400, "errors.validation");
  const storedName = storage.safeStoredName(name);
  const item = await storage.save(NAMESPACE, bytes, {
    name: storedName,
    maxBytes: require("../services/adminEditorPolicy").cap(10 * 1024 * 1024)
  });

  await audit.record(req, {
    action: "appearance.asset_upload",
    resource: "appearance",
    target: item.name,
    metadata: { bytes: item.bytes, storage: item.driver }
  });
  res.apiSuccess(item, 201);
});

const assetTrash = require("../services/studioAssetTrash");
const recent = require("../middleware/recentAuth");
router.get("/trash", async (req, res) => res.apiSuccess(await assetTrash.list(req)));
router.get("/trash-retention", async (req, res) =>
  res.apiSuccess(await require("../services/studioAssetRetention").preview(req))
);
router.post("/trash/:id/restore", recent, async (req, res) =>
  res.apiSuccess(await assetTrash.recover(req, req.params.id))
);
router.post("/trash/:id/purge", recent, async (req, res) =>
  res.apiSuccess(await assetTrash.purge(req, req.params.id, req.body?.confirm))
);
router.delete("/:name", recent, async (req, res) => res.apiSuccess(await assetTrash.archive(req, req.params.name)));

module.exports = router;
