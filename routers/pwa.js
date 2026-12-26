/**
 * Router PWA công khai: manifest và service worker.
 * Đăng ký trước các guard đăng nhập/bảo trì vì trình duyệt yêu cầu chúng rất sớm.
 */
const express = require("express");
const fs = require("fs");
const path = require("path");
const storage = require("../services/storage");
const s3 = require("../services/storageS3");
const { pipeline } = require("node:stream/promises");
const router = express.Router();
const mobileApp = require("../services/mobileApp");
const nativeCertificate = require("../android/native/debug-certificate.json");
const nativeBuilds = require("../android/native/review-certificate.json");
const nativeLink = {
  relation: ["delegate_permission/common.handle_all_urls"],
  target: {
    namespace: "android_app",
    package_name: nativeCertificate.packageName,
    sha256_cert_fingerprints: [nativeCertificate.sha256, nativeBuilds.sha256, nativeBuilds.nativeSha256]
  }
};

const PUBLIC = path.join(__dirname, "..", "public");

function configuredIcon(key, fallback) {
  const source = String(globalThis.configs?.[key] || "");
  if (source.startsWith("/uploads/site/")) {
    const file = path.resolve(PUBLIC, "." + source);
    if (file.startsWith(PUBLIC + path.sep) && fs.existsSync(file)) return file;
  }
  return path.join(PUBLIC, fallback);
}

async function sendIcon(res, key, fallback) {
  const source = String(globalThis.configs?.[key] || "");
  if (storage.driver() === "s3" && source.startsWith("/uploads/site/")) {
    const parsed = storage.parseUrl(source);
    const object = await s3.open(parsed.namespace, parsed.name);
    if (object) {
      res.set("Cache-Control", "no-cache").type("image/png");
      if (object.ContentLength !== undefined) res.set("Content-Length", String(object.ContentLength));
      res.once("close", () => object.Body.destroy());
      return pipeline(object.Body, res);
    }
  }
  res.set("Cache-Control", "no-cache");
  res.type("image/png").sendFile(configuredIcon(key, fallback));
}

// Preserve TWA/old A3 bindings; include the owner-approved fresh-install Morphe identity.
router.get("/.well-known/assetlinks.json", (req, res) => {
  const credentials = require("../services/nativePasskeyOrigin").fingerprints();
  res
    .set("Cache-Control", "no-store")
    .type("application/json")
    .send([
      ...mobileApp.assetLinks(),
      nativeLink,
      ...(credentials.length
        ? [
            {
              relation: ["delegate_permission/common.get_login_creds"],
              target: { ...nativeLink.target, sha256_cert_fingerprints: credentials }
            }
          ]
        : [])
    ]);
});
// Public diagnostics only. Navigations and assets are still network-first.
router.post(
  "/api/mobile/install",
  require("../middleware/csrf"),
  require("../middleware/rateLimit")({ windowMs: 60000, max: 6, scope: "pwa-install" }),
  async (req, res) => {
    await require("../services/websiteMetrics").installed(req);
    res.apiSuccess({ received: true });
  }
);
router.get("/api/mobile/version", (req, res) => {
  const { currentRelease, checkMode, applyMode, webContent } = mobileApp.status();
  res.set("Cache-Control", "no-store").type("application/json").send({
    status: true,
    code: 200,
    message: "successful",
    data: { currentRelease, checkMode, applyMode, webContent }
  });
});

// Public installation metadata must not depend on a login session.
router.get("/manifest.webmanifest", (req, res) => {
  const c = globalThis.configs || {};
  const name = String(c.app_name || process.env.APP_NAME || "ISMD5").trim();
  const version = Number(c.pwa_icon_version || 1) || 1;
  res.set("Cache-Control", "no-cache");
  res.type("application/manifest+json").send({
    id: "/",
    name,
    short_name: name,
    description: String(c.siteDescription || c.site_description || name),
    lang: require("../services/i18n").normalize(c.site_language),
    start_url: "/app",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#1b84ff",
    prefer_related_applications: false,
    icons: [192, 512].map(size => ({
      src: "/pwa/icon-" + size + ".png?v=" + version,
      sizes: size + "x" + size,
      type: "image/png",
      purpose: "any maskable"
    }))
  });
});
router.get("/pwa/icon-192.png", (req, res) => sendIcon(res, "pwa_icon_192", "pwa/icon-192.png"));
router.get("/pwa/icon-512.png", (req, res) => sendIcon(res, "pwa_icon_512", "pwa/icon-512.png"));
router.get("/pwa/apple-touch-icon.png", (req, res) => sendIcon(res, "pwa_apple_icon", "pwa/apple-touch-icon.png"));
router.get("/sw.js", (req, res) => {
  res.set("Cache-Control", "no-cache");
  res.sendFile(path.join(__dirname, "..", "public", "sw.js"));
});
module.exports = router;
