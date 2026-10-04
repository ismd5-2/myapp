const express = require("express");
const fs = require("fs/promises");
const path = require("path");
const crypto = require("crypto");
const auth = require("../middleware/auth");
const admin = require("../middleware/admin");
const permissions = require("../services/adminPermissions");
const audit = require("../services/audit");
const AppError = require("../services/appError");
const ROOT = path.resolve(__dirname, "../public/uploads/site/studio");
const router = express.Router();
router.use(auth, admin);
router.get("/", async (req, res) => {
  await fs.mkdir(ROOT, { recursive: true });
  const items = await Promise.all(
    (await fs.readdir(ROOT)).map(async name => ({
      name,
      url: "/uploads/site/studio/" + encodeURIComponent(name),
      bytes: (await fs.stat(path.join(ROOT, name))).size
    }))
  );
  res.apiSuccess(items);
});
router.post("/", async (req, res) => {
  const name = String(req.body?.name || "");
  if (
    !name ||
    name !== path.basename(name) ||
    /[\\/\u0000-\u001f]/.test(name) ||
    name.startsWith(".") ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(req.body?.base64 || "")
  )
    throw new AppError(400, "errors.validation");
  if (!/\.(png|jpe?g|gif|webp|avif|ico)$/i.test(name) && !permissions.can(req.user, "layout.code"))
    throw new AppError(403, "errors.forbidden");
  const stored = crypto.randomUUID() + "-" + name.replace(/[^\p{L}\p{N}._-]/gu, "_").slice(-150);
  await fs.mkdir(ROOT, { recursive: true });
  const bytes = Buffer.from(req.body.base64 || "", "base64");
  if (!bytes.length) throw new AppError(400, "errors.validation");
  await fs.writeFile(path.join(ROOT, stored), bytes, { flag: "wx" });
  await audit.record(req, {
    action: "appearance.asset_upload",
    resource: "appearance",
    target: stored,
    metadata: { bytes: bytes.length }
  });
  res.apiSuccess({ name: stored, url: "/uploads/site/studio/" + encodeURIComponent(stored), bytes: bytes.length }, 201);
});
router.delete("/:name", async (req, res) => {
  if (!/^[a-f0-9-]{36}-[^/\\\u0000-\u001f]+$/.test(req.params.name)) throw new AppError(400, "errors.validation");
  await fs.rm(path.join(ROOT, req.params.name), { force: true });
  await audit.record(req, { action: "appearance.asset_delete", resource: "appearance", target: req.params.name });
  res.apiSuccess(null);
});
module.exports = router;
