const express = require("express");
const management = require("../services/seoManagement"),
  rendering = require("../services/seoRendering"),
  validation = require("../services/seoValidation"),
  { DRAFT_PROBE_HEADER, isDraftProbe } = require("../services/seoInspector");
const router = express.Router();
router.use(async (req, res, next) => {
  try {
    if (validation.PRIVATE.test(req.path)) {
      res.set("X-Robots-Tag", "noindex, nofollow");
      return next();
    }
    if (
      !["GET", "HEAD"].includes(req.method) ||
      /\.(?:js|css|xml|txt|map|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|mp3|mp4|wav)$/i.test(req.path) ||
      req.path.startsWith("/uploads/")
    )
      return next();
    let path;
    try {
      path = validation.path(req.path);
    } catch {
      return next();
    }
    const config = await management.published();
    const managed = path === "/" || config.pages.some(p => p.path === path);
    const redirect = config.enabled && config.redirects.find(rule => rule.from === path);
    const draftProbe = isDraftProbe(req.get(DRAFT_PROBE_HEADER), path);
    if (draftProbe || redirect || (config.enabled && managed)) res.vary(DRAFT_PROBE_HEADER);
    if (draftProbe) {
      res.set("Cache-Control", "private, no-store");
      return next();
    }
    if (redirect) return res.redirect(redirect.status, redirect.to);
    if (managed && (config.enabled || path === "/")) {
      const meta = rendering.resolve(config, path, req.lang || "vi");
      const canonical = config.enabled ? meta.canonical : rendering.origin() + "/";
      if (rendering.origin()) res.append("Link", "<" + canonical + '>; rel="canonical"');
      if (config.enabled)
        res.set("X-Robots-Tag", (meta.index ? "index" : "noindex") + ", " + (meta.follow ? "follow" : "nofollow"));
      const send = res.send;
      res.send = function (body) {
        return send.call(
          this,
          this.statusCode === 200 ? rendering.applyHtml(body, config, path, req.lang || "vi", req.cspNonce || "") : body
        );
      };
    }
    next();
  } catch (error) {
    next(error);
  }
});
router.get("/robots.txt", async (req, res) => {
  const config = await management.published(),
    base = rendering.origin();
  res
    .set("Cache-Control", "public, max-age=300")
    .type("text/plain")
    .send(
      (config.enabled ? config.robots : "User-agent: *\nAllow: /\n") +
        (base ? "Sitemap: " + base + "/sitemap.xml\n" : "")
    );
});
router.get("/sitemap.xml", async (req, res) => {
  const base = rendering.origin();
  if (!base || globalThis.configs?.setup_completed !== true)
    return res.status(503).set("Retry-After", "300").type("text/plain").send("Site is not configured");
  res
    .set("Cache-Control", "public, max-age=300")
    .type("application/xml")
    .send(rendering.sitemap(await management.published()));
});
router.get(/^\/google[a-f0-9]{8,64}\.html$/, async (req, res, next) => {
  const config = await management.published();
  const file = config.verification.googleFile || globalThis.configs?.google_search_console_verification;
  if (typeof file !== "string" || !/^google[a-f0-9]{8,64}\.html$/.test(file) || req.path !== "/" + file) return next();
  res
    .set("Cache-Control", "no-cache")
    .type("text/html")
    .send("google-site-verification: " + file);
});
module.exports = router;
module.exports.origin = rendering.origin;
