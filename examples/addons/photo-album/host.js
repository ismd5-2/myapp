const { randomBytes } = require("node:crypto");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const createStore = require("./store");
const { AlbumError, MAX_PHOTO_BYTES, cleanName } = createStore;
const access = require("./access");

const SHARE_PREFIX = "/share/album/";
const BINARY = "application/octet-stream";

module.exports = host => {
  const { express, i18n, view, libraries } = host;
  const { AppError, publicShares } = host.services;
  const { rateLimit } = host.middleware;
  const store = createStore(host);
  const api = express.Router();
  const publicPages = express.Router();
  const owner = req => req.user._id;
  const owned = req => store.owned(owner(req), req.params.album);
  let activeUploads = 0;
  let activeArchives = 0;

  function errors(error, req, res, next) {
    if (!(error instanceof AlbumError) || res.headersSent) return next(error);
    return i18n.translate(req.lang, error.key).then(message => res.apiError(error.status, message), next);
  }

  api.use(rateLimit({ windowMs: 60000, max: 180, scope: "album-owner" }));
  api.get("/", async (req, res) => res.apiSuccess(await store.list(owner(req))));
  api.post("/", async (req, res) => res.apiSuccess(await store.create(owner(req), req.body?.title), 201));
  api.get("/:album", async (req, res) => res.apiSuccess(store.ownedFormat(await owned(req))));
  api.patch("/:album", async (req, res) =>
    res.apiSuccess(await store.rename(owner(req), req.params.album, req.body?.title))
  );
  api.delete("/:album", async (req, res) => {
    await store.remove(owner(req), req.params.album);
    res.apiSuccess(null);
  });
  api.put("/:album/share", async (req, res) => {
    await owned(req);
    const { slug = "", passwordMode = "keep", password } = req.body || {};
    const normalized = slug === "" ? randomBytes(9).toString("hex") : typeof slug === "string" && slug.trim();
    if (!publicShares.slug(normalized)) throw new AlbumError(400, "error.slug");
    if (!["keep", "set", "remove"].includes(passwordMode)) throw new AlbumError(400, "error.password");
    if (passwordMode === "set" && !access.validPassword(password)) throw new AlbumError(400, "error.password");
    const hash = passwordMode === "set" ? await access.hash(password) : passwordMode === "remove" ? "" : undefined;
    res.apiSuccess(await store.share(owner(req), req.params.album, normalized, hash));
  });
  api.delete("/:album/share", async (req, res) => res.apiSuccess(await store.unshare(owner(req), req.params.album)));

  const raw = express.raw({ type: BINARY, limit: MAX_PHOTO_BYTES, inflate: false });
  api.post("/:album/photos", async (req, res) => {
    if (!req.is(BINARY) || (req.get("Content-Encoding") || "identity").toLowerCase() !== "identity")
      throw new AlbumError(415, "error.image");
    if (activeUploads >= 3) throw new AppError(429, "addons.busy");
    let name;
    try {
      name = decodeURIComponent(req.get("X-Photo-Name") || "photo").slice(0, 300);
    } catch {
      throw new AlbumError(400, "error.image");
    }
    activeUploads++;
    try {
      await new Promise((resolve, reject) => raw(req, res, error => (error ? reject(error) : resolve())));
      res.apiSuccess(await store.upload(owner(req), req.params.album, req.get("X-Photo-Id"), name, req.body), 201);
    } finally {
      activeUploads--;
    }
  });
  api.delete("/:album/photos/:photo", async (req, res) =>
    res.apiSuccess(await store.removePhoto(owner(req), req.params.album, req.params.photo))
  );

  function fileHeaders(res) {
    res.set({
      "Cache-Control": "private, no-store",
      "Content-Security-Policy": "sandbox; default-src 'none'",
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "same-origin"
    });
  }

  async function sendPhoto(album, photoId, variant, res) {
    const { data, meta } = await store.bytes(album, photoId, variant === "thumbnail" ? "thumbnail" : "data");
    fileHeaders(res);
    if (variant === "download") res.attachment(meta.name);
    return res.type(variant === "thumbnail" ? "image/webp" : meta.mime).send(data);
  }

  async function archive(album, res) {
    if (!album.photos.length) throw new AlbumError(404, "error.emptyDownload");
    if (activeArchives >= 3) throw new AppError(429, "addons.busy");
    const zip = new libraries.yazl.ZipFile();
    zip.on("error", error => zip.outputStream.destroy(error));
    fileHeaders(res);
    res.attachment((cleanName(album.title).replace(/^[. ]+|[. ]+$/g, "") || "album") + ".zip");
    activeArchives++;
    try {
      const output = pipeline(zip.outputStream, res);
      for (const [index, photo] of album.photos.entries()) {
        const filename = String(index + 1).padStart(2, "0") + "-" + photo.name;
        zip.addReadStreamLazy(filename, { compress: false, size: photo.bytes }, callback => {
          if (res.destroyed || res.writableEnded) return callback(new Error("Download closed"));
          store.bytes(album, photo._id, "data").then(({ data }) => callback(null, Readable.from(data)), callback);
        });
      }
      zip.end();
      await output;
    } catch (error) {
      if (!res.destroyed) throw error;
    } finally {
      activeArchives--;
    }
  }

  async function shared(req) {
    const slug = req.params.slug;
    const album = publicShares.slug(slug) && (await store.shared(slug));
    if (!album) throw new AppError(404, "addons.share_not_found");
    return album;
  }

  async function unlocked(req) {
    const album = await shared(req);
    if (!access.allowed(req, album)) throw new AppError(403, "addons.share_password_invalid");
    return album;
  }

  publicPages.use((req, res, next) => {
    res.set({ "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" });
    next();
  });
  for (const [router, param, getAlbum] of [
    [api, "album", owned],
    [publicPages, "slug", unlocked]
  ]) {
    for (const variant of ["thumbnail", "view", "download"]) {
      router.get("/:" + param + "/photos/:photo/" + variant, async (req, res) =>
        sendPhoto(await getAlbum(req), req.params.photo, variant, res)
      );
    }
    router.get("/:" + param + "/download", async (req, res) => archive(await getAlbum(req), res));
  }
  api.use(errors);

  publicPages.get("/:slug", async (req, res, next) => {
    const album = await shared(req);
    const visible = access.allowed(req, album);
    const data = visible ? store.format(album) : null;
    const title = data?.title || (await i18n.translate(req.lang, "sharedTitle"));
    return view.page("addons/shared", title, { album: data, sharePath: SHARE_PREFIX + album.slug })(req, res, next);
  });
  publicPages.post("/:slug/unlock", rateLimit({ windowMs: 60000, max: 8, scope: "album-unlock" }), async (req, res) => {
    const album = await shared(req);
    if (!access.allowed(req, album)) {
      if (!(await access.verify(req.body?.password, album.passwordHash)))
        throw new AlbumError(403, "error.passwordInvalid");
      access.grant(req, res, album);
    }
    return res.apiSuccess(store.format(album));
  });
  publicPages.use(errors);

  return { api, publicPages, init: store.init, removeData: store.removeData };
};
