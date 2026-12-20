module.exports = host => {
  /** File manager host API plus password-protected public file/folder shares. */
  const { express, view } = host;
  const { auth, rateLimit } = host.middleware;

  const { manager, publicShares, audit, AppError } = host.services;
  const files = host.service;

  const router = express.Router();
  router.use(auth, rateLimit({ windowMs: 60000, max: 90, scope: "file-manager" }));

  const check = require("../middleware/active")(host);

  router.use(async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    await check(req.user);
    next();
  });

  async function mutate(req, operation, callback) {
    return host.services.backgroundWrites.run(background =>
      manager.withDataLock(files.SHARE_ADDON, req.user._id, async guard => {
        await check(req.user);
        const result = await callback({ owner: guard, background });
        if (operation === "upload" && result.pending) return result;
        await audit.record(req, {
          action: "file." + operation,
          resource: "file",
          target: String(result._id || result.id || req.params.id || ""),
          metadata: { bytes: result.bytes, slug: result.slug }
        });
        return result;
      })
    );
  }

  router.get("/", async (req, res) => res.apiSuccess(await files.list(req.user._id, req.query, req.user)));

  router.post("/folders", async (req, res) =>
    res.apiSuccess(await mutate(req, "folder", () => files.create(req.user._id, req.body || {}, null, req.user)), 201)
  );

  // Octet-stream keeps file contents out of the global JSON parser and request logs.
  router.post("/upload", async (req, res) => {
    // A legacy host must reject a part instead of saving it as a complete file.
    const partial = req.get("x-upload-size") !== undefined || req.get("x-upload-offset") !== undefined;
    if (partial && (!req.get("x-upload-size") || !req.get("x-upload-offset")))
      throw new AppError(400, "errors.validation");
    let name, folder;
    try {
      name = decodeURIComponent(req.get(partial ? "x-part-name" : "x-file-name") || "");
      folder = decodeURIComponent(req.get("x-file-folder") || "");
    } catch {
      throw new AppError(400, "errors.validation");
    }
    if (!req.is("application/octet-stream")) throw new AppError(400, "errors.validation");
    const handler = partial ? host.uploads.part : host.uploads.upload;
    const result = await mutate(req, "upload", ({ owner, background }) =>
      handler(req.user, { name, folder }, req, {
        assertLease() {
          background.assertLease();
          owner.assert();
        }
      })
    );
    return res.apiSuccess(result, result.pending ? 202 : 201);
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
    // uploads.send applies sandbox Content-Security-Policy and attachment headers.
    await host.uploads.send(item, res);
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
    return host.uploads.send(item, res);
  }

  publicPages.get("/:slug/download/:fileId", async (req, res) => sendSharedFile(req, res, "", true));

  publicPages.post("/:slug/download/:fileId", async (req, res) => sendSharedFile(req, res, req.body?.password || ""));

  return { api: router, publicPages };
};
