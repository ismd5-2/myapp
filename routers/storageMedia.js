const express = require("express");
const { pipeline } = require("node:stream/promises");
const storage = require("../services/storage");
const s3 = require("../services/storageS3");
const router = express.Router();
router.use(async (req, res, next) => {
  try {
    storage.assertTopology();
  } catch {
    return res.status(503).type("text/plain").send(req.t("errors.internal"));
  }
  if (!["GET", "HEAD"].includes(req.method) || storage.driver() === "local") return next();
  let parsed;
  try {
    parsed = storage.parseUrl("/uploads" + req.path);
  } catch {
    return res.sendStatus(400);
  }
  if (!parsed) return res.sendStatus(404);
  if (req.headers.range && !/^bytes=\d*-\d*$/.test(req.headers.range)) return res.sendStatus(416);
  try {
    const file = await s3.open(parsed.namespace, parsed.name, {
      head: req.method === "HEAD",
      range: req.headers.range,
      etag: req.headers["if-none-match"]
    });
    if (!file) return next();
    if (parsed.namespace === "site/studio" && s3.studioTombstone(file)) {
      file.Body?.destroy?.();
      return res.status(404).set("Cache-Control", "no-store").end();
    }
    res.type(parsed.name);
    res.set("Cache-Control", "public, max-age=300");
    if (file.ContentLength !== undefined) res.set("Content-Length", String(file.ContentLength));
    if (file.ETag) res.set("ETag", file.ETag);
    if (file.LastModified) res.set("Last-Modified", file.LastModified.toUTCString());
    res.set("Accept-Ranges", "bytes");
    if (file.ContentRange) {
      res.status(206);
      res.set("Content-Range", file.ContentRange);
    }
    if (req.method === "HEAD") return res.end();
    res.once("close", () => file.Body?.destroy?.());
    await pipeline(file.Body, res);
  } catch (error) {
    if (res.headersSent) return res.destroy();
    const code = error?.$metadata?.httpStatusCode;
    if (code === 304 || code === 416) return res.sendStatus(code);
    return res.status(503).type("text/plain").send(req.t("errors.internal"));
  }
});
router.use((req, res, next) => express.static(storage.localRoot(), { maxAge: "5m", dotfiles: "deny" })(req, res, next));
module.exports = router;
