/**
 * Router PWA công khai: manifest và service worker.
 * Đăng ký trước các guard đăng nhập/bảo trì vì trình duyệt yêu cầu chúng rất sớm.
 */
const express = require("express");
const path = require("path");
const router = express.Router();

// Public installation metadata must not depend on a login session.
router.get("/manifest.webmanifest", (req, res) => {
  const c = globalThis.configs || {};
  const name = String(c.app_name || process.env.APP_NAME || "Application").trim();
  res.set("Cache-Control", "public, max-age=300");
  res.type("application/manifest+json").send({
    id: "/",
    name,
    short_name: name,
    description: String(c.siteDescription || c.site_description || name),
    lang: c.site_language === "en" ? "en" : "vi",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#1b84ff",
    prefer_related_applications: false,
    icons: [192, 512].map(size => ({
      src: "/pwa/icon-" + size + ".png",
      sizes: size + "x" + size,
      type: "image/png",
      purpose: "any maskable"
    }))
  });
});
router.get("/sw.js", (req, res) => {
  res.set("Cache-Control", "no-cache");
  res.sendFile(path.join(__dirname, "..", "public", "sw.js"));
});
module.exports = router;
