/** File manager host API plus password-protected public file/folder shares. */
const express = require("express");
const auth = require("../middleware/auth");
const rateLimit = require("../middleware/rateLimit");
const manager = require("../services/addons/manager");
const files = require("../services/addons/files");
const publicShares = require("../services/addons/publicShares");
const audit = require("../services/audit");
const view = require("../services/view");
const AppError = require("../services/appError");

const router = express.Router();
router.use(auth, rateLimit({ windowMs: 60000, max: 90, scope: "file-manager" }));

async function check(user) {
  if (!manager.allowed(await manager.get(files.SHARE_ADDON), user)) throw new AppError(404, "addons.not_found");
}

router.use(async (req, res, next) => {
  res.set("Cache-Control", "no-store");
  await check(req.user);
  next();
});

async function mutate(req, operation, callback) {
  return manager.withLock(files.SHARE_ADDON, async () => {
    await check(req.user);
    const result = await callback();
    await audit.record(req, {
      action: "file." + operation,
      resource: "file",
      target: String(result._id || result.id || req.params.id || ""),
      metadata: { bytes: result.bytes, slug: result.slug }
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

router.get("/:id/share", async (req, res) => res.apiSuccess(await files.shareInfo(req.user._id, req.params.id)));

router.post("/:id/share", async (req, res) =>
  res.apiSuccess(await mutate(req, "share", () => files.setShare(req.user._id, req.params.id, req.body || {})))
);

router.delete("/:id/share", async (req, res) =>
  res.apiSuccess(await mutate(req, "unshare", () => files.removeShare(req.user._id, req.params.id)))
);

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

const publicPages = express.Router();
publicPages.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  res.set("X-Robots-Tag", "noindex, nofollow");
  next();
});
publicPages.use(rateLimit({ windowMs: 60000, max: 90, scope: "file-manager-public-share" }));

async function publicShare(slug) {
  const doc = await manager.get(files.SHARE_ADDON);
  if (!doc.enabled) throw new AppError(404, "addons.not_found");
  const share = await publicShares.find(files.SHARE_ADDON, slug);
  if (!share || !["file", "folder"].includes(share.data?.kind) || !share.data?.itemId)
    throw new AppError(404, "files.share_not_found");
  return { doc, share };
}

async function unlock(share, password) {
  if (!(await publicShares.verifyPassword(share, password))) throw new AppError(401, "files.share_password_invalid");
  return files.publicSnapshot(share.owner, share.data.itemId);
}

publicPages.get("/:slug", async (req, res, next) => {
  try {
    const { doc, share } = await publicShare(req.params.slug);
    const protectedShare = Boolean(share.passwordHash);
    const snapshot = protectedShare ? null : await files.publicSnapshot(share.owner, share.data.itemId);
    return view.page("addons/public-files", snapshot?.title || doc.manifest.name, {
      addon: { id: doc._id, name: doc.manifest.name },
      share: {
        slug: share.slug,
        protected: protectedShare,
        kind: share.data.kind,
        updatedAt: share.updatedAt
      },
      publicData: snapshot
    })(req, res, next);
  } catch (error) {
    next(error);
  }
});

publicPages.post("/:slug/unlock", async (req, res) => {
  const { share } = await publicShare(req.params.slug);
  return res.apiSuccess({
    data: await unlock(share, req.body?.password),
    protected: Boolean(share.passwordHash)
  });
});

async function sendSharedFile(req, res, password, requireUnprotected = false) {
  const { share } = await publicShare(req.params.slug);
  if (requireUnprotected && share.passwordHash) throw new AppError(401, "files.share_password_required");
  if (!(await publicShares.verifyPassword(share, password))) throw new AppError(401, "files.share_password_invalid");
  const item = await files.sharedFile(share.owner, share.data.itemId, req.params.fileId);
  res.set("Content-Security-Policy", "sandbox; default-src 'none'");
  res.set("X-Content-Type-Options", "nosniff");
  return res.attachment(item.name).type("application/octet-stream").send(Buffer.from(item.data));
}

publicPages.get("/:slug/download/:fileId", async (req, res) =>
  sendSharedFile(req, res, "", true)
);

publicPages.post("/:slug/download/:fileId", async (req, res) =>
  sendSharedFile(req, res, req.body?.password || "")
);

module.exports = router;
module.exports.publicPages = publicPages;
