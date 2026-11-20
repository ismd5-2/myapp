"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const fs = require("node:fs");
const path = require("node:path");
const app = require("../../services/mobileApp");

const CERT = Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, "0").toUpperCase()).join(":");

test("mobile TWA normalizer accepts real certificate format and locks the native package", () => {
  assert.deepEqual(app.normalize({ fingerprints: [CERT.toLowerCase(), CERT] }), {
    packageName: "pro.quangit.app",
    fingerprints: [CERT],
    applyMode: "on-launch",
    checkMode: "on-launch"
  });
  assert.throws(() => app.normalize({ fingerprints: ["AA:BB"] }));
  assert.throws(() => app.normalize({ fingerprints: [CERT], packageName: "com.attacker.app" }));
  assert.throws(() => app.normalize({ fingerprints: [CERT], applyMode: "background" }));
  assert.throws(() => app.normalize({ fingerprints: Array(6).fill(CERT) }));
});

test("public assetlinks preserves TWA and original A3 bindings and adds the approved fresh-install Morphe signer", async () => {
  const old = globalThis.configs;
  const web = express();
  // Router imports the optional S3 driver; isolate this test from cloud SDK installation.
  for (const name of ["../../services/storage", "../../services/storageS3"]) {
    const id = require.resolve(name);
    require.cache[id] = { id, filename: id, loaded: true, exports: {} };
  }
  web.use(require("../../routers/pwa"));
  const server = await new Promise(resolve => {
    const http = web.listen(0, "127.0.0.1", () => resolve(http));
  });
  try {
    const base = "http://127.0.0.1:" + server.address().port;
    globalThis.configs = {};
    const empty = await fetch(base + "/.well-known/assetlinks.json");
    assert.equal(empty.status, 200);
    assert.match(empty.headers.get("cache-control"), /no-store/);
    assert.deepEqual(await empty.json(), [
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: {
          namespace: "android_app",
          package_name: "com.ismd5.app",
          sha256_cert_fingerprints: [
            require("../../android/native/debug-certificate.json").sha256,
            require("../../android/native/review-certificate.json").sha256
          ]
        }
      }
    ]);

    globalThis.configs = { mobile_android_twa: { fingerprints: [CERT] } };
    const link = await fetch(base + "/.well-known/assetlinks.json");
    assert.equal(link.status, 200);
    const links = await link.json();
    assert.equal(links.length, 2);
    assert.equal(links[1].target.package_name, "com.ismd5.app");
    assert.deepEqual(links[1].target.sha256_cert_fingerprints, [
      require("../../android/native/debug-certificate.json").sha256,
      require("../../android/native/review-certificate.json").sha256
    ]);
    assert.deepEqual(links.slice(0, 1), [
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: {
          namespace: "android_app",
          package_name: "pro.quangit.app",
          sha256_cert_fingerprints: [CERT]
        }
      }
    ]);
    const release = await fetch(base + "/api/mobile/version");
    assert.match(release.headers.get("cache-control"), /no-store/);
    const data = await release.json();
    assert.equal(data.status, true);
    assert.equal(data.data.applyMode, "on-launch");
    assert.equal(data.data.webContent, "network-first");
    assert.equal(JSON.stringify(data).includes(CERT), false);
  } finally {
    globalThis.configs = old;
    await new Promise(resolve => server.close(resolve));
  }
});

test("Android TWA packaging and Admin mobile view use consistent package and i18n", () => {
  const root = path.join(__dirname, "../..");
  const twa = JSON.parse(fs.readFileSync(path.join(root, "android/twa/twa-manifest.json"), "utf8"));
  assert.equal(twa.packageId, app.PACKAGE_NAME);
  assert.equal(twa.startUrl, "/app");
  assert.equal(twa.host, "quangit.pro");
  const admin = fs.readFileSync(path.join(root, "admin-assets/js/admin.js"), "utf8");
  const view = fs.readFileSync(path.join(root, "admin-assets/js/admin/mobile-app.js"), "utf8");
  assert.match(admin, /mobileApp: "settings.read"/);
  assert.match(admin, /"\/api\/admin\/assets\/js\/admin\/mobile-app.js"/);
  assert.match(view, /window.AdminModuleRegistry.define\("mobileApp"/);
  assert.doesNotMatch(view, /\.innerHTML\s*=/);
  for (const lang of ["vi", "en"]) {
    const messages = JSON.parse(fs.readFileSync(path.join(root, "locales", lang + ".json"), "utf8")).mobile_app;
    assert.ok(messages.title && messages.rollback_text && messages.fingerprint_help);
  }
});
