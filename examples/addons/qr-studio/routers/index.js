module.exports = host => {
  /** QR Studio routes: authenticated management APIs plus public dynamic QR targets. */
  const { express, view } = host;
  const { auth, rateLimit } = host.middleware;

  const { manager, publicShares, audit, AppError } = host.services;
  const qr = host.service;

  const { enabledFor, enabledPublic } = require("../middleware/active")(host);

  const api = express.Router();
  api.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  api.use(auth, rateLimit({ windowMs: 60000, max: 120, scope: "qr-studio-api" }));
  api.use(async (req, res, next) => {
    try {
      await enabledFor(req.user);
      next();
    } catch (error) {
      next(error);
    }
  });

  api.get("/types", (req, res) => res.apiSuccess({ types: qr.TYPES }));
  api.post("/preview", (req, res) => {
    const value =
      typeof req.body?.value === "string" && req.body.value
        ? req.body.value
        : `${req.protocol}://${req.get("host")}/share/qr/preview`;
    return res.apiSuccess({ matrix: qr.matrix(value) });
  });
  api.get("/items", async (req, res) => res.apiSuccess(await qr.list(req.user._id, req.query)));
  api.post("/items/batch", async (req, res) => res.apiSuccess(await qr.batchCreate(req.user._id, req.body || {}), 201));
  api.post("/items", async (req, res) => res.apiSuccess(await qr.create(req.user._id, req.body || {}), 201));
  api.put("/items/:id", async (req, res) =>
    res.apiSuccess(await qr.update(req.user._id, req.params.id, req.body || {}))
  );
  api.delete("/items/:id", async (req, res) => res.apiSuccess(await qr.remove(req.user._id, req.params.id)));
  api.post("/items/:id/toggle", async (req, res) =>
    res.apiSuccess(await qr.toggle(req.user._id, req.params.id, req.body?.active))
  );
  api.post("/items/:id/clone", async (req, res) => res.apiSuccess(await qr.clone(req.user._id, req.params.id), 201));
  api.post("/items/:id/transfer", async (req, res) =>
    res.apiSuccess(await qr.transfer(req.user._id, req.params.id, req.body?.target))
  );
  api.get("/items/:id/render", async (req, res) =>
    res.apiSuccess(await qr.renderData(req.user._id, req.params.id, req))
  );
  api.get("/items/:id/stats", async (req, res) =>
    res.apiSuccess(await qr.stats(req.user._id, req.params.id, req.query.days))
  );
  api.get("/items/:id/stats/recent", async (req, res) =>
    res.apiSuccess(await qr.recentScans(req.user._id, req.params.id, req.query))
  );

  api.post(
    "/files",
    (req, res, next) =>
      express.raw({ type: () => true, limit: host.limits.upper("uploadBytes", 32 * 1024 * 1024) })(req, res, next),
    async (req, res) => {
      let name = String(req.get("x-qr-file-name") || "");
      try {
        name = decodeURIComponent(name);
      } catch {}
      const item = await qr.upload(req.user._id, {
        kind: String(req.get("x-qr-file-kind") || "").toLowerCase(),
        name,
        mime: String(req.get("content-type") || "application/octet-stream")
          .split(";")[0]
          .trim()
          .toLowerCase(),
        buffer: Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)
      });
      return res.apiSuccess(item, 201);
    }
  );

  api.get("/files/:id", async (req, res) => {
    const { item, path } = await qr.readFile(req.params.id, req.user._id);
    res.type(item.mime);
    res.set("Content-Length", String(item.bytes));
    res.set("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(item.name)}`);
    return res.sendFile(path);
  });

  api.delete("/files/:id", async (req, res) => {
    const { item } = await qr.readFile(req.params.id, req.user._id);
    if (item.qr) throw new AppError(409, "addons.qr_file_in_use");
    await qr.removeFiles(req.user._id, [item._id]);
    return res.apiSuccess(null);
  });

  const publicPages = express.Router();
  publicPages.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    res.set("X-Robots-Tag", "noindex, nofollow");
    next();
  });
  publicPages.use(rateLimit({ windowMs: 60000, max: 180, scope: "qr-studio-public" }));

  publicPages.get("/:publicId", async (req, res, next) => {
    try {
      await enabledPublic();
      const result = await qr.resolve(req.params.publicId, req, { track: true });
      if (!result) throw new AppError(404, "addons.qr_not_found");
      if (result.state === "active" && result.item.type === "link") {
        return res.redirect(302, result.item.content.url);
      }
      return view.page("addons/public-qr", result.item.title || "QR", {
        assetAddonId: host.parentId || host.id,
        qr: {
          publicId: qr.publicKey(result.item),
          title: result.item.title,
          type: result.item.type,
          state: result.state
        }
      })(req, res, next);
    } catch (error) {
      next(error);
    }
  });

  publicPages.get("/:publicId/data", async (req, res) => {
    await enabledPublic();
    const result = await qr.resolve(req.params.publicId, req, { track: false });
    if (!result) throw new AppError(404, "addons.qr_not_found");
    if (result.state !== "active") throw new AppError(410, "addons.qr_inactive");
    return res.apiSuccess(await qr.publicPayload(result.item));
  });

  publicPages.get("/:publicId/file/:fileId", async (req, res) => {
    await enabledPublic();
    const result = await qr.resolve(req.params.publicId, req, { track: false });
    if (!result) throw new AppError(404, "addons.qr_not_found");
    if (result.state !== "active") throw new AppError(410, "addons.qr_inactive");
    const { item, path } = await qr.publicFile(result.item, req.params.fileId);
    res.type(item.mime);
    res.set("Content-Length", String(item.bytes));
    res.set("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(item.name)}`);
    return res.sendFile(path);
  });

  return { api, publicPages };
};
