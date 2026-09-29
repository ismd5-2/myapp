/** File manager host API. Lifecycle lock also serializes quota checks and folder changes. */
const express = require("express");
const auth = require("../middleware/auth");
const rateLimit = require("../middleware/rateLimit");
const manager = require("../services/addons/manager");
const files = require("../services/addons/files");
const audit = require("../services/audit");
const AppError = require("../services/appError");
const router = express.Router();
router.use(auth, rateLimit({ windowMs: 60000, max: 90, scope: "file-manager" }));
async function check(user) {
  if (!manager.allowed(await manager.get("file-manager"), user)) throw new AppError(404, "addons.not_found");
}
router.use(async (req, res, next) => {
  res.set("Cache-Control", "no-store");
  await check(req.user);
  next();
});
async function mutate(req, operation, callback) {
  return manager.withLock("file-manager", async () => {
    await check(req.user);
    const result = await callback();
    await audit.record(req, {
      action: "file." + operation,
      resource: "file",
      target: String(result._id || req.params.id || ""),
      metadata: { bytes: result.bytes }
    });
    return result;
  });
}
router.get("/", async (req, res) => res.apiSuccess(await files.list(req.user._id, req.query)));
router.post("/folders", async (req, res) =>
  res.apiSuccess(await mutate(req, "folder", () => files.create(req.user._id, req.body || {})), 201)
);
// Octet-stream keeps file contents out of the global JSON parser and request logs.
router.post("/upload", express.raw({ type: "application/octet-stream", limit: files.MAX_FILE }), async (req, res) => {
  let name, folder;
  try {
    name = decodeURIComponent(req.get("x-file-name") || "");
    folder = decodeURIComponent(req.get("x-file-folder") || "");
  } catch {
    throw new AppError(400, "errors.validation");
  }
  if (!Buffer.isBuffer(req.body)) throw new AppError(400, "errors.validation");
  return res.apiSuccess(await mutate(req, "upload", () => files.create(req.user._id, { name, folder }, req.body)), 201);
});
router.patch("/:id", async (req, res) =>
  res.apiSuccess(await mutate(req, "update", () => files.update(req.user._id, req.params.id, req.body)))
);
router.delete("/:id", async (req, res) =>
  res.apiSuccess(await mutate(req, "delete", () => files.remove(req.user._id, req.params.id)))
);
router.get("/:id/download", async (req, res) => {
  const item = await files.owned(req.user._id, req.params.id, true);
  if (item.kind !== "file") throw new AppError(404, "files.not_found");
  res.set("Content-Security-Policy", "sandbox; default-src 'none'");
  res.set("X-Content-Type-Options", "nosniff");
  res.attachment(item.name).type("application/octet-stream").send(Buffer.from(item.data));
});
module.exports = router;
