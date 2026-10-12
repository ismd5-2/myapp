const express = require("express");
const router = express.Router();
const verificationPattern = /^google[a-f0-9]{8,64}\.html$/;

function origin() {
  for (const value of [globalThis.configs?.site_url, process.env.APP_URL]) {
    try {
      const url = new URL(value);
      if (["https:", "http:"].includes(url.protocol) && !url.username && !url.password) return url.origin;
    } catch {}
  }
  return "";
}
const escapeXml = value =>
  value.replace(/[<>&"']/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]);

// Public crawler metadata works with both core and addon-provided homepages.
router.use((req, res, next) => {
  if (req.path === "/" && origin()) res.append("Link", "<" + origin() + '/>; rel="canonical"');
  if (/^\/(?:api|admin|auth|setup|profile|settings|wallet|shop|affiliate|r)(?:\/|$)/.test(req.path))
    res.set("X-Robots-Tag", "noindex, nofollow");
  next();
});
router.get("/robots.txt", (req, res) => {
  const base = origin();
  res
    .set("Cache-Control", "public, max-age=300")
    .type("text/plain")
    .send("User-agent: *\nAllow: /\n" + (base ? "Sitemap: " + base + "/sitemap.xml\n" : ""));
});
router.get("/sitemap.xml", (req, res) => {
  const base = origin();
  if (!base || globalThis.configs?.setup_completed !== true)
    return res.status(503).set("Retry-After", "300").type("text/plain").send("Site is not configured");
  res
    .set("Cache-Control", "public, max-age=300")
    .type("application/xml")
    .send(
      '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>' +
        escapeXml(base + "/") +
        "</loc></url></urlset>\n"
    );
});
router.get(/^\/google[a-f0-9]{8,64}\.html$/, (req, res, next) => {
  const file = globalThis.configs?.google_search_console_verification;
  if (typeof file !== "string" || !verificationPattern.test(file) || req.path !== "/" + file) return next();
  res
    .set("Cache-Control", "no-cache")
    .type("text/html")
    .send("google-site-verification: " + file);
});
module.exports = router;
module.exports.origin = origin;
