/** Shared native host for Share Clipboard, Temporary File Share and Pastebin. */
module.exports = host => {
  const { express, view } = host;
  const { auth, rateLimit } = host.middleware;
  const { manager, publicShares, AppError } = host.services;

  host.models.ShareItem = require("./models/ShareItem")(host);
  const service = require("./services/share-items")(host);
  host.service = service;

  const api = express.Router();
  api.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  api.use(auth, rateLimit({ windowMs: 60000, max: 90, scope: host.id + "-api" }));

  async function active(user) {
    const doc = await manager.get(host.id);
    if (!manager.allowed(doc, user)) throw new AppError(404, "addons.not_found");
    return doc;
  }

  api.use(async (req, res, next) => {
    await active(req.user);
    next();
  });

  const mutate = (req, work) =>
    host.services.backgroundWrites.run(background =>
      manager.withDataLock(host.parentId || host.id, req.user._id, async owner => {
        background.assertLease();
        owner.assert();
        const result = await work();
        background.assertLease();
        owner.assert();
        return result;
      })
    );

  api.get("/items", async (req, res) => res.apiSuccess(await service.list(req.user._id, req.query)));

  if (host.id !== "temporary-file-share") {
    api.post("/items", async (req, res) =>
      res.apiSuccess(await mutate(req, () => service.createText(req.user._id, req.body || {})), 201)
    );
  }

  if (["share-clipboard", "temporary-file-share"].includes(host.id)) {
    const parseUpload = (req, res, next) => {
      const fileLimit = host.id === "temporary-file-share" ? service.MAX_TEMP_FILE : service.MAX_CLIPBOARD_FILE;
      const limit = Math.min(fileLimit, host.limits?.upper("uploadBytes", 32 * 1024 * 1024) ?? 32 * 1024 * 1024);
      express.raw({ type: "application/octet-stream", limit })(req, res, next);
    };
    api.post("/upload", parseUpload, async (req, res) => {
      let filename = "";
      let title = "";
      try {
        filename = decodeURIComponent(req.get("x-file-name") || "");
        title = decodeURIComponent(req.get("x-file-title") || "");
      } catch {
        throw new AppError(400, "errors.validation");
      }
      if (!Buffer.isBuffer(req.body)) throw new AppError(400, "errors.validation");
      return res.apiSuccess(
        await mutate(req, () =>
          service.createFile(
            req.user._id,
            {
              filename,
              title,
              mime: req.get("x-file-type") || "application/octet-stream"
            },
            req.body
          )
        ),
        201
      );
    });
  }

  api.patch("/items/:id", async (req, res) =>
    res.apiSuccess(await mutate(req, () => service.update(req.user._id, req.params.id, req.body || {})))
  );

  api.delete("/items/:id", async (req, res) =>
    res.apiSuccess(await mutate(req, () => service.remove(req.user._id, req.params.id)))
  );

  if (host.id === "share-clipboard") {
    api.get("/items/:id/qr", async (req, res) => {
      const item = await service.owned(req.user._id, req.params.id);
      const share = await service.shareFor(item);
      if (!share) throw new AppError(404, "addons.share_not_found");
      const url = req.protocol + "://" + req.get("host") + "/share/clipboard/" + share.slug;
      const dataUrl = await host.libraries.qrcode.toDataURL(url, {
        width: 512,
        margin: 2,
        errorCorrectionLevel: "M"
      });
      return res.apiSuccess({ url, dataUrl });
    });
  }

  const publicPages = express.Router();
  publicPages.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    res.set("X-Robots-Tag", "noindex, nofollow");
    next();
  });
  publicPages.use(rateLimit({ windowMs: 60000, max: 120, scope: host.id + "-public" }));

  async function publicShare(slug) {
    const doc = await manager.get(host.id);
    if (!doc.enabled) throw new AppError(404, "addons.not_found");
    const share = await publicShares.find(host.id, slug);
    if (!share) throw new AppError(404, "addons.share_not_found");
    return { doc, share };
  }

  publicPages.get("/:slug", async (req, res, next) => {
    try {
      const { doc, share } = await publicShare(req.params.slug);
      const protectedShare = Boolean(share.passwordHash);
      let publicData = null;
      if (!protectedShare) publicData = await service.snapshot(share);
      return view.page("addons/public-share", publicData?.title || doc.manifest.name, {
        addon: { id: doc._id, name: doc.manifest.name },
        share: {
          addon: host.id,
          slug: share.slug,
          protected: protectedShare,
          updatedAt: share.updatedAt
        },
        publicData
      })(req, res, next);
    } catch (error) {
      next(error);
    }
  });

  publicPages.post("/:slug/unlock", async (req, res) => {
    const { share } = await publicShare(req.params.slug);
    if (!(await publicShares.verifyPassword(share, req.body?.password)))
      throw new AppError(401, "addons.share_password_invalid");
    return res.apiSuccess({
      data: await service.snapshot(share),
      protected: Boolean(share.passwordHash)
    });
  });

  publicPages.post("/:slug/download", async (req, res) => {
    const { share } = await publicShare(req.params.slug);
    if (!(await publicShares.verifyPassword(share, req.body?.password)))
      throw new AppError(401, "addons.share_password_invalid");
    const item = await service.download(share);
    res.set("Content-Security-Policy", "sandbox; default-src 'none'");
    res.set("X-Content-Type-Options", "nosniff");
    return res
      .attachment(item.filename || "download")
      .type("application/octet-stream")
      .send(Buffer.from(item.data));
  });

  return {
    api,
    publicPages,
    removeData: service.removeData
  };
};
